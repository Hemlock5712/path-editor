// Plan: a match on the field, its teams picked and compared by hand (Alliances.tsx), which needs no Claude. The user can connect
// Claude (editor/mcp) and ask it in plain words: its answer then plays on the same field, each route, what-ifs side by side and why
// they differ, with a way back to the match.

import { ruleInWords } from "../../plan/bumpRule.ts";
import { ArrowLeft, Check, ChevronDown, ChevronRight, Copy, MapPin, Pencil, Plug, Plus, Sparkles, Trash2 } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { addNamedPoint, moveNamedPoint, removeNamedPoint, renameNamedPoint, setPointHeading, setPointKind, uniquePointName } from "../../model/namedPoints.ts";
import { round5, round5Radians } from "../../model/positions.ts";
import type { NamedPoint } from "../../model/project.ts";
import { editor, editProject } from "../../state/editor.ts";
import { models, startModels } from "../../run3d/models.ts";
import { startPreload } from "../../run3d/preload.ts";
import { createPlayer, driveSeconds, totalSeconds, type Player, type Scene } from "../../plan/player.ts";
import { comparisonTable, type Table } from "../../plan/table.ts";
import type { ViewData, ViewItem } from "../../plan/wire.ts";
import { addMark, alliances, penFor, penShape, startAlliances, takeLineup } from "../../state/alliances.ts";
import { claude, connect, isLinked, reconnect, turnOff } from "../../state/claude.ts";
import { othersOf, SHEET } from "../../plan/robot.ts";
import { SEASON } from "../../season/current.ts";
import { addPaths, answer, backToMatch, inputs, moved, onShow, openRobot, otherProject, plan, planRobot, putRobotBack, setView, usePlanProject } from "../../state/plan.ts";
import { useStore } from "../../state/store.ts";
import { Button, IconButton, NumberField, Portal, Segmented, TextField, useDismiss, usePopoverPosition } from "../controls.tsx";
import { onSite } from "../commands.ts";
import { Alliances, EventPick, FieldBar, useAlliances } from "./Alliances.tsx";
import { DEGREES, toDegrees, useEditor, usePlaces } from "../panels/common.tsx";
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

/** The picked spot's settings, beside it on the field. */
function SpotCard({ spot, close }: { spot: NamedPoint; close: () => void }) {
  const places = usePlaces(spot.id);
  const taken = (name: string) => editor.get().project.namedPoints.some((q) => q.id !== spot.id && q.name.toLowerCase() === name.toLowerCase());
  return (
    <div className="spot-card" role="group" aria-label={`Point ${spot.name}`} data-testid="spot-card" onKeyDown={(e) => e.key === "Escape" && close()}>
      <div className="spot-name">
        <TextField label="Name" value={spot.name} validate={(v) => (taken(v) ? "Another point has that name" : null)} onCommit={(name) => editProject("Rename point", (p) => renameNamedPoint(p, spot.id, name))} testId="spot-name" />
        <IconButton label={`Delete ${spot.name}`} onClick={() => (close(), editProject("Delete point", (p) => removeNamedPoint(p, spot.id)))} testId="spot-delete">
          <Trash2 size={16} />
        </IconButton>
      </div>
      <Segmented
        label="What for"
        value={spot.kind ?? "none"}
        options={[
          { value: "pickup", label: "Pickup" },
          { value: "score", label: "Scoring" },
        ]}
        onChange={(kind) => kind !== "none" && editProject("What a point is for", (p) => setPointKind(p, spot.id, kind))}
      />
      <div className="spot-place">
        <NumberField label="X" unit="m" value={spot.x} from={places.x} onCommit={(v) => editProject("Move point", (p) => moveNamedPoint(p, spot.id, round5(v), spot.y))} />
        <NumberField label="Y" unit="m" value={spot.y} from={places.y} onCommit={(v) => editProject("Move point", (p) => moveNamedPoint(p, spot.id, spot.x, round5(v)))} />
        <NumberField label="Rotation" unit="°" step={15} blank="none" value={toDegrees(spot.heading ?? Number.NaN)} from={places.heading} onCommit={(v) => editProject("Turn point", (p) => setPointHeading(p, spot.id, round5Radians(v * DEGREES)))} />
      </div>
    </div>
  );
}

/** The field, with what is played on it; `on` is the project that was planned with, where it isn't the one here. The
 *  user's spots are shown, and can be changed, unless it is for alliances. */
