// Built-in demo: a few synthesized sounds and a small dub project, so the app is usable (and audible) without an EP-40.
// Demo samples live at slots >= DEMO_BASE; they are never written to a device and are dropped when a real library is read.
export const DEMO_BASE = 9000;
const SR = 44100, TAU = Math.PI * 2;
const lcg = seed => () => (seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296;   // deterministic noise

const SOUNDS = [
  [9001, "demo kick", n => { let ph = 0; return Array.from({ length: Math.floor(.45 * SR) }, (_, i) => { const t = i / SR, f = 45 + 110 * Math.exp(-t * 28); ph += TAU * f / SR; return Math.sin(ph) * Math.exp(-t * 7) * 1.1 + (i < 60 ? .3 : 0); }); }],
  [9002, "demo snare", () => { const r = lcg(7); return Array.from({ length: Math.floor(.32 * SR) }, (_, i) => { const t = i / SR; return (r() * 2 - 1) * Math.exp(-t * 16) * .7 + Math.sin(TAU * 185 * t) * Math.exp(-t * 22) * .6; }); }],
  [9003, "demo hat closed", () => { const r = lcg(11); let p = 0; return Array.from({ length: Math.floor(.07 * SR) }, (_, i) => { const x = r() * 2 - 1, y = x - p; p = x; return y * Math.exp(-i / SR * 70) * .6; }); }],
  [9004, "demo hat open", () => { const r = lcg(13); let p = 0; return Array.from({ length: Math.floor(.35 * SR) }, (_, i) => { const x = r() * 2 - 1, y = x - p; p = x; return y * Math.exp(-i / SR * 9) * .5; }); }],
  [9005, "demo rim", () => { const r = lcg(5); return Array.from({ length: Math.floor(.09 * SR) }, (_, i) => { const t = i / SR; return (Math.sin(TAU * 830 * t) * .6 + (r() * 2 - 1) * .3) * Math.exp(-t * 55); }); }],
  [9006, "demo clap", () => { const r = lcg(3); return Array.from({ length: Math.floor(.28 * SR) }, (_, i) => { const t = i / SR, burst = [0, .012, .024].reduce((a, b) => a + (t >= b ? Math.exp(-(t - b) * 90) : 0), 0); return (r() * 2 - 1) * (burst * .45 + Math.exp(-t * 14) * .25); }); }],
  [9007, "demo tom", () => { let ph = 0; return Array.from({ length: Math.floor(.5 * SR) }, (_, i) => { const t = i / SR; ph += TAU * (85 + 70 * Math.exp(-t * 18)) / SR; return Math.sin(ph) * Math.exp(-t * 6); }); }],
  [9008, "demo bass", () => Array.from({ length: Math.floor(.6 * SR) }, (_, i) => { const t = i / SR, f = 65.41; return (Math.sin(TAU * f * t) + .35 * Math.sin(TAU * 2 * f * t) + .12 * Math.sin(TAU * 3 * f * t)) * Math.min(1, t * 200) * Math.exp(-t * 3.2) * .75; })],
  [9009, "demo guitar skank", () => {   // plucked A-minor chord (Karplus-Strong), short and damped like an off-beat skank
    const len = Math.floor(.32 * SR), out = new Array(len).fill(0), r = lcg(21);
    for (const f of [220, 261.63, 329.63]) { const d = Math.round(SR / f), buf = Array.from({ length: d }, () => r() * 2 - 1); for (let i = 0; i < len; i++) { const k = i % d, v = buf[k]; out[i] += v * .33; buf[k] = (v + buf[(k + 1) % d]) * .496; } }
    return out.map((v, i) => v * Math.exp(-i / SR * 9));
  }],
  [9010, "demo organ stab", () => Array.from({ length: Math.floor(.3 * SR) }, (_, i) => { const t = i / SR; let s = 0; for (const f of [196, 246.94, 293.66]) s += Math.sin(TAU * f * t) + .3 * Math.sin(TAU * 2 * f * t); return s * .16 * Math.min(1, t * 120) * Math.exp(-t * 11); })],
];

const pcm = arr => { const pk = Math.max(1e-6, ...arr.map(Math.abs)); arr = arr.map(v => v * .9 / pk); const out = new Uint8Array(arr.length * 2), dv = new DataView(out.buffer); arr.forEach((v, i) => dv.setInt16(i * 2, Math.max(-1, Math.min(1, v)) * 32767, true)); return out; };
const cache = new Map();
export function demoRaw(slot) {
  const s = SOUNDS.find(x => x[0] === slot); if (!s) return null;
  if (!cache.has(slot)) cache.set(slot, pcm(s[2]()));
  return { bytes: cache.get(slot), channels: 1, samplerate: SR };
}
export function demoSamples() {
  const out = {};
  for (const [slot, name, gen] of SOUNDS) { const n = demoRaw(slot).bytes.length / 2; out[slot] = { slot, name, seconds: Math.round(n / SR * 100) / 100, start: 0, end: n, bpm: 0, amp: 100, release: 255, timemode: "off", playmode: "oneshot", root: 60 }; }
  return out;
}

// ---- the demo project: [slot,name] per pad, patterns as step lists (16 steps per bar, step 1 = beat 1) ----
const ev = (pad, step, vel = 100, o = {}) => ({ pad, tick: Math.round((step - 1) * 24), dur: Math.round((o.len ?? .5) * 24), vel, note: o.note ?? 60, flag: 0 });
const bar = (b, evs) => evs.map(e => ({ ...e, tick: e.tick + (b - 1) * 384 }));
const dropBar = () => [ev(0, 9, 118), ev(4, 9, 96), ev(1, 9, 90), ...[1, 3, 5, 7, 9, 11, 13, 15].map((s, i) => ev(2, s, i % 2 ? 62 : 82)), ev(3, 16, 55)];
const steppers = () => [1, 5, 9, 13].map(s => ev(0, s, 112)).concat([ev(1, 9, 100), ev(4, 13, 70, {}), ev(3, 4, 70), ev(3, 8, 70), ev(3, 12, 70), ev(3, 16, 70)], [3, 7, 11, 15].map(s => ev(2, s, 70)));
const fill = () => [ev(0, 1, 115), ev(5, 9, 100), ev(1, 11, 70), ev(1, 12, 80), ev(6, 13, 100, { note: 60 }), ev(6, 14, 90, { note: 55 }), ev(6, 15, 95, { note: 50 }), ev(1, 16, 120)];
const bassline = () => [...bar(1, [ev(0, 1, 110, { len: 3 }), ev(0, 5, 100, { len: 1.5, note: 60 }), ev(0, 9, 110, { len: 3, note: 63 }), ev(0, 13, 100, { len: 2, note: 65 })]), ...bar(2, [ev(0, 1, 110, { len: 3, note: 60 }), ev(0, 5, 95, { len: 1.5, note: 67 }), ev(0, 9, 110, { len: 3, note: 65 }), ev(0, 13, 100, { len: 2, note: 63 })])];
const skank = () => [...bar(1, [3, 7, 11, 15].map((s, i) => ev(0, s, i % 2 ? 80 : 95, { len: .6 }))), ...bar(2, [3, 7, 11, 15].map((s, i) => ev(0, s, i % 2 ? 80 : 95, { len: .6, note: i > 1 ? 65 : 60 })))];
const stab = () => [ev(0, 4, 100, { len: 1 }), ev(0, 12, 90, { len: 1 })];

export const DEMO_LAYOUT = {
  tempo: 72,
  A: { pads: { 0: 9001, 1: 9002, 2: 9003, 3: 9004, 4: 9005, 5: 9006, 6: 9007 }, patterns: { 1: { bars: 1, events: dropBar() }, 2: { bars: 1, events: steppers() }, 3: { bars: 1, events: fill() } } },
  B: { pads: { 0: 9008 }, patterns: { 1: { bars: 2, events: bassline() } } },
  C: { pads: { 0: 9009, 1: 9010 }, patterns: { 1: { bars: 2, events: skank() }, 2: { bars: 1, events: stab().map(e => ({ ...e, pad: 1 })) } } },
};
