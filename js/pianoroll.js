// Optional piano-roll view for ONE pad (track): time runs left->right, pitch (MIDI note) bottom->top, velocity lane below.
// It edits the same event list as the step grid (events of the pad: {pad,tick,dur,vel,note}); the app owns the data and the undo history.
const KEYW = 64, ROWH = 16, VELH = 86;
const NN = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"];
const BLACK = new Set([1, 3, 6, 8, 10]);
export const noteName = n => NN[((n % 12) + 12) % 12] + (Math.floor(n / 12) - 1);

export function createPianoRoll(o) {
  // o: el, BAR, getPat(), getPad(id)->{label,empty}, snapDefault(), send(events), sel(Set), key(e), audition(pad,vel,semis), status(msg,err), pickSample(id), onSelect(), onClose()
  const el = o.el;
  el.innerHTML = `
    <div class="prbar">
      <button class="prback" data-tip="Back to the step grid (Esc)">← Grid</button>
      <span class="prname"></span>
      <span class="prtools">
        <button data-tool="select" data-tip="Select tool (V): drag on empty space to select several notes, drag notes to move them, drag the right edge to change length. Ctrl+drag = copy. Double-click empty space adds a note.">Select</button>
        <button data-tool="draw" data-tip="Draw tool (B): click on empty space to add a note, drag it to place it.">Draw</button>
        <button data-tool="erase" data-tip="Erase tool (E): click a note, or drag across several notes, to delete them.">Erase</button>
        <button data-tool="cut" data-tip="Cut tool (C): click on a note to split it in two at that point.">Cut</button>
        <button class="prpan" aria-pressed="false">Scroll</button>
      </span>
      <button class="prsettings" aria-expanded="false" aria-controls="pr-options">Options</button>
      <div id="pr-options" class="pr-options">
      <button class="prsmp" data-tip="Choose another sample for this pad">Sample…</button>
      <span class="grow"></span>
      <label class="prpitch" data-tip="Play notes at their pitch in the preview (note 60 = C4 = original sample pitch). Off = every note at the original pitch."><input type="checkbox" class="prpon"> Hear pitch</label>
      <label>Snap <select class="prsnap"><option value="96">1/4</option><option value="48">1/8</option><option value="24" selected>1/16</option><option value="12">1/32</option><option value="1">free</option></select></label>
      <span class="prz"><button class="prZm" data-tip="Zoom out (Ctrl + mouse wheel)">−</button><button class="prZp" data-tip="Zoom in">+</button></span>
      </div>
    </div>
    <div class="prscroll"><div class="prinner">
      <canvas class="prkeys"></canvas><canvas class="prroll"></canvas>
      <div class="prvlab">Velocity</div><canvas class="prvel"></canvas>
      <div class="prph"></div>
    </div></div>
    <div class="prhint"></div>`;
  const $q = s => el.querySelector(s);
  const scroll = $q(".prscroll"), inner = $q(".prinner"), keysC = $q(".prkeys"), rollC = $q(".prroll"), velC = $q(".prvel"), ph = $q(".prph"), snapSel = $q(".prsnap");
  const HINTS = {
    select: "<b>Select</b>: drag on empty space = select several · click a note = select it · drag = move (up/down = pitch) · right edge = length · <b>Ctrl+drag</b> = copy · <b>Ctrl+C / Ctrl+V</b> copy/paste at the mouse · Ctrl+A all · double-click empty space = add a note",
    draw: "<b>Draw</b>: click empty space = add a note (drag to place it) · drag a note = move · right edge = length · right-click = delete · Shift+drag = select several",
    erase: "<b>Erase</b>: click a note, or drag across several, to delete them",
    cut: "<b>Cut</b>: click on a note to split it in two at that point (snaps to the grid)",
  };
  let tool = "draw", padId = null, zoom = 1, lo = 36, hi = 84, work = null, st = null, lastDur = null, ppt = 1, W = 0, H = 0, centered = false, lastAud = -1, cursor = null;
  const dpr = (w, h) => Math.min(window.devicePixelRatio || 1, 4096 / Math.max(w, h));
  const snap = () => Math.max(1, +snapSel.value || 24);
  const maxTick = () => o.getPat().bars * o.BAR;
  const evs = () => work || o.getPat().events;
  const mine = () => evs().filter(e => e.pad === padId);
  const nt = e => e.note ?? 60;
  const baseN = () => { const pd = o.getPad(padId) || {}; return o.baseNote ? o.baseNote(pd) : 60; };
  const css = n => getComputedStyle(document.documentElement).getPropertyValue(n).trim() || undefined;

  function layout() {
    const mine0 = o.getPat().events.filter(e => e.pad === padId), ns = mine0.map(nt);
    lo = Math.max(0, Math.min(48, ns.length ? Math.min(...ns) - 2 : 48)); hi = Math.min(127, Math.max(84, ns.length ? Math.max(...ns) + 2 : 84));
    const bars = o.getPat().bars, base = Math.max(0.1, (scroll.clientWidth - KEYW - 14) / (bars * o.BAR));
    ppt = base * zoom; W = Math.round(bars * o.BAR * ppt); H = (hi - lo + 1) * ROWH;
    inner.style.gridTemplateColumns = `${KEYW}px ${W}px`; inner.style.gridTemplateRows = `${H}px ${VELH}px`;
    const size = (c, w, h) => { const d = dpr(w, h); c.width = Math.round(w * d); c.height = Math.round(h * d); c.style.width = w + "px"; c.style.height = h + "px"; const x = c.getContext("2d"); x.setTransform(d, 0, 0, d, 0, 0); return x; };
    return { kx: size(keysC, KEYW, H), rx: size(rollC, W, H), vx: size(velC, W, VELH) };
  }

  let pointer = null;
  const pan = $q(".prpan");
  const settings = $q(".prsettings");
  const showSettings = open => {
    settings.setAttribute("aria-expanded", String(open));
    el.classList.toggle("pr-options-open", open);
  };
  settings.onclick = () => showSettings(settings.getAttribute("aria-expanded") !== "true");
  const setPan = enabled => {
    pan.setAttribute("aria-pressed", String(enabled));
    scroll.classList.toggle("pan", enabled);
  };
  pan.onclick = () => setPan(pan.getAttribute("aria-pressed") !== "true");
  function setTool(t) {
    setPan(false);
    tool = t; el.querySelectorAll(".prtools button[data-tool]").forEach(b => b.classList.toggle("on", b.dataset.tool === t));
    rollC.style.cursor = { select: "default", draw: "crosshair", erase: "cell", cut: "col-resize" }[t]; $q(".prhint").innerHTML = HINTS[t] + " · click a key on the left to hear it · velocity: drag a bar in the bottom lane";
  }
  function draw() {
    if (padId === null) return;
    const pd = o.getPad(padId) || {}; $q(".prname").textContent = pd.label || ("pad " + (padId + 1));
    const { kx, rx, vx } = layout(), accent = css("--accent") || "#e8692c", dark = css("--dark") || "#1d3a2d", beige = css("--beige") || "#ece3d3";
    const sp = snap(), mt = maxTick(), selk = o.sel;
    // keys
    for (let n = hi; n >= lo; n--) {
      const y = (hi - n) * ROWH, blk = BLACK.has(n % 12);
      kx.fillStyle = n === baseN() ? "#f3d4bd" : blk ? "#27443a" : "#f4efe2"; kx.fillRect(0, y, KEYW, ROWH);
      kx.fillStyle = "#b8ae98"; kx.fillRect(0, y + ROWH - 1, KEYW, 1);
      if (n % 12 === 0 || n === baseN() || !blk && ROWH >= 14) { kx.fillStyle = blk ? "#e6dfd0" : n === baseN() ? accent : "#7a735f"; kx.font = (n % 12 === 0 || n === baseN() ? "700 " : "") + "10px system-ui"; kx.textBaseline = "middle"; kx.fillText(noteName(n) + (n === baseN() ? " orig." : ""), 6, y + ROWH / 2); }
    }
    // roll background
    for (let n = hi; n >= lo; n--) { const y = (hi - n) * ROWH; rx.fillStyle = n === baseN() ? "#efdccb" : BLACK.has(n % 12) ? "#dcd3c0" : "#e8e1d2"; rx.fillRect(0, y, W, ROWH); rx.fillStyle = "#cdc3ad"; rx.fillRect(0, y + ROWH - 1, W, 1); }
    for (let t = 0; t <= mt; t += sp) { const x = Math.round(t * ppt) + .5; const bar = t % o.BAR === 0, beat = t % 96 === 0; if (!bar && !beat && sp * ppt < 7) continue; rx.fillStyle = bar ? dark : beat ? "#8c8470" : "#cbc2ac"; rx.fillRect(x - .5, 0, bar ? 2 : 1, H); }
    // velocity lane background
    vx.fillStyle = "#e8e1d2"; vx.fillRect(0, 0, W, VELH);
    for (let t = 0; t <= mt; t += 96) { const x = Math.round(t * ppt) + .5; vx.fillStyle = t % o.BAR === 0 ? dark : "#bdb39d"; vx.fillRect(x - .5, 0, t % o.BAR === 0 ? 2 : 1, VELH); }
    vx.fillStyle = "#cbc2ac"; [0.25, 0.5, 0.75].forEach(f => vx.fillRect(0, Math.round(VELH * f), W, 1));
    // notes
    for (const e of mine()) {
      const n = nt(e), x = e.tick * ppt, y = (hi - n) * ROWH, w = Math.max(4, e.dur * ppt), s = selk.has(o.key(e));
      rx.globalAlpha = .45 + .55 * e.vel / 127; rx.fillStyle = accent; rx.fillRect(x, y + 1, w, ROWH - 2); rx.globalAlpha = 1;
      rx.strokeStyle = s ? dark : "#a14a1b"; rx.lineWidth = s ? 2 : 1; rx.strokeRect(x + .5, y + 1.5, w - 1, ROWH - 3);
      if (w > 30) { rx.fillStyle = "#fff"; rx.font = "700 10px system-ui"; rx.textBaseline = "middle"; rx.fillText(noteName(n), x + 4, y + ROWH / 2 + .5); }
      const h = Math.max(3, (VELH - 10) * e.vel / 127);
      vx.fillStyle = s ? dark : accent; vx.fillRect(Math.round(x) - 1, VELH - h, 3, h); vx.beginPath(); vx.arc(Math.round(x) + .5, VELH - h, 4, 0, 7); vx.fill();
    }
    if (st && st.mode === "marquee") { const m = st.rect; rx.fillStyle = "rgba(29,58,45,.12)"; rx.fillRect(m.x, m.y, m.w, m.h); rx.strokeStyle = dark; rx.lineWidth = 1; rx.setLineDash([4, 3]); rx.strokeRect(m.x + .5, m.y + .5, m.w, m.h); rx.setLineDash([]); }
    if (!centered) { centered = true; const ns = o.getPat().events.filter(e => e.pad === padId).map(nt); const mid = ns.length ? (Math.min(...ns) + Math.max(...ns)) / 2 : 60; scroll.scrollTop = Math.max(0, (hi - mid) * ROWH - (scroll.clientHeight - VELH) / 2); }
  }

  const pos = (c, ev) => { const r = c.getBoundingClientRect(); return { x: ev.clientX - r.left, y: ev.clientY - r.top }; };
  const hit = (x, y) => { const L = mine(); for (let i = L.length - 1; i >= 0; i--) { const e = L[i], ex = e.tick * ppt, ew = Math.max(4, e.dur * ppt), ey = (hi - nt(e)) * ROWH; if (x >= ex && x <= ex + ew && y >= ey && y < ey + ROWH) return e; } return null; };
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const aud = (n, vel) => { if (n !== lastAud) { lastAud = n; o.audition(padId, vel, n - 60); } };
  const cloneAll = () => o.getPat().events.map(e => ({ ...e }));

  function eraseAt(x, y) { const h = hit(x, y); if (!h) return; work.splice(work.indexOf(h), 1); st.moved = true; draw(); }
  function cutAt(h, x) {
    const t = Math.floor(x / ppt / snap()) * snap(); if (!(t > h.tick && t < h.tick + h.dur)) { o.status("Click inside the note, away from its start, to cut it.", true); return; }
    const all = cloneAll(), a = all.find(e => e.pad === h.pad && e.tick === h.tick && nt(e) === nt(h)); if (!a) return;
    const end = a.tick + a.dur; a.dur = t - a.tick; all.push({ ...a, tick: t, dur: end - t });
    o.sel.clear(); all.sort((p, q) => p.tick - q.tick || p.pad - q.pad); Promise.resolve(o.send(all)).catch(e => o.status(e.message, true));
  }
  function commit() {
    const d = st; st = null; if (!d) return;
    if (d.mode === "marquee") { o.onSelect(); draw(); return; }
    if (d.mode === "erase") { if (!d.moved) { work = null; return; } o.sel.clear(); const out = work.slice().sort((a, b) => a.tick - b.tick || a.pad - b.pad); Promise.resolve(o.send(out)).catch(e => o.status(e.message, true)).finally(() => { work = null; draw(); }); return; }
    if (!d.moved && !d.created) { o.onSelect(); draw(); work = null; return; }
    const seen = new Set(), out = [];
    for (const e of work) { const k = e.pad + ":" + e.tick + ":" + nt(e); if (seen.has(k)) continue; seen.add(k); out.push(e); }
    out.sort((a, b) => a.tick - b.tick || a.pad - b.pad);
    o.sel.clear(); d.items.forEach(i => o.sel.add(o.key(i.ref)));
    if (d.mode === "resize" || d.created) lastDur = d.items[0].ref.dur;
    Promise.resolve(o.send(out)).catch(e => o.status(e.message, true)).finally(() => { work = null; draw(); });
  }

  const start = ev => {
    if (ev.button !== 0 || !ev.isPrimary || pointer !== null || scroll.classList.contains("pan")) return false;
    pointer = ev.pointerId;
    ev.currentTarget.setPointerCapture(pointer);
    return true;
  };
  rollC.addEventListener("pointerdown", ev => {
    if (!start(ev)) return;
    const { x, y } = pos(rollC, ev), hitE = hit(x, y), pd = o.getPad(padId) || {};
    if (tool === "erase") { work = cloneAll(); st = { mode: "erase", items: [], moved: false, created: false }; eraseAt(x, y); ev.preventDefault(); return; }
    if (tool === "cut") { if (hitE) cutAt(hitE, x); return; }
    if (hitE) {
      const k = o.key(hitE);
      if (ev.shiftKey) { o.sel.has(k) ? o.sel.delete(k) : o.sel.add(k); o.onSelect(); draw(); return; }
      if (!o.sel.has(k)) { o.sel.clear(); o.sel.add(k); }
      work = cloneAll(); let items = work.filter(e => e.pad === padId && o.sel.has(o.key(e))).map(r => ({ ref: r, o: { ...r } }));
      const copying = ev.ctrlKey || ev.metaKey;   // Ctrl+drag = drag a COPY, the originals stay
      if (copying) { items = items.map(i => { const c = { ...i.ref }; work.push(c); return { ref: c, o: { ...c } }; }); }
      const resize = x > (hitE.tick + hitE.dur) * ppt - 6 && hitE.dur * ppt > 14;
      st = { mode: resize && !copying ? "resize" : "move", x0: x, y0: y, items, moved: false, created: copying }; lastAud = -1; if (!resize) aud(nt(hitE), hitE.vel);
    } else {
      if (ev.shiftKey || tool === "select") { if (!ev.shiftKey) { o.sel.clear(); o.onSelect(); } st = { mode: "marquee", x0: x, y0: y, rect: { x, y, w: 0, h: 0 }, items: [], moved: false, created: false, base: new Set(o.sel) }; ev.preventDefault(); draw(); return; }
      if (pd.empty) { o.status("This pad has no sample yet - choose one with the Sample… button.", true); return; }
      const tick = clamp(Math.floor(x / ppt / snap()) * snap(), 0, maxTick() - 1), note = clamp(hi - Math.floor(y / ROWH), 0, 127);
      work = cloneAll(); const ne = { pad: padId, tick, dur: clamp(lastDur || snap(), 1, maxTick() - tick), vel: 100, note, flag: 0 }; work.push(ne);
      o.sel.clear(); o.sel.add(o.key(ne)); st = { mode: "move", x0: x, y0: y, items: [{ ref: ne, o: { ...ne } }], moved: false, created: true }; lastAud = -1; aud(note, 100);
    }
    o.onSelect(); draw(); ev.preventDefault();
  });
  document.addEventListener("pointermove", ev => {
    if (!st || ev.pointerId !== pointer) return;
    const sp = snap(), mt = maxTick();
    if (st.mode === "erase") { const { x, y } = pos(rollC, ev); eraseAt(x, y); return; }
    if (st.mode === "marquee") {
      const { x, y } = pos(rollC, ev); st.rect = { x: Math.min(x, st.x0), y: Math.min(y, st.y0), w: Math.abs(x - st.x0), h: Math.abs(y - st.y0) };
      const r = st.rect; o.sel.clear(); st.base.forEach(k => o.sel.add(k));
      for (const e of mine()) { const ex = e.tick * ppt, ew = Math.max(4, e.dur * ppt), ey = (hi - nt(e)) * ROWH; if (ex < r.x + r.w && ex + ew > r.x && ey < r.y + r.h && ey + ROWH > r.y) o.sel.add(o.key(e)); }
      st.moved = true; draw(); return;
    }
    if (st.mode === "vel") { const { y } = pos(velC, ev); const v = clamp(Math.round((VELH - 5 - y) / (VELH - 10) * 127), 1, 127); st.items.forEach(i => { i.ref.vel = v; }); st.moved = true; draw(); return; }
    const { x, y } = pos(rollC, ev), dt = Math.round((x - st.x0) / ppt / sp) * sp, dn = -Math.round((y - st.y0) / ROWH);
    if (dt || dn || st.moved) st.moved = true;
    for (const { ref, o: org } of st.items) {
      if (st.mode === "resize") ref.dur = clamp(org.dur + dt, Math.max(1, Math.min(sp, 6)), mt - ref.tick);
      else { ref.tick = clamp(org.tick + dt, 0, mt - 1); ref.note = clamp(nt(org) + dn, 0, 127); ref.dur = Math.min(org.dur, mt - ref.tick); }
    }
    if (st.mode === "move") aud(nt(st.items[0].ref), st.items[0].ref.vel);
    draw();
  });
  document.addEventListener("pointerup", ev => {
    if (ev.pointerId !== pointer) return;
    pointer = null;
    if (st) commit();
  });
  document.addEventListener("pointercancel", ev => {
    if (ev.pointerId !== pointer) return;
    pointer = null;
    st = work = null;
    o.onSelect();
    draw();
  });
  rollC.addEventListener("mousemove", ev => { const { x } = pos(rollC, ev); cursor = clamp(Math.floor(x / ppt / snap()) * snap(), 0, maxTick() - 1); });
  rollC.addEventListener("dblclick", ev => {
    if (tool !== "select") return; const { x, y } = pos(rollC, ev); if (hit(x, y) || (o.getPad(padId) || {}).empty) return;
    const tick = clamp(Math.floor(x / ppt / snap()) * snap(), 0, maxTick() - 1), note = clamp(hi - Math.floor(y / ROWH), 0, 127);
    const ne = { pad: padId, tick, dur: clamp(lastDur || snap(), 1, maxTick() - tick), vel: 100, note, flag: 0 }; o.sel.clear(); o.sel.add(o.key(ne)); lastAud = -1; aud(note, 100);
    Promise.resolve(o.send([...o.getPat().events.map(e => ({ ...e })), ne])).catch(e => o.status(e.message, true));
  });
  rollC.addEventListener("mouseleave", () => { cursor = null; });
  rollC.addEventListener("contextmenu", ev => {
    ev.preventDefault(); const { x, y } = pos(rollC, ev), h = hit(x, y); if (!h) return;
    const k = o.key(h), del = o.sel.has(k) ? new Set(o.sel) : new Set([k]);
    o.sel.clear(); Promise.resolve(o.send(o.getPat().events.filter(e => !del.has(o.key(e))))).catch(e => o.status(e.message, true));
  });
  velC.addEventListener("pointerdown", ev => {
    if (!start(ev)) return; const { x } = pos(velC, ev); let best = null, bd = ev.pointerType === "mouse" ? 9 : 18;
    for (const e of mine()) { const d = Math.abs(e.tick * ppt - x); if (d < bd) { bd = d; best = e; } }
    if (!best) return; const k = o.key(best);
    if (!o.sel.has(k)) { o.sel.clear(); o.sel.add(k); }
    work = cloneAll(); const items = work.filter(e => e.pad === padId && o.sel.has(o.key(e))).map(r => ({ ref: r, o: { ...r } }));
    st = { mode: "vel", items, moved: false, created: false }; o.onSelect(); ev.preventDefault();
    const { y } = pos(velC, ev); const v = clamp(Math.round((VELH - 5 - y) / (VELH - 10) * 127), 1, 127); items.forEach(i => { i.ref.vel = v; }); st.moved = true; draw();
  });
  keysC.addEventListener("click", ev => { const { y } = pos(keysC, ev); const n = clamp(hi - Math.floor(y / ROWH), 0, 127); lastAud = -1; o.audition(padId, 100, n - 60); });
  scroll.addEventListener("wheel", ev => { if (!ev.ctrlKey) return; ev.preventDefault(); zoom = clamp(zoom * (ev.deltaY < 0 ? 1.2 : 1 / 1.2), 1, 12); draw(); }, { passive: false });
  $q(".prZp").onclick = () => { zoom = clamp(zoom * 1.4, 1, 12); draw(); }; $q(".prZm").onclick = () => { zoom = clamp(zoom / 1.4, 1, 12); draw(); };
  $q(".prback").onclick = () => api.close(); $q(".prsmp").onclick = () => o.pickSample(padId);
  snapSel.onchange = draw;
  el.querySelectorAll(".prtools button[data-tool]").forEach(b => { b.onclick = () => setTool(b.dataset.tool); }); setTool("draw");
  const pon = $q(".prpon"); pon.checked = !!o.getPitchOn(); pon.onchange = () => { o.setPitchOn(pon.checked); draw(); };
  document.addEventListener("keydown", ev => {
    if (padId === null || document.querySelector("dialog[open]") || /INPUT|SELECT|TEXTAREA/.test(ev.target.tagName)) return;
    if (!ev.ctrlKey && !ev.metaKey && !ev.altKey) { const t = { v: "select", b: "draw", e: "erase", c: "cut" }[ev.key.toLowerCase()]; if (t) { setTool(t); return; } }
    if ((ev.ctrlKey || ev.metaKey) && ev.key.toLowerCase() === "a") { ev.preventDefault(); o.sel.clear(); mine().forEach(e => o.sel.add(o.key(e))); o.onSelect(); draw(); }
  });
  document.addEventListener("keydown", ev => { if (padId !== null && ev.key === "Escape" && !document.querySelector("dialog[open]") && !/INPUT|SELECT|TEXTAREA/.test(ev.target.tagName)) api.close(); });
  new ResizeObserver(() => { if (padId !== null && el.clientWidth) draw(); }).observe(scroll);

  const api = {
    isOpen: () => padId !== null, pad: () => padId,
    open(id) { showSettings(false); padId = id; zoom = 1; centered = false; work = null; st = null; snapSel.value = String([96, 48, 24, 12, 1].includes(o.snapDefault()) ? o.snapDefault() : 24); el.hidden = false; draw(); },
    close() { padId = null; work = null; st = null; el.hidden = true; ph.style.display = "none"; o.onClose(); },
    draw, cursor: () => cursor,
    setPlayhead(tick) { if (padId === null) return; if (tick === null) { ph.style.display = "none"; return; } ph.style.display = "block"; ph.style.left = (KEYW + tick * ppt) + "px"; },
  };
  return api;
}
