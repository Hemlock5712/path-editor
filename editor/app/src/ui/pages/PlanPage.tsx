// Plan: what Claude plans, on the field. The user asks Claude (editor/mcp) in plain words; this page connects to it, says
// what to ask, and shows the answer: each route playing, what-ifs side by side, and why they differ.

import { Check, Copy, Plug, Plus } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { models, startModels } from "../../run3d/models.ts";
import { startPreload } from "../../run3d/preload.ts";
import { pointsOf } from "../../plan/items.ts";
import { createPlayer, driveSeconds, totalSeconds, type Player, type Scene } from "../../plan/player.ts";
import { allSpots } from "../../plan/spots.ts";
import { comparisonTable, type Table } from "../../plan/table.ts";
import type { ViewData, ViewItem } from "../../plan/wire.ts";
import { claude, connect, reconnect, turnOff } from "../../state/claude.ts";
import { addPaths, inputs, otherProject, plan, planRobot, putRobotBack, usePlanProject } from "../../state/plan.ts";
import { useStore } from "../../state/store.ts";
import { Button } from "../controls.tsx";
import { onSite } from "../commands.ts";
import { useEditor } from "../panels/common.tsx";
import "../../run3d/run.css";
import "../../plan/player.css";
import "./plan.css";

const QUESTIONS = [
  "What's our fastest cycle from the middle?",
  "What's our best 20 second auto?",
  "Which MK4i gearing is best for us?",
  "Where are we easiest to block?",
];

// ------------------------------------------------------------------------------ the field

function Field() {
  const { board, shown, item } = useStore(plan, (s) => s);
  const { project } = usePlanProject();
  const alliance = useEditor((s) => s.view.alliance);
  const box = useRef<HTMLDivElement>(null);
  const player = useRef<Player | null>(null);

  const scene = useMemo(
    (): Scene => ({ alliance, project: shown?.project ?? { field: project.field, robot: planRobot(board, project.robot), settings: project.settings, namedPoints: pointsOf(allSpots(project.namedPoints)) } }),
    [board, project, shown, alliance],
  );
  const latest = useRef(scene);

  useEffect(() => {
    const p = createPlayer({
      scene: latest.current,
      height: () => null,
      async three(host) {
        const { Stage3D } = await import("../../plan/stage3d.ts");
        return new Stage3D(host, latest.current, {
          async field() {
            await startPreload(); // the field's picture
            return models.get().field;
          },
          async robot() {
            await startModels();
            return models.get().robot;
          },
        });
      },
    });
    player.current = p;
    box.current!.replaceChildren(p.stage, p.bar);
    return () => {
      player.current = null;
      p.dispose();
    };
    // a 3D view is made for one robot and side
  }, [alliance]);
  useEffect(() => {
    latest.current = scene;
    player.current?.set(scene);
  }, [scene]);
  useEffect(() => {
    player.current?.choose(item);
    if (item && !matchMedia("(prefers-reduced-motion: reduce)").matches) player.current?.play();
  }, [item, alliance]);
  return <div className={item ? "plan-field" : "plan-field empty"} ref={box} data-testid="plan-field" />;
}

function Comparing({ shown, item }: { shown: ViewData; item: ViewItem | null }) {
  const box = useRef<HTMLDivElement>(null);
  const table = useRef<Table | null>(null);
  useEffect(() => {
    table.current = comparisonTable(shown.comparison!, shown.items, (picked) => plan.set({ item: picked }));
    box.current!.replaceChildren(table.current.root);
  }, [shown]);
  useEffect(() => table.current?.choose(item), [item, shown]);
  return <div className="plan-compare" ref={box} data-testid="plan-compare" />;
}

// ------------------------------------------------------------------------------ Claude

const Download = ({ children }: { children: string }) => (
  <a className="plan-link" href={onSite("/myelin.mcpb")} download>
    {children}
  </a>
);

function ClaudeLink() {
  const { state, message, old } = useStore(claude, (s) => s);
  const on = state === "on" || state === "lost";
  return (
    <section className="plan-connect">
      {on ? (
        <>
          <button type="button" className={`plan-claude ${state}`} onClick={turnOff} data-tip="Click to disconnect" data-testid="plan-claude">
            <i /> {state === "on" ? "Claude connected" : "Reconnecting"}
          </button>
          {old && (
            <p className="hint" role="status" data-testid="plan-claude-old">
              A newer Myelin for Claude is out. <Download>Download it</Download> and install it over the old one.
            </p>
          )}
        </>
      ) : (
        <>
          <h2>Plan with Claude</h2>
          <p>Ask Claude, and the answer plays here.</p>
          <Button variant="primary" className="big" onClick={() => void connect()} disabled={state === "connecting"} testId="plan-claude">
            <Plug size={16} /> {state === "connecting" ? "Connecting…" : "Connect to Claude"}
          </Button>
          <Download>Add Myelin to Claude</Download>
          <ol className="hint">
            <li>In the Claude app, open Settings, then Extensions.</li>
            <li>Drag the file in and click Install.</li>
          </ol>
        </>
      )}
      {message && (
        <p className="hint" role="status" data-testid="plan-claude-message">
          {message}
        </p>
      )}
    </section>
  );
}

