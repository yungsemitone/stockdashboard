"""Buy/sell/hold signals: quantitative scoring + AI reasoning, per symbol.

Pipeline per symbol:
  1. Quant dossier — technicals from a year of daily bars (trend, momentum,
     RSI/MACD, volatility, drawdown, Bollinger z), fundamentals + valuation
     from Yahoo, analyst consensus, earnings proximity, recent headlines.
  2. Five scored pillars (momentum / trend / value / quality / sentiment)
     rolled into a composite quant score and a preliminary stance.
  3. A macro regime read shared across symbols (FRED indicators + S&P trend
     + VIX), so every call is made in context.
  4. Claude synthesizes the dossier into an action (strong_buy … sell),
     conviction, horizon, thesis, drivers, risks, and price levels —
     position-aware when the user already holds the instrument.

Signals are expensive (one LLM call each), so results persist to disk and
regenerate in a background thread; the API serves the cache instantly and
reports what's still generating. Without an ANTHROPIC_API_KEY everything
still works — the signal falls back to a templated read of the quant score.
"""

from __future__ import annotations

import json
import logging
import math
import os
import threading
import time
from pathlib import Path

import pandas as pd
import yfinance as yf

from ..config import settings
from . import analyst, earnings, economy, market, news, portfolio, watchlist

log = logging.getLogger("signals")

# ---------------------------------------------------------------------------
# Disk-backed signal cache: {"<user_id>::<symbol>": signal_dict}
# ---------------------------------------------------------------------------

_BASE = (
    Path(settings.data_dir)
    if settings.data_dir
    else Path(__file__).resolve().parent.parent.parent / "data"
)
_PATH = _BASE / "signals_cache.json"
_lock = threading.Lock()
_cache: dict[str, dict] = {}

STALE_AFTER = 20 * 3600  # auto-refresh roughly once a trading day
# Yahoo throttles cloud IPs, so fundamentals / analyst consensus sometimes come
# back empty for a stock that has them. A signal built on such a partial read
# is retried much sooner (a few times) instead of sitting for STALE_AFTER.
PARTIAL_RETRY_AFTER = 30 * 60
PARTIAL_MAX_TRIES = 3


def _load_disk() -> None:
    try:
        data = json.loads(_PATH.read_text())
        if isinstance(data, dict):
            _cache.update({k: v for k, v in data.items() if isinstance(v, dict)})
    except Exception:
        pass


def _save_disk() -> None:
    try:
        _PATH.parent.mkdir(parents=True, exist_ok=True)
        tmp = _PATH.with_suffix(".tmp")
        tmp.write_text(json.dumps(_cache))
        os.replace(tmp, _PATH)
    except Exception:
        pass


_load_disk()


def _key(user_id: str, symbol: str) -> str:
    return f"{user_id}::{symbol}"


def _f(x) -> float | None:
    """Coerce to a JSON-safe float; NaN/inf/None -> None."""
    if x is None:
        return None
    try:
        v = float(x)
    except (TypeError, ValueError):
        return None
    if math.isnan(v) or math.isinf(v):
        return None
    return v


def _clamp(v: float, lo: float = 0.0, hi: float = 100.0) -> float:
    return max(lo, min(hi, v))


# ---------------------------------------------------------------------------
# Technicals — computed from one year of daily bars
# ---------------------------------------------------------------------------

_hist_cache: dict[str, tuple[float, pd.DataFrame]] = {}


def _daily(symbol: str) -> pd.DataFrame:
    hit = _hist_cache.get(symbol)
    if hit and time.time() - hit[0] < 1800:
        return hit[1]
    df = yf.Ticker(symbol).history(period="1y", interval="1d", auto_adjust=False)
    if df is None:
        df = pd.DataFrame()
    _hist_cache[symbol] = (time.time(), df)
    if len(_hist_cache) > 200:
        for k in list(_hist_cache)[:50]:
            _hist_cache.pop(k, None)
    return df


