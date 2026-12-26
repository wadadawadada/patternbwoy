// A small synthetic EP-40 project TAR for the tests (no real device data in this repo).
import { buildArchive } from "../js/tar.js";
const f32 = (b, o, v) => new DataView(b.buffer).setFloat32(o, v, true);
export function padRecord(slot) { const b = new Uint8Array(29); b[1] = slot & 255; b[2] = slot >> 8; f32(b, 12, 120); b[16] = 100; b[20] = 255; b[24] = 60; return b; }
export function patternBytes(events, bars = 1) {   // 4-byte header format, events: [pad, tick, dur, vel, note]
  const out = new Uint8Array(4 + 8 * events.length); out.set([0, bars, events.length, 0]);
  events.forEach(([pad, tick, dur, vel, note = 60], i) => { const o = 4 + 8 * i, d = new DataView(out.buffer); d.setUint16(o, tick, true); out[o + 2] = pad * 8; out[o + 3] = note; out[o + 4] = vel; d.setUint16(o + 5, dur, true); });
  return out;
}
export function makeProjectTar() {
  const specs = [];
  const settings = new Uint8Array(224); f32(settings, 4, 120); specs.push({ name: "settings", type: "0", payload: settings });
  for (const g of "abcd") for (let n = 1; n <= 12; n++) specs.push({ name: `pads/${g}/p${String(n).padStart(2, "0")}`, type: "0", payload: padRecord(g === "a" && n <= 3 ? 100 + n : 0) });
  specs.push({ name: "patterns/a01", type: "0", payload: patternBytes([[0, 0, 12, 110], [1, 192, 12, 100], [2, 96, 6, 70]]) });
  return buildArchive(specs);
}
export const SAMPLE_NAMES = { 101: "kick one", 102: "snare one", 103: "hat one", 200: "guitar skank", 201: "bass deep" };
