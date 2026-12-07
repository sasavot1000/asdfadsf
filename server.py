#!/usr/bin/env python3
"""Small LAN-only relay for Chess Analysis Relay (Python standard library only)."""
from __future__ import annotations

import argparse
import json
import queue
import re
import sys
import threading
from datetime import datetime, timezone
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from typing import Any
from urllib.parse import urlsplit

ROOT = Path(__file__).resolve().parent
VALID_MOVE = re.compile(r"^[a-h][1-8][a-h][1-8][qrbn]?$", re.IGNORECASE)
VALID_FEN_BOARD = re.compile(r"^([1-8KQRBNPkqrbnp]+/){7}[1-8KQRBNPkqrbnp]+ [wb] ")


def color_to_side(color: str) -> str:
    return "w" if color == "white" else "b"


def flip_score(value: Any) -> str:
    """Negate a signed pawn score or compact mate score (M3 / M-3)."""
    text = str(value).strip()
    mate = re.fullmatch(r"M([+-]?\d+)", text, re.IGNORECASE)
    if mate:
        return f"M{-int(mate.group(1))}"
    number = re.fullmatch(r"[+-]?\d+(?:\.\d+)?", text)
    if not number:
        return text
    amount = -float(text)
    if amount == 0:
        return "0.00"
    return f"{amount:+.2f}"


class RelayState:
    def __init__(self) -> None:
        self.lock = threading.RLock()
        self.preferences: dict[str, Any] = {"playerColor": "white", "sideToMove": None}
        self.latest_raw: dict[str, Any] | None = None
        self.latest_position: dict[str, Any] | None = None
        self.latest_status: dict[str, Any] | None = None
        self.clients: set[queue.Queue[dict[str, Any]]] = set()

    def public_analysis(self) -> dict[str, Any] | None:
        with self.lock:
            raw = self.latest_raw
            prefs = dict(self.preferences)
        if raw is None:
            return None
        invert = color_to_side(prefs["playerColor"]) != raw["sideToMove"]
        result = {key: value for key, value in raw.items() if key not in {"rawEvaluation", "rawBestMoves", "revision"}}
        result["playerColor"] = prefs["playerColor"]
        result["evaluation"] = flip_score(raw["rawEvaluation"]) if invert else raw["rawEvaluation"]
        result["bestMoves"] = []
        for item in raw["rawBestMoves"]:
            result["bestMoves"].append({
                "move": item["move"],
                "score": flip_score(item["score"]) if invert else item["score"],
                "rank": item["rank"]
            })
        return result

    def snapshot(self) -> dict[str, Any]:
        with self.lock:
            prefs = dict(self.preferences)
            position = dict(self.latest_position) if self.latest_position else None
            status = dict(self.latest_status) if self.latest_status else None
        return {"type": "snapshot", "position": position, "analysis": self.public_analysis(), "preferences": prefs, "status": status}

    def subscribe(self) -> queue.Queue[dict[str, Any]]:
        client: queue.Queue[dict[str, Any]] = queue.Queue(maxsize=32)
        with self.lock:
            self.clients.add(client)
        return client

    def unsubscribe(self, client: queue.Queue[dict[str, Any]]) -> None:
        with self.lock:
            self.clients.discard(client)

    def broadcast(self, event: dict[str, Any]) -> None:
        with self.lock:
            clients = list(self.clients)
        for client in clients:
            try:
                client.put_nowait(event)
            except queue.Full:
                try:
                    client.get_nowait()
                    client.put_nowait(event)
                except (queue.Empty, queue.Full):
                    pass


STATE = RelayState()


class RelayHTTPServer(ThreadingHTTPServer):
    """Suppress expected errors when a client closes a long-lived HTTP connection."""

    def handle_error(self, request: Any, client_address: Any) -> None:
        error = sys.exc_info()[1]
        if isinstance(error, (BrokenPipeError, ConnectionResetError, ConnectionAbortedError)):
            return
        super().handle_error(request, client_address)


