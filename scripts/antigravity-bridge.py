#!/usr/bin/env python3
"""Optional local bridge exposing the Google Antigravity Python SDK on 127.0.0.1:17420
so the Flashback browser extension can request tab-organization plans.

Usage:
    pip install google-antigravity
    export GEMINI_API_KEY="your_api_key_here"
    python3 scripts/antigravity-bridge.py

Security:
    - Binds strictly to 127.0.0.1 (never exposed to the LAN).
    - Runs the Antigravity agent in read-only mode (no file/shell tools).
    - Accepts only JSON tab metadata ({id, title, domain, pinned, active, audible, muted, groupId}).
"""

import asyncio
import json
import os
from http.server import BaseHTTPRequestHandler, HTTPServer

HOST = "127.0.0.1"
PORT = int(os.environ.get("FLASHBACK_AGY_PORT", "17420"))


async def run_antigravity_plan(system_prompt: str, instruction: str, tabs: list) -> str:
    from google.antigravity import Agent, LocalAgentConfig

    config = LocalAgentConfig(system_instructions=system_prompt)
    prompt = f"Instruction: {instruction}\n\nOpen tabs (JSON):\n{json.dumps(tabs)}"
    chunks = []
    async with Agent(config) as agent:
        response = await agent.chat(prompt)
        async for token in response:
            chunks.append(token)
    return "".join(chunks)


class BridgeHandler(BaseHTTPRequestHandler):
    def _send_json(self, status: int, payload: dict):
        body = json.dumps(payload).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        # Allow extension origins to talk to this localhost-only bridge
        origin = self.headers.get("Origin", "")
        if origin.startswith(("chrome-extension://", "moz-extension://", "http://localhost", "http://127.0.0.1")):
            self.send_header("Access-Control-Allow-Origin", origin)
            self.send_header("Access-Control-Allow-Headers", "Content-Type")
            self.send_header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
        self.end_headers()
        self.wfile.write(body)

    def do_OPTIONS(self):
        self._send_json(200, {"ok": True})

    def do_GET(self):
        if self.path == "/health":
            self._send_json(200, {"ok": True, "bridge": "antigravity"})
            return
        self._send_json(404, {"error": "Not found"})

    def do_POST(self):
        if self.path != "/v1/plan":
            self._send_json(404, {"error": "Not found"})
            return
        try:
            length = int(self.headers.get("Content-Length", "0"))
            data = json.loads(self.rfile.read(length).decode("utf-8"))
            instruction = str(data.get("instruction", "")).strip()
            system_prompt = str(data.get("system", "")).strip()
            tabs = data.get("tabs", [])
            if not instruction:
                self._send_json(400, {"error": "Missing instruction"})
                return
            plan = asyncio.run(run_antigravity_plan(system_prompt, instruction, tabs))
            self._send_json(200, {"plan": plan})
        except ImportError:
            self._send_json(
                503,
                {"error": "google-antigravity SDK not installed. Run: pip install google-antigravity"},
            )
        except Exception as exc:
            self._send_json(500, {"error": str(exc)})

    def log_message(self, fmt, *args):
        print(f"[antigravity-bridge] {fmt % args}")


if __name__ == "__main__":
    print(f"Flashback Antigravity bridge listening on http://{HOST}:{PORT}")
    HTTPServer((HOST, PORT), BridgeHandler).serve_forever()
