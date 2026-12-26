import { api, connectAndLoad, DEVICE } from "./js/backend.js";
import { Preview, cachedSlots, dropSlots } from "./js/audio.js";
import { createPianoRoll } from "./js/pianoroll.js";
import { icon, fmt, fmtSafe, initTips, setTips, tipsEnabled, PAD_KEY, GROUP_KEY, REGIONS, digits } from "./js/icons.js";
initTips();
const PPQ = 96, BAR = 384, CELL_W0 = 30; let CELL_W = 30, ROW_H = 30, labelWidth = 250;
const touchLayout = matchMedia("(pointer: coarse), (max-width: 700px)");
const $ = id => document.getElementById(id);
let S = null, DEV = null, g = "A", pid = 1, pad = 0, sel = new Set(), clip = [], proposal = null;
let drag = null, browserPlay = null, BOOT = null, LIBN = 0;
const esc = t => String(t).replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
let T = { running: false, tick: 0, rate: 0, at: 0, mode: "none", audition: false, playStart: 0 };

function status(msg, err) { const s = $("status"); s.textContent = msg || ""; s.className = err ? "err" : ""; }
const wrap = fn => async (...a) => { try { await fn(...a); } catch (e) { status(e.message, true); } };

const grp = () => S.project.groups[g];
const pat = () => grp().patterns.find(p => p.id === pid) || grp().patterns[0];
const key = e => e.pad + ":" + e.tick + ":" + (e.note ?? 60);
const G = () => +$("grid").value;
const PR = createPianoRoll({
  el: $("pr"), BAR, key, sel, getPat: () => pat(), baseNote: pd => baseNote(pd), getPad: id => grp().pads.find(x => x.id === id),
  snapDefault: () => G(), send: events => send(events), status: (m, e) => status(m, e), pickSample: id => { pad = id; openPicker(); },
  audition: (id, vel, semis) => { const sl = padSlot(id); if (!sl) return; PV.init(); (PV.has(sl) ? Promise.resolve() : loadSlots([sl])).then(() => PV.play(sl, vel, 0, null, semis - ((padInfoOf(id).root ?? 60) - 60), padInfoOf(id))).catch(() => {}); },
  getPitchOn: () => localStorage.getItem("pbwoy.pitch") !== "0", setPitchOn: v => { localStorage.setItem("pbwoy.pitch", v ? "1" : "0"); PV.pitchOn = v; },
  onSelect: () => drawProps(), onClose: () => { $("gridwrap").hidden = false; render(); },
});
function openPR(id) { pad = id; $("gridwrap").hidden = true; PR.open(id); render(); }

async function refreshState() {
  const st = await api("GET", "/api/state"); S = st; DEV = st.device;
  if (!grp().patterns.some(p => p.id === pid)) pid = 1;
  render();
}
const load = refreshState;
DEVICE.onConnectionLost = error => {
  status(error.message, true);
  refreshState().catch(() => {});
};
function setSnap(s) { S = { ...S, ...s }; sel.clear(); render(); refreshState().catch(() => {}); }

const selPid = {};
function render() {
  selPid[g] = pid;
  const p = S.project, d = DEV;
  $("dev").textContent = `EP-40 · ${d.state === "read-only" || d.writes_enabled ? "connected" : d.state}`;
  $("dev").className = "badge" + (d.state === "disconnected" || d.state === "error" ? " err" : " ok");
  if (d.state === "disconnected" && p.source && p.source.kind === "demo") { $("dev").textContent = "Demo mode · no EP-40"; $("dev").className = "badge demo"; }
  $("dev").dataset.tip = "Connection to the EP-40 over USB ({usb} port). Use Web MIDI with SysEx or the PatternBwoy MIDI helper. Close other apps that hold the EP-40 MIDI ports.\nPort: " + (d.port || "-") + (d.writes_enabled ? "" : " · writing off") + (p.source && p.source.kind === "device" ? ` · project ${p.source.slot} read from the device` : " · not based on a device project");
  $("wtest").hidden = d.writes_enabled || d.state === "disconnected"; $("connect").hidden = !["disconnected", "error"].includes(d.state); $("disconnect").hidden = !["connected", "read-only"].includes(d.state);
  const slots = $("slot"); if (!slots.options.length) for (let i = 1; i <= 9; i++) slots.add(new Option(String(i).padStart(2, "0"), i));
  slots.value = p.slot;
  if (document.activeElement !== $("bpm")) $("bpm").value = p.tempo;
  const w = p.source && p.source.warnings && p.source.warnings.length ? " · " + p.source.warnings.join("; ") : "";
  if (p.source && p.source.kind === "device" && !S.dirty && !proposal && !$("status").textContent) status(`Project ${p.source.slot} read from EP-40${w}`);
  $("undo").disabled = !S.can_undo; $("redo").disabled = !S.can_redo;
  $("len").value = pat().bars;
  $("log").textContent = ((S.log || []).map(l => `${l.t} ${l.label}`).join("\n"));
  const nav = $("groups"); nav.innerHTML = "";
  for (const k of Object.keys(p.groups)) {
    const row = document.createElement("div"); row.className = "gi" + (k === g ? " active" : "");
    const ai = document.createElement("button"); ai.className = "gai"; ai.innerHTML = '<span class="st" aria-hidden="true">✦</span><span>AI</span>'; ai.dataset.tip = `Ask an AI to write the whole group ${k}: copy a prompt into ChatGPT/Claude, paste the answer back. No API key.`; ai.onclick = () => openAI(k);
    const b = document.createElement("button"); b.innerHTML = icon(GROUP_KEY[k], 28) + `<span><span class="group-word">Group </span>${k}</span>`;
    b.setAttribute("aria-label", `Group ${k}`);
    ai.setAttribute("aria-label", `Write with AI for group ${k}`);
    b.dataset.tip = `Group ${k}: select it on the device with the {${GROUP_KEY[k]}} button. Each group has 12 pads and its own patterns.`;
    if (k === g) b.className = "on";
    b.onclick = () => { g = k; pid = selPid[k] || 1; pad = 0; sel.clear(); clearProposal(); render(); };
    const mo = document.createElement("button"); mo.className = "gmore"; mo.setAttribute("aria-label", `Actions for group ${k}`); mo.innerHTML = '<svg viewBox="0 0 16 4" width="16" height="4" aria-hidden="true"><circle cx="2" cy="2" r="1.8"/><circle cx="8" cy="2" r="1.8"/><circle cx="14" cy="2" r="1.8"/></svg>'; mo.dataset.tip = `Group ${k}: clear its notes, remove its samples, or clear the whole project.`; mo.onclick = ev => { ev.stopPropagation(); groupMenu(k, mo); };
    row.append(b, ai, mo); nav.appendChild(row);
  }
  const pats = $("pats"); pats.innerHTML = "";
  for (const q of grp().patterns) {
    const b = document.createElement("button"); b.textContent = String(q.id).padStart(2, "0") + (q.events.length ? "" : " ·") + (q.opaque ? " !" : "");
    b.dataset.tip = q.opaque ? "This pattern uses a format PatternBwoy cannot decode; it is kept untouched (read-only)." : q.events.length ? `Pattern ${q.id}: ${q.events.length} notes. Click to edit.` : `Pattern ${q.id} is empty. Click to edit or generate one.`;
    if (q.id === pid) b.className = "on";
    b.onclick = () => { pid = q.id; sel.clear(); clearProposal(); render(); };
    pats.appendChild(b);
  }
  { const cb = document.createElement("button"); cb.className = "patclr"; cb.textContent = "Clear pattern"; cb.disabled = !pat().events.length || pat().opaque;
    cb.dataset.tip = "Delete all notes of this pattern (the samples stay). Undo brings them back."; cb.onclick = wrap(() => doClear("pattern")); pats.appendChild(cb); }
  drawGrid();
  drawProps();
}

