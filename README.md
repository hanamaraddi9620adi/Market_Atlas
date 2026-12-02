# Market Atlas

Market Atlas is a private, localhost-only NSE research terminal. The app opens with a 42-symbol synthetic session so the full scanner and replay workflow works before you connect services. Subscriptions, payments, account creation, and broker order entry are absent.

## Start the terminal

1. Install Python 3.11 or newer if needed. From a fresh checkout, create your local configuration and install the dependencies.

   ~~~powershell
   if (!(Test-Path .env)) { Copy-Item .env.example .env }
   python -m venv .venv
   .\.venv\Scripts\python.exe -m pip install -r requirements.txt
   ~~~

2. Double-click **Start Market Atlas.cmd** or run the server from PowerShell.

   ~~~powershell
   .\.venv\Scripts\python.exe app.py
   ~~~

3. Open [Market Atlas on localhost](http://127.0.0.1:8765/). Keep the terminal window open for live recording and price or rank alerts.
4. Press **Ctrl+C** in the terminal to stop the server. The database remains in the local data folder.

If the requirements are already installed in your system Python, you can start immediately with **Start Market Atlas.cmd** or `python app.py`.

## Connect live NSE data

1. Sign in to [Upstox Developer Apps](https://account.upstox.com/developer/apps) with your Upstox account. Use the Analytics tab to generate the free read-only Analytics Token. [Token instructions](https://upstox.com/developer/api-documentation/announcements/analytics-token/)
2. Open the included `.env` file in a local editor and set `UPSTOX_ANALYTICS_TOKEN=your-token`. Restart Market Atlas.
3. Select **Upstox · latest session**. On first sync, the worker loads the NSE instrument master and daily baselines, then backfills closed one-minute candles. The first run can take a few minutes. During market hours the worker obtains the preceding closed minute from Upstox’s batched OHLC endpoint. It later fills gaps from the historical candle API. Live recording requires the app to run during the session. [Quote API](https://upstox.com/developer/api-documentation/get-market-quote-ohlc-v3/) · [Standard plan limits](https://upstox.com/developer/api-documentation/rate-limiting/)
4. Open **Options chain** and select an underlying and expiry for read-only call and put quotes, open interest, delta and implied volatility. [Option chain API](https://upstox.com/developer/api-documentation/get-pc-option-chain/)

Upstox permits private local analytics. The app binds to loopback and stores data locally. The browser marks demo, recorded, reconstructed, partial, delayed, and closed-market states. The worker uses Upstox’s NSE market timings. For an exceptional session override, add a date with an IST pair such as `{"2026-12-30":["09:15","15:30"]}` or use `null` to mark a date closed. In an optional `sectors.json` file, map trading symbols to sector names. Live symbols without a mapping appear as **Unclassified**.

## Connect NVIDIA DeepSeek

1. Add your key to `NVIDIA_API_KEY` in `.env`.
2. Leave `NVIDIA_MODEL` blank for DeepSeek model discovery. If the NVIDIA catalog lists a specific hosted DeepSeek model available to your account, set its exact ID there and restart. NVIDIA has deprecated the free hosted endpoints for some DeepSeek versions. Catalog availability and credits depend on your account. [NVIDIA API reference](https://docs.api.nvidia.com/nim/reference/llm-apis) · [Example model availability](https://build.nvidia.com/deepseek-ai/deepseek-v3_2/deploy)
3. Go to **DeepSeek assistant** and ask a methodology question. The request sends your question, any note you type in the optional sharing field, and an optional synthetic scanner example. The app keeps Upstox data and saved journal entries local. The scanner, replay, and journal work independently of NVIDIA.

The credentials are loaded by the server. The public asset folder contains the UI code and receives no keys. The local `.env` file is ignored by Git.

## Chart workspace

Open **Chart** to see the selected symbol with the session quote tape and a market list. Use the **Watchlist** tab for starred names. Use the menu at the top left for the journal, options chain, AI assistant and connections.

- Choose 1, 3, 5, 15, 30 or 60 minutes. Each bar starts on a boundary measured from the session open. A missing constituent minute or an unfinished bucket leaves that aggregate out. The quote header follows the latest available minute, which can be newer than the latest complete chart bar.
- Choose candlesticks, OHLC bars, line, area or Heikin Ashi. Heikin Ashi shows derived OHLC, labelled **HA** in the readout. Indicators and simulations use the underlying standard candles.
- **Indicators** controls volume, session VWAP, confirmed five-minute order blocks, SMA 20, EMA 9, Bollinger bands (20 bars, two population standard deviations), and Wilder RSI 14. Moving studies need their full warm-up within the selected session. Volume and RSI have separate scales.
- **Compare** overlays another instrument from the same session. Its closes are scaled to the primary closing price at the first shared visible timestamp. Panning changes that base, and missing comparison timestamps produce gaps. Click its legend entry to remove it.
- Scroll to zoom around the pointer, drag to pan, or use the zoom buttons. Double-click or select **Fit** to restore the default view. On the focused chart, use **+**, **−**, or **Home**. **Ctrl+K** finds a symbol.
- Use the left rail for a trend line, horizontal or vertical level, rectangle, Fibonacci retracement, or price and time measurement. Click once for a level, twice for a two-point drawing. **Esc** cancels. **Ctrl+Z** undoes a drawing, **Ctrl+Shift+Z** redoes it. **Alt+T**, **Alt+H**, **Alt+V**, and **Alt+F** select drawing tools. The camera downloads a PNG.
- The browser saves chart style, interval and studies. It saves drawings by symbol and session in the same browser profile. Keep that profile to retain annotations.
- Under the chart, **Strategy tester** simulates a long-only SMA crossover with configurable periods, fees and slippage. It starts with ₹1,00,000, sizes whole shares from available cash, and fills at the next available chart bar’s open. Return and maximum drawdown use bar-close equity and include open positions. Win rate uses closed trades. The test uses only bars available at the current replay cursor.
- **Paper trading** has an independent ₹1,00,000 simulated balance for each symbol and session. Submit a quantity, then step replay forward to see the fill. The simulator checks cash and share availability at execution. Use **Undo last ticket** to remove the most recently entered simulated order. It assumes zero fees and slippage. Orders are stored in this browser and replayed through the selected minute, so rewinding also rewinds the simulated balance. Subsequent data corrections or adding an earlier replay order can change later simulated results.

## Use the workspace

- **Scanner** shows directional top-20 lists, shortlist reasons, breadth, sector flow, and closed-candle coverage. Search with **Ctrl+K**. Open a stock or pin it to the watchlist. The chart shares its tools, indicators and layout preferences with the Chart workspace.
- **Replay** moves through a session one closed minute at a time. The selected chart stays pinned. Play from the beginning, change speed, step one minute, or run a session-wide zone study. Saved board revisions reproduce the locally published result. Reconstructed minutes use the available candle history and carry a reconstruction label.
- **Journal** records long or short trades, dates, outcomes, fees, setup tags, and notes. The P&L calendar records realized outcomes on the closing date. A saved replay link restores the session, minute, and original revision when available.
- **Alerts** track price crossings and top-rank entries while Upstox provides fresh candles. The workspace displays new triggers as they arrive. Trigger history is saved locally and deduplicated per rule and minute.
- **Desk notes** supports private research notes, pins and threaded follow-ups. **Learning desk** tracks progress through the built-in guides.
- **Connections** imports a historical session as UTF-8 CSV with `timestamp,symbol,open,high,low,close,volume`. Optional columns are `name,sector,baseline`. A positive baseline is a historical daily true-range percentage, for example `1.40`. Supply only one trading date per file. Use ISO timestamps with the IST offset, for example `2026-11-27T09:15:00+05:30`. An import without a baseline still provides chart and breadth data.

## Architecture

The FastAPI app serves a local JavaScript interface and a JSON API. The Upstox worker runs independently of page requests. Validated, timestamped candles flow into a deterministic ranking engine and a five-minute zone engine. SQLite in WAL mode stores point-in-time board snapshots and previous versions of corrected candles in a single transaction. Server-Sent Events notify the browser when the feed state or latest revision changes. The browser requests one-minute OHLCV and cumulative VWAP at the selected revision, caches the current symbol and comparison histories for that replay minute, and groups them into the selected chart interval. Drawing tools use price and timestamp coordinates. The paper ledger and strategy tester consume the same point-in-time price history. The analytical engine runs without any network calls.

The live score normalizes each move by a median range derived from up to 30 completed daily candles. At least 15 historical observations are needed. Charts derive zones from closed prices. Historical adjustment quality depends on the vendor data, and the bundled industry map is partial. The rule set starts at `atlas-1.0`.

SQLite and a buildless frontend keep the personal terminal simple to run. Moving beyond a single local workspace would require a separate deployment design, user access controls and a data license that permits the intended distribution.
