// EP-40 project TAR <-> project model (port of ep40_codec.py + ep40_writer.py)
import { memberPayloads, archiveSpecs, mergeSpecs, buildArchive, bytesEq } from "./tar.js";

export const PPQ = 96, BAR = 384, GROUPS = "abcd";
export const NOTE_OFFSET = { 1: 9, 2: 10, 3: 11, 4: 6, 5: 7, 6: 8, 7: 3, 8: 4, 9: 5, 10: 0, 11: 1, 12: 2 };
const PLAYMODE = { 0: "one-shot", 1: "key", 2: "legato", 3: "loop" };
const dv = b => new DataView(b.buffer, b.byteOffset, b.byteLength);
const hex = b => [...b].map(x => x.toString(16).padStart(2, "0")).join("");
const unhex = s => Uint8Array.from(s.match(/../g) || [], h => parseInt(h, 16));

export function parsePattern(p) {
  if (p.length < 4) throw new Error("short pattern");
  let hdr, count, kind;
  if (p[0] === 1) { if (p.length < 6) throw new Error("short 6-byte header"); hdr = 6; count = dv(p).getUint16(4, true); kind = "ep40-6"; }
  else if (p[0] === 2) { if (p.length < 6) throw new Error("short 6-byte header"); hdr = 6; count = dv(p).getUint16(4, true); kind = "ep40-7"; }   // seen on patterns made on the device: 7-byte records (no flag byte)
  else if (p[0] === 0) { hdr = 4; count = p[2]; kind = "ep-4"; }
  else throw new Error("unknown header byte0=" + p[0]);
  const rs = kind === "ep40-7" ? 7 : 8;
  if (p.length !== hdr + rs * count) throw new Error(`size ${p.length} != header ${hdr} + ${rs}*${count}`);
  const events = [], automation = [], d = dv(p);
  for (let i = 0; i < count; i++) {
    const o = hdr + rs * i, padb = p[o + 2];
    if (padb % 8 === 0 && padb / 8 < 12) events.push({ pad: padb / 8, tick: d.getUint16(o, true), dur: d.getUint16(o + 5, true), vel: p[o + 4], note: p[o + 3], flag: rs === 8 ? p[o + 7] : 0 });
    else automation.push(hex(p.subarray(o, o + rs)));
  }
  return { bars: p[1], events, automation, header_kind: kind, raw_hex: hex(p) };
}

export async function sha16(tar) {
  const h = new Uint8Array(await crypto.subtle.digest("SHA-256", tar));
  return hex(h).slice(0, 16);
}

export async function decodeProject(tar, slot, sampleNames = {}) {
  const mp = memberPayloads(tar), warnings = [];
  let tempo = 120;
  if (mp.settings && mp.settings.length >= 8) tempo = dv(mp.settings).getFloat32(4, true);
  const haveNames = Object.keys(sampleNames).length > 0, groups = {};
  for (let gi = 0; gi < 4; gi++) {
    const g = GROUPS[gi], G = g.toUpperCase(), pads = [];
    for (let n = 1; n <= 12; n++) {
      const rec = mp[`pads/${g}/p${String(n).padStart(2, "0")}`];
      let sid = 0, mode = 0, chan = 0, play = null;
      if (rec && rec.length >= 24) {
        sid = dv(rec).getUint16(1, true); chan = rec[3]; mode = rec[23];
        // the pad's OWN settings (what the device plays with); they can differ from the sample's defaults
        if (rec.length >= 29) play = { amp: rec[16], release: rec[20], timemode: rec[21], root: rec[24], bpm: dv(rec).getFloat32(12, true) };
      }
      const nm = sampleNames[sid], p2 = String(n).padStart(2, "0");
      const label = sid === 0 ? `p${p2} (empty)` : sid >= 1000 ? `p${p2} synth ${sid - 999}` : `p${p2} ${nm || "#" + sid + (haveNames ? " (no sample)" : "")}`;
      pads.push({ id: n - 1, label, sound_id: sid, mode: PLAYMODE[mode] ?? String(mode), play, note: 36 + gi * 12 + NOTE_OFFSET[n], empty: sid === 0, channel: chan });
    }
    const pats = {};
    for (const [name, payload] of Object.entries(mp)) {
      if (name.startsWith("patterns/" + g) && /^\d+$/.test(name.slice(10))) {
        const pid = parseInt(name.slice(10), 10);
        try {
          const v = parsePattern(payload);
          pats[pid] = { id: pid, ...v, opaque: false };
        }
        catch (e) {
          warnings.push(`${G}${String(pid).padStart(2, "0")}: ${e.message} (kept opaque, not editable)`); pats[pid] = { id: pid, bars: payload[1] || 1, events: [], automation: [], opaque: true, reason: `${e.message}; ${payload.length} bytes, starts ${hex(payload.slice(0, 12))}`, raw_hex: hex(payload) }; }
      }
    }
    const top = Math.max(4, ...Object.keys(pats).map(Number)), patterns = [];
    for (let i = 1; i <= top; i++) patterns.push(pats[i] || { id: i, bars: 1, events: [], automation: [], opaque: false, raw_hex: null });
    groups[G] = { name: "Group " + G, locked: false, pads, patterns };
  }
  return { slot, revision: 1, tempo: Math.round(tempo * 100) / 100, time_signature: [4, 4], groups,
    source: { kind: "device", slot, tar_bytes: tar.length, tar_sha256: await sha16(tar), has_scenes: "scenes" in mp, has_live: "live" in mp, warnings } };
}

