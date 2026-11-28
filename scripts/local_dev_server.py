#!/usr/bin/env python3
"""Local development server for IndexIndia static assets + optional local /api/roadmap-gemini proxy."""

import http.server
import json
import os
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path

ROOT_DIR = Path(__file__).resolve().parent.parent
PORT = int(os.environ.get("PORT", "8799"))


class DevHandler(http.server.SimpleHTTPRequestHandler):
    protocol_version = "HTTP/1.1"

    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=str(ROOT_DIR), **kwargs)

    def send_json(self, status: int, payload: dict) -> None:
        raw = json.dumps(payload, ensure_ascii=False).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(raw)))
        self.end_headers()
        self.wfile.write(raw)

    def do_POST(self):
        if self.path != "/api/roadmap-gemini":
            self.send_json(404, {"error": "Not found"})
            return

        api_key = os.environ.get("GEMINI_API_KEY", "").strip()
        if not api_key:
            self.send_json(404, {"error": "GEMINI_API_KEY not set locally; use Cloudflare Worker."})
            return

        length = int(self.headers.get("Content-Length", 0))
        body = json.loads(self.rfile.read(length).decode("utf-8") or "{}")
        prompt_text = (body.get("prompt") or "").strip()
        sys_inst = (body.get("systemInstruction") or "").strip()
        resp_mime = (body.get("responseMimeType") or "").strip()
        max_tokens = min(8192, max(256, int(body.get("maxOutputTokens") or 4096)))
        temp = float(body.get("temperature") if body.get("temperature") is not None else 0.15)

        gen_cfg = {"temperature": temp, "maxOutputTokens": max_tokens}
        if resp_mime:
            gen_cfg["responseMimeType"] = resp_mime
        payload = {"contents": [{"parts": [{"text": prompt_text}]}], "generationConfig": gen_cfg}
        if sys_inst:
            payload["systemInstruction"] = {"parts": [{"text": sys_inst}]}

        last_err = None
        for model in ("gemini-3.5-flash-lite", "gemini-3.8-flash", "gemini-3.5-flash"):
            url = f"https://generativelanguage.googleapis.com/v1beta/models/{urllib.parse.quote(model)}:generateContent?key={urllib.parse.quote(api_key)}"
            req = urllib.request.Request(
                url,
                data=json.dumps(payload).encode("utf-8"),
                headers={"Content-Type": "application/json"},
                method="POST",
            )
            try:
                with urllib.request.urlopen(req, timeout=60) as resp:
                    data = json.loads(resp.read().decode("utf-8"))
                    text = data.get("candidates", [{}])[0].get("content", {}).get("parts", [{}])[0].get("text", "").strip()
                    self.send_json(200, {"text": text, "model": model, "source": "Local Dev Gemini Proxy"})
                    return
            except urllib.error.HTTPError as e:
                last_err = (e.code, e.read().decode("utf-8", errors="ignore"))
                if e.code not in (400, 404):
                    break

        code, msg = last_err or (500, "Gemini call failed")
        self.send_json(code, {"error": msg})


if __name__ == "__main__":
    http.server.ThreadingHTTPServer.allow_reuse_address = True
    with http.server.ThreadingHTTPServer(("127.0.0.1", PORT), DevHandler) as httpd:
        print(f"IndexIndia dev server running at http://127.0.0.1:{PORT}/")
        httpd.serve_forever()
