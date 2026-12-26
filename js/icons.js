// Icons are crops of the official EP-40 drawing published by Teenage Engineering (441x608 units; loaded from their CDN, not bundled). Coordinates are in units of a 3x render.
const W = 441, H = 608, SRC = "https://assets.teenage.engineering/_img/6902190765a7c8290f136efe_opt.svg";
const R = (x, y, w, h) => [x, y, w, h];
const key = (c, r) => R(242 + 180 * c, 1042 + 180 * r, 118, 118);   // 4x4 key matrix, 118px square keys
export const REGIONS = {
  play: R(1142, 1582, 118, 118), rec: R(962, 1582, 118, 118), shift: R(62, 1642, 118, 58), keys: R(62, 1042, 118, 58), fader: R(62, 1162, 118, 58),
  sound: R(242, 862, 118, 120), main: R(422, 862, 118, 120), tempo: R(602, 862, 118, 120),
  sample: R(962, 1042, 118, 118), timing: R(1142, 1042, 118, 118), fx: R(962, 1222, 118, 118), erase: R(1142, 1222, 118, 118),
  minus: R(962, 1402, 118, 118), plus: R(1142, 1402, 118, 118), bpm: R(960, 862, 122, 122), metro: R(1140, 862, 122, 122), volume: R(60, 862, 122, 122),
  grpA: key(0, 0), grpB: key(0, 1), grpC: key(0, 2), grpD: key(0, 3),
  n7: key(1, 0), n8: key(2, 0), n9: key(3, 0), n4: key(1, 1), n5: key(2, 1), n6: key(3, 1), n1: key(1, 2), n2: key(2, 2), n3: key(3, 2),
  dot: key(1, 3), n0: key(2, 3), enter: key(3, 3),
  usb: R(962, 22, 118, 58), midi: R(482, 22, 298, 58), sync: R(482, 22, 150, 58), output: R(62, 22, 118, 58), input: R(302, 22, 118, 58), power: R(1082, 22, 238, 58),
  lcd: R(492, 500, 224, 112), speaker: R(900, 84, 420, 356),
};
// archive pNN (1..12) -> physical key on the EP-40
export const PAD_KEY = { 1: "n7", 2: "n8", 3: "n9", 4: "n4", 5: "n5", 6: "n6", 7: "n1", 8: "n2", 9: "n3", 10: "dot", 11: "n0", 12: "enter" };
export const GROUP_KEY = { A: "grpA", B: "grpB", C: "grpC", D: "grpD" };

export function icon(name, h = 22) {
  const r = REGIONS[name]; if (!r) return `<b>${name}</b>`;
  const [x, y, w, hh] = r, s = h / (hh / 3), cw = (w / 3) * s;
  return `<i class="ico" role="img" aria-label="${name}" style="width:${cw.toFixed(1)}px;height:${h}px;background:url(${SRC}) -${((x / 3) * s).toFixed(1)}px -${((y / 3) * s).toFixed(1)}px/${(W * s).toFixed(1)}px ${(H * s).toFixed(1)}px no-repeat"></i>`;
}
// "Hold {shift} then press {erase}" -> text with icons; {{x}} escapes
export const fmt = (t, h = 22) => String(t).replace(/\{(\w+)\}/g, (m, k) => REGIONS[k] ? icon(k, h) : m);
const esc = s => s.replace(/[&<>]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" }[c]));
export const fmtSafe = (t, h) => fmt(esc(String(t)), h);
export const digits = s => String(s).split("").map(d => icon("n" + d, 20)).join("");

// ---- tooltip engine: any element with data-tip="..." (supports {icon} tokens) ----
let tipEl, tipsOn = typeof localStorage !== "undefined" && localStorage.getItem("pbwoy.tips") === "1";
export const tipsEnabled = () => tipsOn;
export function setTips(v) { tipsOn = !!v; localStorage.setItem("pbwoy.tips", v ? "1" : "0"); if (!tipsOn && tipEl) tipEl.style.display = "none"; }
export function initTips() {
  tipEl = document.createElement("div"); tipEl.id = "tip"; document.body.appendChild(tipEl);
  const show = (e) => {
    const el = tipsOn && e.target.closest && e.target.closest("[data-tip]"); if (!el) { tipEl.style.display = "none"; return; }
    tipEl.innerHTML = fmtSafe(el.dataset.tip, 24); tipEl.style.display = "block";
    const r = el.getBoundingClientRect(), tw = tipEl.offsetWidth, th = tipEl.offsetHeight;
    let x = Math.min(innerWidth - tw - 8, Math.max(8, r.left)), y = r.bottom + 8; if (y + th > innerHeight - 8) y = r.top - th - 8;
    tipEl.style.left = x + "px"; tipEl.style.top = y + "px";
  };
  document.addEventListener("mouseover", show); document.addEventListener("focusin", show);
  document.addEventListener("mouseout", e => { if (!e.relatedTarget || !(e.relatedTarget.closest && e.relatedTarget.closest("[data-tip]"))) tipEl.style.display = "none"; });
  document.addEventListener("mousedown", () => tipEl.style.display = "none");
}
