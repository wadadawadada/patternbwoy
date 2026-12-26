// In-browser "server": project store, edit transactions, undo/redo, demo project, sample library mirror and sync with the EP-40.
// Exposes api(method, url, body) with the same routes the UI used against the old Python server.
import { Device } from "./device.js";
import { decodeProject, buildTar, semanticEqual, sha16, BAR, PPQ } from "./codec.js";
import { memberPayloads, bytesEq } from "./tar.js";
import { DEMO_BASE, demoRaw, demoSamples, DEMO_LAYOUT } from "./demo.js";
import { buildPrompt, importReply } from "./llm.js";

export const DEVICE = new Device();
const LS = {
  get(k, d) { try { const v = localStorage.getItem(k); return v === null ? d : JSON.parse(v); } catch { return d; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) { console.warn("localStorage full", e); } },
  del(k) { localStorage.removeItem(k); },
};
class OpError extends Error { constructor(code, message) { super(message); this.code = code; } }
const err = (code, m) => new OpError(code, m);

let SAMPLES = LS.get("pbwoy.samples", {});
const SAMPLE_PROGRESS = { running: false, done: 0, total: 0, error: null };
const STORE = { syncSeq: 0, project: emptyProject(1), baseTar: null, undo: [], redo: [], dirty: false, seq: 0, log: [], lastEdit: 0 };
const SYNC = { state: "idle", message: "", errorSeq: -1, lastOk: null, requested: false };
const CFG = { writesEnabled: LS.get("pbwoy.writesEnabled", false), autoSync: LS.get("pbwoy.autoSync", false) };
let bootDone = false;

function emptyProject(slot) {
  const groups = {};
  for (const G of "ABCD") groups[G] = { name: "Group " + G, locked: false,
    pads: Array.from({ length: 12 }, (_, i) => ({ id: i, label: `p${String(i + 1).padStart(2, "0")} (empty)`, sound_id: 0, empty: true, note: 36, mode: "one-shot" })),
    patterns: [1, 2, 3, 4].map(id => ({ id, bars: 1, events: [], automation: [], opaque: false, raw_hex: null })) };
  return { slot, revision: 1, tempo: 120, time_signature: [4, 4], groups };
}
const clone = x => structuredClone(x);
const names = () => Object.fromEntries(Object.values(SAMPLES).map(s => [s.slot, s.name]));
const snapshot = () => ({ project: STORE.project, dirty: STORE.dirty, can_undo: !!STORE.undo.length, can_redo: !!STORE.redo.length });
const fullState = () => ({ ...snapshot(), autosave: true, device: deviceInfo(), log: STORE.log.slice(-30), playing: false });
function deviceInfo() {
  const i = DEVICE.info();
  return { state: i.state === "connected" ? (CFG.writesEnabled ? "connected" : "read-only") : i.state, writes_enabled: CFG.writesEnabled && i.state === "connected",
    write_block_reason: CFG.writesEnabled ? "" : "Writing to the EP-40 is not enabled yet", firmware: "2.6.1", firmware_source: "assumed", port: i.input || "", fault: i.fault };
}
const log = (label, ops = 0) => { STORE.log.push({ t: new Date().toTimeString().slice(0, 8), label, ops }); STORE.log = STORE.log.slice(-60); };

// ---- drafts (local autosave, never touches the device) ----
function saveDraft() {
  const k = "pbwoy.draft." + STORE.project.slot;
  if (STORE.dirty) LS.set(k, STORE.project); else LS.del(k);
}
const loadDraft = slot => LS.get("pbwoy.draft." + slot, null);