def _technicals(df: pd.DataFrame) -> dict:
    out: dict = {}
    if df is None or df.empty or "Close" not in df:
        return out
    close = df["Close"].dropna()
    if len(close) < 40:
        return out
    price = _f(close.iloc[-1])
    out["price"] = price

    def sma(n: int) -> float | None:
        return _f(close.rolling(n).mean().iloc[-1]) if len(close) >= n else None

    sma50, sma200 = sma(50), sma(200)
    out["sma50"] = sma50
    out["sma200"] = sma200
    out["vs_sma50_pct"] = (price / sma50 - 1) * 100 if price and sma50 else None
    out["vs_sma200_pct"] = (price / sma200 - 1) * 100 if price and sma200 else None
    out["golden_cross"] = (sma50 > sma200) if (sma50 and sma200) else None

    # RSI(14), Wilder's smoothing
    delta = close.diff()
    gain = delta.clip(lower=0).ewm(alpha=1 / 14, adjust=False).mean()
    loss = (-delta.clip(upper=0)).ewm(alpha=1 / 14, adjust=False).mean()
    g, l = _f(gain.iloc[-1]), _f(loss.iloc[-1])
    if g is None or l is None:
        out["rsi14"] = None
    elif l == 0:
        out["rsi14"] = 100.0
    else:
        out["rsi14"] = _f(100 - 100 / (1 + g / l))

    # MACD (12, 26, 9)
    ema12 = close.ewm(span=12, adjust=False).mean()
    ema26 = close.ewm(span=26, adjust=False).mean()
    macd = ema12 - ema26
    sig = macd.ewm(span=9, adjust=False).mean()
    hist = _f((macd - sig).iloc[-1])
    out["macd_hist"] = hist
    out["macd_bullish"] = (hist > 0) if hist is not None else None

    def ret(n: int) -> float | None:
        if len(close) <= n or not price:
            return None
        base = _f(close.iloc[-1 - n])
        return (price / base - 1) * 100 if base else None

    out["r1m"], out["r3m"], out["r6m"], out["r12m"] = ret(21), ret(63), ret(126), ret(251)

    hi, lo = _f(close.max()), _f(close.min())
    out["off_52w_high_pct"] = (price / hi - 1) * 100 if price and hi else None
    out["above_52w_low_pct"] = (price / lo - 1) * 100 if price and lo else None

    rets = close.pct_change().dropna()
    if len(rets) >= 20:
        out["vol30_pct"] = _f(rets.tail(30).std() * math.sqrt(252) * 100)

    if len(close) >= 20:
        sma20 = _f(close.rolling(20).mean().iloc[-1])
        sd20 = _f(close.rolling(20).std().iloc[-1])
        out["boll_z"] = (price - sma20) / sd20 if (price and sma20 and sd20) else None

    if "Volume" in df:
        vol = df["Volume"].dropna()
        if len(vol) >= 60:
            v20, v60 = _f(vol.tail(20).mean()), _f(vol.tail(60).mean())
            out["volume_trend_pct"] = (v20 / v60 - 1) * 100 if v20 and v60 else None
    return out


# ---------------------------------------------------------------------------
# Fundamentals — equities only; other instruments simply skip this pillar
# ---------------------------------------------------------------------------

def _fundamentals(symbol: str) -> dict | None:
    try:
        info = yf.Ticker(symbol).info or {}
    except Exception:
        return None
    # Indices/futures/FX/crypto carry no meaningful company fundamentals.
    if info.get("quoteType") and info.get("quoteType") != "EQUITY":
        return None

    def g(*keys):
        for k in keys:
            v = _f(info.get(k))
            if v is not None:
                return v
        return None

    out = {
        "trailing_pe": g("trailingPE"),
        "forward_pe": g("forwardPE"),
        "peg": g("trailingPegRatio", "pegRatio"),
        "price_to_sales": g("priceToSalesTrailing12Months"),
        "ev_to_ebitda": g("enterpriseToEbitda"),
        "revenue_growth_pct": (g("revenueGrowth") or 0) * 100 if g("revenueGrowth") is not None else None,
        "earnings_growth_pct": (g("earningsGrowth") or 0) * 100 if g("earningsGrowth") is not None else None,
        "profit_margin_pct": (g("profitMargins") or 0) * 100 if g("profitMargins") is not None else None,
        "roe_pct": (g("returnOnEquity") or 0) * 100 if g("returnOnEquity") is not None else None,
        "debt_to_equity": g("debtToEquity"),
        "free_cashflow": g("freeCashflow"),
        "beta": g("beta"),
    }
    return out if any(v is not None for v in out.values()) else None


# ---------------------------------------------------------------------------
# Pillar scoring (each 0–100; None = pillar not applicable)
# ---------------------------------------------------------------------------

def _score_momentum(t: dict) -> float | None:
    if not t or (t.get("r3m") is None and t.get("r1m") is None):
        return None
    s = 50.0
    if t.get("r1m") is not None:
        s += _clamp(t["r1m"] * 1.5, -15, 15)
    if t.get("r3m") is not None:
        s += _clamp(t["r3m"] * 0.8, -15, 15)
    if t.get("r6m") is not None:
        s += _clamp(t["r6m"] * 0.35, -10, 10)
    if t.get("macd_bullish") is True:
        s += 8
    elif t.get("macd_bullish") is False:
        s -= 8
    rsi = t.get("rsi14")
    if rsi is not None:
        if rsi > 78:
            s -= 10  # stretched
        elif rsi < 25:
            s += 5  # washed out; bounce potential
    return _clamp(s)


