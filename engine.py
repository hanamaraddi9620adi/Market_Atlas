import math
import random
from collections import defaultdict
from datetime import date, datetime, time, timedelta, timezone
from statistics import median


IST = timezone(timedelta(hours=5, minutes=30), "IST")
DEMO_DATE = "2026-11-27"
RULE_VERSION = "atlas-1.0"
SECTORS = {
    "Financials": ("HDFCBANK ICICIBANK SBIN AXISBANK KOTAKBANK BAJFINANCE BAJAJFINSV HDFCLIFE SBILIFE INDUSINDBK "
                   "BANKBARODA PNB FEDERALBNK IDFCFIRSTB AUBANK CANBK CHOLAFIN SHRIRAMFIN MUTHOOTFIN 360ONE ABCAPITAL "
                   "ANANDRATHI ANGELONE BANDHANBNK BANKINDIA BSE CAMS CDSL CUB HDFCAMC ICICIGI ICICILIFE INDIANB IRFC "
                   "JIOFIN KARURVYSYA KFINTECH LICHSGFIN LICI LTF MAHABANK MANAPPURAM MCX MFSL MOTILALOFS NAM-INDIA "
                   "PAYTM PFC PNBHOUSING POLICYBZR RBLBANK RECLTD SBICARD UJJIVANSFB UNIONBANK YESBANK"),
    "Technology": "INFY TCS WIPRO HCLTECH TECHM LTIM LTM PERSISTENT COFORGE MPHASIS LTTS OFSS TATAELXSI KPITTECH TATATECH NAUKRI SAGILITY",
    "Energy": ("RELIANCE ONGC BPCL IOC HINDPETRO GAIL PETRONET OIL ADANIGREEN NTPC POWERGRID TATAPOWER ADANIENSOL "
               "JSWENERGY NHPC SJVN ADANIPOWER COALINDIA IEX"),
    "Auto": ("MARUTI M&M TATAMOTORS TMPV TMCV BAJAJ-AUTO HEROMOTOCO EICHERMOT TVSMOTOR ASHOKLEY BHARATFORG "
             "MOTHERSON BOSCHLTD UNOMINDA ATHERENERG FORCEMOT HYUNDAI SONACOMS TIINDIA"),
    "Metals": "TATASTEEL HINDALCO JSWSTEEL VEDL JINDALSTEL SAIL NMDC NATIONALUM HINDZINC APLAPOLLO",
    "Healthcare": ("SUNPHARMA DRREDDY CIPLA DIVISLAB USV APOLLOHOSP LUPIN AUROPHARMA BIOCON MAXHEALTH GLENMARK "
                   "ZYDUSLIFE MANKIND LAURUSLABS TORNTPHARM ALKEM FORTIS"),
    "Consumer": ("TITAN HINDUNILVR ITC NESTLEIND BRITANNIA TATACONSUM DABUR MARICO COLPAL GODREJCP TRENT DMART VBL "
                 "JUBLFOOD NYKAA PAGEIND ASIANPAINT BLUESTARCO CROMPTON ETERNAL GODFRYPHLP HAVELLS INDHOTEL "
                 "KALYANKJIL PATANJALI RADICO SWIGGY UNITDSPR VMM VOLTAS"),
    "Infrastructure": ("LT ULTRACEMCO GRASIM ADANIPORTS ADANIENT AMBUJACEM ACC DALBHARAT IRCTC RVNL NBCC CONCOR "
                       "GMRINFRA ASTRAL DELHIVERY GMRAIRPORT INDIGO SHREECEM SUPREMEIND"),
    "Industrials": ("SIEMENS ABB BHEL CUMMINSIND AMBER APARINDS BDL BEL CGPOWER COCHINSHIP DATAPATTNS DIXON ENRIN "
                    "GVT&D HAL INOXWIND KAYNES KEI MAZDOCK PGEL POLYCAB POWERINDIA PREMIERENE SOLARINDS SUZLON SYRMA WAAREEENER"),
    "Chemicals": "ACUTAAS COROMANDEL NAVINFLUOR PIDILITIND PIIND SRF UPL",
    "Telecom": "BHARTIARTL IDEA INDUSTOWER TATACOMM",
    "Real Estate": "DLF GODREJPROP OBEROIRLTY PRESTIGE LODHA PHOENIXLTD",
}
SECTOR_BY_SYMBOL = {symbol: sector for sector, names in SECTORS.items() for symbol in names.split()}
DEMO_SYMBOLS = {
    "RELIANCE": (1421, "Reliance Industries"), "SBIN": (824, "State Bank of India"),
    "TATASTEEL": (156, "Tata Steel"), "HDFCBANK": (998, "HDFC Bank"),
    "INFY": (1522, "Infosys"), "BHARTIARTL": (1840, "Bharti Airtel"),
    "WIPRO": (246, "Wipro"), "TCS": (3228, "Tata Consultancy Services"),
    "ICICIBANK": (1371, "ICICI Bank"), "TITAN": (3580, "Titan Company"),
    "M&M": (3275, "Mahindra & Mahindra"), "AXISBANK": (1180, "Axis Bank"),
    "ONGC": (257, "Oil and Natural Gas"), "NTPC": (342, "NTPC"),
    "SUNPHARMA": (1780, "Sun Pharmaceutical"), "CIPLA": (1512, "Cipla"),
    "JSWSTEEL": (1012, "JSW Steel"), "HINDALCO": (733, "Hindalco"),
    "LT": (3520, "Larsen & Toubro"), "MARUTI": (12470, "Maruti Suzuki"),
    "BAJFINANCE": (938, "Bajaj Finance"), "BPCL": (314, "Bharat Petroleum"),
    "HCLTECH": (1580, "HCL Technologies"), "DRREDDY": (1275, "Dr Reddy’s"),
    "ITC": (424, "ITC"), "TRENT": (5100, "Trent"),
    "DLF": (765, "DLF"), "GODREJPROP": (2266, "Godrej Properties"),
    "KOTAKBANK": (2145, "Kotak Mahindra Bank"), "TECHM": (1430, "Tech Mahindra"),
    "BAJAJ-AUTO": (8723, "Bajaj Auto"), "EICHERMOT": (5610, "Eicher Motors"),
    "VEDL": (451, "Vedanta"), "SAIL": (130, "Steel Authority of India"),
    "HINDUNILVR": (2282, "Hindustan Unilever"), "TATACONSUM": (1057, "Tata Consumer"),
    "POWERGRID": (287, "Power Grid"), "IDEA": (8.4, "Vodafone Idea"),
    "ADANIPORTS": (1430, "Adani Ports"), "ULTRACEMCO": (11230, "UltraTech Cement"),
    "BIOCON": (373, "Biocon"), "INDUSTOWER": (374, "Indus Towers"),
}