// ---- edit ops ----
function patternOf(proj, g, p) {
  const grp = proj.groups[g]; const pat = grp && grp.patterns.find(x => x.id === p);
  if (!pat) throw err("invalid_input", `unknown pattern ${g}${p}`);
  return [grp, pat];
}
// a chromatic pad (key/legato) plays the sample at its original pitch when the note equals the sample's root note
const defNote = pd => (pd && (pd.mode === "key" || pd.mode === "legato") && pd.play && Number.isFinite(pd.play.root)) ? pd.play.root : 60;
function validateEvents(grp, pat, events) {
  const existing = new Set(pat.events.map(e => e.pad + ":" + e.tick)), max = pat.bars * BAR, out = [];
  for (const e of events) {
    const ev = { pad: Math.trunc(e.pad), tick: Math.trunc(e.tick), dur: Math.trunc(e.dur), vel: Math.trunc(e.vel), note: Math.trunc(e.note ?? defNote(grp.pads.find(p => p.id === Math.trunc(e.pad)))), flag: Math.trunc(e.flag ?? 0) };
    if ([ev.pad, ev.tick, ev.dur, ev.vel].some(Number.isNaN)) throw err("invalid_input", "malformed event");
    const pd = grp.pads.find(p => p.id === ev.pad);
    if (!pd || (pd.empty && !existing.has(ev.pad + ":" + ev.tick))) throw err("invalid_input", `pad ${ev.pad} not in group`);
    if (!(ev.tick >= 0 && ev.tick < max)) throw err("invalid_input", `tick ${ev.tick} outside pattern`);
    ev.dur = Math.max(1, Math.min(ev.dur, max - ev.tick)); ev.vel = Math.max(1, Math.min(127, ev.vel));
    out.push(ev);
  }
  return out.sort((a, b) => a.tick - b.tick || a.pad - b.pad);
}
export function applyOps(proj, ops, scope) {
  for (const op of ops) {
    const t = op.type;
    if (t === "set_tempo") {
      if (scope && scope.kind !== "project") throw err("invalid_input", "tempo is outside the requested scope");
      const v = Math.trunc(op.value); if (!(v >= 40 && v <= 240)) throw err("invalid_input", "tempo out of range");
      proj.tempo = v; continue;
    }
    if (t === "assign_sample") {
      const g = op.group; if (!proj.groups[g]) throw err("invalid_input", "unknown group");
      if (scope && scope.kind !== "project" && scope.group && scope.group !== g) throw err("invalid_input", `group ${g} outside scope`);
      if (proj.groups[g].locked) throw err("invalid_input", `group ${g} is locked`);
      const smp = SAMPLES[Math.trunc(op.slot)]; if (!smp) throw err("invalid_input", "sample not in library cache; load the library first");
      const pad = proj.groups[g].pads.find(x => x.id === Math.trunc(op.pad)); if (!pad) throw err("invalid_input", "unknown pad");
      Object.assign(pad, { sound_id: smp.slot, empty: false, label: `p${String(pad.id + 1).padStart(2, "0")} ${smp.name}`,
        play: { amp: smp.amp ?? 100, release: smp.release ?? 255, timemode: { off: 0, bpm: 1, bar: 2 }[String(smp.timemode ?? "off")] ?? 0, root: smp.root ?? 60, bpm: smp.bpm || 0 }, mode: smp.playmode === "key" ? "key" : smp.playmode === "legato" ? "legato" : smp.playmode === "loop" ? "loop" : "one-shot",
        assign: Object.fromEntries(["start", "end", "bpm", "amp", "release", "timemode", "playmode", "root"].map(k => [k, smp[k]])) });
      continue;
    }
    if (t === "clear_pad") {
      const g = op.group, grp = proj.groups[g]; if (!grp) throw err("invalid_input", "unknown group");
      if (scope && scope.kind !== "project" && scope.group && scope.group !== g) throw err("invalid_input", `group ${g} outside scope`);
      if (grp.locked) throw err("invalid_input", `group ${g} is locked`);
      const pad = grp.pads.find(x => x.id === Math.trunc(op.pad)); if (!pad) throw err("invalid_input", "unknown pad");
      Object.assign(pad, { sound_id: 0, empty: true, label: `p${String(pad.id + 1).padStart(2, "0")} (empty)`, assign: { clear: true } });
      for (const pt of grp.patterns) if (!pt.opaque && pt.events.some(e => e.pad === pad.id)) { pt.events = pt.events.filter(e => e.pad !== pad.id); pt.raw_hex = null; }
      continue;
    }
    const g = op.group, p = op.pattern, [grp, pat] = patternOf(proj, g, p);
    if (scope) {
      if (scope.group && scope.group !== g && scope.kind !== "project") throw err("invalid_input", `group ${g} outside scope`);
      if (["pattern", "selection", "pad"].includes(scope.kind) && scope.pattern !== p) throw err("invalid_input", `pattern ${p} outside scope`);
    }
    if (grp.locked) throw err("invalid_input", `group ${g} is locked`);
    if (pat.opaque) throw err("invalid_input", `pattern ${g}${p} could not be decoded; it is read-only`);
    if (t === "set_length") { const b = Math.trunc(op.bars); if (![1, 2, 4].includes(b)) throw err("invalid_input", "bars must be 1, 2 or 4"); pat.bars = b; pat.events = pat.events.filter(e => e.tick < b * BAR); pat.raw_hex = null; }
    else if (t === "replace_events") { pat.events = validateEvents(grp, pat, op.events); pat.raw_hex = null; }
    else throw err("invalid_input", "unknown op " + t);
  }
}
// After undo/redo the snapshot may carry stale "device bytes" markers; force every decodable pattern to be re-encoded
// (unchanged patterns encode byte-identically, so this never causes spurious writes).
function rebuildAll(proj) { for (const g of Object.values(proj.groups)) for (const p of g.patterns) if (!p.opaque) p.raw_hex = null; }
function commit(ops, scope, label = "edit") {
  const nw = clone(STORE.project); applyOps(nw, ops, scope);
  STORE.undo.push(STORE.project); STORE.redo = []; STORE.project = nw; STORE.dirty = true; STORE.seq++; STORE.lastEdit = Date.now();
  log(label, ops.length); saveDraft();
}

