// Tiny static server for PatternBwoy (WebMIDI needs http://localhost). No dependencies.
import http from "node:http"; import fs from "node:fs"; import path from "node:path"; import { exec } from "node:child_process"; import { fileURLToPath } from "node:url";
const root = path.dirname(fileURLToPath(import.meta.url)), port = +process.env.PBWOY_PORT || 8750;
const types = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8", ".json": "application/json", ".svg": "image/svg+xml", ".png": "image/png" };
http.createServer((req, res) => {
  let p = decodeURIComponent(new URL(req.url, "http://x").pathname); if (p === "/") p = "/index.html";
  const f = path.normalize(path.join(root, p));
  if (!f.startsWith(root) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { res.writeHead(404); return res.end("not found"); }
  res.writeHead(200, { "Content-Type": types[path.extname(f)] || "application/octet-stream", "Cache-Control": "no-store" }); fs.createReadStream(f).pipe(res);
}).listen(port, "127.0.0.1", () => { const url = `http://localhost:${port}/`; console.log("PatternBwoy: " + url); if (!process.env.PBWOY_NO_OPEN) exec(process.platform === "win32" ? `start "" "${url}"` : process.platform === "darwin" ? `open "${url}"` : `xdg-open "${url}"`); });