def _score_trend(t: dict) -> float | None:
    if not t or (t.get("vs_sma50_pct") is None and t.get("vs_sma200_pct") is None):
        return None
    s = 50.0
    v50, v200 = t.get("vs_sma50_pct"), t.get("vs_sma200_pct")
    if v50 is not None:
        s += 10 if v50 > 0 else -10
    if v200 is not None:
        s += 15 if v200 > 0 else -15
    if t.get("golden_cross") is True:
        s += 10
    elif t.get("golden_cross") is False:
        s -= 10
    off = t.get("off_52w_high_pct")
    if off is not None:
        if off > -8:
            s += 8  # near the highs
        elif off < -25:
            s -= 8  # deep drawdown
    return _clamp(s)


def _score_value(f: dict | None) -> float | None:
    if not f:
        return None
    s = 50.0
    used = False
    pe = f.get("forward_pe") or f.get("trailing_pe")
    if pe is not None and pe > 0:
        used = True
        s += 15 if pe < 12 else 8 if pe < 18 else 0 if pe < 26 else -8 if pe < 38 else -15
    peg = f.get("peg")
    if peg is not None and peg > 0:
        used = True
        s += 10 if peg < 1 else 4 if peg < 2 else -8 if peg > 3 else 0
    ps = f.get("price_to_sales")
    if ps is not None and ps > 0:
        used = True
        s += 5 if ps < 2 else -10 if ps > 12 else 0
    return _clamp(s) if used else None


def _score_quality(f: dict | None) -> float | None:
    if not f:
        return None
    s = 50.0
    used = False
    m = f.get("profit_margin_pct")
    if m is not None:
        used = True
        s += 10 if m > 20 else 5 if m > 10 else -15 if m < 0 else 0
    roe = f.get("roe_pct")
    if roe is not None:
        used = True
        s += 8 if roe > 20 else -8 if roe < 0 else 0
    de = f.get("debt_to_equity")
    if de is not None:
        used = True
        s += 5 if de < 50 else -8 if de > 200 else 0
    rg = f.get("revenue_growth_pct")
    if rg is not None:
        used = True
        s += 10 if rg > 15 else 5 if rg > 5 else -10 if rg < 0 else 0
    return _clamp(s) if used else None


def _score_sentiment(a: dict | None) -> float | None:
    if not a or not a.get("available"):
        return None
    s = 50.0
    mean = a.get("mean")
    if mean is not None:  # 1 = strong buy … 5 = sell
        s += 15 if mean <= 1.5 else 10 if mean <= 2.0 else 5 if mean <= 2.5 else 0 if mean <= 3.0 else -8 if mean <= 3.5 else -15
    up = a.get("upside_pct")
    if up is not None:
        s += 10 if up > 20 else 5 if up > 10 else -10 if up < 0 else 0
    return _clamp(s)


_WEIGHTS = {"momentum": 0.25, "trend": 0.25, "value": 0.15, "quality": 0.15, "sentiment": 0.20}


def _stance(composite: float | None) -> str:
    if composite is None:
        return "hold"
    if composite >= 68:
        return "strong_buy"
    if composite >= 57:
        return "buy"
    if composite >= 43:
        return "hold"
    if composite >= 33:
        return "trim"
    return "sell"


def _scores(t: dict, f: dict | None, a: dict | None) -> dict:
    pillars = {
        "momentum": _score_momentum(t),
        "trend": _score_trend(t),
        "value": _score_value(f),
        "quality": _score_quality(f),
        "sentiment": _score_sentiment(a),
    }
    total_w = sum(_WEIGHTS[k] for k, v in pillars.items() if v is not None)
    composite = (
        sum(_WEIGHTS[k] * v for k, v in pillars.items() if v is not None) / total_w
        if total_w
        else None
    )
    return {
        **{k: (round(v, 1) if v is not None else None) for k, v in pillars.items()},
        "composite": round(composite, 1) if composite is not None else None,
        "quant_stance": _stance(composite),
    }


# ---------------------------------------------------------------------------
# 3-month projection: momentum/analyst-blend drift + a ±1σ volatility cone.
# A model estimate with honest error bars — not a promise.
# ---------------------------------------------------------------------------

