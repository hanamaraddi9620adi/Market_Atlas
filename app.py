import asyncio
import csv
import io
import json
import logging
import math
import os
import re
import sqlite3
import threading
import time
from contextlib import asynccontextmanager
from datetime import date, datetime, timedelta
from functools import lru_cache
from pathlib import Path
from uuid import uuid4

from dotenv import load_dotenv
from fastapi import FastAPI, HTTPException, Query, Request
from fastapi.responses import FileResponse, JSONResponse, StreamingResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field

from engine import DEMO_DATE, IST, RULE_VERSION, SECTOR_BY_SYMBOL, chart_for, epoch, make_demo, rank_board
from providers import DeepSeek, ProviderError, Upstox, parse_candle
from storage import Store


ROOT = Path(__file__).resolve().parent
load_dotenv(ROOT / ".env")
STORE = Store(Path(os.environ.get("ATLAS_DB_PATH", ROOT / "data" / "atlas.sqlite3")))
DEMO = make_demo()
UPSTOX_TOKEN = os.environ.get("UPSTOX_ANALYTICS_TOKEN", "").strip()
NVIDIA_KEY = os.environ.get("NVIDIA_API_KEY", "").strip()
NVIDIA_MODEL = os.environ.get("NVIDIA_MODEL", "").strip()
LOG = logging.getLogger("market_atlas")
SYMBOL = re.compile(r"[A-Z0-9&_.-]{1,25}")


def config_object(path):
    file = ROOT / path
    if not file.is_file():
        return {}
    value = json.loads(file.read_text(encoding="utf-8-sig"))
    if not isinstance(value, dict):
        raise ValueError(f"{file.name} must contain a JSON object.")
    return value


UPSTOX = Upstox(UPSTOX_TOKEN, min(500, max(1, int(os.getenv("UPSTOX_SYMBOL_LIMIT", "300")))),
                config_object(os.getenv("NSE_SESSION_OVERRIDES", "calendar.json")), config_object("sectors.json"))
DEEPSEEK = DeepSeek(NVIDIA_KEY, NVIDIA_MODEL)
LIVE = {"state": "waiting" if UPSTOX_TOKEN else "unconfigured",
        "message": "Waiting for Upstox." if UPSTOX_TOKEN else "Add UPSTOX_ANALYTICS_TOKEN in .env to connect.",
        "changed": 0}
LIVE_LOCK = threading.Lock()


def feed_state(state, message):
    with LIVE_LOCK:
        if (LIVE["state"], LIVE["message"]) != (state, message):
            LIVE.update(state=state, message=message, changed=LIVE["changed"] + 1)


@lru_cache(maxsize=18)
def schedule(day):
    return UPSTOX.schedule(day)


def last_session_day(today, stop):
    for offset in range(1, 10):
        if stop.is_set():
            break
        prior = (today - timedelta(days=offset)).isoformat()
        if bounds := schedule(prior):
            return prior, bounds
    return None, None


def evaluate_alerts(session_id, previous, board):
    if not previous or previous["minute"] != board["minute"] - 1:
        return
    prior = {row["symbol"]: row for row in previous["rows"]}
    current = {row["symbol"]: row for row in board["rows"]}
    for rule in STORE.records("alerts"):
        a, b = prior.get(rule["symbol"]), current.get(rule["symbol"])
        if not a or not b or not a["fresh"] or not b["fresh"]:
            continue
        threshold = rule["threshold"]
        kind = rule["condition"]
        triggered = (a["price"] < threshold <= b["price"] if kind == "above" else
                     a["price"] > threshold >= b["price"] if kind == "below" else
                     b.get("rank", 10000) <= threshold and
                     (a.get("rank", 10000) > threshold or a.get("side") != b.get("side")))
        if triggered:
            STORE.alert_event(rule["id"], session_id, board["minute"],
                              {"symbol": b["symbol"], "condition": kind, "threshold": threshold,
                               "price": b["price"], "rank": b.get("rank"), "as_of": board["as_of"],
                               "revision": board["revision"], "session": session_id})


