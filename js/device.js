import { openMidiBridge } from "./midi-transport.js";
// WebMIDI connection to the EP-40 + FILE protocol client (port of epsysex/fileclient.py).
// One FILE session at a time (mutex).
import { EP40_PRODUCT, buildFileRequest, matchResponse, statusReason, isDebug, isTE, debugText, DebugFrameError, StatusError, EPError } from "./sysex.js";

const sleep = ms => new Promise(r => setTimeout(r, ms));
export const SOUNDS = 1000, PROJECTS = 2000;
export const projectFid = p => 3000 + (p - 1) * 1000;
export const groupRootFid = p => projectFid(p) + 100;
const GET_PAGE = 324;
export const putPayloadBytes = chunk => { const body = Math.max(0, chunk - 6), ov = 11; if (body <= ov) return 433; const a = body - 1 - ov; return Math.max(1, a - Math.floor(a / 8)); };

export class Device {
  constructor() {
    this.bridge = null; this.access = null; this.inp = null; this.out = null; this.state = "disconnected"; this.fault = "";
    this.rid = 0x300; this.pending = null; this.chain = Promise.resolve(); this.busy = false;
    this.onConnectionLost = null;
    this.listeners = new Set(); this.sysexSeen = 0; this.lastDebug = null;
  }
  onMidi(fn) { this.listeners.add(fn); return () => this.listeners.delete(fn); }
  async connect() {
    if (this.bridge || this.access) await this.disconnect();
    const localHelper = location.protocol === "http:" && ["localhost", "127.0.0.1"].includes(location.hostname)
      && new URLSearchParams(location.search).has("midi-helper");
    if (localHelper || globalThis.webkit?.messageHandlers?.patternBwoyMidi || !navigator.requestMIDIAccess) {
      this.bridge = await openMidiBridge(bytes => this._msg(bytes), error => {
        this.bridge = null;
        this.state = "disconnected";
        this.fault = error.message;
        this.pending?.fail(error);
        this.onConnectionLost?.(error);
      });
      this.state = "connected";
      return this.info();
    }
    this.access = await navigator.requestMIDIAccess({ sysex: true });
    this.access.onstatechange = () => this._pick();
    this._pick();
    if (!this.inp || !this.out) { this.state = "disconnected"; throw new EPError("EP-40 not found. Plug it in via USB (no other app may hold its MIDI ports)."); }
    return this.info();
  }
  // Detach from the EP-40. Waits for any running FILE session to finish first, so nothing is cut off mid-transfer.
  async disconnect() {
    const detach = async () => {
      if (this.inp) this.inp.onmidimessage = null;
      if (this.access) this.access.onstatechange = null;
      if (this.bridge) await this.bridge.close();
      this.inp = this.out = this.access = this.bridge = null;
      this.pending = null;
      this.state = "disconnected";
      this.fault = "";
    };
    if (this.state === "connected" || this.state === "read-only") await this.session("disconnect", detach);
    else await detach();
  }
  _pick() {
    const wasConnected = this.state === "connected" || this.state === "read-only";
    const find = ports => [...ports.values()].find(p => /ep-?40|riddim/i.test(p.name || ""));
    const i = find(this.access.inputs), o = find(this.access.outputs);
    if (this.inp && this.inp !== i) this.inp.onmidimessage = null;
    this.inp = i || null; this.out = o || null;
    if (this.inp) this.inp.onmidimessage = ev => this._msg(ev.data);
    if (this.inp && this.out && this.state === "disconnected") this.state = "connected";
    if (!(this.inp && this.out)) {
      this.state = "disconnected";
      if (wasConnected) {
        const error = new EPError("The EP-40 was disconnected.");
        this.pending?.fail(error);
        this.onConnectionLost?.(error);
      }
    }
  }
  info() { return { state: this.state, input: this.bridge?.input ?? this.inp?.name ?? null, output: this.bridge?.output ?? this.out?.name ?? null, fault: this.fault }; }
  _msg(d) {
    if (d[0] === 0xF0) {
      const body = Array.from(d.slice(1, d[d.length - 1] === 0xF7 ? -1 : undefined));
      this.sysexSeen++;
      if (isTE(body) && isDebug(body)) this.lastDebug = debugText(body);
      if (this.pending) {
        try { const m = matchResponse(body, this.pending.rid); if (m) this.pending.done(m); }
        catch (e) { this.pending.fail(e); }
      } else if (isTE(body) && isDebug(body)) { this.state = "error"; this.fault = "recovery_required: the EP-40 reported a firmware error (" + debugText(body).slice(0, 80) + "). Power-cycle it and reconnect."; }
      return;
    }
    for (const fn of this.listeners) { try { fn(d); } catch (e) { console.error(e); } }
  }
  send(bytes) { return this.bridge ? this.bridge.send(bytes) : this.out.send(bytes); }
  sysex(body) { return this.send([0xF0, ...body, 0xF7]); }