// ---- demo project (no EP-40 needed): synthesized sounds + a small dub arrangement ----
function loadDemo() {
  Object.assign(SAMPLES, demoSamples());
  const p = emptyProject(1); p.tempo = DEMO_LAYOUT.tempo;
  for (const G of "ABC") {
    const L = DEMO_LAYOUT[G], gr = p.groups[G];
    for (const [id, slot] of Object.entries(L.pads)) { const pd = gr.pads[+id], s = SAMPLES[slot]; Object.assign(pd, { sound_id: slot, empty: false, label: `p${String(+id + 1).padStart(2, "0")} ${s.name}` }); }
    for (const [pid, d] of Object.entries(L.patterns)) { const pt = gr.patterns.find(x => x.id === +pid); pt.bars = d.bars; pt.events = d.events.map(e => ({ ...e })); }
  }
  p.source = { kind: "demo", slot: 1, tar_sha256: "demo", tar_bytes: 0 };
  Object.assign(STORE, { project: p, baseTar: null, undo: [], redo: [], dirty: false, syncSeq: STORE.seq });
  log("demo project loaded");
}

// ---- device I/O ----
async function readDeviceProject(slot) {
  let tar;
  try { tar = await DEVICE.readProject(slot); } catch (e) { throw err(e.code === "debug" ? "recovery_required" : "timeout", "device read failed: " + e.message); }
  saveBackup(slot, tar, "read");
  return [await decodeProject(tar, slot, names()), tar];
}
// Pull changes made ON THE DEVICE into the app (only while you have no unsent edits; otherwise Sync merges them member by member).
let refreshing = false;
async function refreshFromDevice() {
  if (refreshing || STORE.dirty || DEVICE.info().state !== "connected" || DEVICE.busy || ["writing", "pending"].includes(SYNC.state) || SAMPLE_PROGRESS.running || STORE.project.source?.kind !== "device") return { changed: false };
  refreshing = true;
  try {
    const slot = STORE.project.slot, seq = STORE.seq, tar = await DEVICE.readProject(slot);
    if (STORE.dirty || STORE.seq !== seq || STORE.project.slot !== slot || ["writing", "pending"].includes(SYNC.state)) return { changed: false };
    if ((await sha16(tar)) === STORE.project.source?.tar_sha256) return { changed: false };
    saveBackup(slot, tar, "read");
    STORE.project = await decodeProject(tar, slot, names()); STORE.baseTar = tar; STORE.undo = []; STORE.redo = []; STORE.dirty = false; STORE.syncSeq = STORE.seq;
    log("updated from the EP-40 (the project changed on the device)");
    return { changed: true };
  } catch (e) { return { changed: false, error: e.message }; } finally { refreshing = false; }
}
async function loadSlot(slot, discard) {
  if (discard) { LS.del("pbwoy.draft." + slot); STORE.dirty = false; Object.assign(SYNC, { state: "idle", message: "", errorSeq: -1 }); }
  const [proj, tar] = await readDeviceProject(slot);
  let draft = loadDraft(slot);
  if (draft && (!draft.source || draft.source.tar_sha256 !== proj.source.tar_sha256)) draft = null;
  STORE.project = draft || proj; STORE.dirty = !!draft; STORE.baseTar = tar; STORE.syncSeq = STORE.seq; STORE.undo = []; STORE.redo = [];
  log(`read device project ${slot}` + (draft ? " + restored draft" : ""));
  return snapshot();
}
function b64(u8) { let s = ""; for (let i = 0; i < u8.length; i += 0x8000) s += String.fromCharCode(...u8.subarray(i, i + 0x8000)); return btoa(s); }
function saveBackup(slot, tar, why) {
  const keys = Object.keys(localStorage).filter(k => k.startsWith("pbwoy.bk.")).sort();
  while (keys.length >= 8) localStorage.removeItem(keys.shift());
  try { localStorage.setItem(`pbwoy.bk.${Date.now()}.${slot}.${why}`, b64(tar)); } catch {}
}
const downloaded = new Set();
function downloadBackup(slot, tar) {
  if (downloaded.has(slot)) return; downloaded.add(slot);
  const a = document.createElement("a"); a.href = URL.createObjectURL(new Blob([tar])); a.download = `pbwoy_backup_project_${String(slot).padStart(2, "0")}_${Date.now()}.tar`; a.click();
}
async function deviceCommit(slot, seq) {
  if (!CFG.writesEnabled) throw err("unsupported_firmware", "Writing to the EP-40 is not enabled yet");
  if (STORE.project.source?.kind !== "device" || !STORE.baseTar) throw err("invalid_input", "Draft is not based on a device project; read one from the EP-40 first.");
  let cur;
  try { cur = await DEVICE.readProject(slot); } catch (e) { throw err(e.code === "debug" ? "recovery_required" : "timeout", "pre-write read failed: " + e.message); }
  const src = STORE.project.source, projNow = clone(STORE.project), base = STORE.baseTar;
  let rebased = false, built = buildTar(base, projNow);
  if (src.slot === slot && (await sha16(cur)) !== src.tar_sha256) {
    // The device project changed since we read it (you played with the device). That is fine as long as it did not change the SAME parts we are about to write:
    // compare member by member and merge our edits onto the current device project.
    const bm0 = memberPayloads(base), cm = memberPayloads(cur), om = memberPayloads(built.tar);
    const same = (x, y) => (!x && !y) || (!!x && !!y && bytesEq(x, y));   // a member missing on both sides is "equal"
    const conflicts = built.changed.filter(n => !same(cm[n], bm0[n]) && !same(cm[n], om[n]));
    if (conflicts.length) {
      const nice = n => { let m; if ((m = /^patterns\/([a-d])(\d+)$/.exec(n))) return `pattern ${m[1].toUpperCase()}${m[2]}`; if ((m = /^pads\/([a-d])\/p(\d+)$/.exec(n))) return `pad ${m[1].toUpperCase()} p${m[2]}`; return n === "settings" ? "tempo/settings" : n; };
      throw err("stale_revision", `You and the EP-40 both changed: ${conflicts.slice(0, 6).map(nice).join(", ")}. Press Reload to take the device version (this discards your unsent edits to the project), or change the other side back.`);
    }
    rebased = true; built = buildTar(base, projNow, cur);
  }
  const { tar, changed } = built;
  if (!changed.length) { if (STORE.seq === seq) { STORE.dirty = false; saveDraft(); } return { written: false, members: [] }; }
  saveBackup(slot, cur, "prewrite"); if (LS.get("pbwoy.dlbackup", false)) downloadBackup(slot, cur);
  const pre = rebased ? null : semanticEqual(await decodeProject(tar, slot), projNow);
  if (pre) throw err("invalid_input", "Encoder self-check failed, nothing written: " + pre);
  let got;
  try { got = await DEVICE.writeProjectAndReload(slot, tar); }
  catch (e) { if (e.code === "debug") throw err("recovery_required", e.message); throw err("recovery_required", `Write interrupted (${e.message}). Device state is uncertain; a backup of the slot is saved in the browser (EP-40 menu > Download last backup). Re-read the slot before doing anything else.`); }
  const bm = memberPayloads(tar), gm = memberPayloads(got);
  const diff = Object.keys(bm).filter(k => !bytesEq(gm[k], bm[k]));
  const sem = semanticEqual(await decodeProject(tar, 0), await decodeProject(got, 0));
  if (diff.length || sem) throw err("verification_failure", `Read-back differs (members: ${diff.slice(0, 5).join(",")} ${sem || ""}). A backup of the slot is saved in the browser (EP-40 menu > Download last backup).`);
  if (rebased) {
    // our edits are on the device now, together with what you changed on the device meanwhile
    if (STORE.seq === seq) { STORE.project = await decodeProject(got, slot, names()); STORE.baseTar = got; STORE.dirty = false; STORE.undo = []; STORE.redo = []; saveDraft(); log("merged with changes made on the device meanwhile"); }
    // (if you kept editing during the write, the old base stays: the next sync merges again member by member)
  } else {
    STORE.baseTar = got;
    Object.assign(STORE.project.source, { slot, kind: "device", tar_sha256: await sha16(got), tar_bytes: got.length });
    if (STORE.seq === seq) { STORE.dirty = false; for (const g of Object.values(STORE.project.groups)) for (const p of g.pads) delete p.assign; saveDraft(); }
  }
  log(`EP-40 slot ${slot} updated (${changed.length} members, verified)`, changed.length);
  return { written: true, members: changed };
}
let syncBusy = false;
setInterval(async () => {
  if (syncBusy || !bootDone) return;
  try {
    if (!STORE.dirty) { if (["pending", "waiting", "writing"].includes(SYNC.state)) Object.assign(SYNC, { state: "synced", message: "" }); return; }
    if (!CFG.autoSync && !SYNC.requested) { if (SYNC.state !== "error") Object.assign(SYNC, { state: "local", message: "" }); return; }
    if (STORE.seq === SYNC.errorSeq) { SYNC.requested = false; return; }
    const di = deviceInfo();
    if (!di.writes_enabled || STORE.project.source?.kind !== "device") { SYNC.requested = false; Object.assign(SYNC, { state: "offline", message: di.writes_enabled ? "draft is not based on an EP-40 project" : di.write_block_reason }); return; }
    if (CFG.autoSync && !SYNC.requested && Date.now() - STORE.lastEdit < 1200) { SYNC.state = "pending"; return; }
    // FILE sessions are queued FIFO inside DEVICE.session, so a write only waits for the one in flight (e.g. one background sample)
    syncBusy = true; const seq = STORE.seq; SYNC.state = "writing";
    try { await deviceCommit(STORE.project.slot, seq); Object.assign(SYNC, { state: "synced", message: "", lastOk: new Date().toTimeString().slice(0, 8) }); if (STORE.seq === seq) { SYNC.requested = false; STORE.syncSeq = seq; } }
    catch (e) { SYNC.requested = false; Object.assign(SYNC, { state: "error", message: `${e.code || "error"}: ${e.message}`, errorSeq: seq }); }
  } catch (e) { Object.assign(SYNC, { state: "error", message: e.message, errorSeq: STORE.seq }); }
  finally { syncBusy = false; }
}, 400);

