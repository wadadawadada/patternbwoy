import test from "node:test"; import assert from "node:assert/strict";
import { pack7, unpack7, buildFileRequest, matchResponse, isDebug } from "../js/sysex.js";
import { buildArchive, memberPayloads, bytesEq } from "../js/tar.js";

test("pack7/unpack7 round trip for every length and value", () => {
  for (let n = 0; n < 40; n++) { const raw = Uint8Array.from({ length: n }, (_, i) => (i * 37 + n * 11) & 255); const enc = pack7(raw); assert.ok(enc.every(b => b < 128)); assert.deepEqual([...unpack7(enc)], [...raw]); }
});
test("a debug frame is recognised by byte 4 = 0x33", () => {
  assert.equal(isDebug([0x00, 0x20, 0x76, 0x3c, 0x33, 0x65]), true);
  assert.equal(isDebug([0x00, 0x20, 0x76, 0x3c, 0x05, 0x65]), false);
});
test("file requests are well-formed SysEx", () => {
  const f = buildFileRequest(0x3c, 0x300, [1, 2, 3]);   // body between F0 and F7
  assert.deepEqual([...f.slice(0, 3)], [0x00, 0x20, 0x76]); assert.ok([...f].every(b => b < 128));
});
test("tar archive round trip keeps names and payloads", () => {
  const a = Uint8Array.from([1, 2, 3, 250]), b = new Uint8Array(700).fill(9);
  const m = memberPayloads(buildArchive([{ name: "x/one", type: "0", payload: a }, { name: "two", type: "0", payload: b }]));
  assert.ok(bytesEq(m["x/one"], a)); assert.ok(bytesEq(m.two, b));
});
