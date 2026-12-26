import test from "node:test"; import assert from "node:assert/strict";
import { buildPrompt, importReply, filterLibrary } from "../js/llm.js";
import { decodeProject } from "../js/codec.js";
import { makeProjectTar, SAMPLE_NAMES } from "./fixture.mjs";

const samples = Object.fromEntries(Object.entries(SAMPLE_NAMES).map(([slot, name]) => [slot, { slot: +slot, name, seconds: 1 }]));
const proj = await decodeProject(makeProjectTar(), 1, SAMPLE_NAMES);

test("the prompt lists the pads and only the filtered library", () => {
  const p = buildPrompt({ idea: "skanking guitar", bars: 2, group: "A", count: 2, proj, samples, useLibrary: true, filter: "guitar" });
  assert.match(p, /skanking guitar/); assert.match(p, /guitar skank/); assert.doesNotMatch(p, /bass deep/); assert.match(p, /Create 2 patterns/);
  assert.equal(filterLibrary(samples, "gtr, bass", 4).length, 1);
});
test("a reply with fences, comments and trailing commas is imported", () => {
  const reply = 'Sure!\n```json\n{ "title": "t", // note\n "assign": [{"pad": 10, "sample": "guitar skank"},],\n "patterns": [{"id": 1, "bars": 1, "hits": [{"pad": 10, "bar": 1, "step": 3, "vel": 90, "note": 60},]}]}\n```';
  const plan = importReply(reply, { group: "A", pattern: 1 }, proj, samples);
  assert.deepEqual(plan.wrote_patterns, [1]); assert.ok(plan.ops.some(o => o.type === "assign_sample" && o.slot === 200)); assert.equal(plan.ops.at(-1).events.length, 1);
});
test("bad replies give an error the user can paste back to the AI", () => {
  assert.throws(() => importReply('{"patterns":[{"id":1,"bars":3,"hits":[{"pad":12,"bar":1,"step":1}]}]}', { group: "A", pattern: 1 }, proj, samples), /Problems in the AI answer/);
  assert.throws(() => importReply("no json here", { group: "A", pattern: 1 }, proj, samples), /No JSON object/);
});
