import json
import os
import sys
from tempfile import TemporaryDirectory
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
_test_dir = TemporaryDirectory()
os.environ["ATLAS_DB_PATH"] = str(Path(_test_dir.name) / "initial.sqlite3")
import app
import engine
import providers
from storage import Store


@pytest.fixture
def client(tmp_path, monkeypatch):
    monkeypatch.setattr(app, "STORE", Store(tmp_path / "test.sqlite3"))
    monkeypatch.setattr(app, "UPSTOX_TOKEN", "")
    monkeypatch.setattr(app, "NVIDIA_KEY", "")
    with TestClient(app.api, base_url="http://127.0.0.1:8765") as connection:
        yield connection


def test_site_and_local_security(client):
    assert client.get("/").status_code == 200
    for asset in ("app.js", "chart.js", "desk.js", "common.js", "styles.css", "icon.png"):
        assert client.get("/assets/" + asset).status_code == 200
    assert client.get("/.env").status_code == 404
    assert client.get("/assets/.env").status_code == 404
    assert client.get("/v1/status", headers={"Host": "remote.example"}).status_code == 403
    assert client.post("/v1/notes", headers={"Origin": "https://remote.example"}, json={"title": "a", "body": "b"}).status_code == 403
    assert not client.get("/v1/status").json()["upstox_configured"]


def test_demo_rank_breadth_and_exact_chart(client):
    snapshot = client.get("/v1/board").json()
    assert snapshot["timeline"] == "demo"
    assert snapshot["minute"] == 245
    assert snapshot["breadth"]["total"] == 42 and snapshot["breadth"]["fresh"] == 42
    assert [r["rank"] for r in snapshot["rows"] if r.get("side") == "bullish"] == list(range(1, 21))
    sample = client.get("/v1/chart/RELIANCE", params={"minute": 245, "interval": 5}).json()
    previous = client.get("/v1/chart/RELIANCE", params={"minute": 244, "interval": 5}).json()
    assert len(sample["bars"]) == 49 and len(previous["bars"]) == 48
    assert sample["active_zone"] is not None
    assert all(x["formed_at"] <= snapshot["as_of"] for x in sample["zones"])
    assert client.get("/v1/chart/RELIANCE", params={"interval": 3}).status_code == 422
    assert client.get("/v1/board", params={"latest": True}).json()["minute"] == 375
    assert client.get("/v1/study").json()["counts"]["bullish"]["formed"] > 0


def test_private_desk_crud_and_profit_after_fees(client):
    assert client.put("/v1/watchlist", json={"symbol": "sbin"}).json()["symbol"] == "SBIN"
    assert client.post("/v1/alerts", json={"symbol": "SBIN", "condition": "rank", "threshold": 3.4}).status_code == 422
    assert client.post("/v1/alerts", json={"symbol": "SBIN", "condition": "rank", "threshold": 3}).status_code == 201
    payload = {"symbol": "SBIN", "side": "short", "entry": 105, "exit": 100, "fees": 2,
               "quantity": 10, "opened": "2026-11-27", "closed": "2026-11-27", "session": "demo", "minute": 245}
    record = client.post("/v1/journal", json=payload).json()
    assert record["pnl"] == 48
    record_id = record["id"]
    modified = client.put(f"/v1/journal/{record_id}", json=payload | {"fees": 3}).json()
    assert modified["pnl"] == 47 and modified["minute"] == 245
    assert client.post("/v1/journal", json=payload | {"closed": "2026-11-26"}).status_code == 422
    note = client.post("/v1/notes", json={"title": "Desk note", "body": "Review the tape."}).json()
    note_id = note["id"]
    assert client.put(f"/v1/notes/{note_id}/pin").json()["pinned"]
    assert client.post(f"/v1/notes/{note_id}/replies", json={"body": "Look at volume."}).json()["replies"][0]["body"] == "Look at volume."
    assert client.put("/v1/lessons/zones").status_code == 200
    assert client.get("/v1/desk").json()["lessons"] == [{"id": "zones"}]
    assert client.delete("/v1/desk/watchlist/SBIN").status_code == 200
    assert client.get("/v1/desk").json()["watchlist"] == []


