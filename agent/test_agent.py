from __future__ import annotations

import json
import threading
import unittest
from http.server import BaseHTTPRequestHandler, HTTPServer

from agent import Lock, ask_server, log


class FakeFloor:
    """A clock, a server and a machine that a test can control."""

    def __init__(self) -> None:
        self.now, self.answer, self.done = 100.0, 0, []
        self.lock = Lock(self._ask, lambda: self.done.append("lock"), lambda: self.done.append("unlock"), lambda: self.now)

    def _ask(self) -> int:
        if isinstance(self.answer, Exception):
            raise self.answer
        return self.answer

    def round(self, answer: object, after: float = 3) -> None:
        self.now += after
        self.answer = answer
        self.lock.round()


class LockTest(unittest.TestCase):
    def setUp(self) -> None:
        log.disabled = True
        self.floor = FakeFloor()

    def test_a_fresh_machine_locks_itself(self) -> None:
        self.floor.round(OSError("no network yet"))
        self.assertEqual(self.floor.done, ["lock"])

    def test_unlocks_for_a_session_and_locks_when_it_ends(self) -> None:
        for answer in (0, 600, 597, 0):
            self.floor.round(answer)
        self.assertEqual(self.floor.done, ["lock", "unlock", "lock"])

    def test_a_network_failure_does_not_throw_the_player_out(self) -> None:
        self.floor.round(60)
        self.floor.round(TimeoutError("timed out"), after=50)
        self.assertEqual(self.floor.done, ["unlock"])

    def test_but_the_session_still_ends_on_time(self) -> None:
        self.floor.round(60)
        self.floor.round(TimeoutError("timed out"), after=60)
        self.assertEqual(self.floor.done, ["unlock", "lock"])

    def test_an_answer_that_makes_no_sense_counts_as_no_answer(self) -> None:
        self.floor.round(60)
        self.floor.round(ValueError("not a number"))
        self.assertEqual(self.floor.done, ["unlock"])


class ServerTest(unittest.TestCase):
    def test_sends_the_token_and_reads_the_seconds(self) -> None:
        seen = []

        class Handler(BaseHTTPRequestHandler):
            def do_POST(self) -> None:
                seen.append((self.path, self.headers["Authorization"]))
                body = json.dumps({"station": "pc-01", "secondsLeft": 42}).encode()
                self.send_response(200)
                self.end_headers()
                self.wfile.write(body)

            def log_message(self, *_: object) -> None:
                pass

        server = HTTPServer(("127.0.0.1", 0), Handler)
        threading.Thread(target=server.handle_request, daemon=True).start()
        self.assertEqual(ask_server(f"http://127.0.0.1:{server.server_port}", "secret"), 42)
        server.server_close()
        self.assertEqual(seen, [("/api/heartbeat", "Bearer secret")])


if __name__ == "__main__":
    unittest.main()