class RelayHandler(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"
    server_version = "ChessAnalysisRelay/2.6"

    def handle(self) -> None:
        # BaseHTTPRequestHandler can otherwise emit a traceback if a phone/browser
        # closes an SSE socket while headers or a heartbeat are being written.
        try:
            super().handle()
        except (BrokenPipeError, ConnectionResetError, ConnectionAbortedError):
            return

    def log_message(self, _format: str, *args: Any) -> None:
        # Keep request-line logs concise; accepted analysis payloads are logged below.
        print(f"[{self.log_date_time_string()}] {self.command} {self.path.split('?')[0]}", flush=True)

    def end_headers(self) -> None:
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
        self.send_header("Access-Control-Allow-Headers", "Content-Type")
        # Chrome may preflight extension-to-LAN requests under Private Network Access.
        self.send_header("Access-Control-Allow-Private-Network", "true")
        self.send_header("Cache-Control", "no-store")
        super().end_headers()

    def send_json(self, payload: Any, status: int = 200) -> None:
        body = json.dumps(payload, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def read_json(self) -> dict[str, Any]:
        length = int(self.headers.get("Content-Length", "0"))
        if length <= 0 or length > 64_000:
            raise ValueError("Request body must be between 1 and 64000 bytes.")
        value = json.loads(self.rfile.read(length))
        if not isinstance(value, dict):
            raise ValueError("Expected a JSON object.")
        return value

    def do_OPTIONS(self) -> None:  # noqa: N802
        private_network = self.headers.get("Access-Control-Request-Private-Network", "").lower() == "true"
        print(
            "[CORS PREFLIGHT] "
            f"path={urlsplit(self.path).path} origin={self.headers.get('Origin', '(unknown origin)')} "
            f"method={self.headers.get('Access-Control-Request-Method', '(unspecified)')} "
            f"private_network={private_network} "
            f"request_headers={self.headers.get('Access-Control-Request-Headers', '(none)')}",
            flush=True
        )
        self.send_response(204)
        self.send_header("Content-Length", "0")
        self.end_headers()

    def do_GET(self) -> None:  # noqa: N802
        path = urlsplit(self.path).path
        if path in ("/", "/index.html"):
            try:
                body = (ROOT / "index.html").read_bytes()
            except OSError:
                self.send_error(404, "index.html not found")
                return
            self.send_response(200)
            self.send_header("Content-Type", "text/html; charset=utf-8")
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)
            return
        if path == "/api/state":
            self.send_json(STATE.snapshot())
            return
        if path == "/api/preferences":
            with STATE.lock:
                prefs = dict(STATE.preferences)
            self.send_json(prefs)
            return
        if path in ("/events", "/api/events"):
            self.stream_events()
            return
        if path == "/favicon.ico":
            self.send_response(204)
            self.send_header("Content-Length", "0")
            self.end_headers()
            return
        self.send_error(404, "Not found")

    def stream_events(self) -> None:
        client = STATE.subscribe()

        def write_chunk(payload: bytes) -> None:
            self.wfile.write(f"{len(payload):X}\r\n".encode("ascii"))
            self.wfile.write(payload)
            self.wfile.write(b"\r\n")
            self.wfile.flush()

        try:
            self.send_response(200)
            self.send_header("Content-Type", "text/event-stream; charset=utf-8")
            self.send_header("Transfer-Encoding", "chunked")
            self.send_header("Connection", "keep-alive")
            self.send_header("X-Accel-Buffering", "no")
            self.end_headers()
            write_chunk(b": connected\n\n")
            snapshot = json.dumps(STATE.snapshot(), ensure_ascii=False)
            write_chunk(f"data: {snapshot}\n\n".encode("utf-8"))
            while True:
                try:
                    event = client.get(timeout=15)
                    payload = json.dumps(event, ensure_ascii=False, separators=(",", ":"))
                    write_chunk(f"data: {payload}\n\n".encode("utf-8"))
                except queue.Empty:
                    write_chunk(b": heartbeat\n\n")
        except (BrokenPipeError, ConnectionResetError, ConnectionAbortedError, OSError):
            # Browsers routinely close EventSource streams during refresh/sleep.
            # This is not a server fault; unregister and keep the HTTP server alive.
            return
        finally:
            STATE.unsubscribe(client)

    def do_POST(self) -> None:  # noqa: N802
        path = urlsplit(self.path).path
        try:
            data = self.read_json()
        except (ValueError, json.JSONDecodeError) as error:
            self.send_json({"ok": False, "error": str(error)}, 400)
            return

        if path in ("/api/analysis", "/api/analyze"):
            print(f"[ANALYSIS POST BODY] {json.dumps(data, ensure_ascii=False, separators=(',', ':'))}", flush=True)

        if path == "/api/position":
            fen = str(data.get("fen", ""))
            side = data.get("sideToMove")
            color = data.get("playerColor")
            if not VALID_FEN_BOARD.match(fen) or side not in ("w", "b") or color not in ("white", "black"):
                self.send_json({"ok": False, "error": "Invalid FEN, sideToMove or playerColor."}, 400)
                return
            position = {
                "fen": fen,
                "sideToMove": side,
                "playerColor": color,
                "requestId": str(data.get("requestId", ""))[:100],
                "status": "waiting-for-engine",
                "receivedAt": datetime.now(timezone.utc).isoformat()
            }
            with STATE.lock:
                STATE.latest_position = position
                if STATE.latest_raw and STATE.latest_raw.get("requestId") != position["requestId"]:
                    STATE.latest_raw = None
                STATE.latest_status = None
            STATE.broadcast({"type": "position", "position": position})
            print(f"[POSITION] from extension: id={position['requestId']} side={side} fen={fen}", flush=True)
            self.send_json({"ok": True, "position": position})
            return

        if path == "/api/preferences":
            player = data.get("playerColor")
            side = data.get("sideToMove")
            if player not in ("white", "black") or side not in (None, "w", "b"):
                self.send_json({"ok": False, "error": "playerColor must be white/black and sideToMove must be w/b/null."}, 400)
                return
            with STATE.lock:
                STATE.preferences = {"playerColor": player, "sideToMove": side}
            STATE.broadcast({"type": "preferences", "preferences": dict(STATE.preferences)})
            current = STATE.public_analysis()
            if current:
                STATE.broadcast({"type": "analysis", "analysis": current})
            self.send_json({"ok": True, "preferences": dict(STATE.preferences)})
            return

        if path == "/api/status":
            error = str(data.get("error", ""))[:500]
            with STATE.lock:
                STATE.latest_status = {"error": error, "updatedAt": datetime.now(timezone.utc).isoformat()}
            STATE.broadcast({"type": "status", "status": STATE.latest_status})
            self.send_json({"ok": True})
            return

        if path not in ("/api/analysis", "/api/analyze"):
            self.send_error(404, "Not found")
            return
        if data.get("error"):
            print(f"[ENGINE ERROR] {str(data['error'])[:300]}", flush=True)
            with STATE.lock:
                STATE.latest_status = {"error": str(data["error"])[:500], "updatedAt": datetime.now(timezone.utc).isoformat()}
            STATE.broadcast({"type": "status", "status": STATE.latest_status})
            self.send_json({"ok": True})
            return

        fen = str(data.get("fen", ""))
        side = data.get("sideToMove")
        color = data.get("playerColor")
        evaluation = data.get("evaluation")
        moves = data.get("bestMoves")
        if not VALID_FEN_BOARD.match(fen) or side not in ("w", "b") or color not in ("white", "black"):
            self.send_json({"ok": False, "error": "Invalid FEN, sideToMove or playerColor."}, 400)
            return
        if not isinstance(evaluation, str) or not isinstance(moves, list) or not moves or len(moves) > 3:
            self.send_json({"ok": False, "error": "evaluation and 1–3 bestMoves are required."}, 400)
            return
        clean_moves = []
        for item in moves:
            if not isinstance(item, dict):
                continue
            move = str(item.get("move", ""))
            score = str(item.get("score", ""))
            rank = item.get("rank")
            if VALID_MOVE.fullmatch(move) and isinstance(rank, int) and 1 <= rank <= 3 and re.fullmatch(r"(?:[+-]?\d+(?:\.\d+)?|M[+-]?\d+)", score):
                clean_moves.append({"move": move.lower(), "score": score, "rank": rank})
        if not clean_moves or not re.fullmatch(r"(?:[+-]?\d+(?:\.\d+)?|M[+-]?\d+)", evaluation):
            self.send_json({"ok": False, "error": "Invalid evaluation or move data."}, 400)
            return
        clean_moves.sort(key=lambda item: item["rank"])
        raw = {
            "fen": fen,
            "rawEvaluation": evaluation,
            "rawBestMoves": clean_moves,
            "sideToMove": side,
            "playerColor": color,
            "depth": int(data.get("depth", 0) or 0),
            "requestId": str(data.get("requestId", ""))[:100],
            "revision": int(data.get("revision", 0) or 0),
            "updatedAt": datetime.now(timezone.utc).isoformat()
        }
        with STATE.lock:
            previous = STATE.latest_raw
            if previous and previous.get("requestId") == raw["requestId"] and raw["revision"] <= previous.get("revision", -1):
                self.send_json({"ok": True, "ignored": True})
                return
            STATE.latest_raw = raw
            STATE.latest_status = None
            if STATE.latest_position and STATE.latest_position.get("requestId") == raw["requestId"]:
                STATE.latest_position["status"] = "analysis-ready"
        public = STATE.public_analysis()
        print(f"[ANALYSIS] received: id={raw['requestId']} depth={raw['depth']} eval={raw['rawEvaluation']} lines={len(raw['rawBestMoves'])} side={side}", flush=True)
        STATE.broadcast({"type": "analysis", "analysis": public})
        self.send_json({"ok": True, "analysis": public})


def main() -> None:
    parser = argparse.ArgumentParser(description="Run the local mobile dashboard for Chess Analysis Relay.")
    parser.add_argument("--host", default="0.0.0.0", help="Bind address (default: 0.0.0.0 for LAN access).")
    parser.add_argument("--port", type=int, default=8000, help="HTTP port (default: 8000).")
    args = parser.parse_args()
    server = RelayHTTPServer((args.host, args.port), RelayHandler)
    server.daemon_threads = True
    print(f"Chess Analysis Relay 2.5 available at http://{args.host}:{args.port}")
    print("CORS enabled, including Access-Control-Allow-Private-Network: true for local-network preflights.")
    print("Use the computer's LAN IP (not localhost) on your phone. Ctrl+C stops the server.")
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\nStopping server…")
    finally:
        server.server_close()


if __name__ == "__main__":
    main()
