"use client";

import { useState } from "react";
import Link from "next/link";
import type { Signal, SignalAction } from "@/lib/api";
import { fmtPct, fmtPrice, changeColor } from "@/lib/format";

const ACTION_LABEL: Record<SignalAction, string> = {
  strong_buy: "STRONG BUY",
  buy: "BUY",
  hold: "HOLD",
  trim: "TRIM",
  sell: "SELL",
};

// For a position you already own, "buy" means add to it.
const HELD_LABEL: Record<SignalAction, string> = {
  ...ACTION_LABEL,
  strong_buy: "ADD MORE",
  buy: "ADD",
};

const ACTION_STYLE: Record<SignalAction, string> = {
  strong_buy: "bg-emerald-500/20 text-emerald-300 border-emerald-700/60",
  buy: "bg-emerald-500/10 text-emerald-400 border-emerald-800/50",
  hold: "bg-neutral-800 text-neutral-300 border-neutral-700",
  trim: "bg-amber-500/10 text-amber-300 border-amber-800/50",
  sell: "bg-rose-500/15 text-rose-300 border-rose-800/60",
};

const PILLARS: { key: "momentum" | "trend" | "value" | "quality" | "sentiment"; label: string }[] = [
  { key: "momentum", label: "Momentum" },
  { key: "trend", label: "Trend" },
  { key: "value", label: "Value" },
  { key: "quality", label: "Quality" },
  { key: "sentiment", label: "Analysts" },
];

const scoreColor = (v: number) =>
  v >= 60 ? "bg-emerald-400" : v >= 45 ? "bg-neutral-400" : "bg-rose-400";

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <div className="text-[11px] text-neutral-500">{label}</div>
      <div className="text-sm tabular-nums text-neutral-200">{value}</div>
    </div>
  );
}

