// Review: where a match's time went. A log of the match opens here: the field, the biggest losses and one row of cycles; a
// click opens a cycle, with what each step took and the graph that shows why. The live robot (TelemetryPage) is a button away.
//
// The same for every game: it only speaks of driving, picking up and scoring, and of the project's own spots by name.

import { ArrowLeft, ChevronLeft, ChevronRight, FolderOpen, Pause, Play, Plus, Radio, Timer, X } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { STEP_TOPIC, type Match, type Signal } from "../../match/readMatch.ts";
import { lossName, stepName, type Loss, type Review, type TimedCycle, type TimedStep } from "../../match/lost.ts";
import { speeds } from "../../match/cycles.ts";
import type { Series } from "../../match/worker.ts";
import { advance, closeMatch, matches, openExample, openLogs, pickLoss, readyAfter, seek, selectedMatch, selectMatch, seriesOf, setPoseTopic, showCycle, span, togglePlaying, type OpenMatch } from "../../state/match.ts";
import { useStore } from "../../state/store.ts";
import { setPage, ui } from "../../state/ui.ts";
import { Button, IconButton, Popover, Segmented, SelectField, Slider } from "../controls.tsx";
import { Graph } from "../review/Graph.tsx";
import { ReviewField } from "../review/ReviewField.tsx";
import { CAUSE, clock, COLOUR, lossReason, reason, secondsText } from "../review/words.ts";
import { TelemetryPage } from "./TelemetryPage.tsx";
import "./review.css";

const LOG_FILES = ".wpilog,.wpilogxz,.xz";

function OpenButton({ primary }: { primary?: boolean }) {
  const file = useRef<HTMLInputElement>(null);
  const opening = useStore(matches, (s) => s.opening);
  return (
    <>
      <Button variant={primary ? "primary" : undefined} className="big" disabled={opening !== null} onClick={() => file.current?.click()} testId="review-open">
        <FolderOpen size={16} />
        {opening === null ? "Open a log" : "Opening…"}
      </Button>
      <input
        ref={file}
        type="file"
        multiple
        accept={LOG_FILES}
        className="sr-only"
        tabIndex={-1}
        aria-label="Open a robot log"
        data-testid="review-file"
        onChange={(e) => {
          const files = [...(e.target.files ?? [])];
          e.target.value = "";
          void openLogs(files);
        }}
      />
    </>
  );
}

const LiveButton = () => (
  <Button className="big" onClick={() => matches.set({ live: true, playing: false })} testId="review-live">
    <Radio size={16} />
    Live robot
  </Button>
);

const lostText = (r: Review | null) => (r === null ? "Working it out…" : r.cycles.length === 0 ? "No cycles found" : `${secondsText(r.lost)} lost`);

