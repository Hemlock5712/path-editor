// Plan: the fastest cycle or auto between points of interest. The robot, the times and the spots on the left, the field in
// the middle, the answer on the right. Claude can plan on it too, live (state/claude.ts).

import { Check, MapPin, Plug, Plus, RotateCcw } from "lucide-react";
import { useEffect, useMemo, useRef, type ReactNode } from "react";
import { models, startModels } from "../../run3d/models.ts";
import { startPreload } from "../../run3d/preload.ts";
import { MOTORS, motorKey, type MotorName } from "../../model/motors.ts";
import { autoOn, DEFAULT_BOARD, isRatio, isTicked, MOST_RATIOS, spotsOn, type Board, type ModuleChoice, type Question } from "../../plan/board.ts";
import { GEARING_ASSUMES, hasGear, verdict } from "../../plan/gearing.ts";
import { pointsOf, tripsOf } from "../../plan/items.ts";
import { moduleById, MODULES } from "../../plan/modules.ts";
import { createPlayer, driveSeconds, totalSeconds, type Player, type Scene } from "../../plan/player.ts";
import type { RobotAnswers } from "../../plan/robot.ts";
import type { Spot } from "../../plan/spots.ts";
import type { ViewItem } from "../../plan/wire.ts";
import { claude, connect, reconnect, turnOff } from "../../state/claude.ts";
import { addPaths, changeBoard, find, inputs, moveSpot, plan, planRobot, putSpotBack, stopFinding, takeGear, usePlanProject } from "../../state/plan.ts";
import { useStore } from "../../state/store.ts";
import { Button, NumberField, Segmented, SelectField, Switch, TextField } from "../controls.tsx";
import { Comparing, WhatIfs } from "./PlanWhatIf.tsx";
import { useEditor } from "../panels/common.tsx";
import "../../run3d/run.css";
import "../../plan/player.css";
import "./plan.css";

const IN = 0.0254;
const LB = 0.45359237;

// ------------------------------------------------------------------------------ what it plans with

function RobotFields({ board }: { board: Board }) {
  const { project, label, lent } = usePlanProject();
  const robot = planRobot(board, project.robot);
  const { answers } = board;
  const set = (part: RobotAnswers) =>
    changeBoard({ answers: Object.fromEntries(Object.entries({ ...answers, ...part }).filter(([, v]) => v !== undefined && !Number.isNaN(v))) });
  const motor = motorKey(robot.config.driveMotor);
  return (
    <section aria-label="Your robot">
      <h2>Your robot</h2>
      <div className="grid2">
        <NumberField label="Length with bumpers" unit="in" decimals={1} min={10} max={60} value={robot.bumperLengthMeters / IN} onCommit={(v) => set({ lengthInches: v, widthInches: answers.widthInches ?? robot.bumperWidthMeters / IN })} testId="plan-length" />
        <NumberField label="Width with bumpers" unit="in" decimals={1} min={10} max={60} value={robot.bumperWidthMeters / IN} onCommit={(v) => set({ widthInches: v })} testId="plan-width" />
        <NumberField label="Height" unit="in" decimals={2} min={5} max={80} value={answers.heightInches ?? Number.NaN} blank="not set" blankValue={Number.NaN} onCommit={(v) => set({ heightInches: v })} title="Under 22.25 in fits the trench" testId="plan-height" />
        <NumberField label="Weight" unit="lb" decimals={0} min={20} max={250} value={robot.config.massKg / LB} onCommit={(v) => set({ weightPounds: v })} testId="plan-weight" />
        <NumberField label="Drive gear ratio" unit=": 1" decimals={2} min={2} max={20} value={robot.config.driveGearRatio} onCommit={(v) => set({ driveGearRatio: v })} testId="plan-gear" />
        <NumberField label="Wheel diameter" unit="in" decimals={2} min={2} max={8} value={(robot.config.wheelRadiusMeters * 2) / IN} onCommit={(v) => set({ wheelDiameterInches: v })} testId="plan-wheel" />
      </div>
      <SelectField
        label="Drive motors"
        value={motor}
        options={[...MOTORS, ...(motor === "custom" ? [{ value: "custom", label: "From robot.json" }] : [])].map(({ value, label }) => ({ value, label }))}
        onChange={(v) => v !== "custom" && set({ motor: v as MotorName })}
        testId="plan-motor"
      />
      {Object.keys(answers).length > 0 ? (
        <p className="hint">
          For planning only.{" "}
          <button type="button" className="plan-link" onClick={() => changeBoard({ answers: {} })} data-testid="plan-robot-back">
            {label ? `Use ${label}'s robot` : "Back to how they were"}
          </button>
        </p>
      ) : (
        <p className="hint">{label ? `From ${label}${lent ? ", open in Claude" : ""}. Change a number to try it here.` : "Not sure? Leave these as they are: a common 2026 robot."}</p>
      )}
    </section>
  );
}