let rzT = 0, rzW = 0, rzH = 0; new ResizeObserver(() => { const w = $("gridwrap"); if (w.clientWidth === rzW && w.clientHeight === rzH) return; clearTimeout(rzT); rzT = setTimeout(() => { rzW = w.clientWidth; rzH = w.clientHeight; try { drawGrid(); } catch {} }, 80); }).observe($("gridwrap"));
let touchCell = null;
$("gridwrap").addEventListener("pointercancel", () => { touchCell = null; });
$("gridwrap").addEventListener("pointerdown", e => { if (e.pointerType === "mouse") touchCell = null; }, true);
function drawGrid() {
  const P = pat(), Gt = G(), cols = P.bars * BAR / Gt, el = $("grid-el");
  const stepsPerBeat = PPQ / Gt;
  labelWidth = touchLayout.matches ? 146 : 250;
  { const w = $("gridwrap"); CELL_W = Math.max(CELL_W0, Math.min(90, Math.floor((w.clientWidth - labelWidth - 6) / cols)));
    ROW_H = Math.max(touchLayout.matches ? 48 : 30, Math.min(76, Math.floor((w.clientHeight - 30) / 12))); el.style.setProperty("--rh", ROW_H + "px"); el.style.setProperty("--fs", Math.max(12, Math.min(15, 8 + ROW_H / 8)) + "px"); }
  el.style.gridTemplateColumns = `${labelWidth}px repeat(${cols}, ${CELL_W}px)`;
  el.innerHTML = "";
  const ph = document.createElement("div"); ph.id = "playhead"; el.appendChild(ph);
  const hd = document.createElement("div"); hd.className = "hd"; el.appendChild(hd);
  for (let c = 0; c < cols; c++) {
    const h = document.createElement("div"); h.className = "hd";
    h.textContent = c % stepsPerBeat === 0 ? (Math.floor(c / stepsPerBeat) % 4 + 1) + (c % (stepsPerBeat * 4) === 0 ? "·" + (Math.floor(c / (stepsPerBeat * 4)) + 1) : "") : "";
    el.appendChild(h);
  }
  const pEvents = proposal ? proposalEvents() : null;
  const events = pEvents || P.events;
  for (const pd of grp().pads) {
    const l = document.createElement("div"); l.className = "lbl" + (pd.id === pad ? " sel" : "");
    const plan = proposal && proposal.assigns && proposal.assigns[pd.id];
    l.innerHTML = icon(PAD_KEY[pd.id + 1], Math.min(26, ROW_H - 12)) + `<span class="nm">${esc(plan || pd.label)}</span>${(!pd.empty || plan) ? '<button class="pl" data-tip="Listen to this pad\'s sample in the app (read once from the EP-40, then cached)" aria-label="Preview sample"><span class="play-icon" aria-hidden="true"></span></button>' : ""}<button class="prb" aria-label="Open piano roll" data-tip="Open this track as a piano roll (pitch editor)"><span class="note-icon" aria-hidden="true"></span></button><button class="x" aria-label="Pad actions" data-tip="Clear this pad's notes in this pattern. Right-click the pad for more: all patterns, or remove its sample.">×</button>`; if (pd.empty && !plan) l.style.opacity = .55;
    l.style.cursor = "pointer"; l.dataset.tip = `Pad p${String(pd.id + 1).padStart(2, "0")} = key {${PAD_KEY[pd.id + 1]}} on the EP-40 (MIDI note ${pd.note}, ${pd.mode}). Click to choose its sample.`;
    l.onclick = ev => { if (ev.target.closest(".pl")) { ev.stopPropagation(); auditionPad(pd.id, ev.target.closest(".pl")); return; } if (ev.target.closest(".prb")) { ev.stopPropagation(); pad = pd.id; openPR(pd.id); return; } if (ev.target.closest(".x")) { if (touchLayout.matches) { const r = ev.target.getBoundingClientRect(); padMenu(r.left, r.bottom, pd); return; } pad = pd.id; wrap(() => doClear("pad"))(); return; } pad = pd.id; render(); openPicker(); };
    l.oncontextmenu = ev => { ev.preventDefault(); padMenu(ev.clientX, ev.clientY, pd); };
    el.appendChild(l);
    for (let c = 0; c < cols; c++) {
      const lo = c * Gt, hi = lo + Gt;
      const ev = events.filter(e => e.pad === pd.id && e.tick >= lo && e.tick < hi);
      const cell = document.createElement("div");
      cell.className = "cell" + (c % (stepsPerBeat * 4) === 0 ? " bar" : c % stepsPerBeat === 0 ? " beat" : "");
      cell.tabIndex = c === 0 && pd.id === grp().pads[0].id ? 0 : -1;
      if (ev.length) {
        cell.classList.add("on");
        cell.style.setProperty("--v", .35 + .65 * Math.max(...ev.map(e => e.vel)) / 127);
        if (ev.some(e => e.tick !== lo)) cell.classList.add("off");
        if (ev.some(e => sel.has(key(e)))) cell.classList.add("sel");
        if (pEvents) cell.classList.add("prop");
        cell.setAttribute("aria-label", `${pd.label} step ${c + 1} on`);
      }
      if (!ev.length) cell.setAttribute("aria-label", `${pd.label} step ${c + 1} off`);
      cell.addEventListener("pointerdown", e => {
        if (e.pointerType === "mouse" || !e.isPrimary) return;
        touchCell = { cell, x: e.clientX, y: e.clientY, p: pd.id, c };
      });
      cell.onclick = e => {
        if (e.detail !== 0 && e.pointerType !== "mouse" && touchCell?.cell === cell) {
          const tap = touchCell;
          touchCell = null;
          if (Math.hypot(e.clientX - tap.x, e.clientY - tap.y) < 12) {
            cellDown(e, tap.p, tap.c);
            cellUp();
          }
        }
      };
      cell.onmousedown = ev2 => { if (!ev2.sourceCapabilities?.firesTouchEvents && touchCell?.cell !== cell) cellDown(ev2, pd.id, c); };
      cell.ondblclick = () => { if (ev.length) openPR(pd.id); };
      cell.oncontextmenu = ev2 => { ev2.preventDefault(); if (proposal || pat().opaque || !ev.length) return; const evs = pat().events.filter(x => !(x.pad === pd.id && x.tick >= lo && x.tick < hi)); sel.clear(); wrap(() => send(evs))(); };
      cell.onmouseenter = () => cellEnter(pd.id, c);
      cell.onkeydown = ev2 => { if (ev2.key === "Enter") { cellDown(ev2, pd.id, c); cellUp(); } };
      el.appendChild(cell);
    }
  }
}

