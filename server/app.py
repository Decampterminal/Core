"""decapm HTTP JSON API. Serve the frontend separately."""

import hashlib
import json
import os
import re
import secrets
import sqlite3
from contextlib import closing, contextmanager
from datetime import UTC, datetime, timedelta
from decimal import Decimal, InvalidOperation
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, unquote, urlsplit
from uuid import uuid4

from demo import CHANNELS, TOKENS
from launches import launch_feed

LAMPORTS_PER_SOL = 1_000_000_000
PAPER_BALANCE = 1000 * LAMPORTS_PER_SOL
DEFAULT_ORIGINS = "http://127.0.0.1:5173,http://localhost:5173"
DEFAULT_SERVER = "afterbell"
CHANNEL_IDS = {channel["id"] for channel in CHANNELS}
CLIENT_ID = re.compile(r"[a-zA-Z0-9_-]{1,80}")
ADDRESS_PATTERN = re.compile(r"(?<![A-Za-z0-9])[1-9A-HJ-NP-Za-km-z]{32,44}(?![A-Za-z0-9])")
TOKENS_BY_ADDRESS = {token["address"]: token for token in TOKENS.values()}


class RequestError(Exception):
    def __init__(self, message, status=400):
        super().__init__(message)
        self.status = status


def token_for(identifier):
    if not isinstance(identifier, str):
        raise RequestError("Choose a sample token.")
    token = TOKENS_BY_ADDRESS.get(identifier)
    if token:
        return token
    normalized = identifier.removeprefix("$").casefold()
    token = next((item for item in TOKENS.values()
                  if normalized in (item["id"], item["symbol"].casefold(), item["name"].casefold())), None)
    if not token:
        raise RequestError("That token is not in the sample market.", 404)
    return token


def channel_for(data):
    channel_id = data.get("channelId")
    if not isinstance(channel_id, str) or channel_id not in CHANNEL_IDS:
        raise RequestError("Choose an existing channel.")
    return channel_id


def timestamp(value=None):
    return (value if value is not None else datetime.now(UTC)).isoformat(timespec="milliseconds")


def sol_amount(data, minimum):
    value = data.get("amount")
    error = f"Enter an amount from {minimum} to 1000 SOL with up to 9 decimal places."
    if type(value) not in (int, float):
        raise RequestError(error)
    try:
        amount = Decimal(str(value))
        if not amount.is_finite() or not Decimal(str(minimum)) <= amount <= 1000:
            raise RequestError(error)
        lamports = amount * LAMPORTS_PER_SOL
    except InvalidOperation:
        raise RequestError(error) from None
    if lamports != int(lamports):
        raise RequestError(error)
    return int(lamports)


def bounded_integer(data, name, low, high, label):
    value = data.get(name)
    if type(value) is not int or not low <= value <= high:
        raise RequestError(f"{label} must be between {low} and {high}.")
    return value


def display_name(client):
    if client == "demo":
        return "You"
    tag = hashlib.sha256(client.encode()).hexdigest()[:6]
    return f"Trader {tag}"


