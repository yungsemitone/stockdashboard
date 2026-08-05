"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import {
  api,
  type MacroRegime,
  type Signal,
  type SignalsState,
  type SearchResult,
} from "@/lib/api";
import { usePoll } from "@/lib/usePoll";
import SignalCard from "@/components/SignalCard";

const REGIME_STYLE: Record<MacroRegime["regime"], { label: string; cls: string }> = {
  risk_on: {
    label: "Risk-on",
    cls: "bg-emerald-500/15 text-emerald-300 border-emerald-700/50",
  },
  neutral: {
    label: "Neutral",
    cls: "bg-neutral-800 text-neutral-300 border-neutral-700",
  },
  risk_off: {
    label: "Risk-off",
    cls: "bg-rose-500/15 text-rose-300 border-rose-800/60",
  },
};

export default function SignalsPage() {
  const [state, setState] = useState<SignalsState | null>(null);
  const [err, setErr] = useState<string | null>(null);

  // Poll fast while anything is generating so cards fill in as they finish.
  const [pollMs, setPollMs] = useState(30_000);
  const { data: polled, error } = usePoll<SignalsState>(
    () => api.signals(),
    pollMs,
    [],
  );
  useEffect(() => {
    if (polled) {
      setState(polled);
      setPollMs(polled.generating.length > 0 ? 4_000 : 5 * 60_000);
    }
  }, [polled]);

  // --- ad-hoc lookups (session-only)
  const [lookups, setLookups] = useState<Signal[]>([]);
  const [looking, setLooking] = useState<string | null>(null);
  const [q, setQ] = useState("");
  const [results, setResults] = useState<SearchResult[]>([]);
  const boxRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const query = q.trim();
    if (query.length < 1) {
      setResults([]);
      return;
    }
    const id = setTimeout(async () => {
      try {
        setResults((await api.search(query)).results.slice(0, 6));
      } catch {
        setResults([]);
      }
    }, 200);
    return () => clearTimeout(id);
  }, [q]);

  useEffect(() => {
    const onClick = (e: MouseEvent) => {
      if (boxRef.current && !boxRef.current.contains(e.target as Node))
        setResults([]);
    };
    document.addEventListener("mousedown", onClick);
    return () => document.removeEventListener("mousedown", onClick);
  }, []);

  const lookup = async (symbol: string, refresh = false) => {
    setQ("");
    setResults([]);
    setLooking(symbol);
    setErr(null);
    try {
      const sig = await api.signalFor(symbol, refresh);
      setLookups((prev) => [sig, ...prev.filter((s) => s.symbol !== sig.symbol)]);
    } catch {
      setErr(`Couldn't analyze ${symbol}.`);
    } finally {
      setLooking(null);
    }
  };

  const refreshAll = async () => {
    setErr(null);
    try {
      await api.signalsRefresh();
      setPollMs(4_000);
    } catch {
      setErr("Couldn't start the refresh.");
    }
  };

  const refreshOne = async (symbol: string) => {
    setErr(null);
    try {
      await api.signalsRefresh([symbol]);
      setPollMs(4_000);
    } catch {
      setErr(`Couldn't refresh ${symbol}.`);
    }
  };

  const macro = state?.macro;
  const held = state?.portfolio ?? [];
  const watched = state?.watchlist ?? [];
  const generating = state?.generating ?? [];
  const tracked = useMemo(
    () => new Set([...held, ...watched].map((s) => s.symbol)),
    [held, watched],
  );
  const lookupsOnly = lookups.filter((s) => !tracked.has(s.symbol));
  const missing = [...held, ...watched].filter((s) => !s.signal).length;
  const total = held.length + watched.length;

  return (
    <main className="mx-auto max-w-5xl px-4 py-8">
      <div className="mb-6 flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">Signals</h1>
          <p className="mt-1 text-sm text-neutral-500">
            Quant scores + AI reasoning on every holding and watchlist name —
            what to buy, add, trim, or sell, and why.
          </p>
        </div>
        <div className="flex items-center gap-3">
          {generating.length > 0 && (
            <span className="flex items-center gap-2 text-xs text-neutral-400">
              <span className="h-3 w-3 animate-spin rounded-full border border-neutral-600 border-t-neutral-200" />
              Analyzing {generating.length}…
            </span>
          )}
          <button
            onClick={refreshAll}
            disabled={total === 0 || generating.length > 0}
            className="rounded-lg bg-neutral-100 px-4 py-1.5 text-sm font-medium text-neutral-900 transition hover:bg-white disabled:cursor-default disabled:opacity-40"
          >
            {missing > 0 && missing === total ? "Generate signals" : "Refresh all"}
          </button>
        </div>
      </div>

      {(err || error) && (
        <p className="mb-4 text-sm text-rose-400">{err ?? "Couldn't load signals."}</p>
      )}

      {/* Macro regime banner */}
      {macro && (
        <section className="mb-5 rounded-xl border border-neutral-800 bg-neutral-900/60 px-5 py-4">
          <div className="flex flex-wrap items-center gap-3">
            <span
              className={`rounded-lg border px-3 py-1 text-xs font-bold tracking-wide ${REGIME_STYLE[macro.regime].cls}`}
            >
              {REGIME_STYLE[macro.regime].label}
            </span>
            <span className="text-xs font-semibold text-neutral-400">
              Macro backdrop
            </span>
          </div>
          {macro.notes.length > 0 && (
            <div className="mt-2.5 flex flex-wrap gap-x-4 gap-y-1 text-xs text-neutral-400">
              {macro.notes.map((n, i) => (
                <span key={i}>• {n}</span>
              ))}
            </div>
          )}
        </section>
      )}

      {/* Ad-hoc lookup */}
      <section className="mb-6 rounded-xl border border-neutral-800 bg-neutral-900/60 px-5 py-4">
        <div className="mb-2 text-xs font-semibold text-neutral-400">
          Analyze anything{" "}
          <span className="font-normal text-neutral-600">
            (stocks, indices, crypto, commodities — held or not)
          </span>
        </div>
        <div ref={boxRef} className="relative max-w-md">
          <input
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Search a ticker or company…"
            className="w-full rounded-lg border border-neutral-800 bg-neutral-950 px-3 py-1.5 text-sm placeholder:text-neutral-600 outline-none focus:border-neutral-600"
          />
          {results.length > 0 && (
            <div className="absolute z-30 mt-1 w-full overflow-hidden rounded-lg border border-neutral-800 bg-neutral-900 shadow-xl">
              {results.map((r, i) => (
                <button
                  key={`${r.symbol}-${i}`}
                  onClick={() => lookup(r.symbol)}
                  className="flex w-full items-center justify-between gap-3 px-3 py-2 text-left hover:bg-neutral-800"
                >
                  <span className="min-w-0 truncate text-sm">{r.name}</span>
                  <span className="shrink-0 text-xs text-neutral-500">{r.symbol}</span>
                </button>
              ))}
            </div>
          )}
        </div>
        {looking && (
          <div className="mt-3 flex items-center gap-2 text-sm text-neutral-400">
            <span className="h-3.5 w-3.5 animate-spin rounded-full border border-neutral-600 border-t-neutral-200" />
            Running the full analysis on {looking} — technicals, fundamentals,
            news, macro…
          </div>
        )}
        {lookupsOnly.length > 0 && (
          <div className="mt-4 space-y-3">
            {lookupsOnly.map((sig) => (
              <SignalCard
                key={sig.symbol}
                sig={sig}
                refreshing={looking === sig.symbol}
                onRefresh={(sym) => lookup(sym, true)}
              />
            ))}
          </div>
        )}
      </section>

      {/* Portfolio signals */}
      <section className="mb-6">
        <h2 className="mb-3 text-sm font-semibold text-neutral-400">
          Your portfolio
        </h2>
        {held.length === 0 ? (
          <div className="rounded-xl border border-neutral-800 bg-neutral-900/60 px-5 py-8 text-center text-sm text-neutral-500">
            No holdings yet — add positions on the Portfolio page and each one
            gets a buy/add/trim/sell call here.
          </div>
        ) : (
          <div className="space-y-3">
            {held.map((sig) => (
              <SignalCard key={sig.symbol} sig={sig} onRefresh={refreshOne} />
            ))}
          </div>
        )}
      </section>

      {/* Watchlist signals */}
      {watched.length > 0 && (
        <section className="mb-6">
          <h2 className="mb-3 text-sm font-semibold text-neutral-400">
            Watching (not held)
          </h2>
          <div className="space-y-3">
            {watched.map((sig) => (
              <SignalCard key={sig.symbol} sig={sig} onRefresh={refreshOne} />
            ))}
          </div>
        </section>
      )}

      <p className="mt-8 border-t border-neutral-800/70 pt-4 text-xs text-neutral-600">
        Signals are AI-generated research built from public market data — quant
        scores, fundamentals, analyst consensus, news, and the macro backdrop.
        They are not financial advice; markets are uncertain and any model can
        be wrong. Size positions and make final decisions yourself.
      </p>
    </main>
  );
}