def _projection(t: dict, upside_12m: float | None) -> dict | None:
    price, vol = t.get("price"), t.get("vol30_pct")
    if price is None or vol is None:
        return None
    drift = 0.0
    if t.get("r3m") is not None:
        drift += 0.3 * t["r3m"]  # damped momentum continuation
    if upside_12m is not None:
        drift += 0.25 * upside_12m  # one quarter's share of the 12m target gap
    drift = max(-20.0, min(20.0, drift))
    sigma = vol / 2  # annualized → quarterly (√4)
    mid = price * (1 + drift / 100)
    return {
        "horizon": "3m",
        "drift_pct": round(drift, 1),
        "sigma_pct": round(sigma, 1),
        "mid": round(mid, 2),
        "low": round(mid * (1 - sigma / 100), 2),
        "high": round(mid * (1 + sigma / 100), 2),
    }


# ---------------------------------------------------------------------------
# Macro regime — one shared read for all signals
# ---------------------------------------------------------------------------

_regime_cache: dict[str, object] = {}


def macro_regime() -> dict:
    if _regime_cache.get("result") and time.time() - _regime_cache.get("ts", 0) < 1800:
        return _regime_cache["result"]  # type: ignore[return-value]

    score = 0
    notes: list[str] = []
    try:
        inds = {i["id"]: i for i in economy.indicators()}
    except Exception:
        inds = {}

    curve = inds.get("T10Y2Y")
    if curve:
        if curve["value"] < 0:
            score -= 1
            notes.append(f"Yield curve inverted (10y–2y {curve['value']:+.2f}%)")
        else:
            score += 1
            notes.append(f"Yield curve positive (10y–2y {curve['value']:+.2f}%)")
    cpi = inds.get("CPIAUCSL")
    if cpi:
        cooling = cpi.get("change") is not None and cpi["change"] < 0
        score += 1 if cooling else -1
        notes.append(f"CPI {cpi['value']:.1f}% YoY and {'cooling' if cooling else 'not easing'}")
    fed = inds.get("FEDFUNDS")
    if fed:
        ch = fed.get("change")
        if ch is not None and ch < -0.01:
            score += 1
            notes.append(f"Fed cutting (funds rate {fed['value']:.2f}%)")
        elif ch is not None and ch > 0.01:
            score -= 1
            notes.append(f"Fed hiking (funds rate {fed['value']:.2f}%)")
        else:
            notes.append(f"Fed on hold at {fed['value']:.2f}%")
    un = inds.get("UNRATE")
    if un and un.get("change") is not None:
        if un["change"] > 0.05:
            score -= 1
            notes.append(f"Unemployment rising ({un['value']:.1f}%)")
        else:
            score += 1
            notes.append(f"Labor market steady ({un['value']:.1f}% unemployment)")
    gdp = inds.get("GDPC1")
    if gdp:
        if gdp["value"] < 0:
            score -= 2
            notes.append(f"GDP contracting ({gdp['value']:+.1f}% YoY)")
        elif gdp["value"] > 2:
            score += 1
            notes.append(f"GDP growing {gdp['value']:.1f}% YoY")

    # Market internals: S&P vs its 200-day, and the VIX.
    try:
        spx = _technicals(_daily("^GSPC"))
        v200 = spx.get("vs_sma200_pct")
        if v200 is not None:
            score += 2 if v200 > 0 else -2
            notes.append(f"S&P 500 {'above' if v200 > 0 else 'below'} its 200-day ({v200:+.1f}%)")
    except Exception:
        pass
    try:
        vix = _f((market.get_quote("^VIX") or {}).get("price"))
        if vix is not None:
            if vix < 15:
                score += 1
                notes.append(f"Volatility subdued (VIX {vix:.0f})")
            elif vix > 25:
                score -= 2
                notes.append(f"Volatility elevated (VIX {vix:.0f})")
            elif vix > 20:
                score -= 1
                notes.append(f"Volatility rising (VIX {vix:.0f})")
    except Exception:
        pass

    regime = "risk_on" if score >= 3 else "risk_off" if score <= -2 else "neutral"
    result = {"regime": regime, "score": score, "notes": notes, "as_of": int(time.time())}
    _regime_cache.update(ts=time.time(), result=result)
    return result


# ---------------------------------------------------------------------------
# Dossier assembly
# ---------------------------------------------------------------------------

def _position_for(user_id: str, symbol: str) -> dict | None:
    try:
        val = portfolio.valued(user_id)
    except Exception:
        return None
    for h in val.get("holdings", []):
        if h["symbol"] == symbol:
            return {
                "shares": h["shares"],
                "cost": h["cost"],
                "price": h.get("price"),
                "total_pl_pct": h.get("total_pl_pct"),
                "alloc_pct": h.get("alloc_pct"),
            }
    return None