class Store:
    def __init__(self, path):
        self.path = path
        self.path.parent.mkdir(parents=True, exist_ok=True)
        with closing(sqlite3.connect(self.path, timeout=5)) as db:
            db.execute("PRAGMA journal_mode = WAL")
        with self.connection() as db:
            db.executescript("""
                CREATE TABLE IF NOT EXISTS messages (
                    id TEXT PRIMARY KEY, channelId TEXT NOT NULL, author TEXT NOT NULL,
                    initials TEXT NOT NULL, color TEXT NOT NULL, text TEXT NOT NULL,
                    tokenId TEXT, createdAt TEXT NOT NULL
                );
                CREATE TABLE IF NOT EXISTS splits (
                    id TEXT PRIMARY KEY, channelId TEXT NOT NULL, tokenId TEXT NOT NULL,
                    lamports INTEGER NOT NULL, seats INTEGER NOT NULL,
                    expiresAt TEXT NOT NULL, createdAt TEXT NOT NULL
                );
                CREATE TABLE IF NOT EXISTS trades (
                    id TEXT PRIMARY KEY, channelId TEXT NOT NULL, tokenId TEXT NOT NULL,
                    lamports INTEGER NOT NULL, createdAt TEXT NOT NULL, clientId TEXT NOT NULL,
                    splitId TEXT REFERENCES splits(id), UNIQUE(splitId, clientId)
                );
                CREATE INDEX IF NOT EXISTS trades_client ON trades(clientId);
                CREATE TABLE IF NOT EXISTS servers (
                    id TEXT PRIMARY KEY, name TEXT NOT NULL, inviteCode TEXT UNIQUE
                );
                CREATE TABLE IF NOT EXISTS server_members (
                    serverId TEXT NOT NULL REFERENCES servers(id), clientId TEXT NOT NULL,
                    PRIMARY KEY(serverId, clientId)
                );
            """)
        now = datetime.now(UTC)
        seed = [
            ("welcome-calls", "calls", "Mira", "M", "#ab9af5",
             "Drop a Solana address with your thesis. The desk will attach a token card for sample markets.",
             None, timestamp(now - timedelta(minutes=2))),
            ("sample-jupiter", "calls", "Sol", "S", "#98c8a4",
             "Watching liquidity on Jupiter before the next move. " + TOKENS["jup"]["address"],
             "jup", timestamp(now - timedelta(minutes=1))),
            ("welcome-desk", "desk", "Mira", "M", "#ab9af5",
             "Use this channel to compare notes. Share token calls in #calls.",
             None, timestamp(now - timedelta(minutes=2))),
        ]
        with self.connection(write=True) as db:
            db.execute("INSERT OR IGNORE INTO servers VALUES (?, ?, NULL)", (DEFAULT_SERVER, "decapm"))
            # Existing databases contain only the original public workspace.
            for table in ("messages", "splits", "trades"):
                columns = {column["name"] for column in db.execute(f"PRAGMA table_info({table})")}
                if "serverId" not in columns:
                    db.execute(f"ALTER TABLE {table} ADD COLUMN serverId TEXT NOT NULL DEFAULT 'afterbell'")
                db.execute(f"CREATE INDEX IF NOT EXISTS {table}_server ON {table}(serverId)")
            db.executemany("""INSERT OR IGNORE INTO messages
                           (id, channelId, author, initials, color, text, tokenId, createdAt)
                           VALUES (?, ?, ?, ?, ?, ?, ?, ?)""", seed)

    @contextmanager
    def connection(self, *, write=False):
        db = sqlite3.connect(self.path, timeout=5)
        db.row_factory = sqlite3.Row
        try:
            db.execute("PRAGMA foreign_keys = ON")
            db.execute("BEGIN IMMEDIATE" if write else "BEGIN")
            with db:
                yield db
        finally:
            db.close()

    @staticmethod
    def require_server(db, client, server_id):
        if not isinstance(server_id, str) or len(server_id) > 32:
            raise RequestError("That server could not be found.", 404)
        server = db.execute("""
            SELECT s.id, s.name, s.inviteCode
            FROM servers s LEFT JOIN server_members m ON s.id = m.serverId AND m.clientId = ?
            WHERE s.id = ? AND (s.id = ? OR m.clientId IS NOT NULL)
        """, (client, server_id, DEFAULT_SERVER)).fetchone()
        if server is None:
            raise RequestError("That server could not be found.", 404)
        return dict(server)

    @staticmethod
    def require_browser(client):
        if client == "demo":
            raise RequestError("Open decapm in a browser to use an invite-only server.")

    def create_server(self, client, data):
        self.require_browser(client)
        raw_name = data.get("name")
        name = " ".join(raw_name.split()) if isinstance(raw_name, str) else ""
        if not 0 < len(name) <= 48 or not name.isprintable():
            raise RequestError("Enter a server name between 1 and 48 characters.")
        server = {"id": uuid4().hex, "name": name, "inviteCode": secrets.token_urlsafe(18)}
        with self.connection(write=True) as db:
            db.execute("INSERT INTO servers VALUES (:id, :name, :inviteCode)", server)
            db.execute("INSERT INTO server_members VALUES (?, ?)", (server["id"], client))
        return server

    def join_server(self, client, data):
        self.require_browser(client)
        raw_code = data.get("code")
        code = raw_code.strip() if isinstance(raw_code, str) else ""
        if not re.fullmatch(r"[A-Za-z0-9_-]{24}", code):
            raise RequestError("That invite could not be found.", 404)
        with self.connection(write=True) as db:
            server = db.execute("SELECT id, name, inviteCode FROM servers WHERE inviteCode = ?", (code,)).fetchone()
            if server is None:
                raise RequestError("That invite could not be found.", 404)
            db.execute("INSERT OR IGNORE INTO server_members VALUES (?, ?)", (server["id"], client))
        return dict(server)

    def workspace(self, client, server_id=DEFAULT_SERVER):
        with self.connection() as db:
            server = self.require_server(db, client, server_id)
            servers = [dict(row) for row in db.execute("""
                SELECT s.id, s.name
                FROM servers s LEFT JOIN server_members m ON s.id = m.serverId AND m.clientId = ?
                WHERE s.id = ? OR m.clientId IS NOT NULL
                ORDER BY s.rowid
            """, (client, DEFAULT_SERVER))]
            messages = [dict(row) for row in db.execute("""
                SELECT id, channelId, tokenId, text, createdAt, serverId, author, initials, color
                FROM messages WHERE serverId = ? ORDER BY rowid
            """, (server_id,))]
            trades = [self.trade_json(row) for row in db.execute(
                "SELECT * FROM trades WHERE clientId = ? AND serverId = ? ORDER BY rowid", (client, server_id))]
            splits = [self.split_json(row) for row in self.split_rows(db, client, server_id=server_id)]
        return {
            "server": server,
            "servers": servers,
            "settings": {"displayName": display_name(client)},
            "channels": CHANNELS,
            "tokens": list(TOKENS.values()),
            "messages": messages,
            "splits": splits,
            "trades": trades,
        }

    def message(self, client, data):
        channel_id = channel_for(data)
        text = data.get("text")
        if not isinstance(text, str) or not 0 < len(text.strip()) <= 2000:
            raise RequestError("Enter a message between 1 and 2,000 characters.")
        text = text.strip()
        token = next((TOKENS_BY_ADDRESS[address] for address in ADDRESS_PATTERN.findall(text)
                      if address in TOKENS_BY_ADDRESS), None)
        author = display_name(client)
        message = {
            "id": uuid4().hex, "channelId": channel_id, "author": author,
            "initials": author[0], "color": "#c6fa82", "text": text,
            "tokenId": token["id"] if token else None, "createdAt": timestamp(),
            "serverId": data.get("serverId", DEFAULT_SERVER),
        }
        with self.connection(write=True) as db:
            self.require_server(db, client, message["serverId"])
            db.execute("""INSERT INTO messages
                          (id, channelId, author, initials, color, text, tokenId, createdAt, serverId)
                          VALUES (:id, :channelId, :author, :initials, :color,
                                  :text, :tokenId, :createdAt, :serverId)""", message)
        return message

    @staticmethod
    def trade_json(row):
        return {
            "id": row["id"], "channelId": row["channelId"], "tokenId": row["tokenId"],
            "amount": row["lamports"] / LAMPORTS_PER_SOL, "createdAt": row["createdAt"],
            "splitId": row["splitId"], "serverId": row["serverId"],
        }

    def record_trade(self, db, client, server_id, channel_id, token_id, amount, split_id=None):
        spent = db.execute("SELECT COALESCE(SUM(lamports), 0) FROM trades WHERE clientId = ?", (client,)).fetchone()[0]
        if amount > PAPER_BALANCE - spent:
            raise RequestError("Your simulated SOL balance is too low.", 409)
        row = {
            "id": uuid4().hex, "channelId": channel_id, "tokenId": token_id, "lamports": amount,
            "createdAt": timestamp(), "clientId": client, "splitId": split_id, "serverId": server_id,
        }
        db.execute("""INSERT INTO trades(id, channelId, tokenId, lamports, createdAt, clientId, splitId, serverId)
                      VALUES (:id, :channelId, :tokenId, :lamports, :createdAt, :clientId, :splitId, :serverId)""", row)
        return self.trade_json(row)

    def trade(self, client, data):
        channel_id = channel_for(data)
        token = token_for(data.get("tokenId"))
        amount = sol_amount(data, .000001)
        server_id = data.get("serverId", DEFAULT_SERVER)
        with self.connection(write=True) as db:
            self.require_server(db, client, server_id)
            return self.record_trade(db, client, server_id, channel_id, token["id"], amount)

    @staticmethod
    def split_rows(db, client, *, split_id=None, server_id=None):
        return db.execute("""
            SELECT s.*, COUNT(t.id) AS joined, COALESCE(MAX(t.clientId = ?), 0) AS joinedByYou
            FROM splits s LEFT JOIN trades t ON t.splitId = s.id
            WHERE (? IS NULL OR s.id = ?) AND (? IS NULL OR s.serverId = ?)
            GROUP BY s.id ORDER BY s.rowid
        """, (client, split_id, split_id, server_id, server_id))

    @staticmethod
    def split_json(row):
        return {
            "id": row["id"], "channelId": row["channelId"], "tokenId": row["tokenId"],
            "amount": row["lamports"] / LAMPORTS_PER_SOL, "seats": row["seats"],
            "joined": row["joined"], "joinedByYou": bool(row["joinedByYou"]),
            "expiresAt": row["expiresAt"], "createdAt": row["createdAt"], "serverId": row["serverId"],
        }

    def split(self, client, data):
        channel_id = channel_for(data)
        token = token_for(data.get("tokenId"))
        amount = sol_amount(data, .01)
        seats = bounded_integer(data, "seats", 2, 12, "Seats")
        duration = bounded_integer(data, "durationMinutes", 1, 120, "Window")
        split_id = uuid4().hex
        server_id = data.get("serverId", DEFAULT_SERVER)
        now = datetime.now(UTC)
        with self.connection(write=True) as db:
            self.require_server(db, client, server_id)
            db.execute("""INSERT INTO splits(id, channelId, tokenId, lamports, seats, expiresAt, createdAt, serverId)
                          VALUES (?, ?, ?, ?, ?, ?, ?, ?)""",
                       (split_id, channel_id, token["id"], amount, seats,
                        timestamp(now + timedelta(minutes=duration)), timestamp(now), server_id))
            return self.split_json(self.split_rows(db, client, split_id=split_id).fetchone())

    def join(self, client, split_id):
        with self.connection(write=True) as db:
            split = self.split_rows(db, client, split_id=split_id).fetchone()
            if split is None:
                raise RequestError("That split could not be found.", 404)
            self.require_server(db, client, split["serverId"])
            if split["joinedByYou"]:
                raise RequestError("You already joined this split.", 409)
            if split["expiresAt"] <= timestamp() or split["joined"] >= split["seats"]:
                raise RequestError("This split is closed.", 409)
            amount, remainder = divmod(split["lamports"], split["seats"])
            amount += int(split["joined"] < remainder)
            trade = self.record_trade(db, client, split["serverId"], split["channelId"],
                                      split["tokenId"], amount, split_id)
            return self.split_json(self.split_rows(db, client, split_id=split_id).fetchone()), trade