  // ---- FILE session plumbing ----
  async request(payload, timeout = 3000) {
    const rid = this.rid & 0x0FFF; this.rid++;
    const resp = new Promise((resolve, reject) => { this.pending = { rid, done: resolve, fail: reject }; });
    resp.catch(() => {});
    let timer;
    const to = new Promise((_, rej) => { timer = setTimeout(() => rej(new EPError("timeout")), timeout); });
    try {
      const sent = this.sysex(buildFileRequest(EP40_PRODUCT, rid, payload));
      const [, m] = await Promise.race([Promise.all([sent, resp]), to]);
      if (m.status !== 0) throw new StatusError(m.status, statusReason(m.payload));
      return m.payload;
    } catch (e) {
      if (e.message === "timeout") {  // distinguish a silent device from a debug loop
        const until = Date.now() + 2500;
        while (Date.now() < until) { if (this.lastDebug) throw new DebugFrameError(this.lastDebug); await sleep(50); }
        throw new EPError(`timed out waiting for response to request ${rid}`);
      }
      throw e;
    } finally { clearTimeout(timer); this.pending = null; }
  }
  // Serialises FILE sessions. mutating=true listens first for an active firmware debug loop.
  session(op, body, mutating = false) {
    if (this.state === "disconnected") return Promise.reject(new EPError("EP-40 not connected"));
    if (this.state === "error") return Promise.reject(new EPError(this.fault));
    const run = async () => {
      this.busy = true; this.lastDebug = null;
      try {
        if (mutating) { await sleep(1200); if (this.lastDebug) throw new DebugFrameError("(preflight, nothing sent) " + this.lastDebug); }
        return await body(this);
      } catch (e) {
        if (e instanceof DebugFrameError) { this.state = "error"; this.fault = "recovery_required: the EP-40 reported a firmware error. Power-cycle it and reconnect. " + e.text.slice(0, 100); }
        throw e;
      } finally { this.busy = false; }
    };
    const p = this.chain.then(run, run);
    this.chain = p.catch(() => {});
    return p;
  }

  // ---- primitives (inside a session) ----
  async fileInit(flags = 0x01, maxLen = 4 * 1024 * 1024) {
    const p = await this.request([1, flags, (maxLen >>> 24) & 255, (maxLen >> 16) & 255, (maxLen >> 8) & 255, maxLen & 255]);
    if (p.length >= 5) { const c = ((p[1] << 24) | (p[2] << 16) | (p[3] << 8) | p[4]) >>> 0; if (c > 0) return c; }
    return 512;
  }
  async listNodes(nodeId) {
    const nodes = []; let page = 0;
    for (;;) {
      const p = await this.request([4, page >> 8, page & 255, nodeId >> 8, nodeId & 255]);
      if (p.length <= 2) break;
      if (((p[0] << 8) | p[1]) !== page) throw new EPError("unexpected list page");
      let o = 2;
      while (o + 7 <= p.length) {
        const id = (p[o] << 8) | p[o + 1], flags = p[o + 2], size = ((p[o + 3] << 24) | (p[o + 4] << 16) | (p[o + 5] << 8) | p[o + 6]) >>> 0;
        let e = o + 7; while (e < p.length && p[e] !== 0) e++;
        nodes.push({ id, flags, size, name: new TextDecoder().decode(Uint8Array.from(p.slice(o + 7, e))) });
        o = e + 1;
      }
      page++;
    }
    return nodes;
  }
  async getMeta(fid, key) {
    let text = "", page = 0;
    for (;;) {
      const req = [7, 2, fid >> 8, fid & 255, page >> 8, page & 255];
      if (key) req.push(...new TextEncoder().encode(key), 0);
      const p = await this.request(req);
      if (p.length <= 2) break;
      if (((p[0] << 8) | p[1]) !== page) throw new EPError("unexpected metadata page");
      const body = p.slice(2); const z = body.indexOf(0);
      text += new TextDecoder().decode(Uint8Array.from(z < 0 ? body : body.slice(0, z)));
      if (p[p.length - 1] === 0) break;
      page++;
    }
    if (!text) return {};
    try { return JSON.parse(text); } catch { return { _raw: text }; }
  }
  async setMeta(fid, obj) {
    await this.request([7, 1, fid >> 8, fid & 255, ...new TextEncoder().encode(JSON.stringify(obj)), 0]);
  }
  async readFile(fid) {
    const o = await this.request([3, 0, fid >> 8, fid & 255, 0, 0, 0, 0]);
    if (o.length < 7) throw new EPError("unexpected file open response");
    const size = ((o[3] << 24) | (o[4] << 16) | (o[5] << 8) | o[6]) >>> 0, pages = Math.ceil(size / GET_PAGE);
    const data = new Uint8Array(size); let n = 0;
    for (let pg = 0; pg < pages; pg++) {
      const p = await this.request([3, 1, pg >> 8, pg & 255]);
      if (p.length < 2) throw new EPError("short page " + pg);
      if (((p[0] << 8) | p[1]) !== pg) throw new EPError(`unexpected data page ${(p[0] << 8) | p[1]}, expected ${pg}`);
      const chunk = p.slice(2); data.set(chunk.slice(0, size - n), n); n += chunk.length;
      if (n >= size) break;
      await sleep(6);
    }
    return data;
  }
  async writeFile(fid, data, parent, name, flags = 0x06) {
    const chunk = putPayloadBytes(await this.fileInit());
    const init = [2, 0, flags, fid >> 8, fid & 255, parent >> 8, parent & 255, (data.length >>> 24) & 255, (data.length >> 16) & 255, (data.length >> 8) & 255, data.length & 255, ...new TextEncoder().encode(name), 0];
    const r = await this.request(init, 15000);
    if (r.length >= 2 && ((r[0] << 8) | r[1]) !== fid) throw new EPError("write returned a different file id");
    let page = 0;
    for (let off = 0; off < data.length; off += chunk, page++) {
      await this.request([2, 1, page >> 8, page & 255, ...data.subarray(off, off + chunk)], 15000);
      await sleep(6);
    }
    await this.request([2, 1, page >> 8, page & 255], 15000);
    await sleep(50);
    await this.fileInit();
  }