def epoch(day, clock):
    return int(datetime.combine(date.fromisoformat(day), time.fromisoformat(clock), IST).timestamp())


def valid_bar(row):
    ts, o, h, low, c, v = row
    return ts % 60 == 0 and all(math.isfinite(x) for x in (o, h, low, c, v)) and 0 < low <= min(o, c) <= max(o, c) <= h and v >= 0


def make_demo():
    start = epoch(DEMO_DATE, "09:15")
    instruments, data = {}, {}
    for i, (symbol, (price, name)) in enumerate(DEMO_SYMBOLS.items()):
        rng = random.Random(4200 + i * 13)
        base = 0.93 + rng.random() * 0.48
        instruments[symbol] = {"name": name, "sector": SECTOR_BY_SYMBOL[symbol], "baseline": base}
        direction = 1 if i < 4 or i % 5 in (1, 3) else -1
        trend = (0.004 + rng.random() * 0.018) * direction
        if i == 0:
            trend = 0.034
        offset = 0
        bars = []
        for j in range(375):
            open_ = price * (1 + offset)
            velocity = trend / 245 + math.sin(j / 15 + i) * 0.00016 + rng.gauss(0, 0.00032)
            if i == 0 and 122 <= j < 139:
                velocity -= 0.00023
            if i == 0 and 144 <= j < 157:
                velocity += 0.00064
            offset += velocity
            close = price * (1 + offset)
            high = max(open_, close) + price * rng.random() * 0.00046
            low = min(open_, close) - price * rng.random() * 0.00046
            volume = max(250, int(rng.lognormvariate(9.05, 0.50) * (1.7 if j < 30 else 1)))
            bars.append([start + 60 * j, *[round(x, 3) for x in (open_, high, low, close)], volume])
        data[symbol] = bars
    return {"day": DEMO_DATE, "start": start, "end": start + 375 * 60, "instruments": instruments, "bars": data}


