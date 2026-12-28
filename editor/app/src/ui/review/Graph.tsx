// One logged value through a cycle, big enough to read: the part that lost time is shaded, and the graph's own words say what
// to look at. Click or drag to move the playback.

import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { indexAt } from "../../match/readMatch.ts";
import type { Series } from "../../match/worker.ts";
import { matches, seek } from "../../state/match.ts";
import { useStore } from "../../state/store.ts";

const HEIGHT = 180;
const TOP = 26;
const BOTTOM = 24;

export interface GraphProps {
  readonly title: string;
  readonly unit?: string;
  readonly says?: string;
  readonly from: number;
  readonly to: number;
  readonly series: Series;
  /** The quickest's, dashed. */
  readonly quickest?: Series | null;
  readonly shade?: { readonly from: number; readonly to: number; readonly colour: string } | null;
  readonly action?: ReactNode;
}

const number = (v: number) => (Math.abs(v) >= 100 ? Math.round(v).toLocaleString("en-US") : v.toFixed(1));

/** Longer than this without a value and it stayed as it was: logs only write some values when they change. Seconds. */
const HELD = 0.1;

/** The values as points: the highest and lowest of each pixel, so a spike is never lost. */
function points({ t, v }: Series, from: number, to: number, width: number): [number, number][] {
  if (t.length === 0 || t[0]! > to) return [];
  const x = (s: number) => Math.min(width, Math.max(0, ((s - from) / (to - from)) * width));
  let i = indexAt(t, from);
  let last = t[i]!;
  const out: [number, number][] = [[x(last), v[i]!]];
  while (i + 1 < t.length && t[i + 1]! <= to) {
    i++;
    if (t[i]! - last > HELD) out.push([x(t[i]!), v[i - 1]!]);
    const px = Math.floor(x(t[i]!));
    let [lo, hi] = [v[i]!, v[i]!];
    while (i + 1 < t.length && t[i + 1]! <= to && Math.floor(x(t[i + 1]!)) === px) {
      i++;
      lo = Math.min(lo, v[i]!);
      hi = Math.max(hi, v[i]!);
    }
    last = t[i]!;
    out.push([x(last), hi]);
    if (hi !== lo) out.push([x(last), lo]);
  }
  out.push([width, v[i]!]);
  return out;
}

export function Graph({ title, unit, says, from, to, series, quickest, shade, action }: GraphProps) {
  const cursor = useStore(matches, (s) => s.cursor);
  const box = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  const id = useId();
  useEffect(() => {
    const o = new ResizeObserver(([e]) => setWidth(Math.round(e!.contentRect.width)));
    o.observe(box.current!);
    return () => o.disconnect();
  }, []);
  const drawn = width > 0 ? points(series, from, to, width) : [];
  const plan = width > 0 && quickest ? points(quickest, from, to, width) : [];
  const all = [...drawn, ...plan].map((p) => p[1]);
  const [lo, hi] = [Math.min(0, ...all), Math.max(...all, 1e-9)];
  // a value that stays far from zero, such as the battery, is seen better without all the room under it
  const least = Math.min(...all);
  const base = least > hi * 0.4 ? least - (hi - least) * 0.1 : lo;
  const y = (v: number) => TOP + ((hi - v) / (hi - base || 1)) * (HEIGHT - TOP - BOTTOM);
  const x = (t: number) => ((t - from) / (to - from)) * width;
  const path = (p: readonly [number, number][]) => p.map(([a, b]) => `${a.toFixed(1)},${y(b).toFixed(1)}`).join(" ");
  const every = [1, 2, 5, 10, 20, 30, 60].find((s) => ((to - from) / s) * 48 < Math.max(width, 200)) ?? 60;
  const move = (clientX: number) => {
    const r = box.current!.getBoundingClientRect();
    seek(from + Math.min(1, Math.max(0, (clientX - r.left) / r.width)) * (to - from));
  };
  return (
    <section className="review-graph" aria-labelledby={id} data-testid="review-graph">
      <header>
        <div>
          <h3 id={id}>{title}</h3>
          {says && <p>{says}</p>}
        </div>
        {action}
      </header>
      <div
        ref={box}
        className="review-plot"
        onPointerDown={(e) => {
          e.currentTarget.setPointerCapture(e.pointerId);
          move(e.clientX);
        }}
        onPointerMove={(e) => e.currentTarget.hasPointerCapture(e.pointerId) && move(e.clientX)}
      >
        {width > 0 && (
          <svg width={width} height={HEIGHT} role="img" aria-label={`${title}: ${number(Math.min(...drawn.map((p) => p[1])))} to ${number(Math.max(...drawn.map((p) => p[1])))}${unit ? ` ${unit}` : ""}`}>
            {shade && <rect x={x(shade.from)} y={TOP} width={Math.max(2, x(shade.to) - x(shade.from))} height={HEIGHT - TOP - BOTTOM} fill={shade.colour} opacity={0.16} />}
            <line x1={0} x2={width} y1={HEIGHT - BOTTOM} y2={HEIGHT - BOTTOM} className="axis" />
            {plan.length > 0 && <polyline points={path(plan)} className="quickest" />}
            <polyline points={path(drawn)} className="line" />
            <text x={0} y={14}>{`${number(hi)}${unit ? ` ${unit}` : ""}`}</text>
            {plan.length > 0 && (
              <text x={width} y={14} textAnchor="end">
                dashed: the quickest
              </text>
            )}
            {Array.from({ length: Math.floor((to - from) / every) + 1 }, (_, i) => i * every)
              .filter((s) => x(from + s) < width - 20 || s === 0)
              .map((s) => (
                <text key={s} x={x(from + s)} y={HEIGHT - 5} textAnchor={s === 0 ? "start" : "middle"}>
                  {s} s
                </text>
              ))}
            <line x1={x(cursor)} x2={x(cursor)} y1={TOP} y2={HEIGHT - BOTTOM} className="now" />
          </svg>
        )}
      </div>
    </section>
  );
}