// ---- sample library ----
// Mirror the device library: list /sounds (cheap), read metadata only for new/changed samples, forget removed ones.
async function loadLibrary() {
  if (SAMPLE_PROGRESS.running) return;
  Object.assign(SAMPLE_PROGRESS, { running: true, done: 0, total: 0, error: null, changed: [], removed: [] });
  try {
    const nodes = await DEVICE.listSounds(), man = LS.get("pbwoy.manifest", null), next = {}, todo = [];
    for (const n of nodes) {
      next[n.id] = { size: n.size, name: n.name };
      const old = man && man[n.id];
      if (!SAMPLES[n.id] || (man && (!old || old.size !== n.size || old.name !== n.name))) todo.push(n);
    }
    const ids = new Set(nodes.map(n => n.id)), removed = Object.keys(SAMPLES).map(Number).filter(id => !ids.has(id));
    SAMPLE_PROGRESS.total = todo.length;
    for (const n of todo) { SAMPLES[n.id] = await DEVICE.readSampleMeta(n); SAMPLE_PROGRESS.done++; SAMPLE_PROGRESS.changed.push(n.id); }
    for (const id of removed) delete SAMPLES[id];
    SAMPLE_PROGRESS.removed = removed;
    LS.set("pbwoy.samples", Object.fromEntries(Object.entries(SAMPLES).filter(([k]) => +k < DEMO_BASE))); LS.set("pbwoy.manifest", next);
  } catch (e) { SAMPLE_PROGRESS.error = e.message; }
  finally { SAMPLE_PROGRESS.running = false; }
}