function SpotRow({ spot, board, picked }: { spot: Spot; board: Board; picked: boolean }) {
  const moved = board.moved[spot.name] !== undefined;
  return (
    <li className={picked ? "plan-spot picked" : "plan-spot"}>
      <div className="plan-spot-row">
        <label>
          <input type="checkbox" checked={isTicked(board, spot)} onChange={(e) => changeBoard({ ticks: { ...board.ticks, [spot.name]: e.target.checked } })} />
          {spot.name}
        </label>
        {moved && <span className="hint">moved</span>}
        <button type="button" className="icon-btn" aria-label={`Place ${spot.name}`} aria-expanded={picked} data-tip="Where it is" onClick={() => plan.set({ picked: picked ? null : spot.name })}>
          <MapPin size={16} />
        </button>
      </div>
      {picked && (
        <div className="plan-place">
          <NumberField label="X" unit="m" value={spot.x} onCommit={(x) => moveSpot(spot.name, { x })} testId="plan-x" />
          <NumberField label="Y" unit="m" value={spot.y} onCommit={(y) => moveSpot(spot.name, { y })} testId="plan-y" />
          <NumberField label="Facing" unit="°" decimals={1} value={(spot.heading * 180) / Math.PI} onCommit={(headingDegrees) => moveSpot(spot.name, { headingDegrees })} testId="plan-facing" />
          {moved && (
            <Button className="small" onClick={() => putSpotBack(spot.name)} testId="plan-put-back">
              <RotateCcw size={14} /> Put it back
            </Button>
          )}
        </div>
      )}
    </li>
  );
}

function Spots({ board }: { board: Board }) {
  const points = usePlanProject().project.namedPoints;
  const picked = useStore(plan, (s) => s.picked);
  const spots = spotsOn(board, points);
  const list = (title: string, kind: Spot["kind"]) => {
    const some = spots.filter((s) => s.kind === kind);
    return (
      some.length > 0 && (
        <>
          <h3>{title}</h3>
          <ul>
            {some.map((s) => (
              <SpotRow key={s.name} spot={s} board={board} picked={s.name === picked} />
            ))}
          </ul>
        </>
      )
    );
  };
  return (
    <section aria-label="Spots" className="plan-spots">
      <h2>Spots</h2>
      <p className="hint">Drag one on the field to move it.</p>
      {list("Score from", "score")}
      {list("Pick up at", "pickup")}
      {list("Your points, to pick up at", "point")}
    </section>
  );
}

function Gears({ board }: { board: Board }) {
  const own = board.module === "own";
  const module = moduleById(board.module);
  const ratiosIn = (v: string) => v.split(/[^0-9.]+/).filter(Boolean).map(Number);
  const wrong = (v: string) => {
    const ratios = ratiosIn(v);
    return ratios.length === 0 || !ratios.every(isRatio) ? "Ratios from 2 to 20, such as 6.75, 6.12" : ratios.length > MOST_RATIOS ? `At most ${MOST_RATIOS} ratios` : null;
  };
  return (
    <section aria-label="Gearing">
      <h2>Gearing to compare</h2>
      <SelectField
        label="Swerve module"
        value={board.module}
        options={[...MODULES.map((m) => ({ value: m.id as string, label: m.name })), { value: "own", label: "Other: type the ratios" }]}
        onChange={(v) => changeBoard({ module: v as ModuleChoice })}
        testId="plan-module"
      />
      {own && <TextField label="Drive ratios" value={board.ratios.join(", ")} placeholder="6.75, 6.12, 5.5" validate={wrong} onCommit={(v) => changeBoard({ ratios: ratiosIn(v) })} testId="plan-ratios" />}
      {module && (
        <p className="hint">
          {module.gears.length} ratios on {module.gears[0]!.wheelInches} in wheels, from <a className="plan-link" href={module.source} target="_blank" rel="noreferrer">the seller's table</a>.
        </p>
      )}
      <Segmented label="Drive them on" value={board.gearOn} options={GEAR_ON} onChange={(gearOn) => changeBoard({ gearOn })} />
    </section>
  );
}

