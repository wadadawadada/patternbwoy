import { EPError } from "./sysex.js";

export async function openMidiBridge(onMessage, onDisconnect) {
  const native = globalThis.webkit?.messageHandlers?.patternBwoyMidi;
  const local = location.protocol === "http:" && ["localhost", "127.0.0.1"].includes(location.hostname);
  if (!native && !local) {
    throw new EPError("USB MIDI requires Web MIDI with SysEx, the desktop MIDI helper, or the PatternBwoy iOS app.");
  }
  async function call(action, data = {}, keepalive = false) {
    if (native) {
      const result = await native.postMessage({ action, ...data });
      if (result.error) throw new EPError(result.error);
      return result;
    }
    const response = await fetch("/midi-bridge", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action, ...data }),
      keepalive,
      signal: AbortSignal.timeout(2500),
    });
    if (response.status === 404 || response.status === 405) {
      throw new EPError("Start the PatternBwoy MIDI helper and open the address it prints.");
    }
    const result = await response.json();
    if (!response.ok) throw new EPError(result.error);
    return result;
  }

  const { token, input, output } = await call("open");
  let closed = false, pollTimer = null;
  function close() {
    if (closed) return Promise.resolve();
    closed = true;
    clearTimeout(pollTimer);
    removeEventListener("pagehide", close);
    return call("close", { token }, true).catch(() => {});
  }
  async function poll() {
    try {
      const { messages } = await call("poll", { token });
      if (closed) return;
      for (const message of messages) onMessage(Uint8Array.from(message));
      pollTimer = setTimeout(poll, messages.length ? 0 : 20);
    } catch (error) {
      if (closed) return;
      void close();
      onDisconnect(error);
    }
  }
  addEventListener("pagehide", close, { once: true });
  pollTimer = setTimeout(poll, 0);
  return { input, output, close, send: bytes => call("send", { token, bytes: Array.from(bytes) }) };
}
