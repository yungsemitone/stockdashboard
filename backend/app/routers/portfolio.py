from fastapi import APIRouter, HTTPException, Request
from pydantic import BaseModel

from ..providers import market, portfolio
from . import auth

router = APIRouter()


class HoldingIn(BaseModel):
    symbol: str
    shares: float
    cost: float  # average cost per share


def _valued(user_id: str) -> dict:
    """Holdings enriched with live quotes + portfolio totals/allocation."""
    return portfolio.valued(user_id)


@router.get("/portfolio")
def get_portfolio(request: Request):
    user = auth.current_account(request)
    return _valued(user["id"])


@router.post("/portfolio/holdings")
def upsert_holding(body: HoldingIn, request: Request):
    user = auth.require_account(request)
    try:
        portfolio.upsert(user["id"], body.symbol, body.shares, body.cost)
    except ValueError as e:
        raise HTTPException(400, str(e))
    return _valued(user["id"])


@router.delete("/portfolio/holdings/{symbol:path}")
def remove_holding(symbol: str, request: Request):
    user = auth.require_account(request)
    portfolio.remove(user["id"], symbol)
    return _valued(user["id"])


@router.get("/portfolio/history")
def portfolio_history(request: Request, range: str = "6mo"):
    """Portfolio value vs the S&P 500, both normalized to 100 at the window
    start (constant current holdings — the standard simple comparison)."""
    user = auth.current_account(request)
    if range not in ("1mo", "6mo", "1y"):
        raise HTTPException(400, "range must be 1mo, 6mo, or 1y")
    holdings = portfolio.get(user["id"])
    if not holdings:
        return {"series": []}

    period, interval = market.RANGE_MAP[range]
    symbols = sorted({h["symbol"] for h in holdings})
    closes = market._batch_closes(sorted(set(symbols) | {"^GSPC"}), period, interval)

    # Align on plain YYYY-MM-DD strings: the price sources index their series
    # differently (naive vs. tz-aware timestamps), so only the day is reliable.
    by_symbol: dict[str, dict[str, float]] = {}
    for sym, series in closes.items():
        days: dict[str, float] = {}
        for idx, val in series.items():
            if val is None:
                continue
            day = str(idx)[:10]
            if len(day) == 10 and day[4] == "-":
                days[day] = float(val)
        if days:
            by_symbol[sym] = days

    bench = by_symbol.get("^GSPC")
    priced = [s for s in symbols if s in by_symbol]
    if not bench or not priced:
        return {"series": []}

    # Carry each holding's last close forward across days it is missing, and
    # start the window once every holding has one. Requiring a close from every
    # symbol on every day would blank the whole chart over a single gap or a
    # mid-window IPO.
    shares = {h["symbol"]: h["shares"] for h in holdings}
    last: dict[str, float] = {}
    out = []
    for day in sorted({d for s in priced for d in by_symbol[s]} | set(bench)):
        for s in priced:
            val = by_symbol[s].get(day)
            if val is not None:
                last[s] = val
        if day not in bench or len(last) < len(priced):
            continue
        out.append(
            {
                "t": day,
                "portfolio": sum(shares[s] * last[s] for s in priced),
                "spx": bench[day],
            }
        )

    if len(out) < 2:
        return {"series": []}
    p0, s0 = out[0]["portfolio"], out[0]["spx"]
    if not p0 or not s0:
        return {"series": []}
    return {
        "series": [
            {
                "t": r["t"],
                "portfolio": round(r["portfolio"] / p0 * 100, 3),
                "spx": round(r["spx"] / s0 * 100, 3),
            }
            for r in out
        ],
        # Holdings no source could price — the chart is drawn without them.
        "missing": [s for s in symbols if s not in by_symbol],
    }