const NN = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"], noteName = n => NN[((n % 12) + 12) % 12] + (Math.floor(n / 12) - 1);
$("note-toggle").onclick = () => {
  const b = $("note-toggle");
  b.setAttribute("aria-expanded", String(b.getAttribute("aria-expanded") !== "true"));
  if (b.getAttribute("aria-expanded") === "true") b.scrollIntoView({ block: "nearest" });
};
function drawProps() {
  if (PR.isOpen()) PR.draw();
  $("props").innerHTML = '<span style="color:var(--mute)">Click a <b>pad name</b>: choose its sample · click an empty <b>cell</b>: add a note (drag to paint) · click a <b>note</b>: edit it on the left · <b>right-click</b> a note: delete · <b>Shift+click</b>: select several · <b>♪</b> on a pad (or double-click a note): piano roll · <b>~</b> off-grid note</span>';
  const I = $("insp"), es = pat().events.filter(e => sel.has(key(e)));
  const toggle = $("note-toggle");
  toggle.hidden = !es.length;
  if (!es.length) {
    toggle.setAttribute("aria-expanded", "false");
    I.innerHTML = ""; I.hidden = true; return; }
  I.hidden = false;
  const e0 = es[0], pd = grp().pads.find(x => x.id === e0.pad) || {}, many = es.length > 1;
  const same = f => es.every(e => (e[f] ?? 60) === (e0[f] ?? 60)), n0 = e0.note ?? 60, base = baseNote(pd), st = n0 - base;
  const bar = Math.floor(e0.tick / BAR) + 1, beat = Math.floor((e0.tick % BAR) / PPQ) + 1, stepIn = ((e0.tick % PPQ) / 24) + 1;
  I.innerHTML = `<div class="ih">Note${many ? "s" : ""}</div>
  <div class="nm2">${many ? es.length + " notes selected" : esc(pd.label || "")}</div>
  ${many ? "" : `<div class="r2"><span class="lb">When</span><span class="ctl"><span class="txt">Bar ${bar} · beat ${beat}${stepIn > 1.001 ? " +" + +(stepIn - 1).toFixed(2) + " st." : ""}</span></span></div>
  <div class="r2"><span class="lb">Nudge</span><span class="ctl"><button id="nl" class="sq" data-tip="Move one tick earlier (1/96 of a beat)" aria-label="Move one tick earlier">‹</button><button id="nr" class="sq" data-tip="Move one tick later" aria-label="Move one tick later">›</button><span class="sub">1 tick</span></span></div>`}
  <div class="r2"><span class="lb">Pitch</span><span class="ctl"><button id="pm" class="sq" data-tip="One semitone down">−</button><span class="big" id="pname">${same("note") ? noteName(n0) : "mixed"}</span><button id="pp" class="sq" data-tip="One semitone up">+</button></span></div>
  <div class="r2"><span class="lb"></span><span class="ctl"><input id="pnum" type="number" min="0" max="127" value="${n0}" data-tip="MIDI note 0-127. ${base} (${noteName(base)}) = the sample's original pitch on this pad."><span class="sub">${st === 0 ? "original" : (st > 0 ? "+" : "") + st + " st"}${st === 0 ? "" : ' <button id="porig" class="sq" data-tip="Back to the sample\'s original pitch">↺</button>'}</span></span></div>
  <div class="r2"><span class="lb">Velocity</span><span class="ctl"><input id="velnum" type="number" min="1" max="127" value="${e0.vel}"><span class="sub">1-127</span></span></div>
  <input id="vel" class="vsl" type="range" min="1" max="127" value="${e0.vel}">
  <div class="r2"><span class="lb">Length</span><span class="ctl"><input id="dur" type="number" min="0.25" step="0.25" value="${+(e0.dur / 24).toFixed(2)}"><span class="sub">steps</span></span></div>
  <button id="lis" class="hot full" data-tip="Listen to this note with its pitch and velocity">Listen</button>
  <div class="acts3"><button id="cp">Copy</button><button id="ps">Paste</button><button id="dl" class="bad">Delete</button></div>`;
  const upd = f => wrap(async () => { const nk = [], evs = pat().events.map(e => { if (!sel.has(key(e))) return e; const n = f({ ...e }); nk.push(key(n)); return n; }); sel.clear(); nk.forEach(k => sel.add(k)); await send(evs); })();   // the key contains the pitch, so re-select under the new key
  const setNote = n => upd(e => (e.note = Math.max(0, Math.min(127, Math.trunc(n))), e));
  $("pm").onclick = () => setNote(n0 - 1); $("pp").onclick = () => setNote(n0 + 1);
  if ($("porig")) $("porig").onclick = () => setNote(base);
  $("pnum").onchange = () => setNote(+$("pnum").value || 60);
  const setVel = v => upd(e => (e.vel = Math.max(1, Math.min(127, Math.trunc(v) || 1)), e));
  $("vel").oninput = () => { $("velnum").value = $("vel").value; }; $("vel").onchange = () => setVel(+$("vel").value); $("velnum").onchange = () => setVel(+$("velnum").value);
  $("dur").onchange = () => upd(e => (e.dur = Math.max(1, Math.round((+$("dur").value || 0.5) * 24)), e));
  if ($("nl")) { $("nl").onclick = () => nudge(-1); $("nr").onclick = () => nudge(1); }
  $("lis").onclick = () => { const sl = padSlot(e0.pad); if (!sl) return; PV.init(); (PV.has(sl) ? Promise.resolve() : loadSlots([sl])).then(() => PV.play(sl, e0.vel, 0, null, n0 - (padInfoOf(e0.pad).root ?? 60), padInfoOf(e0.pad))).catch(x => status(x.message, true)); };
  $("cp").onclick = copy; $("ps").onclick = paste; $("dl").onclick = del;
}
function nudge(d) { const mx = pat().bars * BAR - 1, nk = []; const evs = pat().events.map(e => { if (!sel.has(key(e))) return e; const n = { ...e, tick: Math.max(0, Math.min(mx, e.tick + d)) }; nk.push(key(n)); return n; }); sel.clear(); nk.forEach(k => sel.add(k)); wrap(() => send(evs))(); }
function copy() { const es = pat().events.filter(e => sel.has(key(e))); if (!es.length) return; const m = Math.min(...es.map(e => e.tick)); clip = es.map(e => ({ ...e, tick: e.tick - m })); status(`Copied ${clip.length}`); }
function paste() {
  if (!clip.length) return;
  const at = PR.isOpen() ? PR.cursor() : null;   // piano roll: paste where the mouse is
  const start = at !== null ? at : sel.size ? Math.max(...[...sel].map(k => +k.split(":")[1])) + G() : 0;
  const max = pat().bars * BAR; const add = clip.map(e => ({ ...e, tick: e.tick + start })).filter(e => e.tick < max);
  const have = new Set(pat().events.map(key)), fresh = add.filter(e => !have.has(key(e)));
  sel.clear(); fresh.forEach(e => sel.add(key(e)));
  wrap(() => send([...pat().events, ...fresh]))();
}
function del() { const evs = pat().events.filter(e => !sel.has(key(e))); sel.clear(); wrap(() => send(evs))(); }

async function send(events, label = "manual edit") {
  const r = await api("POST", "/api/edits/preview", { ops: [{ type: "replace_events", group: g, pattern: pid, events }], label });
  const keep = [...sel]; setSnap(r); status("");
  const have = new Set(pat().events.map(key)); keep.filter(k => have.has(k)).forEach(k => sel.add(k)); if (sel.size) render();   // keep the selection so the note stays open in the inspector
}

// --- grid interaction (click add/remove, drag paint, shift = select) ---
function cellDown(e, p, c) {
  if (proposal) return;
  if (grp().pads.find(x => x.id === p).empty && !pat().events.some(x => x.pad === p)) { status("Empty pad: assign a sample first (Sample… button)", true); return; }
  if (pat().opaque) { const hx = pat().raw_hex || ""; try { navigator.clipboard.writeText(`${g.toUpperCase()}${pat().id} ${hx.length / 2} bytes: ${hx}`); } catch {}
    status(`Pattern ${g}${pat().id} is read-only: ${pat().reason || ((S.project.source.warnings || []).find(w => w.startsWith(String(g).toUpperCase() + String(pat().id).padStart(2, "0"))) || "unknown format")} - its raw bytes were copied to the clipboard (${(pat().raw_hex || "").length / 2} bytes)`, true); return; }
  const Gt = G(), lo = c * Gt, hi = lo + Gt;
  const ev = pat().events.filter(x => x.pad === p && x.tick >= lo && x.tick < hi);
  pad = p;
  if (e.button === 2) return;
  if (e.shiftKey) { ev.forEach(x => sel.has(key(x)) ? sel.delete(key(x)) : sel.add(key(x))); render(); return; }
  if (ev.length) { sel.clear(); ev.forEach(x => sel.add(key(x))); render(); return; }   // click a note = select it (edit on the left); right-click deletes
  sel.clear();
  drag = { mode: "paint", events: pat().events.map(x => ({ ...x })), changed: false, added: [] };
  cellEnter(p, c);
}
function cellEnter(p, c) {
  if (!drag) return;
  const Gt = G(), lo = c * Gt, hi = lo + Gt;
  const padObj = grp().pads.find(x => x.id === p);
  const has = drag.events.some(x => x.pad === p && x.tick >= lo && x.tick < hi);
  if (drag.mode === "paint" && !has && !padObj.empty) {
    drag.events.push({ pad: p, tick: lo, dur: Math.max(6, Gt / 2), vel: 100 });
    drag.added.push(key({ pad: p, tick: lo }));
  } else if (drag.mode === "erase" && has) {
    drag.events = drag.events.filter(x => !(x.pad === p && x.tick >= lo && x.tick < hi));
  } else return;
  drag.changed = true;
  pat().events = drag.events;
  drawGrid();
}
function cellUp() { if (!drag) return; const d = drag; drag = null; if (d.changed) { sel.clear(); d.added.forEach(k => sel.add(k)); wrap(() => send(d.events))(); } }
window.addEventListener("pointerup", cellUp, true);
window.addEventListener("pointercancel", cellUp, true);
window.addEventListener("blur", cellUp);