def _compact_analyst(symbol: str) -> dict | None:
    try:
        a = analyst.consensus(symbol)
    except Exception:
        return None
    if not a.get("available"):
        return None
    d = a.get("distribution") or {}
    return {
        "available": True,
        "analysts": a.get("analysts"),
        "key": a.get("key"),
        "mean": a.get("mean"),
        "buy_pct": d.get("buy_pct"),
        "hold_pct": d.get("hold_pct"),
        "sell_pct": d.get("sell_pct"),
        "target_mean": (a.get("targets") or {}).get("mean"),
        "upside_pct": a.get("upside_pct"),
    }


def build_dossier(user_id: str, symbol: str) -> dict:
    from .. import universe

    tech = _technicals(_daily(symbol))
    fund = _fundamentals(symbol)
    anl = _compact_analyst(symbol)
    scores = _scores(tech, fund, anl)
    proj = _projection(tech, (anl or {}).get("upside_pct"))
    position = _position_for(user_id, symbol)

    quote = {}
    try:
        quote = market.get_quote(symbol) or {}
    except Exception:
        pass

    earn_date, earn_days = None, None
    try:
        earn_date = earnings.next_earnings(symbol)
        if earn_date:
            from datetime import date

            earn_days = (date.fromisoformat(earn_date) - date.today()).days
    except Exception:
        pass

    headlines: list[str] = []
    try:
        for a in news.symbol_news(symbol, 5):
            if a.get("title"):
                headlines.append(a["title"])
    except Exception:
        pass

    asset_class = universe.class_for(symbol) or "stocks"
    # Pillars a stock should have but didn't get (usually Yahoo throttling).
    # The composite reweights over what's present, so flag it for callers.
    missing = (
        [k for k in ("value", "quality", "sentiment") if scores.get(k) is None]
        if asset_class == "stocks"
        else []
    )

    return {
        "symbol": symbol,
        "name": market.resolve_name(symbol),
        "asset_class": asset_class,
        "price": quote.get("price") or tech.get("price"),
        "change_pct": quote.get("change_pct"),
        "held": position is not None,
        "position": position,
        "technicals": {k: (round(v, 2) if isinstance(v, float) else v) for k, v in tech.items()},
        "fundamentals": fund,
        "analyst": anl,
        "scores": scores,
        "projection": proj,
        "earnings_date": earn_date,
        "earnings_days": earn_days,
        "headlines": headlines,
        "missing_pillars": missing,
    }


# ---------------------------------------------------------------------------
# The reasoning layer
# ---------------------------------------------------------------------------

ACTIONS = ("strong_buy", "buy", "hold", "trim", "sell")


def _fmt(v, suffix="", digits=1) -> str:
    return "n/a" if v is None else f"{v:,.{digits}f}{suffix}"


