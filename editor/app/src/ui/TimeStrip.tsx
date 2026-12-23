// The one timeline, under the field on Draw and under the 3D view on Run: speed over time, where the clock is, and
// whatever the page marks on it. Drag anywhere to move the clock.

import { Pause, Play } from "lucide-react";
import { useMemo, useRef, type ReactNode } from "react";
import { stepPlayback, togglePlay } from "../state/actions.ts";
import { playback } from "../state/analysis.ts";
import { useStore } from "../state/store.ts";

/** Speeds take the strip's height less this share, which the marks' names use. */
const NAMES = 0.24;

export function percent(t: number, end: number): string {
  return `${Math.min(100, Math.max(0, (t / end) * 100))}%`;
}

export function PlayButton({ disabled, testId, end }: { disabled?: boolean; testId: string; end: number }) {
  const playing = useStore(playback, (p) => p.playing);
  const t = useStore(playback, (p) => p.t);
  return (
    <div className="strip-play">
      <button type="button" className="play-btn" onClick={togglePlay} disabled={disabled} aria-label={playing ? "Pause" : "Play"} data-tip={playing ? "Pause|Space" : "Play|Space"} data-testid={testId}>
        {playing ? <Pause size={22} fill="currentColor" /> : <Play size={22} fill="currentColor" />}
      </button>
      <span className="time" data-testid="time">
        {Math.min(t, end).toFixed(2)} s
      </span>
    </div>
  );
}

export function TimeStrip({ times, speeds, end, label, testId, children }: {
  times: ArrayLike<number>;
  speeds: ArrayLike<number>;
  end: number;
  label: string;
  testId: string;
  children?: ReactNode;
}) {
  const t = useStore(playback, (p) => p.t);
  const ref = useRef<HTMLDivElement>(null);
  const line = useMemo(() => {
    const n = times.length;
    let top = 0.5;
    for (let i = 0; i < n; i++) top = Math.max(top, speeds[i]!);
    const step = Math.max(1, Math.floor(n / 500));
    const at = (i: number) => `${((times[i]! / end) * 1000).toFixed(1)},${(100 - (speeds[i]! / top) * 100 * (1 - NAMES)).toFixed(1)}`;
    const points: string[] = [];
    for (let i = 0; i < n; i += step) points.push(at(i));
    if (n > 0) points.push(at(n - 1));
    return points.join(" ");
  }, [times, speeds, end]);
  const speed = useMemo(() => {
    let i = 0;
    while (i < times.length - 1 && times[i + 1]! <= t) i++;
    return speeds[i] ?? 0;
  }, [times, speeds, t]);
  const seek = (clientX: number) => {
    const r = ref.current!.getBoundingClientRect();
    playback.set({ t: Math.min(1, Math.max(0, (clientX - r.left) / r.width)) * end, playing: false });
  };
  return (
    <div
      ref={ref}
      className="strip"
      onPointerDown={(e) => {
        if (e.button !== 0) return;
        e.currentTarget.setPointerCapture(e.pointerId);
        seek(e.clientX);
      }}
      onPointerMove={(e) => {
        if (e.currentTarget.hasPointerCapture(e.pointerId)) seek(e.clientX);
      }}
    >
      <svg viewBox="0 0 1000 100" preserveAspectRatio="none" aria-hidden="true">
        <polygon points={`0,100 ${line} 1000,100`} />
        <polyline points={line} vectorEffect="non-scaling-stroke" />
      </svg>
      {children}
      <div
        className="strip-head"
        style={{ left: percent(t, end) }}
        role="slider"
        tabIndex={0}
        aria-label={label}
        aria-valuemin={0}
        aria-valuemax={end}
        aria-valuenow={Math.min(t, end)}
        aria-valuetext={`${t.toFixed(2)} s, ${speed.toFixed(1)} m/s`}
        data-testid={testId}
        onKeyDown={(e) => {
          if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
          e.preventDefault();
          stepPlayback(e.key === "ArrowLeft" ? -0.02 : 0.02);
        }}
      >
        {t > 0 && t < end && <span className={t > end * 0.9 ? "before" : undefined}>{speed.toFixed(1)} m/s</span>}
      </div>
    </div>
  );
}

export function Stat({ value, unit, label, tip, testId }: { value: string; unit?: string; label: string; tip?: string; testId?: string }) {
  return (
    <div className="stat" data-tip={tip} data-testid={testId}>
      <strong>
        {value}
        {unit && <small> {unit}</small>}
      </strong>
      <span>{label}</span>
    </div>
  );
}
