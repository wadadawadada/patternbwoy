"""Serve PatternBwoy and give the current tab exclusive access to a local EP-40."""

import argparse
import json
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from mimetypes import guess_type
from pathlib import Path
import re
import secrets
from threading import Lock
from time import monotonic
from urllib.parse import urlsplit

import rtmidi

ROOT = Path(__file__).resolve().parents[1]
EP40 = re.compile(r"ep-?40|riddim", re.I)


def endpoint(port):
    for index, name in enumerate(port.get_ports()):
        if EP40.search(name):
            return index, name
    raise ValueError("EP-40 not found. Plug it in via USB and close other MIDI apps.")


class Bridge:
    def __init__(self):
        self.lock = Lock()
        self.token = None
        self.last_poll = 0

    def close(self):
        if self.token:
            self.input.close_port()
            self.output.close_port()
            self.token = None

    def run(self, request):
        with self.lock:
            now = monotonic()
            if self.token and now - self.last_poll > 15:
                self.close()
            action = request.get("action")
            if action == "open":
                if self.token:
                    raise ValueError("Another PatternBwoy tab is using the EP-40.")
                midi_in = rtmidi.MidiIn(queue_size_limit=2048)
                midi_out = rtmidi.MidiOut()
                in_index, in_name = endpoint(midi_in)
                out_index, out_name = endpoint(midi_out)
                midi_in.ignore_types(sysex=False)
                try:
                    midi_in.open_port(in_index)
                    midi_out.open_port(out_index)
                except Exception:
                    midi_in.close_port()
                    midi_out.close_port()
                    raise
                self.input, self.output = midi_in, midi_out
                self.names = in_name, out_name
                self.token = secrets.token_urlsafe(24)
                self.last_poll = now
                self.last_probe = now
                return dict(token=self.token, input=in_name, output=out_name)
            if not self.token or request.get("token") != self.token:
                raise ValueError("MIDI session ended. Reconnect the EP-40.")
            if action == "close":
                self.close()
                return {}
            if action == "send":
                data = request.get("bytes")
                if not isinstance(data, list) or not 1 <= len(data) <= 65536 or any(
                    type(value) is not int or not 0 <= value <= 255 for value in data
                ):
                    raise ValueError("Invalid MIDI message.")
                self.output.send_message(data)
                return {}
            if action == "poll":
                if now - self.last_probe >= 1:
                    self.last_probe = now
                    if any(name not in port.get_ports() for name, port in zip(self.names, (self.input, self.output))):
                        self.close()
                        raise ValueError("The EP-40 was disconnected.")
                self.last_poll = now
                messages = []
                for _ in range(64):
                    entry = self.input.get_message()
                    if entry is None:
                        break
                    messages.append(entry[0])
                return dict(messages=messages)
            raise ValueError("Unknown MIDI operation.")


class Handler(BaseHTTPRequestHandler):
    def trusted_host(self):
        port = self.server.server_port
        return self.headers.get("Host") in (f"127.0.0.1:{port}", f"localhost:{port}")

    def reply(self, body, content_type, status=200):
        self.send_response(status)
        self.send_header("Content-Type", content_type)
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.send_header("Cross-Origin-Resource-Policy", "same-origin")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self):
        if not self.trusted_host():
            return self.send_error(403)
        target = urlsplit(self.path).path.removeprefix("/") or "index.html"
        file = (ROOT / target).resolve()
        if not file.is_relative_to(ROOT) or file.suffix not in {
            ".html", ".js", ".css", ".svg", ".png", ".woff2"
        } or not file.is_file():
            return self.send_error(404)
        self.reply(file.read_bytes(), guess_type(file)[0] or "application/octet-stream")

    def do_POST(self):
        if self.path != "/midi-bridge":
            return self.send_error(404)
        if not self.trusted_host() or self.headers.get("Origin") != "http://" + self.headers["Host"]:
            return self.send_error(403)
        if self.headers.get_content_type() != "application/json":
            return self.send_error(415)
        try:
            length = int(self.headers.get("Content-Length", "0"))
            if not 0 < length <= 300000:
                raise ValueError("Invalid request length.")
            request = json.loads(self.rfile.read(length))
            if not isinstance(request, dict):
                raise ValueError("Expected an object.")
            result, status = self.server.bridge.run(request), 200
        except (ValueError, RuntimeError) as error:
            result, status = {"error": str(error)}, 409
        self.reply(json.dumps(result).encode(), "application/json", status)

    def log_request(self, *args):
        pass


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--port", type=int, default=8751)
    args = parser.parse_args()
    with ThreadingHTTPServer(("127.0.0.1", args.port), Handler) as server:
        server.bridge = Bridge()
        print(f"PatternBwoy: http://127.0.0.1:{server.server_port}/?midi-helper", flush=True)
        try:
            server.serve_forever()
        except KeyboardInterrupt:
            pass
        finally:
            with server.bridge.lock:
                server.bridge.close()


if __name__ == "__main__":
    main()