const GEAR_ON: readonly { value: Board["gearOn"]; label: string }[] = [
  { value: "pickups", label: "Each pickup once" },
  { value: "auto", label: "An auto" },
];

function Settings({ board }: { board: Board }) {
  const auto = autoOn(board);
  return (
    <div className="plan-settings">
      {board.question === "gearing" && <Gears board={board} />}
      {board.question === "whatif" && <WhatIfs board={board} />}
      <RobotFields board={board} />
      <section aria-label="Times">
        <h2>How long things take</h2>
        <div className="grid2">
          <NumberField label="Pick up" unit="s" decimals={2} min={0} max={30} step={0.1} value={board.pickupSeconds} onCommit={(pickupSeconds) => changeBoard({ pickupSeconds })} testId="plan-pickup-seconds" />
          <NumberField label="Score" unit="s" decimals={2} min={0} max={30} step={0.1} value={board.scoreSeconds} onCommit={(scoreSeconds) => changeBoard({ scoreSeconds })} testId="plan-score-seconds" />
          {auto && <NumberField label="Time in auto" unit="s" decimals={1} min={1} max={180} step={1} value={board.limitSeconds} onCommit={(limitSeconds) => changeBoard({ limitSeconds })} testId="plan-limit" />}
        </div>
        {auto && <Switch label="Each pickup only once" checked={board.once} onChange={(once) => changeBoard({ once })} testId="plan-once" />}
      </section>
      <Spots board={board} />
    </div>
  );
}

// ------------------------------------------------------------------------------ the field

