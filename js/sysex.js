// EP SysEx framing (port of epsysex/sysex.py). Pure, no I/O.
export const EP40_PRODUCT = 0x3C;
export const CMD_FILE = 0x05;
const TE = [0x00, 0x20, 0x76];

export class EPError extends Error {}
export class DebugFrameError extends EPError { constructor(t) { super("device reported firmware/debug SysEx: " + t); this.text = t; this.code = "debug"; } }
export class StatusError extends EPError { constructor(status, reason) { super(`SysEx status ${status}: ${reason}`); this.status = status; this.reason = reason; } }

export function pack7(raw) {
  const out = [];
  for (let o = 0; o < raw.length; o += 7) {
    const chunk = raw.slice(o, o + 7); let flags = 0; const lows = [];
    chunk.forEach((b, i) => { if (b & 0x80) flags |= 1 << i; lows.push(b & 0x7F); });
    out.push(flags, ...lows);
  }
  return out;
}
export function unpack7(enc) {
  const raw = []; let i = 0;
  while (i < enc.length) {
    const flags = enc[i++];
    for (let bit = 0; bit < 7; bit++) {
      if (i >= enc.length) break;
      let b = enc[i++]; if (flags & (1 << bit)) b |= 0x80; raw.push(b);
    }
  }
  return raw;
}
// returns SysEx data body (without F0/F7)
export function buildFileRequest(product, rid, rawPayload, command = CMD_FILE) {
  rid &= 0x0FFF;
  return [...TE, product, 0x40, (0x40 | 0x20 | ((rid >> 7) & 0x1F)) & 0x7F, rid & 0x7F, command, ...pack7(rawPayload)];
}
export const isTE = d => d.length >= 5 && d[0] === 0 && d[1] === 0x20 && d[2] === 0x76;
export const isDebug = d => isTE(d) && d[4] === 0x33;
export const debugText = d => new TextDecoder().decode(Uint8Array.from(d.slice(5))).trim();
export function matchResponse(d, rid, command = CMD_FILE) {
  if (!isTE(d)) return null;
  if (isDebug(d)) throw new DebugFrameError(debugText(d));
  if (d.length < 9 || d[4] !== 0x40) return null;
  rid &= 0x0FFF;
  if (d[5] !== (0x20 | ((rid >> 7) & 0x1F)) || d[6] !== (rid & 0x7F) || d[7] !== command) return null;
  return { status: d[8], payload: unpack7(d.slice(9)) };
}
export const statusReason = p => new TextDecoder().decode(Uint8Array.from(p)).replace(/[\0 ]+$/g, "").replace(/^[\0 ]+/g, "");