function Matches() {
  const { matches: list, selected } = useStore(matches, (s) => s);
  const open = list.find((m) => m.id === selected);
  const topics = open?.match.poseTopics ?? [];
  return (
    <aside className="review-side" aria-label="Matches">
      <h2>Matches</h2>
      <ul>
        {list.map((m) => (
          <li key={m.id}>
            <button type="button" className="review-match" aria-pressed={m.id === selected} onClick={() => selectMatch(m.id)} title={m.match.file} data-testid="review-match">
              <b>{m.name}</b>
              <span>{lostText(m.review)}</span>
            </button>
            <IconButton label={`Close ${m.name}`} className="small" onClick={() => closeMatch(m.id)}>
              <X size={14} />
            </IconButton>
          </li>
        ))}
      </ul>
      <OpenButton />
      <LiveButton />
      {open && topics.length > 1 && (
        <div className="review-pose">
          <SelectField label="Robot's position from" value={open.match.poseTopic} options={topics.map((t) => ({ value: t, label: t.replace(/^\/|^NT:\//, "") }))} onChange={(t) => void setPoseTopic(open.id, t)} />
        </div>
      )}
    </aside>
  );
}

function Welcome() {
  const opening = useStore(matches, (s) => s.opening);
  return (
    <div className="review-welcome">
      <Timer size={32} aria-hidden="true" />
      <h2>See where a match's time went</h2>
      <p>Open the robot's log after a match, or drop it here. It stays on this computer.</p>
      <div>
        <OpenButton primary />
        <Button className="big" disabled={opening !== null} onClick={() => void openExample()} testId="review-example">
          See an example
        </Button>
        <LiveButton />
      </div>
    </div>
  );
}

// ------------------------------------------------------------------------------ beside the field

function Losses({ open, review }: { open: OpenMatch; review: Review }) {
  const picked = useStore(matches, (s) => s.loss);
  const rest = review.losses.slice(3).reduce((n, l) => n + l.lost, 0);
  return (
    <section className="review-panel" aria-label="Where the time went">
      {review.losses.slice(0, 3).map((l) => (
        <button key={l.key} type="button" className="review-loss" aria-pressed={picked === l.key} style={{ "--colour": COLOUR[l.cause] } as React.CSSProperties} onClick={() => pickLoss(picked === l.key ? null : l)} data-testid="review-loss">
          <span className="much">{secondsText(l.lost)}</span>
          <b>{lossName(l)}</b>
          <span>{l.steps.length === 1 ? "Once" : `${l.steps.length} times`}</span>
          <p>{lossReason(l, open.why.get(l.key) ?? null, open.battery)}</p>
        </button>
      ))}
      {rest >= 0.5 && <p className="review-rest">{secondsText(rest)} more in smaller losses</p>}
      {review.losses.length === 0 && <p className="review-rest">Nothing lost: every cycle was as quick as Myelin can find.</p>}
    </section>
  );
}

const lossOf = (review: Review, step: TimedStep): Loss | null => review.losses.find((l) => l.steps.some((s) => s.step === step)) ?? null;

function why(open: OpenMatch, step: TimedStep): string {
  const loss = open.review && lossOf(open.review, step);
  if (!loss) return "";
  return reason(loss.cause, loss.kind, [step], open.why.get(loss.key) ?? null, [readyAfter(open, loss, step.from)], open.battery);
}

function Steps({ open, cycle }: { open: OpenMatch; cycle: TimedCycle }) {
  const now = useStore(matches, (s) => cycle.steps.findIndex((q) => s.cursor < q.to));
  return (
    <section className="review-panel" aria-label="Step by step">
      <ol>
        {cycle.steps.map((s, i) => (
          <li key={s.from + s.kind}>
            <button type="button" className="review-step" aria-current={i === (now < 0 ? cycle.steps.length - 1 : now) ? "step" : undefined} style={s.cause ? ({ "--colour": COLOUR[s.cause] } as React.CSSProperties) : undefined} onClick={() => seek(s.from)} data-testid="review-step">
              <b>{stepName(s)}</b>
              <span className="took">{secondsText(s.seconds)}</span>
              <span>{s.by === "myelin" ? "Myelin driving" : s.kind === "drive" ? "Driver driving" : ""}</span>
              {s.cause && <span className="lost">{`+${secondsText(s.lost)} ${CAUSE[s.cause]}`}</span>}
              {s.cause && <p>{why(open, s)}</p>}
            </button>
          </li>
        ))}
      </ol>
    </section>
  );
}

function NoCycles({ match }: { match: Match }) {
  return (
    <section className="review-panel review-none" data-testid="review-none">
      <h3>No cycles found</h3>
      <p>{match.said ? `The log says what the robot was doing, but never a pickup and then a score.` : "Myelin looks for the robot stopping at your pickups and then your scoring spots."}</p>
      <p>
        Mark your spots on the Plan page, or have the robot code log what it is doing as <code>{STEP_TOPIC}</code>: "pick up", "score", "drive".
      </p>
      <Button onClick={() => setPage("plan")}>Go to Plan</Button>
    </section>
  );
}

// ------------------------------------------------------------------------------ playing it, and the cycles

function usePlayback(): void {
  const playing = useStore(matches, (s) => s.playing);
  useEffect(() => {
    if (!playing) return;
    let last = performance.now();
    let frame = 0;
    const tick = (now: number) => {
      advance(Math.min(0.1, (now - last) / 1000));
      last = now;
      if (matches.get().playing) frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [playing]);
}

function Playback({ open }: { open: OpenMatch }) {
  const s = useStore(matches, (x) => x);
  const [from, to] = span(s);
  const period = open.match.periods.filter((p) => p.from <= s.cursor + 1e-6).at(-1);
  const words = s.cycle === null ? (period ? `${period.mode === "auto" ? "Auto" : "Teleop"} ${clock(s.cursor - period.from)}` : clock(s.cursor - from)) : secondsText(s.cursor - from);
  return (
    <div className="review-play" role="group" aria-label="Playback">
      <IconButton label={s.playing ? "Pause" : "Play"} shortcut="Space" onClick={togglePlaying} testId="review-play">
        {s.playing ? <Pause size={18} /> : <Play size={18} />}
      </IconButton>
      <output data-testid="review-clock">{words}</output>
      <Slider label="Time" value={s.cursor} min={from} max={to} step={0.02} valueText={words} onChange={(t) => (matches.set({ playing: false }), seek(t))} testId="review-seek" />
      <Segmented label="Speed" value={String(s.speed)} options={["1", "4", "10"].map((v) => ({ value: v, label: `${v}×` }))} onChange={(v) => matches.set({ speed: Number(v) })} />
    </div>
  );
}

/** What lost the most of a cycle, if anything did. */
const biggest = (c: TimedCycle) => c.steps.reduce<TimedStep | null>((a, s) => (s.cause && s.lost > (a?.lost ?? 0) ? s : a), null);
const cycleName = (c: TimedCycle) => (/^\d/.test(c.name) ? `Cycle ${c.name}` : c.name);

/** Which ways the row can still scroll, kept up to date. */
function useRow(count: number) {
  const row = useRef<HTMLDivElement>(null);
  const [more, setMore] = useState({ before: false, after: false });
  useEffect(() => {
    const el = row.current!;
    const look = () => {
      const [before, after] = [el.scrollLeft > 1, el.scrollLeft + el.clientWidth < el.scrollWidth - 1];
      setMore((m) => (m.before === before && m.after === after ? m : { before, after }));
    };
    // a mouse's wheel moves the row, and the page again once the row is at its end
    const wheel = (e: WheelEvent) => {
      if (e.ctrlKey || e.shiftKey || Math.abs(e.deltaX) >= Math.abs(e.deltaY)) return;
      const room = e.deltaY > 0 ? el.scrollWidth - el.clientWidth - el.scrollLeft : el.scrollLeft;
      if (room <= 1) return;
      e.preventDefault();
      el.scrollBy({ left: e.deltaMode === 1 ? e.deltaY * 40 : e.deltaY, behavior: "instant" });
    };
    look();
    const o = new ResizeObserver(look);
    o.observe(el);
    el.addEventListener("scroll", look, { passive: true });
    el.addEventListener("wheel", wheel, { passive: false });
    return () => {
      o.disconnect();
      el.removeEventListener("scroll", look);
      el.removeEventListener("wheel", wheel);
    };
  }, [count]);
  /** Brings a cell clear of the row's ends; only the row moves, never the page. */
  const show = (i: number) => {
    const [el, cell] = [row.current, row.current?.children[i] as HTMLElement | undefined];
    if (!el || !cell) return;
    const [left, right] = [cell.offsetLeft - ROW_ENDS, cell.offsetLeft + cell.offsetWidth + ROW_ENDS];
    if (left < el.scrollLeft) el.scrollTo({ left });
    else if (right > el.scrollLeft + el.clientWidth) el.scrollTo({ left: right - el.clientWidth });
  };
  const page = (way: 1 | -1) => row.current?.scrollBy({ left: way * row.current.clientWidth * 0.8 });
  return { row, more, show, page };
}

/** Room for the buttons at the row's ends, px. */
const ROW_ENDS = 96;

function Cycles({ review }: { review: Review }) {
  const { cycle, loss } = useStore(matches, (s) => s);
  const now = useStore(matches, (s) => review.cycles.findIndex((c) => s.cursor >= c.from && s.cursor < c.to));
  const inLoss = useMemo(() => new Set(review.losses.find((l) => l.key === loss)?.steps.map((s) => s.cycle)), [review, loss]);
  const { row, more, show, page } = useRow(review.cycles.length);
  const at = cycle ?? now;
  useEffect(() => {
    if (at >= 0) show(at);
    // the arrow keys move the cycle, so the focus goes with it
    const cells = [...(row.current?.children ?? [])] as HTMLElement[];
    if (cycle !== null && cells.includes(document.activeElement as HTMLElement)) cells[cycle]?.focus({ preventScroll: true });
  }, [at]);
  return (
    <nav className="review-cycles" aria-label="Cycles">
      <button type="button" className="review-cell whole" aria-pressed={cycle === null} onClick={() => showCycle(null)} data-testid="review-whole">
        <span>Whole match</span>
        <b>{review.cycles.length} cycles</b>
        <span>{secondsText(review.lost)} lost</span>
      </button>
      <div className="review-strip">
        <div ref={row} className={`review-row${more.before ? " before" : ""}${more.after ? " after" : ""}`} data-testid="review-row">
          {review.cycles.map((c, i) => {
            const most = biggest(c);
            return (
              <button
                key={c.name}
                type="button"
                className={`review-cell${cycle === null && i === now ? " playing" : ""}${loss && !inLoss.has(i) ? " other" : ""}`}
                aria-pressed={cycle === i}
                style={most?.cause ? ({ "--colour": COLOUR[most.cause] } as React.CSSProperties) : undefined}
                onClick={() => showCycle(i)}
                data-testid="review-cycle"
              >
                <span>{cycleName(c)}</span>
                <b>{secondsText(c.seconds)}</b>
                <span className="lost">{most?.cause ? `+${secondsText(c.lost)} ${CAUSE[most.cause]}` : "Nothing lost"}</span>
              </button>
            );
          })}
        </div>
        {more.before && (
          <IconButton label="Earlier cycles" className="earlier" onClick={() => page(-1)} testId="review-earlier">
            <ChevronLeft size={18} />
          </IconButton>
        )}
        {more.after && (
          <IconButton label="Later cycles" className="later" onClick={() => page(1)} testId="review-later">
            <ChevronRight size={18} />
          </IconButton>
        )}
      </div>
    </nav>
  );
}

// ------------------------------------------------------------------------------ graphs, in a cycle only

/** A logged value, fetched once. */
function useSeries(id: string, topic: string | null): Series | null {
  const [got, setGot] = useState<{ key: string; series: Series } | null>(null);
  const key = `${id} ${topic}`;
  useEffect(() => {
    if (topic === null) return;
    let current = true;
    void seriesOf(id, topic).then(
      (series) => current && setGot({ key, series }),
      () => undefined,
    );
    return () => {
      current = false;
    };
  }, [id, topic, key]);
  return got?.key === key ? got.series : null;
}

/** How fast the quickest robot would have been going, step for step beside the real one. */
function quickestSpeed(cycle: TimedCycle): Series {
  const [t, v]: [number[], number[]] = [[], []];
  for (const s of cycle.steps) {
    if (!s.drive) {
      t.push(s.from, s.to);
      v.push(0, 0);
      continue;
    }
    speeds(s.drive).forEach((speed, i) => {
      t.push(s.from + s.drive!.t[i]!);
      v.push(speed);
    });
    t.push(s.from + s.drive.seconds, s.to);
    v.push(0, 0);
  }
  return { t: Float64Array.from(t), v: Float64Array.from(v) };
}

/** The graph that shows the biggest loss there is one for. */
function Main({ open, cycle, action }: { open: OpenMatch; cycle: TimedCycle; action: React.ReactNode }) {
  const review = open.review!;
  const shown = [...cycle.steps]
    .filter((s) => s.cause)
    .sort((a, b) => b.lost - a.lost)
    .map((step) => ({ step, reason: open.why.get(lossOf(review, step)?.key ?? "") ?? null }))
    .find(({ step, reason: r }) => (step.kind === "drive" ? step.cause !== "longer" : r !== null && readyAfter(open, lossOf(review, step)!, step.from) !== null));
  const signal = shown && shown.step.kind !== "drive" ? (shown.reason!.graph ?? shown.reason!.signal) : null;
  const logged = useSeries(open.id, signal?.topic ?? null);
  const speed = useMemo(() => ({ t: open.match.track.t, v: speeds(open.match.track) }), [open.match]);
  const quickest = useMemo(() => quickestSpeed(cycle), [cycle]);
  if (!shown) return <div className="review-add">{action}</div>;
  const { step } = shown;
  const at = { from: cycle.from, to: cycle.to, action };
  const colour = COLOUR[step.cause!];
  if (step.kind === "drive") {
    const says = step.cause === "slow" ? `${stepName(step)} took ${secondsText(step.seconds)}. The quickest is ${secondsText(step.seconds - step.lost)}.` : why(open, step);
    return <Graph {...at} title="Robot speed" unit="m/s" says={says} series={speed} quickest={quickest} shade={{ from: step.from, to: step.to, colour }} />;
  }
  const ready = readyAfter(open, lossOf(review, step)!, step.from)!;
  const [arrived, turned] = [step.from - cycle.from, step.from - cycle.from + ready];
  if (!logged) return <div className="review-add">{action}</div>;
  return <Graph {...at} title={signal!.name} says={`It arrived at ${secondsText(arrived)}. ${shown.reason!.signal.name} turned true at ${secondsText(turned)}.`} series={logged} shade={{ from: step.from, to: step.from + ready, colour }} />;
}

function Added({ open, cycle, signal }: { open: OpenMatch; cycle: TimedCycle; signal: Signal }) {
  const series = useSeries(open.id, signal.topic);
  if (!series) return null;
  return (
    <Graph
      title={signal.name}
      from={cycle.from}
      to={cycle.to}
      series={series}
      action={
        <IconButton label={`Remove ${signal.name}`} onClick={() => matches.set((s) => ({ graphs: s.graphs.filter((g) => g !== signal) }))}>
          <X size={16} />
        </IconButton>
      }
    />
  );
}

/** Any number the robot logged, by name. */
function AddGraph({ open }: { open: OpenMatch }) {
  const button = useRef<HTMLSpanElement>(null);
  const [shown, setShown] = useState(false);
  const [typed, setTyped] = useState("");
  const graphs = useStore(matches, (s) => s.graphs);
  const words = typed.toLowerCase().split(/\s+/).filter(Boolean);
  const list = open.match.signals.filter((s) => !graphs.includes(s) && words.every((w) => s.name.toLowerCase().includes(w)));
  const add = (s: Signal | undefined) => {
    if (!s) return;
    matches.set({ graphs: [...graphs, s] });
    setShown(false);
    setTyped("");
  };
  return (
    <span ref={button}>
      <Button onClick={() => setShown(!shown)} testId="review-add">
        <Plus size={16} />
        Add a graph
      </Button>
      <Popover anchor={button} open={shown} close={() => setShown(false)} width={320} label="Add a graph" className="review-signals" alignRight>
        <input autoFocus type="search" value={typed} placeholder="Find a logged value" aria-label="Find a logged value" onChange={(e) => setTyped(e.target.value)} onKeyDown={(e) => e.key === "Enter" && add(list[0])} data-testid="review-find" />
        <ul>
          {list.slice(0, 100).map((s) => (
            <li key={s.topic}>
              <button type="button" onClick={() => add(s)}>
                {s.name}
              </button>
            </li>
          ))}
          {list.length === 0 && <li className="review-rest">Nothing logged by that name</li>}
        </ul>
      </Popover>
    </span>
  );
}

function Graphs({ open, cycle }: { open: OpenMatch; cycle: TimedCycle }) {
  const graphs = useStore(matches, (s) => s.graphs);
  return (
    <div className="review-graphs">
      <Main open={open} cycle={cycle} action={<AddGraph open={open} />} />
      {graphs.map((g) => (
        <Added key={g.topic} open={open} cycle={cycle} signal={g} />
      ))}
    </div>
  );
}

// ------------------------------------------------------------------------------ the page

function heading(open: OpenMatch, cycle: TimedCycle | null): readonly [string, string] {
  const { review, planned, match, name } = open;
  if (!review) return [name, planned[1] > 0 ? `Finding the quickest drives: ${planned[0]} of ${planned[1]}` : "Reading the match"];
  if (cycle) return [`${cycleName(cycle)}: ${secondsText(cycle.seconds)}${cycle.lost > 0 ? `, ${secondsText(cycle.lost)} lost` : ""}`, `${name}. At its quickest it takes ${secondsText(cycle.quickest)}.`];
  if (review.cycles.length === 0) return [name, `${match.periods.length > 0 ? "Enabled for" : "Never enabled in"} ${clock(match.periods.length > 0 ? match.periods.reduce((n, p) => n + p.to - p.from, 0) : match.seconds)}`];
  const more = review.more > 0 ? `, enough for ${review.more} more cycle${review.more === 1 ? "" : "s"}` : "";
  const mean = review.cycles.reduce((n, c) => n + c.seconds, 0) / review.cycles.length;
  return [`${secondsText(review.lost)} lost${more}`, `${name}: ${review.cycles.length} cycles, ${secondsText(mean)} each. With nothing lost they would be ${secondsText(review.quickest)} each. Your quickest was ${secondsText(review.best)}.`];
}

function MatchView({ open }: { open: OpenMatch }) {
  const at = useStore(matches, (s) => s.cycle);
  const main = useRef<HTMLElement>(null);
  const review = open.review;
  const cycle = at === null ? null : (review?.cycles[at] ?? null);
  usePlayback();
  useEffect(() => {
    main.current?.scrollTo({ top: 0 });
  }, [at, open.id]);
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      const on = e.target instanceof HTMLElement ? e.target : null;
      if (e.ctrlKey || e.metaKey || e.altKey || ui.get().paletteOpen || ui.get().helpOpen || on?.closest("input, [role=slider], [role=radiogroup], [role=dialog], [role=listbox]")) return;
      const s = matches.get();
      const count = selectedMatch(s)?.review?.cycles.length ?? 0;
      if (e.key === "Escape" && (s.cycle !== null || s.loss)) s.cycle !== null ? showCycle(null) : pickLoss(null);
      else if (e.key === " " && !on?.closest("button")) togglePlaying();
      else if (s.cycle !== null && e.key === "ArrowRight" && s.cycle < count - 1) showCycle(s.cycle + 1);
      else if (s.cycle !== null && e.key === "ArrowLeft" && s.cycle > 0) showCycle(s.cycle - 1);
      else return;
      e.preventDefault();
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, []);
  const [title, sub] = heading(open, cycle);
  return (
    <main ref={main} className="review-main" aria-label={open.name}>
      <header className="review-head">
        {cycle && (
          <Button className="big" onClick={() => showCycle(null)} testId="review-back">
            <ArrowLeft size={16} />
            Whole match
          </Button>
        )}
        <div>
          <h1 data-testid="review-title">{title}</h1>
          <p>{sub}</p>
        </div>
      </header>
      <div className="review-stage">
        <div className="review-field">
          <ReviewField />
          <div className="review-key" aria-hidden="true">
            <span>
              <i className="robot" />
              your robot
            </span>
            {cycle?.steps.every((s) => s.kind !== "drive" || s.drive) && (
              <span>
                <i className="quickest" />
                the quickest
              </span>
            )}
          </div>
          <Playback open={open} />
        </div>
        {!review ? <section className="review-panel review-wait" aria-hidden="true" /> : cycle ? <Steps open={open} cycle={cycle} /> : review.cycles.length === 0 ? <NoCycles match={open.match} /> : <Losses open={open} review={review} />}
      </div>
      {review && review.cycles.length > 0 && <Cycles review={review} />}
      {cycle && <Graphs open={open} cycle={cycle} />}
      {!cycle && open.match.endsEarly && <p className="review-rest">The log stops while the robot was still enabled, so the end of the match may be missing.</p>}
    </main>
  );
}

export function ReviewPage() {
  const live = useStore(matches, (s) => s.live);
  const open = useStore(matches, selectedMatch);
  const [over, setOver] = useState(false);
  if (live) return <TelemetryPage back={() => matches.set({ live: false })} />;
  return (
    <div
      className={`review-page${open ? "" : " empty"}${over ? " over" : ""}`}
      onDragOver={(e) => {
        if (!e.dataTransfer.types.includes("Files")) return;
        e.preventDefault();
        setOver(true);
      }}
      onDragLeave={(e) => !e.currentTarget.contains(e.relatedTarget as Node | null) && setOver(false)}
      onDrop={(e) => {
        e.preventDefault();
        setOver(false);
        void openLogs([...e.dataTransfer.files]);
      }}
    >
      {open ? (
        <>
          <Matches />
          <MatchView key={open.id} open={open} />
        </>
      ) : (
        <Welcome />
      )}
    </div>
  );
}
