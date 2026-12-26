import test from "node:test"; import assert from "node:assert/strict";
import { decodeProject, buildTar, semanticEqual, encodePatternMember, parsePattern } from "../js/codec.js";
import { memberPayloads, bytesEq } from "../js/tar.js";
import { makeProjectTar, SAMPLE_NAMES, patternBytes } from "./fixture.mjs";

const tar = makeProjectTar();
test("decodes pads, tempo and pattern events", async () => {
  const p = await decodeProject(tar, 1, SAMPLE_NAMES);
  assert.equal(p.tempo, 120); assert.equal(p.groups.A.pads[0].label, "p01 kick one"); assert.equal(p.groups.A.pads[5].empty, true);
  assert.equal(p.groups.A.patterns[0].events.length, 3); assert.deepEqual(p.groups.A.patterns[0].events[0], { pad: 0, tick: 0, dur: 12, vel: 110, note: 60, flag: 0 });
});
test("an unedited project is rebuilt byte-for-byte (no spurious writes)", async () => {
  const p = await decodeProject(tar, 1, SAMPLE_NAMES); const r = buildTar(tar, p);
  assert.deepEqual(r.changed, []); assert.equal(r.tar, tar);
});
test("editing a pattern changes only that member, and it decodes back identically", async () => {
  const p = await decodeProject(tar, 1, SAMPLE_NAMES), pt = p.groups.A.patterns[1];
  pt.events = [{ pad: 3, tick: 48, dur: 24, vel: 90, note: 67, flag: 0 }]; pt.raw_hex = null;   // brand-new pattern A02 with a pitched note
  const r = buildTar(tar, p); assert.deepEqual(r.changed, ["patterns/a02"]);
  const back = await decodeProject(r.tar, 1, SAMPLE_NAMES); assert.equal(semanticEqual(p, back), null); assert.equal(back.groups.A.patterns[1].events[0].note, 67);
  assert.ok(bytesEq(memberPayloads(r.tar)["patterns/a01"], memberPayloads(tar)["patterns/a01"]));
});
test("pattern encoding is stable for both header formats", () => {
  const events = [{ pad: 9, tick: 0, dur: 12, vel: 100, note: 62, flag: 0 }, { pad: 9, tick: 192, dur: 12, vel: 90, note: 48, flag: 0 }];
  for (const kind of ["ep-4", "ep40-6"]) { const back = parsePattern(encodePatternMember({ bars: 1, events, automation: [] }, kind)); assert.deepEqual(back.events.map(e => e.note), [62, 48]); }
});
test("rebase: our edits can be merged onto a project that changed elsewhere on the device", async () => {
  const dev = await decodeProject(tar, 1, SAMPLE_NAMES); dev.tempo = 128; const cur = buildTar(tar, dev).tar;           // device: tempo changed
  const mine = await decodeProject(tar, 1, SAMPLE_NAMES); mine.groups.A.patterns[0].events.pop(); mine.groups.A.patterns[0].raw_hex = null;   // us: one note removed
  const merged = await decodeProject(buildTar(tar, mine, cur).tar, 1, SAMPLE_NAMES);
  assert.equal(merged.tempo, 128); assert.equal(merged.groups.A.patterns[0].events.length, 2);
});
test("an empty pad is written with the bytes the EP-40 itself uses", async () => {
  const p = await decodeProject(tar, 1, SAMPLE_NAMES); const op = p.groups.A.pads[0]; Object.assign(op, { sound_id: 0, empty: true, assign: { clear: true } });
  const rec = memberPayloads(buildTar(tar, p).tar)["pads/a/p01"]; assert.equal(rec.length, 29); assert.equal(rec[1] | (rec[2] << 8), 0);
});

test("header type 2 (device-made, 7-byte records) decodes and re-encodes byte for byte", () => {
  const hx = "0201ffff020000000019641800" + "6000" + "0019" + "64" + "1800";   // 1 bar, 2 notes on pad 0
  const raw = Uint8Array.from(Buffer.from(hx, "hex")), p = parsePattern(raw);
  assert.equal(p.header_kind, "ep40-7"); assert.equal(p.events.length, 2); assert.equal(p.events[1].tick, 96);
  assert.equal(Buffer.from(encodePatternMember(p, "ep40-7")).toString("hex"), hx);
});