  // ---- high-level operations (each one FILE session) ----
  readProject(slot) { return this.session("read_project", async () => { await this.fileInit(); return this.readFile(projectFid(slot)); }); }
  listProjects() { return this.session("list_projects", async () => { await this.fileInit(); return this.listNodes(PROJECTS); }); }
  // Write + reload + read back, all inside one guarded session.
  writeProjectAndReload(slot, tar) {
    const fid = projectFid(slot), root = groupRootFid(slot);
    return this.session("write_project", async () => {
      await this.writeFile(fid, tar, PROJECTS, String(slot).padStart(2, "0"));
      const activeGroup = (await this.getMeta(root, "active")).active;
      const activePad = activeGroup ? (await this.getMeta(activeGroup, "active")).active : null;
      const alt = (await this.listNodes(PROJECTS)).find(n => n.id !== fid);
      if (alt) { await this.setMeta(PROJECTS, { active: alt.id }); await sleep(200); }
      await this.setMeta(PROJECTS, { active: fid });
      const active = (await this.getMeta(PROJECTS, "active")).active;
      if (active !== fid) throw new EPError(`project reload readback active=${active}, expected ${fid}`);
      if (Number.isInteger(activeGroup) && activeGroup > 0) await this.setMeta(root, { active: activeGroup });
      if (Number.isInteger(activePad) && activePad > 0) await this.setMeta(activeGroup, { active: activePad });
      return this.readFile(fid);
    }, true);
  }
  listSounds() { return this.session("list_sounds", async () => { await this.fileInit(); return (await this.listNodes(SOUNDS)).filter(n => n.id >= 1 && n.id <= 999); }); }
  readSampleMeta(n) { return this.session("sample_meta", async () => { await this.fileInit(); return sampleEntry(n, await this.getMeta(n.id)); }); }
  readLibrary(progress) {
    return this.session("library", async () => {
      await this.fileInit();
      const nodes = (await this.listNodes(SOUNDS)).filter(n => n.id >= 1 && n.id <= 999);
      progress && progress(0, nodes.length);
      const out = {};
      let i = 0;
      for (const n of nodes) {
        let m = {}; try { m = await this.getMeta(n.id); } catch (e) { if (e instanceof DebugFrameError) throw e; }
        out[n.id] = sampleEntry(n, m);
        progress && progress(++i, nodes.length);
      }
      return out;
    });
  }
  // raw PCM (16-bit LE) of one sample slot, for the in-app preview. Read-only FILE session.
  readSoundRaw(slot) {
    return this.session("read_sound", async () => {
      await this.fileInit(); const m = await this.getMeta(slot); const bytes = await this.readFile(slot);
      return { bytes, channels: +m.channels || 1, samplerate: +m.samplerate || 44100 };
    });
  }
}

export function sampleEntry(n, m) {
  const ch = +m.channels || 1, sr = +m.samplerate || 44100;
  return { slot: n.id, name: m.name || n.name, seconds: Math.round(n.size / 2 / ch / sr * 100) / 100,
    start: m["sample.start"] ?? 0, end: m["sample.end"] ?? Math.floor(n.size / 2 / ch), bpm: m["sound.bpm"] ?? 0, amp: m["sound.amplitude"] ?? 100,
    release: m["envelope.release"] ?? 255, timemode: m["time.mode"] ?? "off", playmode: m["sound.playmode"] ?? "oneshot", root: m["sound.rootnote"] ?? 60 };
}
