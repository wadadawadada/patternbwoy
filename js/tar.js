// EP project TAR dialect (port of epsysex/tar.py)
export const BLOCK = 512;
const enc = new TextEncoder(), dec = new TextDecoder();
export const tarPadding = n => (BLOCK - (n % BLOCK)) % BLOCK;

export function buildHeader(name, size, typeflag = "0", mtime = 0) {
  const raw = enc.encode(name);
  if (raw.length > 100) throw new Error("TAR member name too long: " + name);
  const h = new Uint8Array(BLOCK);
  h.set(raw, 0);
  h.set(enc.encode((typeflag === "5" ? 0o755 : 0o644).toString(8).padStart(7, "0") + "\0"), 100);
  if (size > 0) h.set(enc.encode(size.toString(8)), 124);
  if (mtime) h.set(enc.encode(mtime.toString(8)), 136);
  h.fill(0x20, 148, 156);
  h[156] = typeflag.charCodeAt(0);
  const sum = h.reduce((a, b) => a + b, 0);
  const t = enc.encode(sum.toString(8));
  h.set(t, 148);
  const rest = [0, 0x20, 0x20, 0x20].slice(0, 8 - t.length);
  h.set(rest, 148 + t.length);
  return h;
}
export function buildArchive(specs) {
  const parts = [];
  for (const s of specs) {
    const type = s.type || "0", payload = s.payload || new Uint8Array(0);
    parts.push(buildHeader(s.name, type === "5" ? 0 : payload.length, type, s.mtime || 0));
    if (type !== "5") { parts.push(payload); parts.push(new Uint8Array(tarPadding(payload.length))); }
  }
  parts.push(new Uint8Array(1024));
  return concat(parts);
}
export function concat(parts) {
  const out = new Uint8Array(parts.reduce((a, p) => a + p.length, 0)); let o = 0;
  for (const p of parts) { out.set(p, o); o += p.length; }
  return out;
}
function cstr(a) { const i = a.indexOf(0); return dec.decode(i < 0 ? a : a.subarray(0, i)); }
export function* iterMembers(tar) {
  let off = 0;
  while (off + BLOCK <= tar.length) {
    const h = tar.subarray(off, off + BLOCK);
    if (h.every(b => b === 0)) break;
    const size = parseInt(cstr(h.subarray(124, 136)).trim() || "0", 8);
    const type = h[156] ? String.fromCharCode(h[156]) : "0";
    const prefix = cstr(h.subarray(345, 500)), nm = cstr(h.subarray(0, 100));
    const start = off + BLOCK;
    yield { name: prefix ? prefix + "/" + nm : nm, start, size, type };
    off = start + size + tarPadding(size);
  }
}
export function memberPayloads(tar) {
  const m = {};
  for (const x of iterMembers(tar)) if (x.type !== "5") m[x.name] = tar.slice(x.start, x.start + x.size);
  return m;
}
export function archiveSpecs(tar) {
  return [...iterMembers(tar)].map(x => x.type === "5" ? { name: x.name, type: "5" } : { name: x.name, type: x.type, payload: tar.slice(x.start, x.start + x.size) });
}
export function mergeSpecs(base, repl, adds) {
  const out = [], seen = new Set();
  for (const s of base) { out.push(repl[s.name] || s); seen.add(s.name); }
  const sectionKey = n => n.startsWith("patterns/") ? "patterns/" : n.startsWith("pads/") ? n.slice(0, n.lastIndexOf("/") + 1) : null;
  for (const spec of adds) {
    if (seen.has(spec.name)) continue;
    const s = repl[spec.name] || spec, prefix = sectionKey(s.name);
    let placed = false;
    if (prefix) {
      let last = -1;
      out.forEach((e, i) => { if (e.name.startsWith(prefix) || e.name === prefix.slice(0, -1)) last = i; });
      if (last >= 0) {
        let at = last + 1;
        for (let i = 0; i <= last; i++) if (out[i].name.startsWith(prefix) && out[i].name > s.name) { at = i; break; }
        out.splice(at, 0, s); placed = true;
      }
    }
    if (!placed) out.push(s);
    seen.add(s.name);
  }
  return out;
}
export const bytesEq = (a, b) => !!a && !!b && a.length === b.length && a.every((v, i) => v === b[i]);