function Field({ item, on, teams, switchIn }: { switchIn?: HTMLElement | undefined; item: ViewItem | null; on?: Scene["project"] | undefined; teams: Pick<ReturnType<typeof useAlliances>, "over" | "flat"> | null }) {
  const board = useStore(plan, (s) => s.board);
  const { project } = usePlanProject();
  const alliance = useEditor((s) => s.view.alliance);
  const linked = useStore(claude, isLinked);
  const pressed = useStore(plan, (s) => s.points);
  const points = pressed && linked ? project.namedPoints : null;
  const editable = teams === null;
  const pen = useStore(alliances, (s) => s.pen !== null) && !editable;
  const box = useRef<HTMLDivElement>(null);
  const player = useRef<Player | null>(null);
  const [card] = useState(() => Object.assign(document.createElement("div"), { className: "v-card", hidden: true }));
  const [more] = useState(() => Object.assign(document.createElement("div"), { className: "plan-more" }));
  const [picked, setPicked] = useState<string | null>(null);
  /** One just added: its name is to be typed. */
  const fresh = useRef<string | null>(null);
  const kept = useEditor((s) => s.project.namedPoints);
  // Claude's project may have some of its own, which stay as they are
  const [own, fixed] = useMemo(() => [kept.filter((p) => project.namedPoints.includes(p)), project.namedPoints.filter((p) => !kept.includes(p))], [kept, project]);
  const spot = own.find((p) => p.id === picked);
  const spots = useRef({ own, fixed });

  const scene = useMemo(
    (): Scene => ({ alliance, ...(points && { points }), ...(teams && { whole: true, flat: teams.flat, ...(teams.over && { over: teams.over }) }), project: on ?? { field: project.field, robot: planRobot(board, project.robot), settings: project.settings, namedPoints: editable ? project.namedPoints : [] } }),
    [board, project, on, alliance, editable, points, teams?.flat, teams?.over],
  );
  const latest = useRef(scene);

  useEffect(() => {
    const p = createPlayer({
      scene: latest.current,
      height: () => null,
      more,
      switchIn,
      ...(!editable && { pen: { colour: penFor, shape: penShape, done: addMark } }),
      ...(editable && { spots: {
        card,
        own: () => spots.current.own,
        fixed: () => spots.current.fixed,
        pick: setPicked,
        move: (id, x, y) => void editProject("Move point", (q) => moveNamedPoint(q, id, x, y)),
        turn: (id, heading) => void editProject("Turn point", (q) => setPointHeading(q, id, heading)),
        add(x, y) {
          let id = "";
          editProject("Add point", (q) => {
            const [next, point] = addNamedPoint(q, uniquePointName(q, "Point"), x, y, 0);
            return setPointKind(next, (id = point.id), "pickup");
          });
          fresh.current = id;
          player.current!.pick(id);
        },
      } }),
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
  }, [alliance, editable]);
  useEffect(() => {
    latest.current = scene;
    player.current?.set(scene);
  }, [scene]);
  useEffect(() => {
    spots.current = { own, fixed };
    player.current?.draw();
    if (!spot || spot.id !== fresh.current) return;
    fresh.current = null;
    card.querySelector("input")?.select();
  }, [own, fixed, spot]);
  const playing = useRef<{ player: Player | null; id: string | undefined }>({ player: null, id: undefined });
  useEffect(() => {
    const was = playing.current;
    playing.current = { player: player.current, id: item?.id };
    // changed by hand: it goes on from where it was
    if (item && was.player === player.current && was.id === item.id) return player.current?.update(item);
    player.current?.choose(item);
    if (item && !matchMedia("(prefers-reduced-motion: reduce)").matches) player.current?.play();
  }, [item, alliance, editable]);
  return (
    <>
      <div className={`plan-field${item ? "" : " empty"}${editable ? "" : " match"}${pen ? " pen" : ""}`} ref={box} data-testid="plan-field" />
      {linked &&
        (item || !editable) && // they show while they are changed
        createPortal(
          <button type="button" className="btn v-spots" aria-pressed={pressed} onClick={() => plan.set({ points: !pressed })} data-testid="points">
            <MapPin size={16} /> Points
          </button>,
          more,
        )}
      {spot && createPortal(<SpotCard key={spot.id} spot={spot} close={() => player.current?.pick(null)} />, card)}
    </>
  );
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
  const { state, message, old, update } = useStore(claude, (s) => s);
  const on = state === "on" || state === "lost";
  return (
    <section className="plan-connect">
      {on ? (
        <>
          <button type="button" className={`plan-claude ${state}`} onClick={turnOff} data-tip="Click to disconnect" data-testid="plan-claude">
            <i /> {state === "on" ? "Claude connected" : "Reconnecting"}
          </button>
          {old && update === "install" && <Download>Update Myelin in Claude</Download>}
          {old && update === "restart" && (
            <p className="hint" data-testid="plan-claude-restart">
              A newer Myelin is ready. Close Claude fully and open it again.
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

/** A small button with everything of Claude's behind it: the page does without it. */
function ClaudeButton({ questions }: { questions: boolean }) {
  const { state, old, update } = useStore(claude, (s) => s);
  const [open, setOpen] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  const box = useRef<HTMLDivElement>(null);
  const style = usePopoverPosition(button, open, 320, true);
  useDismiss(open, () => setOpen(false), button, box);
  const on = state === "on" || state === "lost";
  const news = state === "lost" || (old && update !== "coming");
  return (
    <>
      <button ref={button} type="button" className={`btn plan-claude-open${on ? "" : " primary"}`} aria-haspopup="dialog" aria-expanded={open} onClick={() => setOpen(!open)} data-testid="claude">
        {on ? <i className={news ? "news" : undefined} /> : <Plug size={16} />} Claude
        <span className="sr-only">{{ on: ", connected", lost: ", reconnecting", connecting: ", connecting", off: "" }[state]}</span>
      </button>
      {open && (
        <Portal>
          <div ref={box} className="popover plan-claude-box" style={style} role="dialog" aria-label="Claude">
            <ClaudeLink />
            {questions && <Questions />}
          </div>
        </Portal>
      )}
    </>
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
  const { config: c, bumperLengthMeters, bumperWidthMeters, bump } = planRobot(board, project.robot);
  const inches = (m: number) => Number((m / 0.0254).toFixed(1));
  return (
    <section aria-label="Your robot" data-testid="plan-robot">
      <h3>{label ?? "Your robot"}</h3>
      <p className="hint">
        {[`${inches(bumperLengthMeters)} x ${inches(bumperWidthMeters)} in`, `${(c.massKg / 0.45359237).toFixed(0)} lb`, `${c.driveGearRatio.toFixed(2)}:1`, `${c.maxWheelMetersPerSecond.toFixed(1)} m/s`, ...(bump ? [ruleInWords(bump)] : [])].join(" · ")}
      </p>
      {Object.keys(othersOf(board.answers)).length > 0 && (
        <button type="button" className="plan-link" onClick={putRobotBack} data-testid="plan-robot-back">
          Undo what you told Claude
        </button>
      )}
    </section>
  );
}

/** Our robot and spots, closed until they are wanted: they are set once. */
function MyRobot() {
  const open = useStore(plan, (s) => s.robot);
  return (
    <div className="plan-robot">
      <button type="button" className="plan-row" aria-expanded={open} onClick={() => openRobot(!open)} data-testid="my-robot">
        <span>My robot and points</span>
        {open ? <ChevronDown size={16} /> : <ChevronRight size={16} />}
      </button>
      {open && (
        <>
          <PlannedWith />
          <GameSheet />
        </>
      )}
    </div>
  );
}

/** What the year's game asks of their robot (season/2026.json). Blank counts as what shows grey. */
function GameSheet() {
  const answers = useStore(plan, (s) => s.board.answers);
  return (
    <section aria-label={`Your ${SEASON.year} robot`} className="plan-sheet" data-testid="plan-sheet">
      <h3>Your {SEASON.year} robot</h3>
      {SHEET.map((k) => {
        const { ask, usual } = SEASON.robot[k];
        if (typeof usual === "boolean") {
          const given = answers[k] as boolean | undefined;
          return (
            <div key={k} className="plan-yes-no">
              <span>{ask}</span>
              <Segmented label={ask} value={given === undefined ? "blank" : given ? "yes" : "no"} options={[{ value: "yes", label: "Yes" }, { value: "no", label: "No" }]} onChange={(v) => answer(k, (v === "yes") as never)} />
            </div>
          );
        }
        return <NumberField key={k} label={ask} min={0} decimals={1} step={1} blank={`${usual}`} blankValue={Number.NaN} value={(answers[k] as number | undefined) ?? Number.NaN} onCommit={(v) => answer(k, (v > 0 || (k === "intakeOutInches" && v === 0) ? v : undefined) as never)} testId={`plan-sheet-${k}`} />;
      })}
      <p className="hint">Blank ones use the grey number. Kept on this computer, not in your robot project.</p>
    </section>
  );
}

// ------------------------------------------------------------------------------ the answer

function TimeSplit({ item }: { item: ViewItem }) {
  const stops = [...(item.before ? [item.before] : []), ...item.legs.flatMap((l) => l.then ?? [])].flatMap((s) => s.parts ?? [s]);
  const of = (short: string) => stops.filter((s) => s.short === short);
  const [scoring, waiting, pickup] = [of("Score"), of("Wait"), stops.filter((s) => s.short !== "Score" && s.short !== "Wait")].map((some) => some.reduce((sum, s) => sum + s.seconds, 0)) as [number, number, number];
  const parts = [
    ["drive", "Driving", driveSeconds(item)],
    ["pickup", "Picking up", pickup],
    ["score", "Scoring", scoring],
    ...(waiting > 0 ? [["wait", "Waiting", waiting] as const] : []),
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
        {from === inputs() && moved(shown) && (
          <p className="plan-old" data-testid="plan-old">
            {moved(shown)} has moved since. Ask again.
          </p>
        )}
        {from !== inputs() && (          <p className="plan-old" data-testid="plan-old">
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
                  <b>{i.legs.length > 0 ? `${totalSeconds(i).toFixed(2)} s` : i.note}</b>
                </button>
                {i === item && i.stops && i.stops.length > 3 && <p className="plan-stops">{i.stops.join(" → ")}</p>}
              </li>
            ))}
          </ul>
        )}
      </section>
      {item.legs.length > 0 && <TimeSplit item={item} />}
      {item.legs.some((l) => l.save) && (
        <Button className="big" onClick={() => addPaths(item)} disabled={added.has(item)} testId="plan-add">
          {added.has(item) ? <Check size={16} /> : <Plus size={16} />} {added.has(item) ? "Added to my paths" : "Add to my paths"}
        </Button>
      )}
      {item.lineup && (
        <Button className="big" onClick={() => takeLineup(item.lineup!.event, item.lineup!.slots)} testId="plan-take-lineup">
          <Pencil size={16} /> Change it by hand
        </Button>
      )}
      <p className="hint">{item.legs.length === 0 ? "As tracked from match video: about 0.4 m out, and a team may run another auto" : "Simulated"}{guess ? "; the bounce on the bump is a guess" : ""}.</p>
    </>
  );
}

// ------------------------------------------------------------------------------ the page

export function PlanPage() {
  const { shown, item, robot } = useStore(plan, (s) => s);
  const on = useStore(plan, onShow);
  const busy = useStore(claude, (s) => s.busy);
  const noEvent = useStore(alliances, (s) => s.code === "");
  const teams = useAlliances();
  const [views] = useState(() => document.createElement("div"));
  const spots = on === "match" && robot;
  const match = on === "match" && !robot;
  useEffect(() => {
    void reconnect();
    startAlliances();
  }, []);
  return (
    <div className="plan-page">
      <main className="plan-main">
        {match && <FieldBar views={views} />}
        <Field switchIn={match ? views : undefined} teams={match ? teams : null} item={match ? teams.item : spots ? null : item} on={on === "answer" ? shown?.project : undefined} />
        {on === "answer" && shown?.comparison && <Comparing shown={shown} item={item} />}
      </main>
      <aside className="plan-side" aria-label="Plan" aria-busy={busy !== null}>
        <div className="plan-head">
          {match ? (
            <EventPick />
          ) : (
            <Button onClick={backToMatch} testId="back-to-match">
              <ArrowLeft size={16} /> Back to match
            </Button>
          )}
          <ClaudeButton questions={!(match && noEvent)} />
        </div>
        {busy !== null && <p className="plan-busy">Claude: {busy.toLowerCase()}…</p>}
        {match && shown && item && (
          <Button onClick={() => setView("answer")} testId="show-answer">
            <Sparkles size={16} /> Show Claude's answer
          </Button>
        )}
        {match && <Alliances on={teams} />}
        {match && noEvent && <Questions />}
        {on === "answer" && <Answer shown={shown!} item={item!} />}
        <MyRobot />
      </aside>
    </div>
  );
}
