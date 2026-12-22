"""Runs on every gaming PC: asks the server how long the machine may stay unlocked and locks or unlocks it.

Only the standard library, so it can live in the network-boot image without installing anything.

    python agent.py --server http://10.0.0.5:8080 --token-file /etc/landlord/token \
        --on-unlock "xdotool search kiosk windowunmap" --on-lock "systemctl --user restart kiosk"
"""

from __future__ import annotations

import argparse
import json
import logging
import shlex
import subprocess
import time
import urllib.error
import urllib.request
from collections.abc import Callable
from pathlib import Path

log = logging.getLogger("agent")


class Lock:
    """Keeps the machine in the state the server last allowed.

    The server sends seconds, not a time of day: a machine that boots over the network can have a wrong clock. If the
    network drops, the player keeps playing until the last known end and the machine locks itself when it comes.
    """

    def __init__(
        self, ask: Callable[[], int], lock: Callable[[], None], unlock: Callable[[], None], clock: Callable[[], float] = time.monotonic
    ):
        self._ask, self._lock, self._unlock, self._clock = ask, lock, unlock, clock
        self._until = 0.0
        self.unlocked: bool | None = None  # unknown until the first round, so a fresh machine always locks itself

    def round(self) -> None:
        now = self._clock()
        try:
            self._until = now + self._ask()
        except (OSError, ValueError, KeyError) as error:  # URLError and timeouts are OSErrors
            log.warning("server not reachable (%s), %.0f seconds left", error, max(0.0, self._until - now))
        allowed = now < self._until
        if allowed != self.unlocked:
            log.info("unlocking" if allowed else "locking")
            (self._unlock if allowed else self._lock)()
            self.unlocked = allowed


def ask_server(server: str, token: str) -> int:
    request = urllib.request.Request(f"{server}/api/heartbeat", method="POST", headers={"Authorization": f"Bearer {token}"})
    with urllib.request.urlopen(request, timeout=3) as response:  # noqa: S310  # the address comes from the operator
        return int(json.load(response)["secondsLeft"])


def command(line: str) -> Callable[[], None]:
    def run() -> None:
        if line and (code := subprocess.run(shlex.split(line), check=False).returncode):
            log.error("%r ended with code %d", line, code)

    return run


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--server", required=True)
    parser.add_argument("--token-file", type=Path, required=True, help="a file, so the token is not visible in the process list")
    parser.add_argument("--on-lock", default="")
    parser.add_argument("--on-unlock", default="")
    parser.add_argument("--every", type=float, default=3.0, help="seconds between two rounds")
    args = parser.parse_args()
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(message)s")
    token = args.token_file.read_text(encoding="utf-8").strip()
    machine = Lock(lambda: ask_server(args.server.rstrip("/"), token), command(args.on_lock), command(args.on_unlock))
    while True:
        machine.round()
        time.sleep(args.every)


if __name__ == "__main__":
    main()