function Field({ board }: { board: Board }) {
  const { shown, item, picked } = useStore(plan, (s) => s);
  const { project } = usePlanProject();
  const alliance = useEditor((s) => s.view.alliance);
  const box = useRef<HTMLDivElement>(null);
  const player = useRef<Player | null>(null);

  const scene = useMemo((): Scene => {
    const used = spotsOn(board, project.namedPoints).filter((s) => isTicked(board, s) || s.name === picked);
    const on = shown?.project ?? { field: project.field, robot: planRobot(board, project.robot), settings: project.settings };
    return { alliance, project: { field: on.field, robot: on.robot, settings: on.settings, namedPoints: pointsOf(used) } };
  }, [board, project, shown, alliance, picked]);
  const first = useRef(scene);

  useEffect(() => {
    const p = createPlayer({
      scene: first.current,
      height: () => null,
      onSpot: { pick: (name) => plan.set({ picked: name }), move: (name, x, y) => moveSpot(name, { x, y }) },
      async three(host) {
        const { Stage3D } = await import("../../plan/stage3d.ts");
        return new Stage3D(host, first.current, {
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
    first.current = scene;
    player.current?.set(scene);
  }, [scene]);
  useEffect(() => player.current?.pick(picked), [picked, alliance]);
  useEffect(() => {
    player.current?.choose(item);
    if (item && !matchMedia("(prefers-reduced-motion: reduce)").matches) player.current?.play();
  }, [item, alliance]);
  return <div className="plan-field" ref={box} data-testid="plan-field" />;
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
    <div className="plan-split">
      <h3>Where the time goes</h3>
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
    </div>
  );
}

/** One gearing's numbers on both batteries. */
function GearNumbers({ gear }: { gear: NonNullable<ViewItem["gear"]> }) {
  const both = [gear.full, gear.tired];
  const rows: [string, string[]][] = [
    ["Time", both.map((r) => `${r.seconds.toFixed(2)} s`)],
    ["Top speed reached", both.map((r) => `${r.topSpeed.toFixed(1)} m/s`)],
    ["Time at top speed", both.map((r) => `${r.cruiseSeconds.toFixed(2)} s`)],
    ["Full acceleration", both.map((r) => `${r.acceleration.most.toFixed(1)} m/s²`)],
    ["Holds it up to", both.map((r) => `${r.acceleration.upTo.toFixed(1)} m/s`)],
  ];
  return (
    <table className="plan-gear" data-testid="plan-gear-numbers">
      <thead>
        <tr>
          <td />
          <th scope="col">Full battery</th>
          <th scope="col">Tired</th>
        </tr>
      </thead>
      <tbody>
        {rows.map(([name, values]) => (
          <tr key={name}>
            <th scope="row">{name}</th>
            {values.map((v, i) => (
              <td key={i}>{v}</td>
            ))}
          </tr>
        ))}
      </tbody>
    </table>
  );
}

const FIND = { cycle: "Find the fastest cycle", auto: "Find the fastest auto", gearing: "Compare the gearing", whatif: "Compare them" } as const;

function Answer({ board }: { board: Board }) {
  const { shown, item, planning, problem, added } = useStore(plan, (s) => s);
  const busy = useStore(claude, (s) => s.busy);
  const { project } = usePlanProject(); // what it was planned with may have changed
  const robot = planRobot(board, project.robot);
  const old = shown !== null && shown.from !== inputs();
  const auto = autoOn(board);
  const findButton = (
    <Button variant={!shown || old ? "primary" : undefined} className="big" onClick={planning ? stopFinding : find} disabled={busy !== null} testId="plan-find">
      {planning ? "Stop" : FIND[board.question]}
    </Button>
  );
  const trips = item ? tripsOf(item) : 0;
  const gears = shown?.items.flatMap((i) => i.gear ?? []) ?? [];
  const spare = item ? board.limitSeconds - totalSeconds(item) : 0;
  return (
    <aside className="plan-answer" aria-label="Answer" aria-busy={planning || busy !== null}>
      <div className="plan-answer-body" aria-live="polite">
        {busy !== null && <p className="plan-busy">Claude: {busy.toLowerCase()}…</p>}
        {planning && <p className="plan-busy">Driving every way in simulation…</p>}
        {problem && <p className="plan-problem">{problem}</p>}
        {!shown && !planning && !problem && busy === null && (
          <p className="hint">
            {board.question === "whatif" ? "Change anything about the robot, the times or what is in the way, and see side by side what it does to every trip and why." : board.question === "gearing" ? `Drives ${auto ? "the best auto" : "one trip to each pickup you ticked"} with every ratio the module is sold with, on a full and a tired battery.` : auto ? `Finds the most pickups that fit in ${board.limitSeconds} s, and the quickest way to do them.` : "Finds the quickest way from a scoring spot to a pickup and back."} It takes {board.question === "whatif" ? "a few seconds each" : board.question === "gearing" ? "up to half a minute" : "a few seconds"}.
          </p>
        )}
        {shown && item && (
          <>
            <h2>{shown.heading}</h2>
            {(shown.by === "claude" || old) && (
              <p className="hint">
                {shown.by === "claude" && "Found by Claude."} {old && <strong data-testid="plan-old">{shown.from === null ? "Not planned with what is on this page" : "You changed something since"}: find it again.</strong>}
              </p>
            )}
            {gears.length > 0 && <p data-testid="plan-verdict">{verdict(gears, trips)}</p>}
            {gears.length > 0 && <p className="plan-stops">{item.stops?.join(" → ")}</p>}
            {shown.comparison ? (
              <div className="plan-findings" data-testid="plan-findings">
                {shown.comparison.findings.map((f) => (
                  <p key={f}>{f}</p>
                ))}
                <h3>
                  {item.title}: {totalSeconds(item).toFixed(2)} s
                </h3>
                <p className="plan-stops">{item.stops?.join(" → ")}</p>
              </div>
            ) : (
              <ul className="plan-items">
                {shown.items.map((i) => (
                  <li key={i.id}>
                    <button type="button" className="plan-item" aria-pressed={i === item} onClick={() => plan.set({ item: i })}>
                      <span>
                        {i.title}
                        {i.gear && hasGear(robot, i.gear) && <small>In your robot</small>}
                      </span>
                      <b>
                        {totalSeconds(i).toFixed(2)} s{i.gear && <small>{i.gear.tired.seconds.toFixed(2)} s tired</small>}
                      </b>
                    </button>
                    {i === item && i.gear && <GearNumbers gear={i.gear} />}
                    {i === item && !i.gear && i.stops && <p className="plan-stops">{i.stops.join(" → ")}</p>}
                  </li>
                ))}
              </ul>
            )}
            {item.before && !item.whatIf && (
              <p data-testid="plan-trips">
                {trips} {trips === 1 ? "pickup" : "pickups"}, {spare >= 0 ? `${spare.toFixed(2)} s to spare` : `${(-spare).toFixed(2)} s too long`} in {board.limitSeconds} s.
              </p>
            )}
            {!item.gear && <TimeSplit item={item} />}
            {shown.failed.length > 0 && <p className="hint">Left out: {shown.failed.join("; ")}.</p>}
            <p className="hint">Simulated, stopping at every spot, {item.whatIf ? "with nobody in the way but the robots parked there." : "with nobody in the way."}{item.legs.some((l) => l.note) && " This goes over the bump, and how much a robot bounces there is a guess."}{item.gear && ` ${GEARING_ASSUMES}`}{shown.notes.map((n) => ` ${n}`)}</p>
          </>
        )}
      </div>
      <div className="plan-actions">
        {findButton}
        {item?.gear && (
          <Button className="big" onClick={() => takeGear(item.gear!)} disabled={hasGear(robot, item.gear)} testId="plan-use-gear">
            {hasGear(robot, item.gear) ? "Your robot has this gearing" : "Plan with this gearing"}
          </Button>
        )}
        {item?.legs.some((l) => l.save) && (
          <Button className="big" onClick={() => addPaths(item)} disabled={added.has(item)} testId="plan-add">
            {added.has(item) ? <Check size={16} /> : <Plus size={16} />} {added.has(item) ? "Added to my paths" : "Add to my paths"}
          </Button>
        )}
      </div>
    </aside>
  );
}

// ------------------------------------------------------------------------------ the page

function ClaudeLink() {
  const { state, message } = useStore(claude, (s) => s);
  let button: ReactNode;
  if (state === "on" || state === "lost") {
    button = (
      <button type="button" className={`plan-claude ${state}`} onClick={turnOff} data-tip="Click to disconnect" data-testid="plan-claude">
        <i /> {state === "on" ? "Claude connected" : "Reconnecting"}
      </button>
    );
  } else {
    button = (
      <Button onClick={() => void connect()} disabled={state === "connecting"} testId="plan-claude" title="Ask Claude, and its plans show up here as it works">
        <Plug size={16} /> {state === "connecting" ? "Connecting…" : "Connect to Claude"}
      </Button>
    );
  }
  return (
    <div className="plan-link-row">
      {message && (
        <span className="hint" role="status" data-testid="plan-claude-message">
          {message}
        </span>
      )}
      {button}
    </div>
  );
}

const QUESTIONS: readonly { value: Question; label: string }[] = [
  { value: "cycle", label: "Fastest cycle" },
  { value: "auto", label: "Fastest auto" },
  { value: "gearing", label: "Gearing" },
  { value: "whatif", label: "What if" },
];

export function PlanPage() {
  const board = useStore(plan, (s) => s.board) ?? DEFAULT_BOARD;
  const { shown, item } = useStore(plan, (s) => s);
  useEffect(() => void reconnect(), []);
  return (
    <div className="plan-page">
      <Settings board={board} />
      <main className="plan-main">
        <div className="plan-top">
          <Segmented label="What to find" value={board.question} options={QUESTIONS} onChange={(question) => changeBoard({ question })} />
          <ClaudeLink />
        </div>
        <Field board={board} />
        {shown?.comparison && <Comparing comparison={shown.comparison} items={shown.items} item={item} />}
      </main>
      <Answer board={board} />
    </div>
  );
}