def make_handler(store, origins):
    class Handler(BaseHTTPRequestHandler):
        def send_json(self, status, value=None):
            body = b"" if value is None else json.dumps(value, ensure_ascii=False, allow_nan=False).encode()
            self.send_response(status)
            self.send_header("Content-Type", "application/json; charset=utf-8")
            self.send_header("Content-Length", str(len(body)))
            self.send_header("Cache-Control", "no-store")
            self.send_header("X-Content-Type-Options", "nosniff")
            self.send_header("Vary", "Origin")
            origin = self.headers.get("Origin")
            if origin in origins:
                self.send_header("Access-Control-Allow-Origin", origin)
                if self.command == "OPTIONS":
                    self.send_header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
                    self.send_header("Access-Control-Allow-Headers", "Content-Type, X-Afterbell-Client")
                    self.send_header("Access-Control-Max-Age", "600")
            try:
                self.end_headers()
                if body:
                    self.wfile.write(body)
            except (ConnectionResetError, BrokenPipeError):
                return

        def read_json(self):
            if self.headers.get_content_type() != "application/json":
                raise RequestError("Send a JSON object.", 415)
            try:
                size = int(self.headers.get("Content-Length", "0"))
                if not 0 < size <= 16384:
                    raise RequestError("Request body size is invalid.", 413)
                data = json.loads(self.rfile.read(size))
            except (ValueError, RecursionError):
                raise RequestError("Invalid JSON.") from None
            if not isinstance(data, dict):
                raise RequestError("Send a JSON object.")
            return data

        def dispatch(self):
            origin = self.headers.get("Origin")
            if origin is not None and origin not in origins:
                raise RequestError("This frontend origin is not allowed.", 403)
            location = urlsplit(self.path)
            path = location.path
            if not path.startswith("/api/"):
                raise RequestError("API route not found.", 404)
            if self.command == "OPTIONS":
                return 204, None
            client = self.headers.get("X-Afterbell-Client", "demo")
            if not CLIENT_ID.fullmatch(client):
                raise RequestError("Demo client ID is invalid.")
            if self.command == "GET":
                if path == "/api/health":
                    return 200, {"ok": True}
                if path == "/api/workspace":
                    try:
                        query = parse_qs(location.query, max_num_fields=20)
                    except ValueError:
                        raise RequestError("Invalid workspace query.") from None
                    return 200, store.workspace(client, query.get("server", [DEFAULT_SERVER])[-1])
                if path == "/api/launches":
                    return 200, launch_feed.snapshot()
                if path.startswith("/api/tokens/"):
                    return 200, {"token": token_for(unquote(path.removeprefix("/api/tokens/")))}
            if self.command == "POST":
                if path == "/api/messages":
                    return 201, {"message": store.message(client, self.read_json())}
                if path == "/api/trades":
                    return 201, {"trade": store.trade(client, self.read_json())}
                if path == "/api/splits":
                    return 201, {"split": store.split(client, self.read_json())}
                if path == "/api/servers":
                    return 201, {"server": store.create_server(client, self.read_json())}
                if path == "/api/servers/join":
                    return 200, {"server": store.join_server(client, self.read_json())}
                match = re.fullmatch(r"/api/splits/([a-f0-9]{32})/join", path)
                if match:
                    self.read_json()
                    split, trade = store.join(client, match[1])
                    return 201, {"split": split, "trade": trade}
            raise RequestError("API route not found.", 404)

        def handle_api(self):
            try:
                status, value = self.dispatch()
            except RequestError as exc:
                status, value = exc.status, {"error": str(exc)}
            except sqlite3.Error as exc:
                self.log_error("Database request failed: %s", type(exc).__name__)
                status, value = 500, {"error": "The desk could not save this request."}
            self.send_json(status, value)

        do_GET = do_POST = do_OPTIONS = handle_api

    return Handler


def main():
    default_path = Path(__file__).resolve().parent / "afterbell.sqlite3"
    database = Path(os.environ.get("AFTERBELL_DB", default_path)).expanduser()
    origins = {value.strip() for value in os.environ.get("AFTERBELL_FRONTEND_ORIGINS", DEFAULT_ORIGINS).split(",")
               if value.strip()}
    host = os.environ.get("AFTERBELL_HOST", "127.0.0.1")
    port = int(os.environ.get("AFTERBELL_PORT", "8000"))
    with ThreadingHTTPServer((host, port), make_handler(Store(database), origins)) as server:
        print(f"decapm API listening on http://{host}:{server.server_port}", flush=True)
        try:
            server.serve_forever()
        except KeyboardInterrupt:
            pass


if __name__ == "__main__":
    main()
