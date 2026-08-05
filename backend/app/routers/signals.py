from fastapi import APIRouter, Request
from pydantic import BaseModel

from ..providers import signals
from . import auth

router = APIRouter()


class RefreshIn(BaseModel):
    symbols: list[str] | None = None  # omit = every tracked symbol


@router.get("/signals")
def get_signals(request: Request):
    """Cached signals for the caller's portfolio + watchlists, plus the macro
    regime and what's still generating. Never blocks on generation."""
    user = auth.current_account(request)
    return signals.state(user["id"])


@router.post("/signals/refresh")
def refresh_signals(body: RefreshIn, request: Request):
    """Queue background (re)generation; the page polls /signals for results."""
    user = auth.current_account(request)
    return signals.refresh(user["id"], body.symbols)


@router.get("/signals/{symbol:path}")
def signal_for(symbol: str, request: Request, refresh: int = 0):
    """One signal, generating synchronously when missing (ad-hoc lookups)."""
    user = auth.current_account(request)
    return signals.get_signal(user["id"], symbol, force=bool(refresh))
