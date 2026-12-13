"""Read Pump.fun token creation events from one shared PumpPortal connection."""

import json
import math
import re
from collections import OrderedDict
from datetime import UTC, datetime
from threading import Lock, Thread
from time import monotonic, sleep


SOURCE = "PumpPortal"
FEED_URL = "wss://pumpportal.fun/api/data"
MAX_LAUNCHES = 60
MINT_PATTERN = re.compile(r"[1-9A-HJ-NP-Za-km-z]{32,44}")
SIGNATURE_PATTERN = re.compile(r"[1-9A-HJ-NP-Za-km-z]{64,88}")


def number_or_none(value):
    if type(value) in (int, float) and 0 <= value <= 1e15 and math.isfinite(value):
        return value
    return None


def clean_text(value, limit, default):
    if isinstance(value, str):
        return " ".join(value.split())[:limit].strip() or default
    return default


def parse_launch(event):
    if event.get("txType") != "create" or event.get("pool") != "pump":
        return None

    mint, signature = event.get("mint"), event.get("signature")
    if not isinstance(mint, str) or not MINT_PATTERN.fullmatch(mint):
        return None
    if not isinstance(signature, str) or not SIGNATURE_PATTERN.fullmatch(signature):
        return None

    return {
        "mint": mint,
        "name": clean_text(event.get("name"), 80, "Unnamed token"),
        "symbol": clean_text(event.get("symbol"), 24, "—"),
        "signature": signature,
        "initialBuy": number_or_none(event.get("initialBuy")),
        "solAmount": number_or_none(event.get("solAmount")),
        "marketCapSol": number_or_none(event.get("marketCapSol")),
        "observedAt": datetime.now(UTC).isoformat(timespec="seconds"),
    }


class LaunchFeed:
    def __init__(self):
        self.lock = Lock()
        self.started = False
        self.status = "connecting"
        self.launches = OrderedDict()

    def snapshot(self):
        with self.lock:
            if not self.started:
                self.started = True
                Thread(target=self.run, name="pumpportal-launches", daemon=True).start()
            return {
                "source": SOURCE,
                "status": self.status,
                "launches": list(reversed(self.launches.values())),
            }

    def set_status(self, status):
        with self.lock:
            self.status = status

    def handle_message(self, message):
        try:
            event = json.loads(message)
        except (ValueError, RecursionError):
            return
        if not isinstance(event, dict):
            return

        launch = parse_launch(event)
        if launch is None:
            if event.get("message") == "Successfully subscribed to token creation events.":
                self.set_status("live")
            return

        with self.lock:
            self.status = "live"
            mint = launch["mint"]
            if mint not in self.launches:
                self.launches[mint] = launch
                if len(self.launches) > MAX_LAUNCHES:
                    self.launches.popitem(last=False)

    def run(self):
        try:
            from websockets.exceptions import WebSocketException
            from websockets.sync.client import connect
        except ImportError:
            self.set_status("unavailable")
            return

        delay = 1
        while True:
            started = monotonic()
            try:
                with connect(FEED_URL, open_timeout=8, close_timeout=2, max_size=65_536) as socket:
                    socket.send(json.dumps({"method": "subscribeNewToken"}))
                    while True:
                        self.handle_message(socket.recv(timeout=30))
            except (OSError, WebSocketException):
                self.set_status("reconnecting")

            if monotonic() - started >= 30:
                delay = 1
            sleep(delay)
            delay = min(delay * 2, 60)


launch_feed = LaunchFeed()