def _prompt(d: dict, regime: dict) -> str:
    t, f, a = d["technicals"], d.get("fundamentals"), d.get("analyst")
    s = d["scores"]

    pos_block = "The user does NOT hold this — frame the call as a potential new entry."
    if d["held"] and d.get("position"):
        p = d["position"]
        pos_block = (
            f"The user HOLDS {p['shares']:g} shares at avg cost {_fmt(p['cost'], digits=2)} "
            f"(P/L {_fmt(p['total_pl_pct'], '%')}, {_fmt(p['alloc_pct'], '%')} of the portfolio). "
            "Frame the call for the existing position: buy/strong_buy = add, hold = keep, "
            "trim = reduce, sell = exit. Weigh concentration if the allocation is large."
        )

    lines = [
        market.clock_context(),
        "",
        "You are a rigorous buy-side analyst producing one actionable signal for one instrument. "
        "Weigh the quantitative evidence, fundamentals, valuation, analyst view, news flow, and "
        "the macro regime. Think like a portfolio manager: what to DO, with what conviction, over "
        "what horizon, and what would change the call. Disagree with the quant stance when the "
        "qualitative evidence warrants it — and say so.",
        "",
        "=== INSTRUMENT ===",
        f"{d['name']} ({d['symbol']}), asset class: {d['asset_class']}. "
        f"Price {_fmt(d['price'], digits=2)} ({_fmt(d['change_pct'], '%')} today).",
        "",
        "=== POSITION ===",
        pos_block,
        "",
        "=== QUANT DOSSIER ===",
        f"Composite quant score {_fmt(s['composite'])}/100 → preliminary stance: {s['quant_stance']}.",
        f"Pillars (0-100): momentum {_fmt(s['momentum'])}, trend {_fmt(s['trend'])}, "
        f"value {_fmt(s['value'])}, quality {_fmt(s['quality'])}, analyst sentiment {_fmt(s['sentiment'])}.",
        f"Technicals: RSI(14) {_fmt(t.get('rsi14'), digits=0)}; MACD "
        f"{'bullish' if t.get('macd_bullish') else 'bearish' if t.get('macd_bullish') is False else 'n/a'}; "
        f"price vs 50-day {_fmt(t.get('vs_sma50_pct'), '%')}, vs 200-day {_fmt(t.get('vs_sma200_pct'), '%')} "
        f"({'golden cross' if t.get('golden_cross') else 'death cross' if t.get('golden_cross') is False else 'no cross data'}); "
        f"returns 1m {_fmt(t.get('r1m'), '%')} / 3m {_fmt(t.get('r3m'), '%')} / 6m {_fmt(t.get('r6m'), '%')} "
        f"/ 12m {_fmt(t.get('r12m'), '%')}; {_fmt(t.get('off_52w_high_pct'), '%')} off the 52-week high; "
        f"30-day realized vol {_fmt(t.get('vol30_pct'), '%')} annualized; Bollinger z {_fmt(t.get('boll_z'), digits=2)}; "
        f"volume 20d vs 60d {_fmt(t.get('volume_trend_pct'), '%')}.",
    ]
    if d.get("projection"):
        pr = d["projection"]
        lines.append(
            f"Model 3-month cone: mid {pr['mid']} (drift {pr['drift_pct']:+.1f}%), "
            f"±1σ range {pr['low']}–{pr['high']}. Treat as a rough estimate, not a forecast."
        )
    if f:
        lines += [
            "",
            "=== FUNDAMENTALS ===",
            f"Trailing P/E {_fmt(f.get('trailing_pe'))}, forward P/E {_fmt(f.get('forward_pe'))}, "
            f"PEG {_fmt(f.get('peg'), digits=2)}, P/S {_fmt(f.get('price_to_sales'))}, "
            f"EV/EBITDA {_fmt(f.get('ev_to_ebitda'))}.",
            f"Revenue growth {_fmt(f.get('revenue_growth_pct'), '%')}, earnings growth "
            f"{_fmt(f.get('earnings_growth_pct'), '%')}, profit margin {_fmt(f.get('profit_margin_pct'), '%')}, "
            f"ROE {_fmt(f.get('roe_pct'), '%')}, debt/equity {_fmt(f.get('debt_to_equity'), digits=0)}, "
            f"beta {_fmt(f.get('beta'), digits=2)}.",
        ]
    if a:
        lines += [
            "",
            "=== ANALYST CONSENSUS ===",
            f"{a.get('analysts')} analysts: {_fmt(a.get('buy_pct'), '%', 0)} buy / "
            f"{_fmt(a.get('hold_pct'), '%', 0)} hold / {_fmt(a.get('sell_pct'), '%', 0)} sell "
            f"(rating: {a.get('key') or 'n/a'}, mean {_fmt(a.get('mean'), digits=1)}). "
            f"12-month target {_fmt(a.get('target_mean'), digits=2)} "
            f"({_fmt(a.get('upside_pct'), '%')} vs current).",
        ]
    if d.get("earnings_date"):
        flag = " ← binary event risk; factor into timing" if (d.get("earnings_days") or 99) <= 14 else ""
        lines += ["", "=== EVENTS ===", f"Next earnings: {d['earnings_date']} ({d.get('earnings_days')} days away).{flag}"]
    if d.get("headlines"):
        lines += ["", "=== RECENT HEADLINES ==="] + [f"- {h}" for h in d["headlines"]]

    econ = ""
    try:
        econ = economy.headline_context()
    except Exception:
        pass
    lines += [
        "",
        "=== MACRO REGIME ===",
        f"Overall read: {regime['regime'].replace('_', '-')} (score {regime['score']:+d}). "
        + " ".join(f"{n}." for n in regime["notes"]),
    ]
    if econ:
        lines += [
            "Latest official economic releases — LAGGING figures published on the dates "
            "shown, not today's data; take current market levels from the price data above:",
            econ,
        ]

    lines += [
        "",
        "Never state or imply any date other than the current date given at the top.",
        "Respond with ONLY a JSON object:",
        '{',
        ' "action": "strong_buy" | "buy" | "hold" | "trim" | "sell",',
        ' "conviction": <integer 1-10>,',
        ' "horizon": "weeks" | "months" | "quarters",',
        ' "headline": "<one punchy sentence with the core of the call>",',
        ' "thesis": "<2-3 short paragraphs weighing quant vs fundamentals vs macro; concrete and grounded in the numbers above; never invent data>",',
        ' "drivers": ["<3-5 short bullets: the strongest evidence for the call>"],',
        ' "risks": ["<2-4 short bullets: what could make this wrong>"],',
        ' "levels": {"buy_below": <number|null>, "take_profit": <number|null>, "reassess_below": <number|null>},',
        ' "change_mind": "<one sentence: the specific development that would flip this call>"',
        '}',
        "Levels should be sensible prices derived from the technicals (moving averages, 52-week "
        "range, the cone); null when not meaningful. JSON only, no markdown.",
    ]
    return "\n".join(lines)