export function encodePatternMember(pat, kind) {
  const recs = [];
  for (const e of pat.events) {
    const tick = Math.max(0, Math.min(65535, Math.trunc(e.tick))), r = new Uint8Array(8), d = dv(r);
    d.setUint16(0, tick, true); r[2] = e.pad * 8; r[3] = Math.trunc(e.note ?? 60) & 0xFF;
    r[4] = Math.max(1, Math.min(127, Math.trunc(e.vel))); d.setUint16(5, Math.max(0, Math.min(65535, Math.trunc(e.dur))), true); r[7] = Math.trunc(e.flag || 0) & 0xFF;
    recs.push([tick, 1, e.pad, r]);
  }
  for (const h of pat.automation || []) { const r = unhex(h); recs.push([dv(r).getUint16(0, true), 0, r[3], r]); }
  recs.sort((a, b) => a[0] - b[0] || a[1] - b[1]);   // stable: same tick -> automation first
  const bars = Math.max(1, Math.min(99, Math.trunc(pat.bars))), n = recs.length;
  let head;
  if (kind === "ep40-6" || kind === "ep40-7") head = [kind === "ep40-7" ? 2 : 1, bars, 0xFF, 0xFF, n & 0xFF, n >> 8];
  else { if (n > 255) throw new Error("pattern has more than 255 records"); head = [0, bars, n, 0]; }
  const rs = kind === "ep40-7" ? 7 : 8;   // type 2 records have no flag byte
  const out = new Uint8Array(head.length + rs * n); out.set(head, 0);
  recs.forEach((r, i) => out.set(r[3].subarray(0, rs), head.length + rs * i));
  return out;
}

// exactly what the EP-40 itself stores for an empty pad (39 of 40 empty pads in the saved projects are these bytes)
const EMPTY_PAD = Uint8Array.from("0000000000000000000000000000f04264000000ff0000003c000000cd".match(/../g), h => parseInt(h, 16));
function defaultPad() { const b = new Uint8Array(29); dv(b).setFloat32(12, 120, true); b[16] = 100; b[20] = 255; b[24] = 60; return b; }
export function padRecordFromSample(old, meta, slot) {
  const rec = new Uint8Array(old && old.length >= 29 ? old : defaultPad()), d = dv(rec);
  rec[0] = 0; rec[1] = slot & 0xFF; rec[2] = (slot >> 8) & 0xFF;
  const start = Math.trunc(meta.start || 0), end = Math.trunc(meta.end || 0);
  d.setUint32(4, 0, true); d.setUint32(8, Math.max(0, end - start), true);
  d.setFloat32(12, +(meta.bpm || 0), true);
  rec[16] = Math.max(0, Math.min(200, Math.trunc(meta.amp ?? 100)));
  rec[20] = Math.max(0, Math.min(255, Math.trunc(meta.release ?? 255)));
  rec[21] = { off: 0, bpm: 1, bar: 2 }[String(meta.timemode ?? "off")] ?? 0;
  rec[23] = { oneshot: 0, key: 1, legato: 2 }[String(meta.playmode ?? "oneshot")] ?? 0;
  rec[24] = Math.max(0, Math.min(127, Math.trunc(meta.root ?? 60)));
  rec[27] = rec[28] = 0;
  return rec;
}