// --- AI proposal ---
function proposalEvents() {
  const op = proposal.ops.find(o => o.group === g && o.pattern === pid);
  return op ? op.events : null;
}
function clearProposal() { proposal = null; }

// --- header controls ---
$("undo").onclick = wrap(async () => setSnap(await api("POST", "/api/edits/undo")));
$("redo").onclick = wrap(async () => setSnap(await api("POST", "/api/edits/redo")));
$("grid").onchange = render;
$("len").onchange = wrap(async () => { const r = await api("POST", "/api/edits/preview", { ops: [{ type: "set_length", group: g, pattern: pid, bars: +$("len").value }], label: "length" }); setSnap(r); });
$("bpm").onchange = wrap(async () => setSnap(await api("POST", "/api/edits/preview", { ops: [{ type: "set_tempo", value: +$("bpm").value }], label: "tempo" })));
$("slot").onchange = wrap(async () => {
  status("Reading project from EP-40…");
  try { setSnap(await api("GET", "/api/projects/" + $("slot").value)); clearProposal(); status(""); }
  catch (e) { $("slot").value = S.project.slot; throw e; }
});
$("reload").onclick = wrap(async () => {
  if (S.dirty && !confirm("Edits that were not sent to the EP-40 yet will be discarded. Reload from the device?")) return;
  status("Reading project from EP-40…");
  setSnap(await api("POST", `/api/device/read/${S.project.slot}?discard=true`)); clearProposal(); status("");
});
$("wtest").onclick = wrap(async () => {
  if (!confirm("Enable writing to the EP-40?\n\nYour edits stay in the app until you press Sync. Before every write PatternBwoy reads the slot and keeps a backup in the browser, writes, reloads the project on the device and reads it back to verify.\n\nDo not unplug the EP-40 while the badge says 'writing'.")) return;
  await api("POST", "/api/enable-writes"); status("Writing enabled"); await refreshState();
});
$("disconnect").onclick = async () => {
  setDeviceMenu(false); autoBlock = "manual";
  try { await api("POST", "/api/device/disconnect"); await refreshState(); status("Disconnected from the EP-40. Your project stays open; press Connect EP-40 to return."); }
  catch (e) { status(e.message, true); }
};
$("connect").onclick = () => { autoBlock = ""; return tryConnect(true); };

// ---- sync badge polling ----
let prevSync = "";
async function pollSync() {
  try {
    const y = await api("GET", "/api/sync");
    if (prevSync === "writing" && y.state === "synced") status("Done - the EP-40 now has this project (written and verified). Press PLAY on the device to hear it.");
    prevSync = y.state;
    const el = $("sync");
    const map = { local: ["busy", "unsent changes - press Sync"], synced: ["ok", "synced with EP-40"], pending: ["busy", "sending soon…"], writing: ["busy", "writing to EP-40…"], waiting: ["busy", "waiting for playback to stop"], error: ["err", "NOT synced"], offline: ["err", "not connected for writing"], idle: ["", y.dirty ? "unsent changes - press Sync" : "synced with EP-40"] };
    const sb = $("syncbtn"); $("autosync").checked = !!y.autosync;
    sb.className = y.state === "error" ? "err" : y.dirty ? "hot" : "";
    sb.disabled = (!y.dirty && y.state !== "error") || ["writing", "pending"].includes(y.state);
    sb.textContent = y.state === "writing" ? "Writing to EP-40…" : y.state === "pending" ? "Sending…" : y.state === "waiting" ? "Waiting for playback to stop" : y.state === "error" ? "Sync failed - retry" : y.dirty ? `Sync to EP-40 (${y.edits || 1} edit${y.edits === 1 ? "" : "s"})` : (DEV && DEV.state === "disconnected") ? "○ Not connected" : "✓ Synced";
    if (!y.dirty && DEV && DEV.state === "disconnected") sb.className = "off";
    if (S && S.project && S.project.source && S.project.source.kind === "demo") { sb.className = "off"; sb.disabled = true; sb.textContent = "◌ Demo - connect an EP-40 to sync"; }
    sb.classList.toggle("needs-sync", DEV?.state !== "disconnected" && (y.dirty || ["error", "writing", "pending", "waiting"].includes(y.state)));
    sb.dataset.tip = y.message || ((!y.dirty && DEV && DEV.state !== "disconnected") ? "Synced: the EP-40 has exactly what you see here (written and verified)." : (!y.dirty ? "Connect the EP-40 to read its project." : "Send your edits to the EP-40: backup, write, reload the project on the device and read it back to verify. Until you press this, everything stays only in the app."));
    try { LIBN = (await api("GET", "/api/samples")).count; } catch {}
    renderSteps();
    const [cls, txt] = map[y.state] || ["", y.state];
    el.className = "badge " + cls; el.textContent = txt; el.dataset.tip = y.message || "Edits stay in the app until you press Sync to EP-40.";
    if (y.state === "error") status(y.message, true);
  } catch (e) { $("sync").className = "badge err"; $("sync").textContent = "not connected"; }
}
function animate() {
  const ph = $("playhead");
  if (ph && S) {
    let tick = null;
    const pp = PV.position(); if (pp !== null) tick = pp;
    PR.setPlayhead(tick === null ? null : tick % (pat().bars * BAR));
    if (tick === null) ph.style.display = "none";
    else {
      const loop = pat().bars * BAR;
      ph.style.display = "block";
      ph.style.left = (labelWidth + (tick % loop) / G() * CELL_W) + "px";
    }
  }
  requestAnimationFrame(animate);
}
setInterval(pollSync, 700);
requestAnimationFrame(animate);

// ---- sample picker ----
let pickPoll = null;
// the EP-40's own sample categories (by slot number)
const CATS = [["Kicks", 1, 99], ["Snares", 100, 199], ["Cymbals", 200, 299], ["Perc", 300, 399], ["Bass", 400, 499], ["Leads", 500, 599], ["Skanks", 600, 699], ["Vox & FX", 700, 799], ["Loops", 800, 899], ["User", 900, 999], ["Demo", 9000, 9999]];
const catOf = slot => CATS.findIndex(c => slot >= c[1] && slot <= c[2]);
let smpCat = -1;   // -1 = all
function openPicker() {
  const cur = grp().pads.find(x => x.id === pad) || grp().pads[0];
  smpCat = cur && cur.sound_id ? catOf(cur.sound_id) : -1;   // open on the category of the sample already on this pad
  $("smp-target").textContent = " → " + g + " " + cur.label; $("smp").showModal(); wrap(loadSamples)();
}
let SAVED = new Set();
async function loadSamples() {
  SAVED = new Set(await cachedSlots());
  const demoLib = S && S.project.source && S.project.source.kind === "demo"; $("smp-refresh").hidden = demoLib;
  $("smp-dlinfo").textContent = demoLib ? "Demo sounds built into the app. Connect an EP-40 to use the samples stored on it." : `${SAVED.size} of ${LIBN || "?"} saved on this computer (● = saved) — mirrored from the EP-40 automatically`;
  const r = await api("GET", "/api/samples?all=1&q=" + encodeURIComponent($("smp-q").value));
  const counts = r.items.reduce((a, s) => (a[catOf(s.slot)] = (a[catOf(s.slot)] || 0) + 1, a), {});
  if (smpCat >= 0 && !counts[smpCat] && !$("smp-q").value) smpCat = -1;
  const cb = $("smp-cats"); cb.innerHTML = "";
  [[-1, "All", r.items.length], ...CATS.map((c, i) => [i, c[0], counts[i] || 0]).filter(x => x[2] || x[0] === smpCat)].forEach(([i, nm, n]) => {
    const b = document.createElement("button"); b.textContent = `${nm} ${n}`; b.className = i === smpCat ? "on" : ""; b.dataset.tip = i < 0 ? "Show every sample" : `Slots ${CATS[i][1]}-${CATS[i][2]}`;
    b.onclick = () => { smpCat = i; wrap(loadSamples)(); }; cb.appendChild(b);
  });
  if (smpCat >= 0) r.items = r.items.filter(s => catOf(s.slot) === smpCat);
  const pr = r.progress;
  $("smp-info").textContent = pr.running ? `Reading library… ${pr.done}/${pr.total}` : r.count ? `${r.count} samples in library` + (smpCat >= 0 ? ` · ${r.items.length} in ${CATS[smpCat][0]}` : "") + (pr.error ? " · " + pr.error : "") : "Library not loaded yet" + (pr.error ? " · " + pr.error : "");
  const L = $("smp-list"); L.innerHTML = "";
  const curPad = grp().pads.find(x => x.id === pad); const curSlot = curPad ? curPad.sound_id : -1;
  for (const s of r.items) {
    const d = document.createElement("div"); d.className = "srow" + (s.slot === curSlot ? " cur" : "");
    if (s.slot === curSlot) setTimeout(() => d.scrollIntoView({ block: "center" }), 0);
    d.innerHTML = `<span class="m">${SAVED.has(s.slot) ? "●" : "○"} #${s.slot}</span><span class="n"></span><span class="m">${s.seconds}s</span><button aria-label="Preview sample"><span class="play-icon" aria-hidden="true"></span></button><button>Assign</button>`;
    d.querySelector(".n").textContent = s.name;
    const [pl, as] = d.querySelectorAll("button");
    pl.onclick = () => auditionSlot(s.slot, pl);
    as.onclick = wrap(async () => {
      const r2 = await api("POST", "/api/edits/preview", { ops: [{ type: "assign_sample", group: g, pad, slot: s.slot }], label: `assign #${s.slot} to ${g}${pad + 1}` });
      setSnap(r2); $("smp").close(); status(`Assigned "${s.name}" — sending to the EP-40`);
    });
    L.appendChild(d);
  }
  clearTimeout(pickPoll); if (pr.running && $("smp").open) pickPoll = setTimeout(wrap(loadSamples), 1500);
}
$("smp-q").oninput = wrap(loadSamples);
$("smp-none").onclick = wrap(async () => { const cur = grp().pads.find(x => x.id === pad); if (cur && cur.empty) { $("smp").close(); return; } await doClear("smp_pad"); $("smp").close(); });
$("smp-close").onclick = () => $("smp").close();
$("smp-refresh").onclick = wrap(async () => { startBackground(true); setTimeout(loadSamples, 900); });