export default function SignalCard({
  sig,
  onRefresh,
  refreshing,
}: {
  sig: Signal;
  onRefresh?: (symbol: string) => void;
  refreshing?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const v = sig.signal;
  const t = sig.technicals ?? {};
  const f = sig.fundamentals;
  const s = sig.scores;
  const busy = sig.pending || refreshing;

  // Placeholder card while the signal hasn't been generated yet.
  if (!v) {
    return (
      <div className="rounded-xl border border-neutral-800 bg-neutral-900/60 px-5 py-4">
        <div className="flex items-center justify-between gap-3">
          <div>
            <span className="font-medium">{sig.symbol}</span>
            {sig.name && (
              <span className="ml-2 text-xs text-neutral-500">{sig.name}</span>
            )}
          </div>
          {busy ? (
            <span className="flex items-center gap-2 text-xs text-neutral-400">
              <span className="h-3 w-3 animate-spin rounded-full border border-neutral-600 border-t-neutral-200" />
              Analyzing…
            </span>
          ) : (
            <button
              onClick={() => onRefresh?.(sig.symbol)}
              className="rounded-md border border-neutral-700 px-2.5 py-1 text-xs text-neutral-300 hover:bg-neutral-800"
            >
              Generate
            </button>
          )}
        </div>
      </div>
    );
  }

  const label = sig.held ? HELD_LABEL[v.action] : ACTION_LABEL[v.action];
  const p = sig.position;
  const gen = sig.generated_at
    ? new Date(sig.generated_at * 1000).toLocaleString([], {
        month: "short",
        day: "numeric",
        hour: "numeric",
        minute: "2-digit",
      })
    : null;

  return (
    <div className="rounded-xl border border-neutral-800 bg-neutral-900/60">
      <button
        onClick={() => setOpen(!open)}
        className="block w-full px-5 py-4 text-left transition hover:bg-neutral-800/20"
      >
        <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2">
          <div className="min-w-0">
            <div className="flex items-baseline gap-2">
              <Link
                href={`/asset/${encodeURIComponent(sig.symbol)}`}
                onClick={(e) => e.stopPropagation()}
                className="font-semibold hover:text-white"
              >
                {sig.symbol}
              </Link>
              <span className="max-w-48 truncate text-xs text-neutral-500">
                {sig.name}
              </span>
            </div>
            <div className="mt-0.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
              <span className="tabular-nums">{fmtPrice(sig.price)}</span>
              <span className={`tabular-nums text-xs ${changeColor(sig.change_pct)}`}>
                {fmtPct(sig.change_pct)} today
              </span>
              {p && (
                <span className="text-xs text-neutral-500">
                  {p.shares} sh @ ${p.cost.toLocaleString()} ·{" "}
                  <span className={changeColor(p.total_pl_pct)}>
                    {fmtPct(p.total_pl_pct)}
                  </span>
                  {p.alloc_pct != null && ` · ${p.alloc_pct.toFixed(0)}% of portfolio`}
                </span>
              )}
              {sig.earnings_days != null && sig.earnings_days >= 0 && sig.earnings_days <= 14 && (
                <span className="rounded-full border border-amber-800/50 bg-amber-500/10 px-2 py-0.5 text-[11px] text-amber-300">
                  Earnings in {sig.earnings_days}d
                </span>
              )}
            </div>
          </div>

          <div className="flex items-center gap-3">
            <div className="text-right">
              <div className="text-[11px] text-neutral-500">
                Conviction {v.conviction}/10 · {v.horizon}
              </div>
              <div className="mt-1 flex justify-end gap-0.5">
                {Array.from({ length: 10 }, (_, i) => (
                  <span
                    key={i}
                    className={`h-1.5 w-1.5 rounded-full ${
                      i < v.conviction ? "bg-neutral-200" : "bg-neutral-800"
                    }`}
                  />
                ))}
              </div>
            </div>
            <span
              className={`rounded-lg border px-3 py-1.5 text-xs font-bold tracking-wide ${ACTION_STYLE[v.action]}`}
            >
              {label}
            </span>
          </div>
        </div>

        {/* Pillar scores */}
        {s && (
          <div className="mt-3 grid grid-cols-3 gap-x-4 gap-y-1.5 sm:grid-cols-6">
            {PILLARS.map(({ key, label: pl }) => {
              const val = s[key];
              return (
                <div key={key}>
                  <div className="flex justify-between text-[10px] text-neutral-500">
                    <span>{pl}</span>
                    <span className="tabular-nums">{val == null ? "—" : Math.round(val)}</span>
                  </div>
                  <div className="mt-0.5 h-1 overflow-hidden rounded-full bg-neutral-800">
                    {val != null && (
                      <div
                        className={`h-full rounded-full ${scoreColor(val)}`}
                        style={{ width: `${val}%` }}
                      />
                    )}
                  </div>
                </div>
              );
            })}
            {s.composite != null && (
              <div>
                <div className="flex justify-between text-[10px] font-semibold text-neutral-400">
                  <span>Composite</span>
                  <span className="tabular-nums">{Math.round(s.composite)}</span>
                </div>
                <div className="mt-0.5 h-1 overflow-hidden rounded-full bg-neutral-800">
                  <div
                    className={`h-full rounded-full ${scoreColor(s.composite)}`}
                    style={{ width: `${s.composite}%` }}
                  />
                </div>
              </div>
            )}
          </div>
        )}

        {sig.missing_pillars && sig.missing_pillars.length > 0 && (
          <p className="mt-2 text-[11px] text-amber-400/80">
            Partial data: {sig.missing_pillars.map((k) => PILLARS.find((p) => p.key === k)?.label ?? k).join(", ")} unavailable from the data
            source right now, so the composite leaves them out. It retries automatically.
          </p>
        )}

        {v.headline && (
          <p className="mt-3 text-sm text-neutral-200">{v.headline}</p>
        )}
        <div className="mt-2 text-[11px] text-neutral-600">
          {open ? "▲ Hide" : "▼ Full analysis"}
        </div>
      </button>

      {open && (
        <div className="border-t border-neutral-800 px-5 py-4">
          {v.thesis && (
            <div className="space-y-2 text-sm leading-relaxed text-neutral-300">
              {v.thesis.split(/\n\n+/).map((para, i) => (
                <p key={i}>{para}</p>
              ))}
            </div>
          )}

          <div className="mt-4 grid gap-4 sm:grid-cols-2">
            {v.drivers.length > 0 && (
              <div>
                <div className="mb-1.5 text-xs font-semibold text-emerald-400">
                  Why
                </div>
                <ul className="space-y-1 text-sm text-neutral-300">
                  {v.drivers.map((d, i) => (
                    <li key={i} className="flex gap-2">
                      <span className="text-emerald-500">▸</span>
                      <span>{d}</span>
                    </li>
                  ))}
                </ul>
              </div>
            )}
            {v.risks.length > 0 && (
              <div>
                <div className="mb-1.5 text-xs font-semibold text-rose-400">
                  Risks
                </div>
                <ul className="space-y-1 text-sm text-neutral-300">
                  {v.risks.map((r, i) => (
                    <li key={i} className="flex gap-2">
                      <span className="text-rose-500">▸</span>
                      <span>{r}</span>
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </div>

          {/* Levels */}
          {(v.levels.buy_below != null ||
            v.levels.take_profit != null ||
            v.levels.reassess_below != null) && (
            <div className="mt-4 flex flex-wrap gap-2 text-xs">
              {v.levels.buy_below != null && (
                <span className="rounded-full border border-emerald-800/50 bg-emerald-500/10 px-2.5 py-1 text-emerald-300">
                  Attractive below {fmtPrice(v.levels.buy_below)}
                </span>
              )}
              {v.levels.take_profit != null && (
                <span className="rounded-full border border-sky-800/50 bg-sky-500/10 px-2.5 py-1 text-sky-300">
                  Consider trimming above {fmtPrice(v.levels.take_profit)}
                </span>
              )}
              {v.levels.reassess_below != null && (
                <span className="rounded-full border border-amber-800/50 bg-amber-500/10 px-2.5 py-1 text-amber-300">
                  Reassess below {fmtPrice(v.levels.reassess_below)}
                </span>
              )}
            </div>
          )}

          {v.change_mind && (
            <p className="mt-3 text-xs text-neutral-500">
              <span className="font-semibold text-neutral-400">Would change the call:</span>{" "}
              {v.change_mind}
            </p>
          )}

          {/* Quick stats */}
          <div className="mt-4 grid grid-cols-3 gap-x-4 gap-y-3 border-t border-neutral-800/70 pt-3 sm:grid-cols-6">
            <Stat label="RSI (14)" value={t.rsi14 != null ? t.rsi14.toFixed(0) : "—"} />
            <Stat label="vs 200-day" value={fmtPct(t.vs_sma200_pct)} />
            <Stat label="3m return" value={fmtPct(t.r3m)} />
            <Stat label="Off 52w high" value={fmtPct(t.off_52w_high_pct)} />
            <Stat
              label="30d vol (ann.)"
              value={t.vol30_pct != null ? `${t.vol30_pct.toFixed(0)}%` : "—"}
            />
            <Stat
              label="Fwd P/E"
              value={f?.forward_pe != null ? f.forward_pe.toFixed(1) : "—"}
            />
          </div>

          {sig.analyst?.available && (
            <p className="mt-3 text-xs text-neutral-500">
              Street: {sig.analyst.analysts} analysts,{" "}
              {sig.analyst.buy_pct != null && `${Math.round(sig.analyst.buy_pct)}% buy`}
              {sig.analyst.target_mean != null && (
                <>
                  {" "}
                  · 12m target {fmtPrice(sig.analyst.target_mean)} (
                  {fmtPct(sig.analyst.upside_pct)})
                </>
              )}
            </p>
          )}
          {sig.projection && (
            <p className="mt-1 text-xs text-neutral-500">
              3-month model cone: {fmtPrice(sig.projection.low)} –{" "}
              {fmtPrice(sig.projection.mid)} – {fmtPrice(sig.projection.high)}{" "}
              (drift {fmtPct(sig.projection.drift_pct)}, ±{sig.projection.sigma_pct.toFixed(0)}%)
            </p>
          )}

          <div className="mt-3 flex items-center justify-between border-t border-neutral-800/70 pt-3">
            <span className="text-[11px] text-neutral-600">
              {v.ai ? "AI analysis" : "Quant screen (AI off)"}
              {gen && ` · ${gen}`}
            </span>
            {onRefresh && (
              <button
                onClick={() => onRefresh(sig.symbol)}
                disabled={busy}
                className="rounded-md border border-neutral-700 px-2.5 py-1 text-xs text-neutral-300 transition hover:bg-neutral-800 disabled:opacity-40"
              >
                {busy ? "Regenerating…" : "Regenerate"}
              </button>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
