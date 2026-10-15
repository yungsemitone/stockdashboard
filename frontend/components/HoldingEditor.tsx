"use client";

import { useState } from "react";
import type { Holding } from "@/lib/api";

type Mode = "buy" | "sell" | "set";

const MODES: { id: Mode; label: string }[] = [
  { id: "buy", label: "Bought more" },
  { id: "sell", label: "Sold some" },
  { id: "set", label: "Set exact" },
];

const num = (s: string): number | null => {
  const v = parseFloat(s);
  return Number.isFinite(v) ? v : null;
};

/** Trim the float noise a blended average leaves behind: 25.000000001 -> 25. */
const qtyText = (n: number) => String(Math.round(n * 1e6) / 1e6);

const EPS = 1e-9;

/** Inline editor for one position.
 *
 * Buying and selling are the two things that actually happen to a holding, and
 * both are easy to get wrong by hand — a partial sale leaves the average cost
 * alone while adding to the position re-blends it. So those are the first-class
 * modes and the resulting position is previewed before it's saved; "Set exact"
 * stays for fixing a typo.
 */
export default function HoldingEditor({
  holding,
  onSave,
  onRemove,
  onCancel,
}: {
  holding: Holding;
  onSave: (shares: number, cost: number) => Promise<void>;
  onRemove: () => Promise<void>;
  onCancel: () => void;
}) {
  const [mode, setMode] = useState<Mode>("buy");
  const [qty, setQty] = useState("");
  const [price, setPrice] = useState("");
  const [shares, setShares] = useState(qtyText(holding.shares));
  const [cost, setCost] = useState(String(holding.cost));
  const [busy, setBusy] = useState(false);

  const { shares: curShares, cost: curCost } = holding;

  // The position this edit would leave behind, or null while the inputs are
  // incomplete/invalid.
  const result = ((): { shares: number; cost: number; removes: boolean } | null => {
    if (mode === "set") {
      const s = num(shares);
      const c = num(cost);
      if (s == null || c == null || s <= 0 || c < 0) return null;
      return { shares: s, cost: c, removes: false };
    }
    const q = num(qty);
    if (q == null || q <= 0) return null;
    if (mode === "buy") {
      const p = num(price);
      if (p == null || p < 0) return null;
      const total = curShares + q;
      // Re-blend the average cost across the old and new lots.
      return { shares: total, cost: (curShares * curCost + q * p) / total, removes: false };
    }
    if (q > curShares + EPS) return null; // can't sell more than you hold
    const total = curShares - q;
    // A partial sale realizes P/L but leaves the average cost per share as it was.
    return { shares: total, cost: curCost, removes: total <= EPS };
  })();

  const submit = async () => {
    if (!result || busy) return;
    setBusy(true);
    try {
      if (result.removes) await onRemove();
      else await onSave(result.shares, result.cost);
    } finally {
      setBusy(false);
    }
  };

  const input =
    "rounded-lg border border-neutral-800 bg-neutral-950 px-2.5 py-1 text-sm tabular-nums placeholder:text-neutral-600 outline-none focus:border-neutral-600";
  const onKey = (e: React.KeyboardEvent) => {
    if (e.key === "Enter") submit();
    if (e.key === "Escape") onCancel();
  };

  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-2.5">
      <div className="flex gap-1">
        {MODES.map((m) => (
          <button
            key={m.id}
            onClick={() => setMode(m.id)}
            className={`rounded-md px-2.5 py-1 text-xs transition ${
              mode === m.id
                ? "bg-neutral-700 text-white"
                : "text-neutral-400 hover:text-neutral-200"
            }`}
          >
            {m.label}
          </button>
        ))}
      </div>

      {mode === "set" ? (
        <div className="flex items-center gap-2">
          <label className="text-xs text-neutral-500">Shares</label>
          <input
            autoFocus
            value={shares}
            onChange={(e) => setShares(e.target.value)}
            onKeyDown={onKey}
            inputMode="decimal"
            className={`${input} w-24`}
          />
          <label className="text-xs text-neutral-500">Avg cost $</label>
          <input
            value={cost}
            onChange={(e) => setCost(e.target.value)}
            onKeyDown={onKey}
            inputMode="decimal"
            className={`${input} w-24`}
          />
        </div>
      ) : (
        <div className="flex items-center gap-2">
          <input
            autoFocus
            value={qty}
            onChange={(e) => setQty(e.target.value)}
            onKeyDown={onKey}
            inputMode="decimal"
            placeholder="Shares"
            className={`${input} w-24`}
          />
          {mode === "buy" && (
            <>
              <label className="text-xs text-neutral-500">at $</label>
              <input
                value={price}
                onChange={(e) => setPrice(e.target.value)}
                onKeyDown={onKey}
                inputMode="decimal"
                placeholder="Price paid"
                className={`${input} w-28`}
              />
            </>
          )}
          {mode === "sell" && (
            <button
              onClick={() => setQty(qtyText(curShares))}
              className="rounded-md border border-neutral-800 px-2 py-1 text-xs text-neutral-400 hover:text-neutral-200"
            >
              All
            </button>
          )}
        </div>
      )}

      <div className="min-w-48 flex-1 text-xs text-neutral-500">
        {result ? (
          result.removes ? (
            <span className="text-rose-300">
              Sells the whole position — removes {holding.symbol}
            </span>
          ) : (
            <span className="text-neutral-400">
              → {qtyText(result.shares)} shares @ ${result.cost.toFixed(2)} avg cost
              {Math.abs(result.cost - curCost) > 0.005 && (
                <span className="text-neutral-600"> (was ${curCost.toFixed(2)})</span>
              )}
            </span>
          )
        ) : mode === "buy" ? (
          "How many shares you bought, and the price you paid."
        ) : mode === "sell" ? (
          `How many shares you sold — you hold ${qtyText(curShares)}.`
        ) : (
          "Overwrite the share count and average cost outright."
        )}
      </div>

      <div className="ml-auto flex items-center gap-2">
        <button
          onClick={onCancel}
          className="rounded-lg px-3 py-1.5 text-xs text-neutral-400 hover:text-neutral-200"
        >
          Cancel
        </button>
        <button
          onClick={submit}
          disabled={!result || busy}
          className="rounded-lg bg-neutral-100 px-3.5 py-1.5 text-xs font-medium text-neutral-900 transition hover:bg-white disabled:cursor-default disabled:opacity-40"
        >
          {busy ? "Saving…" : result?.removes ? "Sell all" : "Save"}
        </button>
      </div>
    </div>
  );
}
