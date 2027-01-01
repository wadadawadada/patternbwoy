import test from "node:test";
import assert from "node:assert/strict";
import { Device } from "../js/device.js";
import { pack7 } from "../js/sysex.js";

test("the native MIDI transport passes FILE SysEx and releases the session", async () => {
  const events = new EventTarget();
  globalThis.addEventListener = events.addEventListener.bind(events);
  globalThis.removeEventListener = events.removeEventListener.bind(events);
  globalThis.location = new URL("https://example.test/patternbwoy/");
  const messages = [];
  let closed = false, rejectSend = true;
  globalThis.webkit = { messageHandlers: { patternBwoyMidi: {
    async postMessage({ action, token, bytes }) {
      if (action === "open") return { token: "session", input: "EP-40 in", output: "EP-40 out" };
      assert.equal(token, "session");
      if (action === "poll") return { messages: messages.splice(0) };
      if (action === "close") { closed = true; return {}; }
      assert.equal(action, "send");
      assert.deepEqual(bytes.slice(0, 6), [0xF0, 0, 0x20, 0x76, 0x3C, 0x40]);
      assert.equal(bytes.at(-1), 0xF7);
      if (rejectSend) return { error: "MIDI write failed" };
      messages.push([0xF0, 0, 0x20, 0x76, 0x3C, 0x40, bytes[6] & 0x3F,
        bytes[7], bytes[8], 0, ...pack7([42, 255]), 0xF7]);
      return {};
    },
  } } };
  const device = new Device();
  try {
    assert.equal((await device.connect()).output, "EP-40 out");
    await assert.rejects(device.request([1]), /MIDI write failed/);
    assert.equal(device.pending, null);
    rejectSend = false;
    assert.deepEqual(await device.request([1]), [42, 255]);
  } finally {
    await device.disconnect();
    for (const name of ["webkit", "location", "addEventListener", "removeEventListener"]) delete globalThis[name];
  }
  assert.ok(closed);
  assert.equal(device.state, "disconnected");
});