def test_recorded_and_reconstructed_replay_after_correction(client):
    sid = "nse-2026-11-27"
    start = engine.epoch("2026-11-27", "09:15")
    app.STORE.create_session(sid, "2026-11-27", start, start + 375 * 60, "upstox",
                             {"SBIN": {"name": "State Bank", "sector": "Financials", "baseline": 1.5}})
    record = app.STORE.session(sid)
    old = [start, 100., 102., 99., 101., 1000]
    correction = [start, 100., 103., 99., 102., 1000]
    first = app.STORE.publish(record, {"SBIN": [old]}, 1, start + 62)
    second = app.STORE.publish(record, {"SBIN": [correction]}, 1, start + 65)
    assert first["revision"] < second["revision"]
    assert not app.STORE.publish(record, {"SBIN": [correction]}, 1, start + 67)
    assert client.get("/v1/board", params={"session": sid, "minute": 1}).json()["rows"][0]["price"] == 101
    restored = client.get("/v1/board", params={"session": sid, "revision": second["revision"], "minute": 1}).json()
    assert restored["rows"][0]["price"] == 102
    chart = client.get("/v1/chart/SBIN", params={"session": sid, "revision": first["revision"], "minute": 1, "interval": 1}).json()
    assert chart["bars"][0][4] == 101
    assert client.get("/v1/board", params={"session": sid, "revision": 999}).status_code == 404


def test_import_read_data_and_validate_duplicate(client):
    header = "timestamp,symbol,open,high,low,close,volume,baseline\n"
    batch = header + "2026-11-27T09:15:00+05:30,SBIN,100,102,99,101,1000,1.4\n"
    batch += "2026-11-27T09:16:00+05:30,SBIN,101,103,100,102,1500,1.4\n"
    result = client.post("/v1/import", content=batch).json()
    assert result["symbols"] == 1 and result["minute"] == 2
    sid = result["id"]
    assert client.get("/v1/board", params={"session": sid, "minute": 1}).json()["timeline"] == "reconstructed"
    assert client.get("/v1/chart/SBIN", params={"session": sid, "minute": 1, "interval": 1}).json()["bars"][0][4] == 101
    assert client.post("/v1/import", content=batch + "2026-11-27T09:16:00+05:30,SBIN,101,105,100,104,1500,1.4\n").status_code == 422


def test_provider_transform_and_read_only_ai(client, monkeypatch):
    fake = [
        {"segment": "NSE_EQ", "instrument_type": "EQ", "instrument_key": "NSE_EQ|abc", "trading_symbol": "AAA"},
        {"segment": "NSE_EQ", "instrument_type": "EQ", "instrument_key": "NSE_EQ|xyz", "trading_symbol": "XXX"},
        {"segment": "NSE_FO", "instrument_type": "FUT", "underlying_key": "NSE_EQ|abc"},
    ]
    assert list(providers.Upstox.parse_universe(fake, 300, {})) == ["AAA"]
    assert providers.parse_candle(["2026-11-27T09:15:00+05:30", 102, 101, 99, 102, 1000]) is None
    assert client.post("/v1/assistant", json={"question": "Explain a range"}).status_code == 503
    assert client.get("/v1/options/NIFTY").status_code == 503
    calls = []
    def mocked_request(method, url, _label, _token, **kwargs):
        calls.append((method, url, kwargs))
        if method == "GET":
            return {"data": [{"id": "another/test"}, {"id": "deepseek-ai/deepseek-v3.1"}]}
        return {"choices": [{"message": {"content": "A directional measure."}}]}
    monkeypatch.setattr(providers, "request_json", mocked_request)
    monkeypatch.setattr(app, "NVIDIA_KEY", "fake")
    monkeypatch.setattr(app, "DEEPSEEK", providers.DeepSeek("fake", ""))
    response = client.post("/v1/assistant", json={"question": "Explain a range", "symbol": "RELIANCE", "demo_minute": 245})
    assert response.json()["model"] == "deepseek-ai/deepseek-v3.1"
    msg = json.loads(calls[1][2]["json"]["messages"][1]["content"])
    assert msg["synthetic_context"]["symbol"] == "RELIANCE"
    assert "price" not in msg["synthetic_context"]


def test_feed_parses_previous_closed_quote(monkeypatch):
    vendor = providers.Upstox("fake", 5, {})
    start = engine.epoch("2026-11-27", "09:15")
    previous = {"ts": start * 1000, "open": 10, "high": 11, "low": 9, "close": 10, "volume": 100}
    monkeypatch.setattr(vendor, "get", lambda *_a, **_k: {"NSE_EQ:SBIN": {
        "instrument_token": "NSE_EQ|abc", "prev_ohlc": previous,
        "live_ohlc": dict(previous, ts=(start + 60) * 1000)}})
    quote = vendor.quotes({"start": start, "instruments": {"SBIN": {"key": "NSE_EQ|abc"}}}, start + 60)
    assert quote["SBIN"] == [[start, 10, 11, 9, 10, 100]]