def _llm_signal(d: dict, regime: dict) -> dict | None:
    if not settings.anthropic_api_key:
        return None
    try:
        import anthropic

        client = anthropic.Anthropic(api_key=settings.anthropic_api_key)
        msg = client.messages.create(
            model=settings.signal_model,
            # A truncated reply is unparseable JSON, which silently drops the
            # whole signal to the templated fallback — keep the ceiling clear.
            max_tokens=2000,
            messages=[{"role": "user", "content": _prompt(d, regime)}],
        )
        text = "".join(
            getattr(b, "text", "") for b in msg.content if getattr(b, "type", "") == "text"
        ).strip()
        data = json.loads(text[text.find("{") : text.rfind("}") + 1])
        action = str(data.get("action", "hold")).lower()
        if action not in ACTIONS:
            action = "hold"
        conviction = data.get("conviction")
        try:
            conviction = max(1, min(10, int(conviction)))
        except (TypeError, ValueError):
            conviction = 5
        levels = data.get("levels") or {}
        return {
            "action": action,
            "conviction": conviction,
            "horizon": data.get("horizon") if data.get("horizon") in ("weeks", "months", "quarters") else "months",
            "headline": str(data.get("headline") or "").strip(),
            "thesis": str(data.get("thesis") or "").strip(),
            "drivers": [str(x) for x in (data.get("drivers") or [])][:5],
            "risks": [str(x) for x in (data.get("risks") or [])][:4],
            "levels": {
                "buy_below": _f(levels.get("buy_below")),
                "take_profit": _f(levels.get("take_profit")),
                "reassess_below": _f(levels.get("reassess_below")),
            },
            "change_mind": str(data.get("change_mind") or "").strip(),
            "ai": True,
        }
    except Exception as e:
        log.warning("LLM signal failed for %s: %s", d.get("symbol"), e)
        return None


def _fallback_signal(d: dict) -> dict:
    s, t = d["scores"], d["technicals"]
    action = s["quant_stance"]
    comp = s.get("composite")
    conviction = 5 if comp is None else max(2, min(9, round(abs(comp - 50) / 6) + 3))
    verb = {
        "strong_buy": "screens strongly positive",
        "buy": "screens positive",
        "hold": "screens neutral",
        "trim": "screens weak",
        "sell": "screens negative",
    }[action]
    drivers, risks = [], []
    if t.get("vs_sma200_pct") is not None:
        (drivers if t["vs_sma200_pct"] > 0 else risks).append(
            f"Price {t['vs_sma200_pct']:+.1f}% vs its 200-day average"
        )
    if t.get("r3m") is not None:
        (drivers if t["r3m"] > 0 else risks).append(f"3-month return {t['r3m']:+.1f}%")
    if t.get("rsi14") is not None and t["rsi14"] > 75:
        risks.append(f"RSI {t['rsi14']:.0f} — overbought")
    a = d.get("analyst")
    if a and a.get("upside_pct") is not None:
        (drivers if a["upside_pct"] > 0 else risks).append(
            f"Analyst targets imply {a['upside_pct']:+.0f}%"
        )
    return {
        "action": action,
        "conviction": conviction,
        "horizon": "months",
        "headline": f"{d['name']} {verb} on the quant screen ({_fmt(comp)}/100).",
        "thesis": (
            f"Rule-based read (AI reasoning unavailable): the composite quant score is "
            f"{_fmt(comp)}/100, built from momentum {_fmt(s['momentum'])}, trend {_fmt(s['trend'])}, "
            f"value {_fmt(s['value'])}, quality {_fmt(s['quality'])} and analyst sentiment "
            f"{_fmt(s['sentiment'])}. Set an ANTHROPIC_API_KEY for the full reasoning layer."
        ),
        "drivers": drivers[:5],
        "risks": risks[:4],
        "levels": {"buy_below": None, "take_profit": None, "reassess_below": None},
        "change_mind": "A decisive break of the trend measures above would change the score.",
        "ai": False,
    }


# ---------------------------------------------------------------------------
# Generation + cache + background worker
# ---------------------------------------------------------------------------

