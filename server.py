#!/usr/bin/env python3
"""Minimal HTTP server with SQLite persistence for Apteka schedule app."""

import json
import os
import sqlite3
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

BASE_DIR = Path(__file__).resolve().parent
DB_PATH = BASE_DIR / "apteka.db"
API_PATH = "/api/state"
OPTIMIZE_PATH = "/api/optimize"


def init_db() -> None:
    with sqlite3.connect(DB_PATH) as conn:
        conn.execute(
            """
            CREATE TABLE IF NOT EXISTS app_state (
                id INTEGER PRIMARY KEY CHECK (id = 1),
                data TEXT NOT NULL,
                updated_at TEXT NOT NULL DEFAULT (datetime('now'))
            )
            """
        )
        conn.commit()


def read_state() -> str | None:
    with sqlite3.connect(DB_PATH) as conn:
        row = conn.execute("SELECT data FROM app_state WHERE id = 1").fetchone()
        return row[0] if row else None


def write_state(raw_json: str) -> None:
    with sqlite3.connect(DB_PATH) as conn:
        conn.execute(
            """
            INSERT INTO app_state (id, data, updated_at)
            VALUES (1, ?, datetime('now'))
            ON CONFLICT(id) DO UPDATE SET
                data = excluded.data,
                updated_at = datetime('now')
            """,
            (raw_json,),
        )
        conn.commit()


class AptekaHandler(SimpleHTTPRequestHandler):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=str(BASE_DIR), **kwargs)

    def _send_json(self, status: int, payload: str) -> None:
        encoded = payload.encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(encoded)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(encoded)

    def do_GET(self) -> None:
        if self.path.split("?", 1)[0] == API_PATH:
            data = read_state()
            self._send_json(200, data if data is not None else "null")
            return
        super().do_GET()

    def _handle_save(self) -> None:
        length_header = self.headers.get("Content-Length")
        if not length_header:
            self._send_json(400, json.dumps({"error": "Missing Content-Length"}))
            return
        try:
            length = int(length_header)
            body = self.rfile.read(length).decode("utf-8")
            parsed = json.loads(body)
        except (ValueError, UnicodeDecodeError):
            self._send_json(400, json.dumps({"error": "Invalid JSON"}))
            return

        if not isinstance(parsed, dict):
            self._send_json(400, json.dumps({"error": "State must be a JSON object"}))
            return

        write_state(json.dumps(parsed, ensure_ascii=False))
        self._send_json(200, json.dumps({"ok": True}))

    def _handle_optimize(self) -> None:
        length_header = self.headers.get("Content-Length")
        if not length_header:
            self._send_json(400, json.dumps({"error": "Missing Content-Length"}))
            return
        try:
            length = int(length_header)
            body = self.rfile.read(length).decode("utf-8")
            parsed = json.loads(body)
        except (ValueError, UnicodeDecodeError):
            self._send_json(400, json.dumps({"error": "Invalid JSON"}))
            return

        if not isinstance(parsed, dict):
            self._send_json(400, json.dumps({"error": "Payload must be a JSON object"}))
            return

        try:
            from optimizer import optimize_schedule

            result = optimize_schedule(parsed)
        except RuntimeError as exc:
            self._send_json(503, json.dumps({"error": str(exc)}, ensure_ascii=False))
            return
        except Exception as exc:
            self._send_json(500, json.dumps({"error": str(exc)}, ensure_ascii=False))
            return

        self._send_json(200, json.dumps(result, ensure_ascii=False))

    def do_PUT(self) -> None:
        if self.path.split("?", 1)[0] == API_PATH:
            self._handle_save()
            return
        self._send_json(404, json.dumps({"error": "Not found"}))

    def do_POST(self) -> None:
        path = self.path.split("?", 1)[0]
        if path == API_PATH:
            self._handle_save()
            return
        if path == OPTIMIZE_PATH:
            self._handle_optimize()
            return
        self._send_json(404, json.dumps({"error": "Not found"}))


def main() -> None:
    init_db()
    port = int(os.environ.get("PORT", "8000"))
    server = ThreadingHTTPServer(("127.0.0.1", port), AptekaHandler)
    print(f"Serving Apteka app on http://127.0.0.1:{port} (SQLite: {DB_PATH})")
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\nShutting down.")
        server.server_close()


if __name__ == "__main__":
    main()
