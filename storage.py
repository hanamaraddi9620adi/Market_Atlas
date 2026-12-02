import gzip
import json
import sqlite3
from contextlib import contextmanager

from engine import rank_board


def pack(value):
    return gzip.compress(json.dumps(value, separators=(",", ":"), allow_nan=False).encode(), compresslevel=3)


def unpack(value):
    return json.loads(gzip.decompress(value))


class Store:
    def __init__(self, path):
        self.path = path
        self.path.parent.mkdir(exist_ok=True, parents=True)
        with self.connect() as db:
            db.executescript("""
                PRAGMA journal_mode=WAL;
                CREATE TABLE IF NOT EXISTS sessions (
                    id TEXT PRIMARY KEY, day TEXT NOT NULL, start INTEGER NOT NULL,
                    end INTEGER NOT NULL, source TEXT NOT NULL, instruments TEXT NOT NULL
                );
                CREATE TABLE IF NOT EXISTS revisions (
                    id INTEGER PRIMARY KEY, session_id TEXT NOT NULL REFERENCES sessions(id),
                    minute INTEGER NOT NULL, published INTEGER NOT NULL, board BLOB
                );
                CREATE INDEX IF NOT EXISTS revision_lookup ON revisions(session_id, minute, id);
                CREATE TABLE IF NOT EXISTS candles (
                    session_id TEXT NOT NULL REFERENCES sessions(id), symbol TEXT NOT NULL,
                    ts INTEGER NOT NULL, revision INTEGER NOT NULL REFERENCES revisions(id),
                    open REAL NOT NULL, high REAL NOT NULL, low REAL NOT NULL,
                    close REAL NOT NULL, volume INTEGER NOT NULL,
                    PRIMARY KEY(session_id, symbol, ts, revision)
                );
                CREATE TABLE IF NOT EXISTS latest_candles (
                    session_id TEXT NOT NULL, symbol TEXT NOT NULL, ts INTEGER NOT NULL,
                    revision INTEGER NOT NULL,
                    PRIMARY KEY(session_id, symbol, ts),
                    FOREIGN KEY(session_id, symbol, ts, revision) REFERENCES candles(session_id, symbol, ts, revision)
                );
                CREATE TABLE IF NOT EXISTS records (
                    kind TEXT NOT NULL, id TEXT NOT NULL, body TEXT NOT NULL,
                    PRIMARY KEY(kind,id)
                );
                CREATE TABLE IF NOT EXISTS alert_events (
                    alert_id TEXT NOT NULL, session_id TEXT NOT NULL, minute INTEGER NOT NULL, body TEXT NOT NULL,
                    PRIMARY KEY(alert_id, session_id, minute)
                );
            """)

    @contextmanager
    def connect(self):
        db = sqlite3.connect(self.path, timeout=20)
        db.row_factory = sqlite3.Row
        db.execute("PRAGMA foreign_keys=ON")
        try:
            with db:
                yield db
        finally:
            db.close()

    def create_session(self, session_id, day, start, end, source, instruments):
        with self.connect() as db:
            db.execute("INSERT OR IGNORE INTO sessions VALUES(?,?,?,?,?,?)",
                       (session_id, day, start, end, source, json.dumps(instruments)))

    def session(self, session_id):
        with self.connect() as db:
            row = db.execute("SELECT * FROM sessions WHERE id=?", (session_id,)).fetchone()
        if row:
            return dict(row) | {"instruments": json.loads(row["instruments"])}

    def sessions(self):
        with self.connect() as db:
            rows = db.execute("""SELECT s.id,s.day,s.start,s.end,s.source,MAX(r.minute) AS minute
                       FROM sessions s JOIN revisions r ON s.id=r.session_id
                       GROUP BY s.id ORDER BY s.day DESC, s.id""").fetchall()
        return [dict(row) for row in rows]

    def latest_live(self):
        return next((s for s in self.sessions() if s["source"] == "upstox"), None)

    def latest_revision(self, session_id):
        with self.connect() as db:
            row = db.execute("SELECT id,minute,published FROM revisions WHERE session_id=? ORDER BY id DESC LIMIT 1",
                             (session_id,)).fetchone()
        return dict(row) if row else None

    def revision(self, session_id, minute=None, identifier=None):
        with self.connect() as db:
            if identifier is not None:
                row = db.execute("SELECT * FROM revisions WHERE session_id=? AND id=?", (session_id, identifier)).fetchone()
            elif minute is None:
                row = db.execute("SELECT * FROM revisions WHERE session_id=? ORDER BY id DESC LIMIT 1", (session_id,)).fetchone()
            else:
                row = db.execute("SELECT * FROM revisions WHERE session_id=? AND minute=? ORDER BY id LIMIT 1",
                                 (session_id, minute)).fetchone()
        if not row:
            return None
        return dict(row) | {"board": unpack(row["board"])}

    def _dataset(self, db, session, cutoff=None, symbol=None):
        sid = session["id"]
        params = [sid]
        select = "SELECT c.symbol,c.ts,c.open,c.high,c.low,c.close,c.volume FROM candles c"
        if cutoff is None:
            select += " JOIN latest_candles l USING(session_id,symbol,ts,revision) WHERE c.session_id=?"
        else:
            select += """ WHERE c.session_id=? AND c.revision=(SELECT max(h.revision) FROM candles h
                         WHERE h.session_id=c.session_id AND h.symbol=c.symbol AND h.ts=c.ts AND h.revision<=?)"""
            params.append(cutoff)
        if symbol:
            select += " AND c.symbol=?"
            params.append(symbol)
        bars = {}
        for row in db.execute(select + " ORDER BY c.symbol, c.ts", params):
            bars.setdefault(row[0], []).append(list(row)[1:])
        return session | {"bars": bars}

    def dataset(self, session, cutoff=None, symbol=None):
        with self.connect() as db:
            return self._dataset(db, session, cutoff, symbol)

    def publish(self, session, incoming, minute, published):
        sid = session["id"]
        with self.connect() as db:
            db.execute("BEGIN IMMEDIATE")
            last = db.execute("SELECT id,minute FROM revisions WHERE session_id=? ORDER BY id DESC LIMIT 1", (sid,)).fetchone()
            if last and last["minute"] > minute:
                return None
            changed = []
            for symbol, rows in incoming.items():
                if symbol not in session["instruments"] or not rows:
                    continue
                low, high = min(r[0] for r in rows), max(r[0] for r in rows)
                existing = {r[0]: list(r)[1:] for r in db.execute(
                    """SELECT c.ts,c.open,c.high,c.low,c.close,c.volume FROM candles c
                       JOIN latest_candles l USING(session_id,symbol,ts,revision)
                       WHERE c.session_id=? AND c.symbol=? AND c.ts BETWEEN ? AND ?""",
                    (sid, symbol, low, high))}
                changed.extend((symbol, row) for row in rows if existing.get(row[0]) != row[1:])
            if not changed and (not last or last["minute"] == minute):
                return None
            token = db.execute("INSERT INTO revisions(session_id,minute,published) VALUES(?,?,?)",
                               (sid, minute, published)).lastrowid
            db.executemany("INSERT INTO candles VALUES(?,?,?,?,?,?,?,?,?)",
                           ((sid, symbol, row[0], token, *row[1:]) for symbol, row in changed))
            db.executemany("""INSERT INTO latest_candles VALUES(?,?,?,?) ON CONFLICT(session_id,symbol,ts)
                           DO UPDATE SET revision=excluded.revision""",
                           ((sid, symbol, row[0], token) for symbol, row in changed))
            board = rank_board(self._dataset(db, session), minute)
            db.execute("UPDATE revisions SET board=? WHERE id=?", (pack(board), token))
            return board | {"revision": token, "published_at": published}

    def records(self, kind):
        with self.connect() as db:
            return [json.loads(r["body"]) for r in db.execute("SELECT body FROM records WHERE kind=? ORDER BY rowid DESC", (kind,))]

    def record(self, kind, record_id, body):
        with self.connect() as db:
            db.execute("""INSERT INTO records VALUES(?,?,?) ON CONFLICT(kind,id)
                         DO UPDATE SET body=excluded.body""", (kind, record_id, json.dumps(body)))
        return body

    def alter(self, kind, record_id, transform):
        with self.connect() as db:
            db.execute("BEGIN IMMEDIATE")
            row = db.execute("SELECT body FROM records WHERE kind=? AND id=?", (kind, record_id)).fetchone()
            if row:
                body = transform(json.loads(row["body"]))
                db.execute("UPDATE records SET body=? WHERE kind=? AND id=?", (json.dumps(body), kind, record_id))
                return body

    def remove(self, kind, record_id):
        with self.connect() as db:
            db.execute("DELETE FROM records WHERE kind=? AND id=?", (kind, record_id))

    def alert_event(self, alert_id, session_id, minute, event):
        with self.connect() as db:
            db.execute("INSERT OR IGNORE INTO alert_events VALUES(?,?,?,?)", (alert_id, session_id, minute, json.dumps(event)))

    def alert_history(self):
        with self.connect() as db:
            return [json.loads(row["body"]) for row in db.execute("SELECT body FROM alert_events ORDER BY rowid DESC LIMIT 100")]

    def alert_cursor(self):
        with self.connect() as db:
            return db.execute("SELECT coalesce(max(rowid), 0) FROM alert_events").fetchone()[0]