def _generate(user_id: str, symbol: str) -> dict:
    regime = macro_regime()
    d = build_dossier(user_id, symbol)
    sig = _llm_signal(d, regime) or _fallback_signal(d)
    d.pop("headlines", None)  # served via /api/news/{symbol}; keep the cache lean
    with _lock:
        prev = _cache.get(_key(user_id, symbol)) or {}
    # Count consecutive partial reads so a stock that genuinely lacks a pillar
    # (thin coverage) isn't regenerated every half hour forever.
    tries = (prev.get("partial_tries", 0) + 1) if d.get("missing_pillars") else 0
    result = {**d, "signal": sig, "generated_at": int(time.time()), "partial_tries": tries}
    with _lock:
        _cache[_key(user_id, symbol)] = result
        _save_disk()
    return result


def is_stale(hit: dict, now: float | None = None) -> bool:
    """Due for regeneration: older than STALE_AFTER, or a partial read (missing
    pillars) older than PARTIAL_RETRY_AFTER that hasn't used up its retries."""
    now = now if now is not None else time.time()
    age = now - hit.get("generated_at", 0)
    if age >= STALE_AFTER:
        return True
    return (
        bool(hit.get("missing_pillars"))
        and hit.get("partial_tries", 1) < PARTIAL_MAX_TRIES
        and age >= PARTIAL_RETRY_AFTER
    )


def get_signal(user_id: str, symbol: str, force: bool = False) -> dict:
    symbol = symbol.strip().upper()
    if not force:
        with _lock:
            hit = _cache.get(_key(user_id, symbol))
        if hit and not is_stale(hit):
            return hit
    return _generate(user_id, symbol)


def tracked_symbols(user_id: str) -> tuple[list[str], list[str]]:
    """(held, watched-but-not-held) for the user."""
    held = [h["symbol"] for h in portfolio.get(user_id)]
    watched: list[str] = []
    try:
        for l in watchlist.get_all(user_id):
            for s in l["symbols"]:
                if s not in held and s not in watched:
                    watched.append(s)
    except Exception:
        pass
    return held, watched


# Background refresh queue.
_pending: list[tuple[str, str]] = []
_inflight: set[str] = set()
_worker: threading.Thread | None = None
_qlock = threading.Lock()


def _run_worker() -> None:
    global _worker
    while True:
        with _qlock:
            if not _pending:
                _worker = None
                return
            user_id, symbol = _pending.pop(0)
        try:
            _generate(user_id, symbol)
            log.info("signal generated: %s (%s)", symbol, user_id)
        except Exception as e:
            log.warning("signal failed for %s: %s", symbol, e)
        finally:
            with _qlock:
                _inflight.discard(_key(user_id, symbol))


def enqueue(user_id: str, symbols: list[str]) -> list[str]:
    """Queue symbols for background generation; returns what was queued."""
    global _worker
    queued: list[str] = []
    with _qlock:
        for s in symbols:
            s = s.strip().upper()
            k = _key(user_id, s)
            if s and k not in _inflight:
                _pending.append((user_id, s))
                _inflight.add(k)
                queued.append(s)
        if queued and (_worker is None or not _worker.is_alive()):
            _worker = threading.Thread(target=_run_worker, daemon=True)
            _worker.start()
    return queued


def refresh(user_id: str, symbols: list[str] | None = None) -> dict:
    if not symbols:
        held, watched = tracked_symbols(user_id)
        symbols = held + watched
    queued = enqueue(user_id, symbols)
    return {"queued": queued, "generating": generating(user_id)}


def generating(user_id: str) -> list[str]:
    prefix = f"{user_id}::"
    with _qlock:
        return sorted(k[len(prefix):] for k in _inflight if k.startswith(prefix))


def state(user_id: str) -> dict:
    """Everything the signals page needs in one call — served from cache."""
    held, watched = tracked_symbols(user_id)
    gen = set(generating(user_id))

    def rows(syms: list[str]) -> list[dict]:
        out = []
        for s in syms:
            with _lock:
                hit = _cache.get(_key(user_id, s))
            if hit:
                out.append({**hit, "pending": s in gen})
            else:
                out.append({"symbol": s, "name": None, "pending": s in gen, "signal": None})
        return out

    return {
        "macro": macro_regime(),
        "portfolio": rows(held),
        "watchlist": rows(watched),
        "generating": sorted(gen),
        "stale_after": STALE_AFTER,
    }


def warm_stale(max_symbols: int = 30) -> int:
    """Scheduler hook: regenerate signals older than STALE_AFTER for every
    user's tracked symbols. Without an AI key the rule-based fallback is free,
    so it refreshes too (otherwise cached scores would never update)."""
    from . import alerts

    now = time.time()
    n = 0
    for uid in alerts.user_ids():
        held, watched = tracked_symbols(uid)
        for s in held + watched:
            if n >= max_symbols:
                return n
            with _lock:
                hit = _cache.get(_key(uid, s))
            if hit and not is_stale(hit, now):
                continue
            if enqueue(uid, [s]):
                n += 1
    return n
