// In-browser audio preview: sample playback + a looping pattern scheduler (Web Audio). Never touches the device itself;
// raw sample data is fetched once through fetchRaw(slot) and cached in IndexedDB.
const DBN = "pbwoy-audio", ST = "raw";
const idb = () => new Promise((res, rej) => { const r = indexedDB.open(DBN, 1); r.onupgradeneeded = () => r.result.createObjectStore(ST, { keyPath: "slot" }); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
async function idbGet(slot) { const db = await idb(); return new Promise((res, rej) => { const q = db.transaction(ST).objectStore(ST).get(slot); q.onsuccess = () => res(q.result); q.onerror = () => rej(q.error); }); }
async function idbPut(rec) { const db = await idb(); return new Promise((res, rej) => { const t = db.transaction(ST, "readwrite"); t.objectStore(ST).put(rec); t.oncomplete = res; t.onerror = () => rej(t.error); }); }
export async function dropSlots(slots) { if (!slots.length) return; const db = await idb(); await new Promise(res => { const t = db.transaction(ST, "readwrite"); for (const s of slots) t.objectStore(ST).delete(s); t.oncomplete = res; t.onerror = res; }); }
export async function cachedSlots() { try { const db = await idb(); return await new Promise(res => { const q = db.transaction(ST).objectStore(ST).getAllKeys(); q.onsuccess = () => res(q.result.filter(s => s < 9000)); q.onerror = () => res([]); }); } catch { return []; } }

export class Preview {
  constructor(fetchRaw, AC) { this.fetchRaw = fetchRaw; this.AC = AC || (typeof window !== "undefined" && (window.AudioContext || window.webkitAudioContext)); this.ctx = null; this.buffers = new Map(); this.loading = new Map(); this.timer = null; this.on = false; this.opts = null; }
  init() { if (!this.ctx) this.ctx = new this.AC(); if (this.ctx.state === "suspended") this.ctx.resume(); return this.ctx; }
  // download + keep in the browser store only (no decoding); returns "cached" or "fetched"
  async store(slot) { if (await idbGet(slot).catch(() => null)) return "cached"; const rec = { slot, ...(await this.fetchRaw(slot)) }; await idbPut(rec); return "fetched"; }
  has(slot) { return this.buffers.has(slot); }
  load(slot) {
    if (this.buffers.has(slot)) return Promise.resolve(this.buffers.get(slot));
    if (this.loading.has(slot)) return this.loading.get(slot);
    const p = (async () => {
      this.init();
      let rec = await idbGet(slot).catch(() => null);
      if (!rec) { rec = { slot, ...(await this.fetchRaw(slot)) }; await idbPut(rec).catch(() => {}); }
      const ch = Math.max(1, rec.channels | 0), bytes = rec.bytes, n = Math.floor(bytes.length / 2 / ch), dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
      const buf = this.ctx.createBuffer(ch, Math.max(1, n), rec.samplerate || 44100);
      for (let c = 0; c < ch; c++) { const d = buf.getChannelData(c); for (let i = 0; i < n; i++) d[i] = dv.getInt16((i * ch + c) * 2, true) / 32768; }
      const m = rec.meta || {}, start = Math.max(0, Math.min(n - 1, m.start | 0)), end = m.end > start && m.end <= n ? m.end : n;
      const b = { buf, start, end, amp: (m.amp ?? 100) / 100, sr: buf.sampleRate };
      this.buffers.set(slot, b); return b;
    })();
    this.loading.set(slot, p); p.finally(() => this.loading.delete(slot)).catch(() => {});
    return p;
  }
  // o (optional, per pad): {amp 0-200 (pad volume), gate (loop/key/legato: stop after durSec), loop, release 0-255, pitched}
  play(slot, vel = 100, when = 0, durSec = null, semis = 0, o = {}) {
    if (!this.pitchOn || !o.pitched) semis = 0;   // only chromatic pads (key/legato) follow the note's pitch
    const b = this.buffers.get(slot); if (!b) return false;
    const ctx = this.init(), src = ctx.createBufferSource(), g = ctx.createGain();
    src.buffer = b.buf; g.gain.value = (Math.max(1, vel) / 127) * Math.min(2, (o.amp ?? (b.amp * 100)) / 100) * 0.9;
    src.connect(g); g.connect(ctx.destination);
    const rate = semis ? Math.pow(2, semis / 12) : 1; src.playbackRate.value = rate;
    const off = b.start / b.sr, len = (b.end - b.start) / b.sr, t0 = when || ctx.currentTime;
    if (o.loop) { src.loop = true; src.loopStart = off; src.loopEnd = off + len; }
    if (durSec && (o.gate || o.loop)) {   // note-off: fade out over the pad's release time
      const rel = Math.max(0.005, Math.pow((o.release ?? 255) / 255, 2) * 1.5), tOff = t0 + durSec;
      g.gain.setValueAtTime(g.gain.value, tOff); g.gain.linearRampToValueAtTime(0, tOff + rel);
      src.start(t0, off, o.loop ? undefined : Math.min(len, (durSec + rel) * rate)); src.stop(tOff + rel + 0.02);
    } else src.start(t0, off, len);
    return true;
  }
  // opts: events() -> [{pad,tick,dur,vel}], padInfo(pad) -> {slot, cut}|null, tempo() -> bpm, loop() -> ticks, onMissing(slot)
  start(opts) {
    this.stop(); const ctx = this.init(); this.opts = opts; this.on = true;
    this.rate = opts.tempo() * 96 / 60; this.baseTime = ctx.currentTime + 0.08; this.baseTick = 0; this.sched = 0;
    this.timer = setInterval(() => this._pump(), 25);
  }
  stop() { this.on = false; if (this.timer) clearInterval(this.timer); this.timer = null; }
  position() { if (!this.on) return null; const t = this.baseTick + (this.ctx.currentTime - this.baseTime) * this.rate; return t < 0 ? 0 : t % this.opts.loop(); }
  _pump() {
    const o = this.opts, ctx = this.ctx, rate = o.tempo() * 96 / 60;
    if (Math.abs(rate - this.rate) > 1e-6) { this.baseTime += (this.sched - this.baseTick) / this.rate; this.baseTick = this.sched; this.rate = rate; }
    const horizon = this.baseTick + (ctx.currentTime - this.baseTime + 0.14) * this.rate;
    if (horizon <= this.sched) return;
    const a = this.sched, b = horizon;
    const layers = o.layers ? o.layers() : [{ events: o.events(), loop: o.loop(), padInfo: o.padInfo }];
    for (const L of layers) {   // every layer (e.g. one per group) loops on its own length, all from the same start
      const loop = L.loop; if (!(loop > 0)) continue;
      for (let k = Math.floor(a / loop); k <= Math.floor(b / loop); k++) for (const e of L.events) {
        const at = k * loop + e.tick; if (at < a || at >= b) continue;
        const info = L.padInfo(e.pad); if (!info) continue;
        if (!this.buffers.has(info.slot)) { o.onMissing && o.onMissing(info.slot); continue; }
        this.play(info.slot, e.vel, this.baseTime + (at - this.baseTick) / this.rate, e.dur / this.rate, (e.note ?? 60) - (info.root ?? 60), (e.note ?? 60) !== 60 && !info.pitched ? { ...info, pitched: true } : info);   // a note other than 60 on a sample pad only comes from KEYS recording: it is pitched on any pad
      }
    }
    this.sched = b;
  }
}
