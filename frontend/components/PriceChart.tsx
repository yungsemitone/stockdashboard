"use client";

import { useEffect, useRef } from "react";
import {
  createChart,
  ColorType,
  type IChartApi,
  type ISeriesApi,
  type UTCTimestamp,
} from "lightweight-charts";
import type { Candle, SessionBounds } from "@/lib/api";
import { fmtPrice } from "@/lib/format";

type Pt = { time: UTCTimestamp; value: number; session: string };

export default function PriceChart({
  candles,
  up,
  bounds,
  priceOpts,
}: {
  candles: Candle[];
  up: boolean;
  bounds?: SessionBounds | null;
  /** Same digit rules the rest of the page formats this instrument with. */
  priceOpts?: { level?: boolean; fx?: boolean };
}) {
  const containerRef = useRef<HTMLDivElement>(null);
  const tooltipRef = useRef<HTMLDivElement>(null);
  // Destructured to primitives: a fresh `priceOpts` object on every parent
  // render would otherwise tear down and rebuild the chart.
  const level = priceOpts?.level ?? false;
  const fx = priceOpts?.fx ?? false;

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;

    const chart: IChartApi = createChart(el, {
      // Explicit initial size: autoSize alone measures asynchronously, so a
      // fitContent() on mount would run against a 0-width chart and be lost
      // (leaving the default right-anchored view).
      width: el.clientWidth || 800,
      height: 380,
      autoSize: true,
      layout: {
        background: { type: ColorType.Solid, color: "transparent" },
        textColor: "#a3a3a3",
        attributionLogo: false,
      },
      grid: {
        vertLines: { color: "rgba(255,255,255,0.04)" },
        horzLines: { color: "rgba(255,255,255,0.06)" },
      },
      rightPriceScale: { borderColor: "#262626" },
      timeScale: {
        borderColor: "#262626",
        timeVisible: true,
        secondsVisible: false,
      },
      crosshair: { mode: 0 },
    });

    // lightweight-charts draws timestamps as UTC — shift intraday times so the
    // axis reads in the viewer's local timezone.
    const tzShift = -new Date().getTimezoneOffset() * 60;
    const toSec = (time: Candle["time"]): number | null => {
      if (typeof time === "number") return time + tzShift;
      const t = Math.floor(new Date(time).getTime() / 1000);
      return Number.isNaN(t) ? null : t;
    };

    // De-dup + sort ascending; lightweight-charts requires strictly increasing time.
    const seen = new Set<number>();
    const pts: Pt[] = [];
    for (const c of candles) {
      if (c.close == null) continue;
      const t = toSec(c.time);
      if (t == null || seen.has(t)) continue;
      seen.add(t);
      pts.push({ time: t as UTCTimestamp, value: c.close, session: c.session ?? "regular" });
    }
    pts.sort((a, b) => a.time - b.time);

    // Every series drawn, so the crosshair handler can find whichever one owns
    // the hovered point (the day is split into per-session segments below).
    const drawn: ISeriesApi<"Area" | "Line">[] = [];

    const lineColor = up ? "#34d399" : "#fb7185";
    const mkRegular = (last: boolean) => {
      const s = chart.addAreaSeries({
        lineColor,
        topColor: up ? "rgba(52,211,153,0.28)" : "rgba(251,113,133,0.28)",
        bottomColor: "rgba(0,0,0,0)",
        lineWidth: 2,
        priceLineVisible: false,
        lastValueVisible: last,
      });
      drawn.push(s);
      return s;
    };
    // Pre/after-hours: same line, dimmed — the Robinhood-style distinction.
    const mkExtended = (last: boolean) => {
      const s = chart.addLineSeries({
        color: "#737373",
        lineWidth: 2,
        priceLineVisible: false,
        lastValueVisible: last,
      });
      drawn.push(s);
      return s;
    };

    // Whitespace points padding the day out to the session bounds, so the axis
    // always shows the full trading day (4:00–20:00 ET) proportionally — the
    // time scale spaces by bar, so the gaps must be filled with empty slots.
    // They're mixed into the real series (the supported whitespace pattern).
    type SeriesPoint = { time: UTCTimestamp; value?: number };
    const lastT = pts.length > 0 ? (pts[pts.length - 1].time as number) : 0;
    const firstT = pts.length > 0 ? (pts[0].time as number) : 0;
    const leading: SeriesPoint[] = [];
    const trailing: SeriesPoint[] = [];
    if (bounds && pts.length > 0) {
      for (let t = bounds.start + tzShift; t < firstT; t += 300)
        leading.push({ time: t as UTCTimestamp });
      for (let t = lastT + 300; t <= bounds.end + tzShift; t += 300)
        trailing.push({ time: t as UTCTimestamp });
    }

    const hasSessions = pts.some((p) => p.session !== "regular");
    if (!hasSessions) {
      const s = mkRegular(true);
      s.setData([
        ...leading,
        ...pts.map(({ time, value }) => ({ time, value })),
        ...trailing,
      ]);
    } else {
      // Split into consecutive same-session segments; each segment repeats the
      // previous point so the line stays visually connected across the joins.
      const segments: { session: string; data: SeriesPoint[] }[] = [];
      for (const p of pts) {
        const seg = segments[segments.length - 1];
        if (!seg || seg.session !== p.session) {
          const prev = seg?.data[seg.data.length - 1];
          segments.push({
            session: p.session,
            data: prev ? [prev, { time: p.time, value: p.value }] : [{ time: p.time, value: p.value }],
          });
        } else {
          seg.data.push({ time: p.time, value: p.value });
        }
      }
      if (segments.length > 0) {
        segments[0].data = [...leading, ...segments[0].data];
        const last = segments[segments.length - 1];
        last.data = [...last.data, ...trailing];
      }
      segments.forEach((seg, i) => {
        const isLast = i === segments.length - 1;
        const series = seg.session === "regular" ? mkRegular(isLast) : mkExtended(isLast);
        series.setData(seg.data);
      });
    }

    // A price chip that rides the crosshair dot. The axis below already names
    // the moment you're pointing at; this saves reading the price off the
    // scale by eye.
    const tip = tooltipRef.current;
    chart.subscribeCrosshairMove((param) => {
      if (!tip) return;
      const hide = () => {
        tip.style.display = "none";
      };

      const paneW = chart.timeScale().width();
      const paneH = el.clientHeight - chart.timeScale().height();
      const pt = param.point;
      if (
        !pt ||
        param.time === undefined ||
        pt.x < 0 ||
        pt.x > paneW ||
        pt.y < 0 ||
        pt.y > paneH
      ) {
        return hide();
      }

      // The whitespace padding carries no price, and the day is split across
      // session segments — find the series actually holding a value here.
      let value: number | undefined;
      let owner: ISeriesApi<"Area" | "Line"> | undefined;
      for (const s of drawn) {
        const d = param.seriesData.get(s) as { value?: number } | undefined;
        if (d && typeof d.value === "number") {
          value = d.value;
          owner = s;
          break;
        }
      }
      if (value === undefined || !owner) return hide();

      const y = owner.priceToCoordinate(value);
      if (y == null) return hide();

      tip.textContent = fmtPrice(value, { level, fx });
      tip.style.display = "block";

      // Beside the dot, flipped to its left near the right edge, and kept
      // inside the plot vertically.
      const GAP = 12;
      const w = tip.offsetWidth;
      const h = tip.offsetHeight;
      const left =
        pt.x + GAP + w > paneW ? Math.max(0, pt.x - GAP - w) : pt.x + GAP;
      const top = Math.max(0, Math.min(paneH - h, y - h / 2));
      tip.style.transform = `translate(${left}px, ${top}px)`;
    });

    chart.timeScale().fitContent();
    // Re-fit once layout settles, in case the container resized after mount.
    const fitTimer = setTimeout(() => chart.timeScale().fitContent(), 150);

    return () => {
      clearTimeout(fitTimer);
      // Rebuilding mid-hover (a range switch) would otherwise strand the chip.
      if (tip) tip.style.display = "none";
      chart.remove();
    };
  }, [candles, up, bounds, level, fx]);

  return (
    <div className="relative w-full">
      <div ref={containerRef} className="w-full" style={{ height: 380 }} />
      <div
        ref={tooltipRef}
        className="pointer-events-none absolute left-0 top-0 z-10 whitespace-nowrap rounded-md border border-neutral-700 bg-neutral-900/95 px-2 py-0.5 text-xs font-medium tabular-nums text-neutral-100 shadow-lg shadow-black/40"
        style={{ display: "none" }}
      />
    </div>
  );
}