// ---- router ----
// Only ONE PatternBwoy tab may talk to the EP-40 (overlapping FILE sessions crash the device firmware: err 8200).
let lockHeld = false;
function takeDeviceLock() {
  if (lockHeld || !navigator.locks) return Promise.resolve(true);
  return new Promise(res => navigator.locks.request("pbwoy-device", { ifAvailable: true }, lock => { if (!lock) { res(false); return; } lockHeld = true; res(true); return new Promise(() => {}); }));
}
export async function connectAndLoad() {
  if (!(await takeDeviceLock())) { const e = new Error("Another PatternBwoy tab already controls the EP-40. Close it first."); e.fatal = true; throw e; }
  try {
    if (DEVICE.state === "error") { DEVICE.state = "disconnected"; DEVICE.fault = ""; }
    await DEVICE.connect();
    // Safety: listen passively first. If the EP-40 is stuck in a firmware error loop, do not send anything.
    DEVICE.lastDebug = null; await new Promise(r => setTimeout(r, 1800));
    if (DEVICE.lastDebug || DEVICE.state === "error") { DEVICE.state = "error"; DEVICE.fault = DEVICE.fault || "recovery_required: the EP-40 is reporting a firmware error. Power-cycle it, then press Connect."; const fe = new Error(DEVICE.fault); fe.fatal = true; throw fe; }
  } catch (e) { bootDone = true; throw e; }
  try { await loadSlot(1, false); } finally { bootDone = true; }
}
export async function api(method, url, body) {
  const u = new URL(url, "http://x"), path = u.pathname;
  let m;
  if (path === "/api/state") return fullState();
  if (path === "/api/sync") return { ...SYNC, error_seq: SYNC.errorSeq, last_ok: SYNC.lastOk, dirty: STORE.dirty, edits: STORE.seq - STORE.syncSeq, autowrite: CFG.autoSync, autosync: CFG.autoSync, requested: SYNC.requested, boot: "pbwoy" };
  if (path === "/api/samples" && method === "GET") {
    const q = (u.searchParams.get("q") || "").toLowerCase().trim();
    const items = Object.values(SAMPLES).filter(v => !q || v.name.toLowerCase().includes(q) || q === String(v.slot)).sort((a, b) => a.slot - b.slot).slice(0, u.searchParams.get("all") ? 100000 : 300);
    return { count: Object.keys(SAMPLES).length, progress: { ...SAMPLE_PROGRESS }, items };
  }
  if ((m = /^\/api\/samples\/(\d+)\/raw$/.exec(path))) {
    const meta = SAMPLES[+m[1]]; if (!meta) throw err("invalid_input", "sample not in the library; load the library first");
    if (+m[1] >= DEMO_BASE) return { ...demoRaw(+m[1]), meta };
    if (DEVICE.info().state === "disconnected") throw err("timeout", "EP-40 not connected (this sample is not cached in the browser yet)");
    try { return { ...(await DEVICE.readSoundRaw(+m[1])), meta }; } catch (e) { throw err(e.code === "debug" ? "recovery_required" : "timeout", "sample read failed: " + e.message); }
  }
  if ((m = /^\/api\/samples\/(\d+)$/.exec(path)) && method === "GET") return SAMPLES[+m[1]] || null;
  if (path === "/api/samples/refresh") { if (!SAMPLE_PROGRESS.running) loadLibrary(); return SAMPLE_PROGRESS; }
  if (path === "/api/edits/preview") { commit(body.ops, body.scope, body.label); return snapshot(); }
  if (path === "/api/edits/undo") { if (!STORE.undo.length) throw err("invalid_input", "nothing to undo"); STORE.redo.push(STORE.project); const src = STORE.project.source; STORE.project = STORE.undo.pop(); STORE.project.source = src; rebuildAll(STORE.project); STORE.dirty = true; STORE.seq++; STORE.lastEdit = Date.now(); saveDraft(); return snapshot(); }
  if (path === "/api/edits/redo") { if (!STORE.redo.length) throw err("invalid_input", "nothing to redo"); STORE.undo.push(STORE.project); const src = STORE.project.source; STORE.project = STORE.redo.pop(); STORE.project.source = src; rebuildAll(STORE.project); STORE.dirty = true; STORE.seq++; STORE.lastEdit = Date.now(); saveDraft(); return snapshot(); }
  if (path === "/api/agent/prompt") return { prompt: buildPrompt({ idea: body.idea, bars: body.bars, group: body.group, count: body.count || 1, proj: STORE.project, samples: SAMPLES, useLibrary: body.useLibrary && Object.keys(SAMPLES).length > 0, filter: body.filter || "" }), library: Object.keys(SAMPLES).length };
  if (path === "/api/agent/import") {
    let plan; try { plan = importReply(body.text, body.scope, STORE.project, SAMPLES); } catch (e) { throw err("invalid_input", e.message); }
    const trial = clone(STORE.project); const sc = { kind: "pattern", group: body.scope.group, pattern: body.scope.pattern }; sc.kind = "group"; applyOps(trial, plan.ops, sc); plan.scope = sc; return plan;
  }
  if (path === "/api/demo/load") { loadDemo(); return snapshot(); }
  if (path === "/api/device/disconnect") { await DEVICE.disconnect(); return snapshot(); }
  if (path === "/api/device/refresh") return refreshFromDevice();
  if ((m = /^\/api\/device\/read\/(\d+)$/.exec(path))) return loadSlot(+m[1], u.searchParams.get("discard") === "true");
  if ((m = /^\/api\/projects\/(\d+)$/.exec(path))) { const s = +m[1]; return s === STORE.project.slot ? snapshot() : loadSlot(s, false); }
  if (path === "/api/backup/download") {
    const keys = Object.keys(localStorage).filter(k => k.startsWith("pbwoy.bk.") && k.endsWith(".prewrite")).sort();
    if (!keys.length) throw err("invalid_input", "No backup yet - one is made automatically before the first Sync.");
    const k = keys[keys.length - 1], bin = atob(localStorage.getItem(k)), u8 = Uint8Array.from(bin, c => c.charCodeAt(0));
    const a = document.createElement("a"); a.href = URL.createObjectURL(new Blob([u8])); a.download = `pbwoy_backup_project_${k.split(".")[3].padStart(2, "0")}_${k.split(".")[2]}.tar`; a.click();
    return { ok: true, name: a.download };
  }
  if (path === "/api/backup/option") { LS.set("pbwoy.dlbackup", !!body.on); return { ok: true }; }
  if (path === "/api/sync/summary") {
    if (!STORE.baseTar) return { lines: [], changed: [] };
    const { changed } = buildTar(STORE.baseTar, clone(STORE.project));
    const nice = n => { let m; if ((m = /^patterns\/([a-d])(\d+)$/.exec(n))) return `Pattern ${m[1].toUpperCase()}${m[2]}`; if ((m = /^pads\/([a-d])\/p(\d+)$/.exec(n))) return `Pad ${m[1].toUpperCase()} p${m[2]}: sample / settings`; if (n === "settings") return `Tempo ${STORE.project.tempo} BPM`; return n; };
    return { lines: changed.map(nice), changed };
  }
  if (path === "/api/sync/now") { if (!STORE.dirty) return { ok: true, nothing: true }; SYNC.requested = true; SYNC.errorSeq = -1; SYNC.state = "pending"; SYNC.message = ""; return { ok: true }; }
  if (path === "/api/autosync") { CFG.autoSync = !!body.on; LS.set("pbwoy.autoSync", CFG.autoSync); return { ok: true, autosync: CFG.autoSync }; }
  if (path === "/api/enable-writes") { CFG.writesEnabled = true; LS.set("pbwoy.writesEnabled", true); SYNC.errorSeq = -1; return { ok: true }; }
  throw err("not_found", `no route ${method} ${path}`);
}