// `onto` (optional): the changes (computed against baseTar) are merged into this other archive instead - used to rebase onto a project that changed on the device meanwhile.
export function buildTar(baseTar, project, onto) {
  const payloads = memberPayloads(baseTar);
  let defKind = "ep-4";
  for (const [k, v] of Object.entries(payloads)) if (k.startsWith("patterns/") && v.length) { defKind = v[0] === 1 ? "ep40-6" : "ep-4"; break; }
  const repl = {}, adds = [], changed = [];
  GROUPS.split("").forEach(g => {
    const grp = project.groups[g.toUpperCase()];
    for (const pad of grp.pads) {
      if (!pad.assign) continue;
      const name = `pads/${g}/p${String(pad.id + 1).padStart(2, "0")}`;
      const nw = pad.assign.clear ? EMPTY_PAD : padRecordFromSample(payloads[name], pad.assign, pad.sound_id);
      if (!bytesEq(payloads[name], nw)) { repl[name] = { name, type: "0", payload: nw }; changed.push(name); }
    }
    for (const pat of grp.patterns) {
      if (pat.opaque || pat.raw_hex !== null && pat.raw_hex !== undefined) continue;
      const name = `patterns/${g}${String(pat.id).padStart(2, "0")}`, old = payloads[name];
      if (!old && !pat.events.length && !(pat.automation || []).length) continue;
      const kind = old ? (old[0] === 1 ? "ep40-6" : old[0] === 2 ? "ep40-7" : "ep-4") : defKind;
      const nw = encodePatternMember(pat, kind);
      if (!bytesEq(old, nw)) { const spec = { name, type: "0", payload: nw }; if (old) repl[name] = spec; else adds.push(spec); changed.push(name); }
    }
  });
  const st = payloads.settings;
  if (st && st.length >= 8 && Math.abs(dv(st).getFloat32(4, true) - +project.tempo) > 0.005) {
    const b = new Uint8Array(st); dv(b).setFloat32(4, +project.tempo, true);
    repl.settings = { name: "settings", type: "0", payload: b }; changed.push("settings");
  }
  if (!changed.length) return { tar: baseTar, changed: [] };
  return { tar: buildArchive(mergeSpecs(archiveSpecs(onto || baseTar), repl, adds)), changed };
}

const evKey = e => [e.pad, e.tick, e.dur, e.vel, e.note ?? 60, e.flag ?? 0].join(",");
export function semanticEqual(a, b) {
  for (const G of "ABCD") {
    const ga = a.groups[G], gb = b.groups[G];
    for (let i = 0; i < ga.pads.length; i++) if (ga.pads[i].sound_id !== gb.pads[i].sound_id) return `pad ${G}${i + 1} sound ${ga.pads[i].sound_id} != ${gb.pads[i].sound_id}`;
    const f = g => Object.fromEntries(g.patterns.filter(p => !p.opaque && (p.events.length || (p.automation || []).length)).map(p => [p.id, p]));
    const pa = f(ga), pb = f(gb);
    if (Object.keys(pa).sort().join() !== Object.keys(pb).sort().join()) return `${G}: pattern sets differ`;
    for (const i in pa) {
      if (pa[i].events.map(evKey).sort().join("|") !== pb[i].events.map(evKey).sort().join("|") || pa[i].bars !== pb[i].bars || [...pa[i].automation].sort().join() !== [...pb[i].automation].sort().join())
        return `${G}${String(i).padStart(2, "0")}: events differ`;
    }
  }
  return null;
}