def feed_worker(stop):
    next_backfill = {}
    next_check = 0
    while not stop.is_set():
        now = int(time.time())
        if now < next_check:
            stop.wait(1)
            continue
        try:
            today = datetime.now(IST).date()
            day = today.isoformat()
            bounds = schedule(day)
            status = "closed" if not bounds or now >= bounds[1] else "preopen" if now < bounds[0] else "live"
            if status != "live" and (not bounds or now < bounds[0]):
                cached = STORE.latest_live()
                if cached:
                    feed_state(status, "Showing the latest saved Upstox session.")
                    next_check = now + 30
                    continue
                day, bounds = last_session_day(today, stop)
                if not bounds:
                    feed_state(status, "No recent NSE session was returned.")
                    next_check = now + 60
                    continue
            start, end = bounds
            sid = "nse-" + day
            # Allow several seconds for the provider to finalize the previous minute.
            minute = min((end - start) // 60, max(0, (now - start - 5) // 60))
            if minute <= 0:
                feed_state("preopen" if now < start else "waiting", "Waiting for the first closed NSE candle.")
                next_check = now + 5
                continue
            session = STORE.session(sid)
            if not session:
                feed_state("syncing", "Loading the NSE universe and historical volatility baselines. First sync can take a few minutes.")
                instruments = UPSTOX.baselines(UPSTOX.universe(), day)
                if stop.is_set():
                    return
                STORE.create_session(sid, day, start, end, "upstox", instruments)
                session = STORE.session(sid)
            before = STORE.latest_revision(sid)
            cutoff = start + minute * 60
            if not before or (status != "live" and before["minute"] < minute):
                feed_state("syncing", "Backfilling closed minute candles from Upstox.")
                received = UPSTOX.backfill(session, cutoff)
                next_backfill[sid] = time.time() + 1200
            elif status != "live":
                feed_state(status, "Showing the final available Upstox board.")
                next_check = now + 30
                continue
            elif minute == before["minute"] and now < next_backfill.get(sid, 0):
                next_check = now + 2
                continue
            elif now >= next_backfill.get(sid, 0):
                received = UPSTOX.backfill(session, cutoff)
                next_backfill[sid] = time.time() + 1200
            else:
                received = UPSTOX.quotes(session, cutoff)
            if stop.is_set():
                return
            if not any(received.values()) and not before:
                raise ProviderError("Upstox has supplied no closed candles for this session yet.")
            previous = STORE.revision(sid) if status == "live" and before else None
            board = STORE.publish(session, received, minute, int(time.time()))
            if board and status == "live":
                evaluate_alerts(sid, previous["board"] if previous else None, board)
            active = board or (previous["board"] if previous else None)
            if status == "live" and active and active["breadth"]["fresh"] < active["breadth"]["total"] * 0.8:
                feed_state("partial", "Upstox coverage is incomplete. Missing names are excluded from current rankings.")
            elif status == "live":
                feed_state("live", "Upstox supplies closed one-minute NSE cash candles.")
            else:
                feed_state(status, "Showing the latest available Upstox session.")
            next_check = int(time.time()) + (2 if status == "live" else 30)
        except ProviderError as exc:
            feed_state("delayed", str(exc))
            next_check = int(time.time()) + 45
        except (ValueError, KeyError, TypeError, OSError, sqlite3.Error):
            LOG.exception("Could not refresh market data")
            feed_state("delayed", "Market sync failed. Check the local console and provider configuration.")
            next_check = int(time.time()) + 60


@asynccontextmanager
async def lifespan(_app):
    stop = threading.Event()
    worker = None
    if UPSTOX_TOKEN:
        worker = threading.Thread(target=feed_worker, args=(stop,), daemon=True)
        worker.start()
    yield
    stop.set()
    if worker:
        await asyncio.to_thread(worker.join, 1)


api = FastAPI(title="Market Atlas", docs_url=None, redoc_url=None, openapi_url=None, lifespan=lifespan)


@api.middleware("http")
async def local_only(request, call_next):
    if request.url.hostname not in {"localhost", "127.0.0.1", "::1"}:
        return JSONResponse({"detail": "Market Atlas runs on localhost."}, 403)
    origin = request.headers.get("origin")
    expected = f"{request.url.scheme}://{request.url.netloc}"
    if request.headers.get("sec-fetch-site") == "cross-site" or (origin and origin != expected):
        return JSONResponse({"detail": "Cross-origin requests are unavailable."}, 403)
    response = await call_next(request)
    response.headers["X-Content-Type-Options"] = "nosniff"
    response.headers["X-Frame-Options"] = "DENY"
    response.headers["Referrer-Policy"] = "no-referrer"
    response.headers["Content-Security-Policy"] = (
        "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; "
        "img-src 'self' data:; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'"
    )
    if request.url.path.startswith("/v1/"):
        response.headers["Cache-Control"] = "no-store"
    return response


@api.get("/")
def index():
    return FileResponse(ROOT / "web" / "index.html")


@api.get("/v1/status")
def status():
    with LIVE_LOCK:
        health = dict(LIVE)
    return {"feed": health, "upstox_configured": bool(UPSTOX_TOKEN),
            "ai_configured": bool(NVIDIA_KEY), "ai_model": NVIDIA_MODEL or None,
            "rules": RULE_VERSION, "live_session": STORE.latest_live(), "alert_cursor": STORE.alert_cursor()}


def get_dataset(sid):
    if sid == "demo":
        return DEMO | {"id": "demo", "source": "demo"}
    session = STORE.session(sid)
    if not session:
        raise HTTPException(404, "Session unavailable. Connect Upstox or open the demo.")
    return session


def minutes(session):
    return (session["end"] - session["start"]) // 60


@lru_cache(maxsize=50)
def demo_board(minute):
    return rank_board(DEMO, minute)


@api.get("/v1/sessions")
def sessions():
    return [{"id": "demo", "day": DEMO_DATE, "source": "demo", "minute": 375,
             "start": DEMO["start"], "end": DEMO["end"]}, *STORE.sessions()]


@api.get("/v1/board")
def board(session: str = "demo", minute: int | None = Query(None, ge=1),
          latest: bool = False, revision: int | None = Query(None, ge=1)):
    selected = get_dataset(session)
    if session == "demo":
        target = min(minute or (375 if latest else 245), 375)
        return demo_board(target) | {"session": session, "source": "demo", "day": DEMO_DATE,
                                    "timeline": "demo", "max_minute": 375, "revision": None}
    recent = STORE.revision(session)
    if not recent:
        raise HTTPException(409, "This session is still syncing.")
    target = min(minute or recent["minute"], recent["minute"])
    saved = STORE.revision(session, identifier=revision) if revision else (recent if minute is None else STORE.revision(session, target))
    if revision and not saved:
        raise HTTPException(404, "The saved revision is unavailable for this session.")
    if saved and (minute is None or saved["minute"] == target):
        result = saved["board"] | {"revision": saved["id"], "published_at": saved["published"],
                                  "timeline": "recorded" if selected["source"] == "upstox" else "reconstructed"}
    else:
        cutoff = saved["id"] if saved else recent["id"]
        result = rank_board(STORE.dataset(selected, cutoff), target) | {
            "revision": cutoff, "timeline": "reconstructed", "published_at": None}
    return result | {"session": session, "source": selected["source"], "day": selected["day"], "max_minute": recent["minute"]}


@api.get("/v1/chart/{symbol}")
def chart(symbol: str, session: str = "demo", minute: int | None = Query(None, ge=1),
          interval: int = Query(5, ge=1, le=5), revision: int | None = Query(None, ge=1)):
    if interval not in {1, 5}:
        raise HTTPException(422, "Select a one- or five-minute interval.")
    selected = get_dataset(session)
    if symbol not in selected["instruments"]:
        raise HTTPException(404, "Symbol is unavailable in this session.")
    if session == "demo":
        source = DEMO
        target = min(minute or 245, 375)
    else:
        recent = STORE.latest_revision(session)
        if not recent:
            raise HTTPException(409, "This session is still syncing.")
        target = min(minute or recent["minute"], recent["minute"], minutes(selected))
        if revision and not STORE.revision(session, identifier=revision):
            raise HTTPException(422, "Revision is unavailable.")
        source = STORE.dataset(selected, revision or recent["id"], symbol)
    return chart_for(source, symbol, target, interval)


@api.get("/v1/stream")
async def stream(request: Request):
    async def generate():
        last_id = request.headers.get("last-event-id", "")
        previous = last_id
        for tick in range(600):
            if await request.is_disconnected():
                return
            value = await asyncio.to_thread(status)
            live = value["live_session"]
            rev = await asyncio.to_thread(STORE.latest_revision, live["id"]) if live else None
            key = f"{rev['id'] if rev else 0}-{value['feed']['changed']}-{value['alert_cursor']}"
            if previous != key:
                yield f"id: {key}\nevent: update\ndata: {json.dumps(value)}\n\n"
                previous = key
            elif tick % 8 == 0:
                yield ": keepalive\n\n"
            await asyncio.sleep(2)
    return StreamingResponse(generate(), media_type="text/event-stream", headers={"X-Accel-Buffering": "no"})


class WatchInput(BaseModel):
    symbol: str = Field(min_length=1, max_length=25)


class JournalInput(WatchInput):
    side: str
    entry: float = Field(gt=0, le=10_000_000)
    exit: float | None = Field(None, gt=0, le=10_000_000)
    quantity: int = Field(gt=0, le=1_000_000)
    fees: float = Field(0, ge=0, le=10_000_000)
    opened: date
    closed: date | None = None
    tag: str = Field("", max_length=80)
    note: str = Field("", max_length=2500)
    session: str | None = Field(None, max_length=70)
    minute: int | None = Field(None, ge=1, le=1000)
    revision: int | None = Field(None, ge=1)


class AlertInput(WatchInput):
    condition: str
    threshold: float = Field(gt=0, le=10_000_000)


class NoteInput(BaseModel):
    title: str = Field(min_length=2, max_length=100)
    body: str = Field(min_length=2, max_length=2500)


class ReplyInput(BaseModel):
    body: str = Field(min_length=1, max_length=1200)


class AIInput(BaseModel):
    question: str = Field(min_length=3, max_length=1600)
    symbol: str | None = Field(None, max_length=25)
    demo_minute: int | None = Field(None, ge=1, le=375)
    note: str | None = Field(None, max_length=2500)


def symbol_or_422(value):
    clean = value.strip().upper()
    if not SYMBOL.fullmatch(clean):
        raise HTTPException(422, "Enter a valid NSE trading symbol.")
    return clean


@api.get("/v1/desk")
def desk():
    return {kind: STORE.records(kind) for kind in ("watchlist", "journal", "alerts", "notes", "lessons")} | {
        "alert_history": STORE.alert_history()}


@api.put("/v1/watchlist")
def watchlist(body: WatchInput):
    symbol = symbol_or_422(body.symbol)
    return STORE.record("watchlist", symbol, {"symbol": symbol})


@api.post("/v1/alerts", status_code=201)
def add_alert(body: AlertInput):
    symbol = symbol_or_422(body.symbol)
    if body.condition not in {"above", "below", "rank"} or (body.condition == "rank" and (body.threshold > 50 or not body.threshold.is_integer())):
        raise HTTPException(422, "Rank alerts accept a whole-number threshold from 1 to 50.")
    identifier = uuid4().hex
    return STORE.record("alerts", identifier, body.model_dump() | {"symbol": symbol, "id": identifier})


def journal_record(body, identifier):
    symbol = symbol_or_422(body.symbol)
    if body.side not in {"long", "short"} or (body.exit is None) != (body.closed is None) or (body.closed and body.closed < body.opened):
        raise HTTPException(422, "Set a valid trade side. An exit price needs a closing date on or after the opening date.")
    if (body.session is None) != (body.minute is None):
        raise HTTPException(422, "Journal replay needs a session and a minute.")
    if body.session and body.session != "demo":
        get_dataset(body.session)
        if body.revision and not STORE.revision(body.session, identifier=body.revision):
            raise HTTPException(404, "The attached board revision is unavailable.")
    pnl = (body.exit - body.entry) * body.quantity * (1 if body.side == "long" else -1) - body.fees if body.exit is not None else None
    return STORE.record("journal", identifier, body.model_dump(mode="json") | {"symbol": symbol, "id": identifier,
                           "pnl": round(pnl, 2) if pnl is not None else None})


@api.post("/v1/journal", status_code=201)
def add_journal(body: JournalInput):
    return journal_record(body, uuid4().hex)


@api.put("/v1/journal/{identifier}")
def edit_journal(identifier: str, body: JournalInput):
    if not any(item["id"] == identifier for item in STORE.records("journal")):
        raise HTTPException(404, "Journal entry unavailable.")
    return journal_record(body, identifier)


@api.delete("/v1/desk/{kind}/{identifier}")
def remove_record(kind: str, identifier: str):
    if kind not in {"watchlist", "journal", "alerts", "notes", "lessons"}:
        raise HTTPException(404, "Desk item unavailable.")
    STORE.remove(kind, identifier)
    return {"removed": True}


@api.post("/v1/notes", status_code=201)
def add_note(body: NoteInput):
    identifier = uuid4().hex
    return STORE.record("notes", identifier, body.model_dump() | {
        "id": identifier, "replies": [], "pinned": False, "created_at": int(time.time())})


@api.put("/v1/notes/{identifier}/pin")
def pin_note(identifier: str):
    updated = STORE.alter("notes", identifier, lambda note: note | {"pinned": not note["pinned"]})
    if not updated:
        raise HTTPException(404, "Desk note unavailable.")
    return updated


@api.post("/v1/notes/{identifier}/replies")
def reply(identifier: str, body: ReplyInput):
    updated = STORE.alter("notes", identifier, lambda note: note | {
        "replies": [*note["replies"], {"body": body.body, "created_at": int(time.time())}]})
    if not updated:
        raise HTTPException(404, "Desk note unavailable.")
    return updated


@api.put("/v1/lessons/{identifier}")
def finish_lesson(identifier: str):
    if identifier not in {"board", "zones", "replay", "journal"}:
        raise HTTPException(404, "Lesson unavailable.")
    return STORE.record("lessons", identifier, {"id": identifier})


@api.get("/v1/options/{symbol}")
def options(symbol: str, expiry: str = "current_month"):
    if not UPSTOX_TOKEN:
        raise HTTPException(503, "Connect the Upstox Analytics Token to load an option chain.")
    if not re.fullmatch(r"\d{4}-\d{2}-\d{2}|(?:current|next|far)_(?:month|week)", expiry):
        raise HTTPException(422, "Enter an expiry date or select an expiry period.")
    live = STORE.latest_live()
    known_indices = {"NIFTY": "NSE_INDEX|Nifty 50", "BANKNIFTY": "NSE_INDEX|Nifty Bank"}
    inst = get_dataset(live["id"])["instruments"] if live else {}
    key = known_indices.get(symbol) or inst.get(symbol, {}).get("key")
    if not key:
        raise HTTPException(404, "Select a symbol from the synced F&O universe.")
    try:
        return {"rows": UPSTOX.options(key, expiry), "source": "Upstox", "fetched_at": int(time.time())}
    except ProviderError as exc:
        raise HTTPException(502, str(exc)) from exc


@api.post("/v1/assistant")
def assistant(body: AIInput):
    if not NVIDIA_KEY:
        raise HTTPException(503, "Add NVIDIA_API_KEY to the local .env file and restart Market Atlas.")
    context = None
    if body.symbol and body.demo_minute:
        row = next((x for x in demo_board(body.demo_minute)["rows"] if x["symbol"] == body.symbol), None)
        if row:
            context = {"symbol": row["symbol"], "minute": body.demo_minute,
                       "score": row["score"], "efficiency": row["efficiency"], "rank": row.get("rank"),
                       "reason": row["reason"], "rule_version": RULE_VERSION}
    try:
        return DEEPSEEK.answer(body.question, context, body.note)
    except ProviderError as exc:
        raise HTTPException(502, str(exc)) from exc


@api.post("/v1/import", status_code=201)
async def import_session(request: Request):
    body = bytearray()
    async for chunk in request.stream():
        if len(body) + len(chunk) > 12 * 1024 * 1024:
            raise HTTPException(413, "CSV limit is 12 MB per session.")
        body.extend(chunk)
    return await asyncio.to_thread(parse_import, body)


def parse_import(body):
    try:
        reader = csv.DictReader(io.StringIO(body.decode("utf-8-sig")))
        if not set(("timestamp", "symbol", "open", "high", "low", "close", "volume")).issubset(reader.fieldnames or []):
            raise ValueError("CSV needs timestamp, symbol, open, high, low, close, volume.")
        rows, metadata, session_day = {}, {}, None
        for raw in reader:
            sym = symbol_or_422(raw.get("symbol", ""))
            bar = parse_candle([raw[x] for x in ("timestamp", "open", "high", "low", "close", "volume")])
            if not bar:
                raise ValueError(f"Invalid candle on CSV line {reader.line_num}.")
            dt = datetime.fromtimestamp(bar[0], IST)
            if session_day and dt.date() != session_day:
                raise ValueError("Import one IST trading date per file.")
            session_day = dt.date()
            entry = rows.setdefault(sym, {})
            if bar[0] in entry and entry[bar[0]] != bar:
                raise ValueError(f"Conflicting duplicate candle on CSV line {reader.line_num}.")
            entry[bar[0]] = bar
            base = float(raw["baseline"]) if raw.get("baseline") else None
            if base is not None and (not math.isfinite(base) or base <= 0):
                raise ValueError("Baseline must be a positive percentage.")
            if sym not in metadata:
                metadata[sym] = {"name": (raw.get("name") or sym)[:100],
                                 "sector": (raw.get("sector") or SECTOR_BY_SYMBOL.get(sym, "Unclassified"))[:55],
                                 "baseline": base}
        if not rows:
            raise ValueError("The CSV contains no candles.")
        day = session_day.isoformat()
        start, end = epoch(day, "09:15"), epoch(day, "15:30")
        times = [ts for entry in rows.values() for ts in entry]
        if min(times) < start or max(times) >= end:
            raise ValueError("CSV candles must be in the 09:15–15:30 IST normal session.")
        identifier = f"import-{day}-{uuid4().hex[:10]}"
        STORE.create_session(identifier, day, start, end, "import", metadata)
        bars = {symbol: sorted(entries.values()) for symbol, entries in rows.items()}
        result = STORE.publish(STORE.session(identifier), bars, (max(times) - start) // 60 + 1, int(time.time()))
        return {"id": identifier, "day": day, "symbols": len(rows), "minute": result["minute"]}
    except (ValueError, TypeError, csv.Error, UnicodeError) as exc:
        raise HTTPException(422, str(exc)) from exc


@api.get("/v1/study")
def study(session: str = "demo"):
    selected = get_dataset(session)
    dataset = selected if session == "demo" else STORE.dataset(selected)
    latest = STORE.latest_revision(session) if session != "demo" else None
    final_minute = latest["minute"] if latest else minutes(selected)
    counts = {side: {"formed": 0, "first_touch": 0, "invalidated": 0, "open_at_end": 0}
              for side in ("bullish", "bearish")}
    for symbol in dataset["bars"]:
        for zone in chart_for(dataset, symbol, final_minute, 5)["zones"]:
            result = counts[zone["side"]]
            result["formed"] += 1
            result["first_touch"] += "touched_at" in zone
            result["invalidated"] += zone["state"] == "invalidated"
            result["open_at_end"] += zone["state"] != "invalidated"
    return {"counts": counts, "day": selected["day"], "minute": final_minute, "rule": RULE_VERSION, "source": selected["source"]}


api.mount("/assets", StaticFiles(directory=ROOT / "web"), name="assets")


if __name__ == "__main__":
    import uvicorn
    uvicorn.run(api, host="127.0.0.1", port=int(os.getenv("ATLAS_PORT", "8765")), log_level="info")