def five_minute(bars, start):
    groups = defaultdict(list)
    for bar in bars:
        groups[(bar[0] - start) // 300].append(bar)
    result = []
    for slot, batch in sorted(groups.items()):
        base = start + slot * 300
        if len(batch) == 5 and all(row[0] == base + i * 60 for i, row in enumerate(batch)):
            result.append([base, batch[0][1], max(x[2] for x in batch), min(x[3] for x in batch), batch[-1][4], sum(x[5] for x in batch)])
    return result


def true_range(bar, previous_close):
    return max(bar[2] - bar[3], abs(bar[2] - previous_close), abs(bar[3] - previous_close))


def zone_events(candles):
    zones, active = [], []
    for i, candle in enumerate(candles):
        ts, o, h, low, c, _ = candle
        closed_at = ts + 300
        for zone in active[:]:
            broken = c < zone["low"] if zone["side"] == "bullish" else c > zone["high"]
            if broken:
                zone.update(state="invalidated", invalidated_at=closed_at)
                active.remove(zone)
            elif zone["state"] == "formed" and low <= zone["high"] and h >= zone["low"]:
                zone.update(state="touched", touched_at=closed_at)
        if i < 10 or candles[i - 10][0] != ts - 3000:
            continue
        reference = candles[i - 10:i]
        baseline = median(true_range(row, reference[max(0, j - 1)][4]) for j, row in enumerate(reference))
        bullish = c > max(x[2] for x in reference)
        bearish = c < min(x[3] for x in reference)
        if not (bullish or bearish) or abs(c - o) <= baseline * 1.05:
            continue
        origin = next((row for row in reversed(reference[-6:]) if (row[4] < row[1] if bullish else row[4] > row[1])), None)
        if origin is None:
            continue
        side = "bullish" if bullish else "bearish"
        swing = max(x[2] for x in reference) if bullish else min(x[3] for x in reference)
        if any(zone["side"] == side and zone["origin"] == origin[0] for zone in zones):
            continue
        zone = {"id": f"{ts}-{side}", "origin": origin[0], "formed_at": closed_at,
                "low": origin[3], "high": origin[2], "side": side, "state": "formed",
                "break_level": swing, "rule": RULE_VERSION}
        zones.append(zone)
        active.append(zone)
    return zones


def rank_board(dataset, minute):
    asof = dataset["start"] + minute * 60
    rows, sectors = [], defaultdict(list)
    fresh, up, down, flat = 0, 0, 0, 0
    for symbol, inst in dataset["instruments"].items():
        candles = [row for row in dataset["bars"].get(symbol, []) if row[0] < asof]
        if not candles:
            continue
        last = candles[-1]
        is_fresh = last[0] == asof - 60
        fresh += is_fresh
        opening = candles[0][1] if candles[0][0] == dataset["start"] else None
        change = (last[4] / opening - 1) * 100 if opening else None
        baseline = inst.get("baseline")
        score = change / baseline if change is not None and baseline else None
        path = abs(candles[0][4] - opening) + sum(abs(b[4] - a[4]) for a, b in zip(candles, candles[1:])) if opening else None
        efficiency = abs(last[4] - opening) / path if path else 0
        previous_move = (candles[-2][4] / opening - 1) * 100 if opening and len(candles) > 1 and candles[-2][0] == asof - 120 else None
        if is_fresh and change is not None:
            up += change > 0
            down += change < 0
            flat += change == 0
            sectors[inst["sector"]].append(change)
        stride = max(1, math.ceil(len(candles) / 26))
        sparkline = [row[4] for row in candles[::stride]] + [last[4]]
        rows.append({"symbol": symbol, "name": inst["name"], "sector": inst["sector"], "price": last[4],
                     "change": round(change, 3) if change is not None else None,
                     "score": round(score, 4) if score is not None else None,
                     "previous_score": previous_move / baseline if previous_move is not None and baseline else None,
                     "baseline": baseline, "efficiency": round(efficiency, 4), "fresh": is_fresh,
                     "available_bars": len(candles), "spark": sparkline})
    for sign in (1, -1):
        ranked = [r for r in rows if r["score"] is not None and r["score"] * sign > 0 and r["fresh"]]
        ranked.sort(key=lambda r: (-r["score"] * sign, r["symbol"]))
        earlier = [r for r in rows if r["previous_score"] is not None and r["previous_score"] * sign > 0]
        earlier.sort(key=lambda r: (-r["previous_score"] * sign, r["symbol"]))
        prev_ranks = {r["symbol"]: idx for idx, r in enumerate(earlier, 1)}
        picks, counts = 0, defaultdict(int)
        for idx, row in enumerate(ranked, 1):
            row["rank"] = idx
            row["side"] = "bullish" if sign > 0 else "bearish"
            row["rank_delta"] = prev_ranks[row["symbol"]] - idx if row["symbol"] in prev_ranks else None
            if abs(row["score"]) > 3.5:
                row["reason"] = "Unusually large move"
            elif row["efficiency"] < 0.12:
                row["reason"] = "Low directional efficiency"
            elif row["sector"] != "Unclassified" and counts[row["sector"]] >= 2:
                row["reason"] = "Sector diversification cap"
            elif picks >= 3:
                row["reason"] = "Outside the first three eligible names"
            else:
                row["pick"] = True
                row["reason"] = "Shortlisted by score and directional efficiency"
                picks += 1
                counts[row["sector"]] += 1
    for row in rows:
        row.pop("previous_score")
        if "reason" not in row:
            row["reason"] = "Latest minute unavailable" if not row["fresh"] else "No eligible directional score"
    rows.sort(key=lambda row: (row.get("rank", 10000), row["symbol"]))
    return {"minute": minute, "as_of": asof, "rules": RULE_VERSION, "rows": rows,
            "breadth": {"up": up, "down": down, "flat": flat, "fresh": fresh, "total": len(dataset["instruments"])},
            "sectors": sorted(({"name": k, "change": round(sum(v) / len(v), 3), "count": len(v)} for k, v in sectors.items()), key=lambda x: (-x["change"], x["name"]))}


def chart_for(dataset, symbol, minute, interval):
    start = dataset["start"]
    minute_bars = [row for row in dataset["bars"].get(symbol, []) if row[0] < start + minute * 60]
    five = five_minute(minute_bars, start)
    bars = five if interval == 5 else minute_bars
    vwap, weighted, volume, index = [], 0.0, 0, 0
    for candle in bars:
        while index < len(minute_bars) and minute_bars[index][0] < candle[0] + interval * 60:
            row = minute_bars[index]
            weighted += (row[2] + row[3] + row[4]) / 3 * row[5]
            volume += row[5]
            index += 1
        vwap.append(round(weighted / volume, 4) if volume else None)
    zones = zone_events(five)
    current = next((z for z in reversed(zones) if z["state"] != "invalidated"), None)
    levels = []
    if current:
        midpoint = (current["high"] + current["low"]) / 2
        bullish = current["side"] == "bullish"
        invalidation = current["low"] if bullish else current["high"]
        levels = [{"kind": "invalidation", "price": invalidation}, {"kind": "break", "price": current["break_level"]}]
        known = [x for x in five if x[0] + 300 <= current["formed_at"]]
        targets = sorted({x[2 if bullish else 3] for x in known if (x[2] > midpoint if bullish else x[3] < midpoint)}, reverse=not bullish)
        if targets:
            levels.append({"kind": "reference", "price": targets[-1], "geometry": round(abs(targets[-1] - midpoint) / abs(midpoint - invalidation), 2) if midpoint != invalidation else None})
    return {"bars": bars, "vwap": vwap, "zones": zones, "active_zone": current, "levels": levels}