// --- shortcuts (ignored while typing) ---
document.addEventListener("keydown", e => {
  if (/INPUT|SELECT|TEXTAREA/.test(e.target.tagName) || $("smp").open) return;
  const mod = e.ctrlKey || e.metaKey;
  if (e.code === "Space") { e.preventDefault(); $("pvbtn").click(); }
  else if (e.key === "Delete" || e.key === "Backspace") del();
  else if (mod && e.key.toLowerCase() === "z") { e.preventDefault(); (e.shiftKey ? $("redo") : $("undo")).click(); }
  else if (mod && e.key.toLowerCase() === "y") { $("redo").click(); }
  else if (mod && e.key.toLowerCase() === "c") copy();
  else if (mod && e.key.toLowerCase() === "v") paste();
});

(async () => {
  await refreshState();
  if (autoOn()) autoConnectLoop();
  else { await api("POST", "/api/demo/load"); await refreshState(); status("Demo project loaded - press PLAY (or Space) to listen, click cells to edit. Connect an EP-40 to work on your own project."); }
})();


// ---- getting-started chips ----
function renderSteps() {
  if (!DEV) return;
  const on = DEV.state !== "disconnected", st = [
    [on, "1 Connect", on ? "EP-40 connected." : "Plug in the EP-40 with USB-C ({usb}) and press Connect.", () => $("connect").click()],
    [LIBN > 0, LIBN ? `2 Sample library (${LIBN})` : "2 Load sample library", "Read the names of the samples on the EP-40 once, so you can pick them by name and let an AI choose sounds.", () => { $("smp").showModal(); wrap(loadSamples)(); startBackground(true); }],
    [!!DEV.writes_enabled, DEV.writes_enabled ? "3 Writing enabled" : "3 Enable writing", "Allow Sync to write to the EP-40 (a backup is kept in the browser before each write).", () => $("wtest").click()],
  ];
  if (!on && S && S.project.source && S.project.source.kind === "demo") { st.length = 0; st.push([true, "Demo project · built-in sounds", "A small dub project with synthesized sounds so you can try everything. Nothing here touches a device.", () => {}], [false, "Connect your EP-40", "Plug in the EP-40 with USB-C ({usb}) and press Connect: your project and sample library replace the demo.", () => $("connect").click()]); }
  if (!on && S && S.project.source && S.project.source.kind !== "demo") st.push([false, "Try the demo", "Load a small demo project with built-in sounds - no EP-40 needed.", async () => { await api("POST", "/api/demo/load"); await refreshState(); }]);
  const el = $("steps");
  el.classList.toggle("demo-steps", !on && S?.project.source?.kind === "demo");
  if (on && LIBN > 0 && DEV.writes_enabled) { el.innerHTML = ""; el.dataset.sig = ""; return; }
  const sig = JSON.stringify(st.map(x => x.slice(0, 3)));
  if (el.dataset.sig === sig) return; el.dataset.sig = sig; el.innerHTML = "";
  for (const [ok, label, tip, fn] of st) { const c = document.createElement("span"); c.className = "chip " + (ok === true ? "done" : ok === false ? "todo" : ""); c.textContent = (ok === true ? "✓ " : "") + label; c.dataset.tip = tip; c.onclick = wrap(fn); el.appendChild(c); }
}

// ---- Ask an AI (copy a prompt out, paste the answer in) ----
let aiScope = () => ({ kind: "group", group: g, pattern: 1, pad, selected: [] });
const AI_STYLES = ["Skanking guitar", "Deep dub bass", "One drop drums", "Steppers drums", "Add a fill at the end"];
function segFor(selId, host) {
  const sel = $(selId), box = $(host); box.innerHTML = "";
  [...sel.options].forEach(o => { const b = document.createElement("button"); b.type = "button"; b.textContent = o.value; b.onclick = () => { sel.value = o.value; paint(); }; box.appendChild(b); });
  const paint = () => [...box.children].forEach(b => b.classList.toggle("on", b.textContent === sel.value)); paint(); return paint;
}
const paintCount = segFor("ai-count", "seg-count"), paintBars = segFor("ai-bars", "seg-bars");
{ const box = $("seg-snd"); box.innerHTML = "";
  [["lib", "AI picks from library"], ["pads", "Keep pad sounds"]].forEach(([v, t]) => { const b = document.createElement("button"); b.type = "button"; b.dataset.v = v; b.textContent = t; b.onclick = () => { $("ai-lib").checked = v === "lib"; paintSnd(); }; box.appendChild(b); }); }