function Questions() {
  const [copied, setCopied] = useState<string | null>(null);
  const copy = (q: string) =>
    void navigator.clipboard.writeText(q).then(
      () => setCopied(q),
      () => setCopied(null),
    );
  return (
    <section aria-label="Things to ask">
      <h3>Try asking</h3>
      <ul className="plan-questions">
        {QUESTIONS.map((q) => (
          <li key={q}>
            <button type="button" onClick={() => copy(q)} data-tip="Copy it, to paste to Claude">
              <span>{q}</span>
              {copied === q ? <Check size={16} aria-label="Copied" /> : <Copy size={16} aria-hidden="true" />}
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** What it is planned with, in a line: the size, weight, height, gearing and top speed. */
function PlannedWith() {
  const board = useStore(plan, (s) => s.board);
  const { project, label } = usePlanProject();
  const { config: c, bumperLengthMeters, bumperWidthMeters } = planRobot(board, project.robot);
  const { heightInches } = board.answers;
  const inches = (m: number) => Number((m / 0.0254).toFixed(1));
  return (
    <section aria-label="Your robot" data-testid="plan-robot">
      <h3>{label ?? "Your robot"}</h3>
      <p className="hint">
        {[`${inches(bumperLengthMeters)} x ${inches(bumperWidthMeters)} in`, ...(heightInches === undefined ? [] : [`${heightInches} in tall`]), `${(c.massKg / 0.45359237).toFixed(0)} lb`, `${c.driveGearRatio.toFixed(2)}:1`, `${c.maxWheelMetersPerSecond.toFixed(1)} m/s`].join(" · ")}
      </p>
      {Object.keys(board.answers).length > 0 && (
        <button type="button" className="plan-link" onClick={putRobotBack} data-testid="plan-robot-back">
          Undo what you told Claude
        </button>
      )}
    </section>
  );
}

// ------------------------------------------------------------------------------ the answer

function TimeSplit({ item }: { item: ViewItem }) {
  const stops = [...(item.before ? [item.before] : []), ...item.legs.flatMap((l) => l.then ?? [])];
  const [scoring, pickup] = [stops.filter((s) => s.short === "Score"), stops.filter((s) => s.short !== "Score")].map((some) => some.reduce((sum, s) => sum + s.seconds, 0)) as [number, number];
  const parts = [
    ["drive", "Driving", driveSeconds(item)],
    ["pickup", "Picking up", pickup],
    ["score", "Scoring", scoring],
  ] as const;
  return (
    <section className="plan-split" aria-label="Where the time goes">
      <div className="plan-split-bar" aria-hidden="true">
        {parts.map(([kind, , s]) => s > 0 && <span key={kind} className={kind} style={{ flexGrow: s }} />)}
      </div>
      <dl>
        {parts.map(([kind, name, s]) => (
          <div key={kind}>
            <dt>
              <i className={kind} /> {name}
            </dt>
            <dd>{s.toFixed(2)} s</dd>
          </div>
        ))}
      </dl>
    </section>
  );
}

/** How the route picked in the table differs from the first, in a line. */
function why({ comparison }: ViewData, { whatIf }: ViewItem): string {
  const cell = comparison?.rows[whatIf!.row]?.cells[whatIf!.column];
  const said = cell?.why.join("; ") ?? "";
  return said && `${said[0]!.toUpperCase()}${said.slice(1)}.`;
}

function Answer({ shown, item }: { shown: ViewData; item: ViewItem }) {
  const from = useStore(plan, (s) => s.from);
  const added = useStore(plan, (s) => s.added);
  const { comparison } = shown;
  const guess = item.legs.some((l) => l.note);
  return (
    <>
      <section className="plan-findings" data-testid="plan-findings" aria-live="polite">
        <h2>{comparison?.best ?? shown.heading}</h2>
        {from !== inputs() && (
          <p className="plan-old" data-testid="plan-old">
            {otherProject(shown) ? `Planned with ${shown.lent!.label}, not the project open here.` : "Your robot or field is different now. Ask again."}
          </p>
        )}
        {comparison ? (
          <>
            <h3>
              {item.title}: {totalSeconds(item).toFixed(2)} s
            </h3>
            {item.whatIf && why(shown, item) && <p>{why(shown, item)}</p>}
          </>
        ) : (
          <ul className="plan-items">
            {shown.items.map((i) => (
              <li key={i.id}>
                <button type="button" className="plan-item" aria-pressed={i === item} onClick={() => plan.set({ item: i })}>
                  <span>{i.title}</span>
                  <b>{totalSeconds(i).toFixed(2)} s</b>
                </button>
                {i === item && i.stops && i.stops.length > 3 && <p className="plan-stops">{i.stops.join(" → ")}</p>}
              </li>
            ))}
          </ul>
        )}
      </section>
      <TimeSplit item={item} />
      {item.legs.some((l) => l.save) && (
        <Button className="big" onClick={() => addPaths(item)} disabled={added.has(item)} testId="plan-add">
          {added.has(item) ? <Check size={16} /> : <Plus size={16} />} {added.has(item) ? "Added to my paths" : "Add to my paths"}
        </Button>
      )}
      <p className="hint">Simulated{guess ? "; the bounce on the bump is a guess" : ""}.</p>
    </>
  );
}

// ------------------------------------------------------------------------------ the page

export function PlanPage() {
  const { shown, item } = useStore(plan, (s) => s);
  const busy = useStore(claude, (s) => s.busy);
  useEffect(() => void reconnect(), []);
  return (
    <div className="plan-page">
      <main className="plan-main">
        <Field />
        {shown?.comparison && <Comparing shown={shown} item={item} />}
      </main>
      <aside className="plan-side" aria-label="Claude" aria-busy={busy !== null}>
        <ClaudeLink />
        {busy !== null && <p className="plan-busy">Claude: {busy.toLowerCase()}…</p>}
        {shown && item ? <Answer shown={shown} item={item} /> : <Questions />}
        <PlannedWith />
      </aside>
    </div>
  );
}