function paintSnd() {
  const on = $("ai-lib").checked; [...$("seg-snd").children].forEach(b => b.classList.toggle("on", (b.dataset.v === "lib") === on));
  $("ai-filterrow").hidden = !on;
  $("ai-sndhelp").textContent = on ? "The AI reads the sample names on your EP-40 and picks sounds for your idea - guitars, bass, drums… It chooses by name, it cannot hear them." : "The AI only plays the sounds already on the pads of this group.";
  libCount();
}
async function libCount() {
  const el = $("ai-libinfo"); if (!LIBN) { el.textContent = "Library not loaded yet - connect the EP-40."; return; }
  const f = $("ai-filter").value.trim(); if (!f) { el.textContent = `No filter: the AI sees all short sounds (up to 4 s) of your ${LIBN}. Type e.g. "guitar" to show it only those.`; return; }
  const r = await api("POST", "/api/agent/prompt", { idea: "", bars: 1, count: 1, group: g, useLibrary: true, filter: f });
  const m = /Sample library \((\d+) samples/.exec(r.prompt); const n = m ? +m[1] : 0;
  el.textContent = n ? `${n} matching sound${n > 1 ? "s" : ""} will be shown to the AI.` : "Nothing in your library matches - try other words, or clear the field.";
}
$("ai-filter").oninput = () => { clearTimeout(libCount.t); libCount.t = setTimeout(libCount, 250); };
$("ai-chips").innerHTML = ""; AI_STYLES.forEach(t => { const b = document.createElement("button"); b.type = "button"; b.textContent = "+ " + t; b.onclick = () => { const v = $("ai-idea").value.trim(); $("ai-idea").value = v ? (/[.,]$/.test(v) ? v + " " : v + ", ") + t.toLowerCase() : t; $("ai-idea").focus(); }; $("ai-chips").appendChild(b); });
function openAI(k) {
  if (k !== g) { g = k; pid = 1; pad = 0; sel.clear(); clearProposal(); render(); }
  $("ai-target").textContent = `Group ${g}`; $("ai-msg").textContent = ""; $("ai-msg").className = ""; $("ai-copied").textContent = ""; $("ai-copyerr").hidden = true;
  $("ai-bars").value = String(pat().bars); paintBars(); paintCount();
  if (!LIBN) $("ai-lib").checked = false; paintSnd();
  $("ai-preview").disabled = !$("ai-reply").value.trim();
  $("ai-reply").value = ""; $("ai-preview").disabled = true;
  $("ai").showModal();
}
$("ai-reply").oninput = () => { $("ai-preview").disabled = !$("ai-reply").value.trim(); };
$("ai-close").onclick = () => $("ai").close();
async function makePrompt() { const r = await api("POST", "/api/agent/prompt", { idea: $("ai-idea").value, bars: +$("ai-bars").value, count: +$("ai-count").value, group: g, useLibrary: $("ai-lib").checked, filter: $("ai-filter").value }); $("ai-prompt").value = r.prompt; return r; }
$("ai-copy").onclick = wrap(async () => {
  const r = await makePrompt(); $("ai-msg").textContent = ""; $("ai-msg").className = "";
  try { await navigator.clipboard.writeText(r.prompt); $("ai-copied").textContent = "✓ Copied - now paste it into your AI chat"; }
  catch { $("ai-copied").textContent = ""; $("ai-msg").className = "err"; $("ai-msg").textContent = "Your browser did not allow copying. Open 'Show what will be copied', select the text and copy it by hand."; $("ai-prompt").closest("details").open = true; $("ai-prompt").select(); }
  if ($("ai-lib").checked && !r.library) { $("ai-msg").className = "err"; $("ai-msg").textContent += (($("ai-msg").textContent ? "\n" : "") + "The sample library is not loaded yet, so the AI cannot pick sounds. Connect the EP-40 first (it loads by itself) or choose \"Use the pads as they are\"."); }
});
async function applyReply() {
  $("ai-copyerr").hidden = true;
  try {
    const plan = await api("POST", "/api/agent/import", { text: $("ai-reply").value, scope: aiScope() });
    setSnap(await api("POST", "/api/edits/preview", { ops: plan.ops, scope: plan.scope, label: "AI: " + plan.summary }));
    clearProposal(); if (plan.wrote_patterns) pid = plan.wrote_patterns[0];
    $("ai").close(); $("ai-reply").value = ""; $("ai-preview").disabled = true; render();
    status("Applied: " + plan.summary + ". Press PLAY to listen · Ctrl+Z to undo · Sync to EP-40 when you like it.");
  } catch (e) { $("ai-msg").className = "err"; $("ai-msg").textContent = "That answer could not be used:\n" + e.message.replace(/^Problems in the AI answer:\n/, ""); $("ai-copyerr").hidden = false; }
}
$("ai-preview").onclick = applyReply;
$("ai-reply").addEventListener("paste", () => setTimeout(() => { if ($("ai-reply").value.trim()) applyReply(); }, 0));
$("ai-copyerr").onclick = async () => { await navigator.clipboard.writeText("Your answer could not be imported. Please fix it and send the complete corrected JSON again.\n\n" + $("ai-msg").textContent).catch(() => {}); $("ai-copyerr").textContent = "✓ Copied"; setTimeout(() => $("ai-copyerr").textContent = "Copy this error for the AI", 1500); };

// ---- Device guide ----
const HOW = [
  ["flow", "usb", "<b>How it works</b>: build and listen to patterns here (nothing touches the EP-40). When you like it, press <b>Sync to EP-40</b>. Then press {play} on the device to hear it there."],
  ["", "usb", "<b>Connect</b>: USB-C cable into the {usb} port on the top edge. Close other programs that use the EP-40 MIDI ports. PatternBwoy connects by itself."],
  ["", "play", "<b>Listen on the device</b> after Sync: press {play}. (Starting playback from the computer is not part of PatternBwoy.)"],
  ["", "rec", "<b>Record</b> notes live on the device: {rec}. Recorded notes appear here after Reload."],
  ["", "grpA,grpB,grpC,grpD", "<b>Groups</b>: {grpA} A · {grpB} B · {grpC} C · {grpD} D. Each group has 12 pads and its own patterns; click a group on the left to edit it."],
  ["", "n7,n8,n9,n4,n5,n6,n1,n2,n3,dot,n0,enter", "<b>Pad keys</b> in this app's names: {n7}=p01 {n8}=p02 {n9}=p03 · {n4}=p04 {n5}=p05 {n6}=p06 · {n1}=p07 {n2}=p08 {n3}=p09 · {dot}=p10 {n0}=p11 {enter}=p12. So the kick on {dot} is p10."],
  ["", "sound,main,tempo", "<b>Mode buttons</b>: {sound} sound edit · {main} main/commit · {tempo} tempo/loop. {keys} chromatic keys · {fader} fader · {sample} sample/chop · {timing} timing correct · {fx} FX/output · {erase} erase/system."],
  ["", "bpm", "<b>Tempo</b>: the {bpm} knob on the device; here use the BPM box (sent with Sync)."],
];
function openHelp(topic) { $("help").showModal(); const t = topic && [...document.querySelectorAll("#howto .how")].find(x => x.dataset.topic === topic); if (t) t.scrollIntoView({ block: "start" }); }
(function buildHelp() {
  const box = $("howto");
  for (const [topic, hl, html] of HOW) {
    const d = document.createElement("div"); d.className = "how"; d.dataset.topic = topic; d.innerHTML = fmt(html, 26);
    d.onmouseenter = () => highlight(hl.split(",")); d.onmouseleave = () => highlight([]);
    box.appendChild(d);
  }
})();
function highlight(names) {
  const el = $("hl"), rs = names.map(n => REGIONS[n]).filter(Boolean);
  if (!rs.length) { el.style.display = "none"; return; }
  const x0 = Math.min(...rs.map(r => r[0])), y0 = Math.min(...rs.map(r => r[1])), x1 = Math.max(...rs.map(r => r[0] + r[2])), y1 = Math.max(...rs.map(r => r[1] + r[3]));
  Object.assign(el.style, { display: "block", left: x0 / 1323 * 100 + "%", top: y0 / 1824 * 100 + "%", width: (x1 - x0) / 1323 * 100 + "%", height: (y1 - y0) / 1824 * 100 + "%" });
}
$("helpbtn").onclick = () => openHelp();
$("help-close").onclick = () => $("help").close();


// ---- hover hints on/off (default off) ----
const syncTipsBtn = () => { $("tipsbtn").textContent = "Hints: " + (tipsEnabled() ? "on" : "off"); $("tipsbtn").classList.toggle("on", tipsEnabled()); };
$("tipsbtn").onclick = () => { setTips(!tipsEnabled()); syncTipsBtn(); };
syncTipsBtn();

// ---- clear notes ----
const cntEv = ps => ps.reduce((n, p) => n + (p.opaque ? 0 : p.events.length), 0);
function popMenu(x, y, items) {
  document.querySelectorAll(".popmenu").forEach(m => m.remove());
  const m = document.createElement("div"); m.className = "popmenu";
  for (const it of items) {
    if (it === "-") { m.appendChild(document.createElement("hr")); continue; }
    const b = document.createElement("button"); b.textContent = it.label; b.disabled = !!it.off; if (it.bad) b.className = "bad";
    b.onclick = () => { m.remove(); if (it.ask && !confirm(it.ask)) return; wrap(it.run)(); }; m.appendChild(b);
  }
  document.body.appendChild(m); const r = m.getBoundingClientRect();
  m.style.left = Math.max(4, Math.min(x, innerWidth - r.width - 4)) + "px"; m.style.top = Math.max(4, Math.min(y, innerHeight - r.height - 4)) + "px";
  setTimeout(() => document.addEventListener("mousedown", function h(e) { if (!m.contains(e.target)) { m.remove(); document.removeEventListener("mousedown", h); } }), 0);
}
const withGroup = (k, fn) => () => { g = k; return fn(); };
function groupMenu(k, anchor) {
  const gr = S.project.groups[k], notes = cntEv(gr.patterns), smps = gr.pads.filter(x => !x.empty).length, all = Object.values(S.project.groups).reduce((n, q) => n + cntEv(q.patterns), 0);
  const r = anchor.getBoundingClientRect();
  popMenu(r.left, r.bottom + 2, [
    { label: `Clear all notes of group ${k}  (${notes})`, off: !notes, run: withGroup(k, () => doClear("group")), ask: `Clear all notes in group ${k}?` },
    { label: `Remove all samples of group ${k}  (${smps})`, off: !smps, run: withGroup(k, () => doClear("smp_group")), ask: `Remove all samples from group ${k}? Their notes are removed too.` },
    "-",
    { label: `Clear the whole project - all groups  (${all} notes)`, off: !all, bad: true, run: () => doClear("project"), ask: "Clear ALL notes in ALL groups of this project?" },
  ]);
}
function padMenu(x, y, pd) {
  pad = pd.id; render();
  const n1 = pat().events.filter(e => e.pad === pd.id).length, nAll = grp().patterns.reduce((n, p) => n + (p.opaque ? 0 : p.events.filter(e => e.pad === pd.id).length), 0);
  popMenu(x, y, [
    { label: `Clear this pad's notes in this pattern  (${n1})`, off: !n1, run: () => doClear("pad") },
    { label: `Clear this pad's notes in all patterns of group ${g}  (${nAll})`, off: !nAll, run: () => doClear("padall") },
    { label: `Set notes to the sample's original pitch (note ${baseNote(pd)})  - this pattern`, off: !n1 || baseNote(pd) === undefined, run: () => doClear("padroot") },
    "-",
    { label: "Remove the sample from this pad", off: pd.empty, bad: true, run: () => doClear("smp_pad") },
  ]);
}
async function doClear(kind) {
  if (kind === "smp_pad" || kind === "smp_group") {
    const ids = kind === "smp_pad" ? [pad] : grp().pads.filter(x => !x.empty).map(x => x.id);
    const ops = ids.filter(id => !grp().pads.find(x => x.id === id).empty).map(id => ({ type: "clear_pad", group: g, pad: id }));
    if (!ops.length) throw new Error("No samples to remove.");
    setSnap(await api("POST", "/api/edits/preview", { ops, scope: { kind: "group", group: g }, label: "remove samples" })); clearProposal(); render();
    status(`Removed ${ops.length} sample${ops.length === 1 ? "" : "s"} from group ${g}. Undo brings ${ops.length === 1 ? "it" : "them"} back.`); return;
  }
  const ops = []; let scope;
  const add = (gk, p, evs) => { if (!p.opaque && p.events.length !== evs.length) ops.push({ type: "replace_events", group: gk, pattern: p.id, events: evs }); };
  if (kind === "pad") add(g, pat(), pat().events.filter(e => e.pad !== pad));
  else if (kind === "padroot") { const b = baseNote(grp().pads.find(x => x.id === pad)), p = pat(), evs = p.events.map(e => e.pad === pad ? { ...e, note: b } : e); if (evs.some((e, i) => e.note !== p.events[i].note)) ops.push({ type: "replace_events", group: g, pattern: p.id, events: evs }); sel.clear(); }
  else if (kind === "pattern") add(g, pat(), []);
  else if (kind === "padall") grp().patterns.forEach(p => add(g, p, p.events.filter(e => e.pad !== pad)));
  else if (kind === "group") grp().patterns.forEach(p => add(g, p, []));
  else Object.entries(S.project.groups).forEach(([gk, gr]) => gr.patterns.forEach(p => add(gk, p, [])));
  if (!ops.length) throw new Error("Nothing to clear.");
  scope = kind === "project" ? { kind: "project" } : { kind: "group", group: g };
  setSnap(await api("POST", "/api/edits/preview", { ops, scope, label: "clear " + kind })); clearProposal();
  status(`Cleared (${ops.length} pattern${ops.length === 1 ? "" : "s"}). Undo brings it back.`);
}
// ---- in-app preview (browser audio; the EP-40 is not involved) ----
const PV = new Preview(async slot => { const r = await api("GET", `/api/samples/${slot}/raw`); return r; });
PV.pitchOn = localStorage.getItem("pbwoy.pitch") !== "0";
const padSlotG = (gk, id) => {   // slot a pad will have: AI proposal first, then what is on the pad
  const op = proposal && proposal.ops.find(o => o.type === "assign_sample" && o.group === gk && o.pad === id);
  if (op) return op.slot; const pd = S.project.groups[gk].pads.find(x => x.id === id); return pd && !pd.empty ? pd.sound_id : 0;
};
const padSlot = id => padSlotG(g, id);
// how the EP-40 plays this pad: its own volume/release/play mode (the preview follows the device, not the sample defaults)
function padPlayInfo(pd, slot) {
  const pl = (pd && pd.play) || {}, m = pd && pd.mode;
  return { slot, amp: pl.amp, release: pl.release, root: pl.root ?? 60, gate: m === "key" || m === "legato", loop: m === "loop", pitched: m === "key" || m === "legato" };
}
const pvMode = () => $("pvmode").value;
function pvLayers() {
  const keys = pvMode() === "all" ? Object.keys(S.project.groups) : [g];
  return keys.map(gk => {
    const gr = S.project.groups[gk], p = gk === g ? pat() : (gr.patterns.find(x => x.id === (selPid[gk] || 1)) || gr.patterns[0]);
    return { events: gk === g ? curEvents() : p.events, loop: p.bars * BAR,
      padInfo: id => { const slot = padSlotG(gk, id); if (!slot) return null; const pd = gr.pads.find(x => x.id === id); return padPlayInfo(pd, slot); } };
  });
}
const curEvents = () => { const pe = proposal ? proposalEvents() : null; return pe || pat().events; };
async function loadSlots(slots) {
  const need = [...new Set(slots)].filter(s => s && !PV.has(s)); let i = 0, fail = null;
  for (const s of need) {
    status(`Reading sample ${++i}/${need.length} from the EP-40 (first time only)…`);
    try { await PV.load(s); } catch (e) { fail = e.message; }
  }
  status(fail ? "Some samples could not be loaded: " + fail : "", !!fail);
}
const baseNote = pd => (pd && (pd.mode === "key" || pd.mode === "legato") && pd.play && Number.isFinite(pd.play.root)) ? pd.play.root : 60;   // note at which the pad plays its sample unchanged
const padInfoOf = id => padPlayInfo(grp().pads.find(x => x.id === id), padSlot(id));
async function auditionPad(id, btn) { const slot = padSlot(id); if (slot) return auditionSlot(slot, btn); }
async function auditionSlot(slot, btn) {
  PV.init(); btn && btn.classList.add("busy");
  try { if (!PV.has(slot)) await loadSlots([slot]); PV.play(slot, 110); } catch (e) { status(e.message, true); } finally { btn && btn.classList.remove("busy"); }
}
function stopPreview() { PV.stop(); $("pvbtn").classList.remove("on"); setPvLabel(false); }
async function togglePreview() {
  if (PV.on) { stopPreview(); return; }
  PV.init(); setPvLabel(true); $("pvbtn").classList.add("on");
  const used = [...new Set(pvLayers().flatMap(L => [...new Set(L.events.map(e => e.pad))].map(id => (L.padInfo(id) || {}).slot).filter(Boolean)))];
  await loadSlots(used);
  if (!$("pvbtn").classList.contains("on")) return;   // cancelled while loading
  const missing = {};
  PV.start({
    layers: pvLayers, events: curEvents, tempo: () => S.project.tempo, loop: () => pat().bars * BAR,
    onMissing: slot => { if (!missing[slot]) { missing[slot] = 1; PV.load(slot).catch(() => {}); } },
  });
}
$("pvbtn").onclick = wrap(togglePreview);
document.addEventListener("keydown", e => { if (/INPUT|SELECT|TEXTAREA/.test(e.target.tagName) || document.querySelector("dialog[open]")) return; if (e.key.toLowerCase() === "p" && !e.ctrlKey && !e.metaKey) { e.preventDefault(); $("pvbtn").click(); } });


// ---- manual sync ----
$("syncbtn").onclick = wrap(async () => {
  if (!DEV.writes_enabled) { $("wtest").click(); if (!(await api("GET", "/api/state")).device.writes_enabled) return; }
  stopPreview();
  await api("POST", "/api/sync/now"); status("Sending to the EP-40…");
});
$("autosync").onchange = wrap(async () => { await api("POST", "/api/autosync", { on: $("autosync").checked }); status($("autosync").checked ? "Auto-sync on: edits are sent about a second after you stop editing." : "Auto-sync off: press Sync to EP-40 to send edits."); });
window.addEventListener("beforeunload", e => { if (S && S.dirty && S.project.source && S.project.source.kind === "device") { e.preventDefault(); e.returnValue = ""; } });


// ---- mirror: the computer shows what the EP-40 has (library + audio of every sample) ----
const bgOn = () => localStorage.getItem("pbwoy.bg") !== "0";
const sleep = ms => new Promise(r => setTimeout(r, ms));
let bgRun = false;
function setBg(t) { const el = $("bg"); el.hidden = !t; el.textContent = t || ""; }
async function startBackground(force) {
  if (bgRun || (!force && !bgOn())) return; bgRun = true;
  const live = () => DEV && ["connected", "read-only"].includes(DEV.state);
  try {
    setBg("Checking samples on the EP-40…");
    await api("POST", "/api/samples/refresh");
    let r;
    for (;;) { await sleep(800); r = await api("GET", "/api/samples"); LIBN = r.count; setBg(r.progress.running ? `Reading new samples ${r.progress.done}/${r.progress.total}` : "Checking samples…"); if (!r.progress.running) break; }
    if (r.progress.error) { status("Library: " + r.progress.error, true); return; }
    await dropSlots([...(r.progress.changed || []), ...(r.progress.removed || [])]);   // changed/removed on the device: forget the old audio
    const slots = (await api("GET", "/api/samples?all=1")).items.map(s => s.slot), have = new Set(await cachedSlots()), todo = slots.filter(s => !have.has(s));
    let n = slots.length - todo.length;
    for (const s of todo) {
      if (!live()) break;
      try { await PV.store(s); } catch (e) { if (/not connected|firmware|debug|recovery/i.test(e.message)) break; }
      setBg(`Saving samples ${++n}/${slots.length}`);
    }
    await refreshState();
  } catch (e) { status(e.message, true); }
  finally { bgRun = false; setBg(""); if (!$("smp").open) return; loadSamples(); }
}
$("autobg").checked = bgOn();
$("autobg").onchange = () => { localStorage.setItem("pbwoy.bg", $("autobg").checked ? "1" : "0"); if ($("autobg").checked && DEV && DEV.state !== "disconnected") startBackground(); };

// ---- play button label + scope ----
function setPvLabel(on) {
  const tri = '<svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true"><path d="M3 1.5v13l11-6.5z" fill="currentColor"/></svg>', sq = '<svg width="14" height="14" viewBox="0 0 16 16" aria-hidden="true"><rect x="2" y="2" width="12" height="12" fill="currentColor"/></svg>';
  $("pvbtn").innerHTML = on ? sq + " STOP" : tri + " PLAY";
}
setPvLabel(false);
$("pvmode").value = localStorage.getItem("pbwoy.pvmode") || "group";
$("pvmode").onchange = () => { localStorage.setItem("pbwoy.pvmode", $("pvmode").value); if (PV.on) { stopPreview(); togglePreview().catch(e => status(e.message, true)); } };

// ---- EP-40 menu ----
const editBtn = $("editbtn");
const setEditMenu = open => {
  editBtn.setAttribute("aria-expanded", String(open));
  $("topbar").classList.toggle("edit-open", open);
};
const setDeviceMenu = open => {
  $("devmenu").hidden = !open;
  $("devbtn").setAttribute("aria-expanded", String(open));
};
editBtn.onclick = () => {
  setDeviceMenu(false);
  setEditMenu(editBtn.getAttribute("aria-expanded") !== "true");
};
$("devbtn").onclick = e => {
  e.stopPropagation();
  setEditMenu(false);
  setDeviceMenu($("devmenu").hidden);
};
$("dev").onclick = () => $("devbtn").click();
document.addEventListener("click", e => {
  if (!e.target.closest("#devwrap2")) setDeviceMenu(false);
  if (!e.target.closest("#topbar")) setEditMenu(false);
});
document.addEventListener("keydown", e => {
  if (e.key !== "Escape" || document.querySelector("dialog[open]")) return;
  if (!$("devmenu").hidden) { setDeviceMenu(false); $("devbtn").focus(); }
  else if (editBtn.getAttribute("aria-expanded") === "true") { setEditMenu(false); editBtn.focus(); }
});
$("devmenu").addEventListener("click", e => { if (e.target.closest("button") && !["tipsbtn"].includes(e.target.id)) setDeviceMenu(false); });
$("libbtn").onclick = wrap(async () => { $("smp").showModal(); await loadSamples(); });

// ---- automatic connection (one tab at a time; passive listen first - see backend.connectAndLoad) ----
const autoOn = () => localStorage.getItem("pbwoy.autoconnect") === "1";   // off for first-time visitors (no permission prompt on load); turned on after the first successful connection
let connecting = false, autoBlock = "";
async function tryConnect(manual) {
  if (connecting) return; connecting = true;
  try { status("Connecting to the EP-40…"); await connectAndLoad(); autoBlock = ""; if (localStorage.getItem("pbwoy.autoconnect") === null) { localStorage.setItem("pbwoy.autoconnect", "1"); $("autoconnect").checked = true; } status(""); await refreshState(); startBackground(); }
  catch (e) { if (e.fatal || manual) autoBlock = e.fatal ? e.message : ""; status(e.message, true); await refreshState().catch(() => {}); }
  finally { connecting = false; }
}
function autoConnectLoop() {
  tryConnect(false);
  setInterval(() => { if (autoOn() && !autoBlock && !connecting && DEV && DEV.state === "disconnected") tryConnect(false); }, 4000);
}
// ---- follow the device: changes you make on the EP-40 appear here (only while there are no unsent edits) ----
const followOn = () => localStorage.getItem("pbwoy.follow") !== "0";
$("autorefresh").checked = followOn(); $("autorefresh").onchange = () => localStorage.setItem("pbwoy.follow", $("autorefresh").checked ? "1" : "0");
let following = false;
async function followDevice() {
  if (following || !followOn() || document.hidden || !DEV || !["connected", "read-only"].includes(DEV.state) || connecting) return;
  following = true;
  try { const r = await api("POST", "/api/device/refresh"); if (r.changed) { sel.clear(); await refreshState(); status("Updated from the EP-40: you changed this project on the device."); } }
  catch {} finally { following = false; }
}
setInterval(followDevice, 12000);
window.addEventListener("focus", () => setTimeout(followDevice, 400));
document.addEventListener("visibilitychange", () => { if (!document.hidden) setTimeout(followDevice, 400); });
$("autoconnect").checked = autoOn();
$("autoconnect").onchange = () => { localStorage.setItem("pbwoy.autoconnect", $("autoconnect").checked ? "1" : "0"); if ($("autoconnect").checked && DEV && DEV.state === "disconnected") { autoBlock = ""; tryConnect(false); } };

$("dlbk").checked = localStorage.getItem("pbwoy.dlbackup") === "true";
$("dlbk").onchange = wrap(async () => { await api("POST", "/api/backup/option", { on: $("dlbk").checked }); });
$("bkbtn").onclick = wrap(async () => { const r = await api("POST", "/api/backup/download"); status("Saved " + r.name); });
