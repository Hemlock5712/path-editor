// Draw's 3D view: the simulated robot driving the active path. The run is the Sim preview's (the robot's follower on
// a simulated drivetrain); the robot is the team's own model, and its parts move when the path's events fire,
// as Models and motion says. The timeline holds the speed, the events, the bump and where the bumpers hit.

import { FileUp, FolderOpen, Plus, RotateCcw, SkipForward, Trash2, X } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { clearModel, loadAsset, loadGlb, loadPicked, models, setPlainFront, startModels, type Loading, type Model, type ModelKind } from "../../run3d/models.ts";
import { FRONTS } from "../../run3d/plainGlb.ts";
import { NO_RIG, partOffset, rides, rigs, setRig, START, type Axis, type Motion } from "../../run3d/motion.ts";
import { runOnField, runPoseAt, runSpeeds } from "../../run3d/run.ts";
import { wheelsAt, wheelTrack } from "../../run3d/wheels.ts";
import { RunScene, type CameraMode } from "../../run3d/scene.ts";
import type { Station } from "../../run3d/stations.ts";
import { flipHeading, flipPoint, type FieldFrame } from "../../../../core/src/index.ts";
import { currentRun, sim, simSettings } from "../../sim/state.ts";
import type { SimPreview } from "../../sim/preview.ts";
import { bumpWords } from "../../sim/bumpWords.ts";
import { bumpsOf } from "../../sim/bump.ts";
import { isDrawn } from "../../model/project.ts";
import { playback } from "../../state/analysis.ts";
import { setView } from "../../state/editor.ts";
import { useStore } from "../../state/store.ts";
import { setView3d } from "../../state/ui.ts";
import { Button, IconButton, NumberField, Segmented, SelectField, Switch } from "../controls.tsx";
import { collisions } from "../draw.ts";
import { percent, PlayButton, Stat, TimeStrip } from "../TimeStrip.tsx";
import { useActivePath, useAnalysis, useEditor } from "../panels/common.tsx";
import { ViewSwitch } from "./ViewSwitch.tsx";
import "../../run3d/run.css";

const cameras = (red: boolean): readonly { value: CameraMode; label: string; tip: string }[] => [
  { value: "follow", label: "Follow", tip: "Stays with the robot: drag to look round it, scroll to zoom" },
  { value: "field", label: "Field", tip: "The whole field: drag to turn it, right-drag to move, scroll to zoom" },
  { value: "top", label: "Top", tip: "Straight down, like the editor: drag to move, scroll to zoom" },
  { value: "driver", label: "Driver", tip: `From behind the ${red ? "red" : "blue"} wall` },
];

const ALLIANCES = [
  { value: "red", label: "Red", tip: "The path as drawn, for red|A" },
  { value: "blue", label: "Blue", tip: "The path as it runs for blue|A" },
] as const;

const STATIONS = [
  { value: "1", label: "1", tip: "Driver station 1, on the drivers' left" },
  { value: "2", label: "2", tip: "Driver station 2, in the middle" },
  { value: "3", label: "3", tip: "Driver station 3, on the drivers' right" },
] as const;

/** What a motion does, as one choice: slide forward, turn about the left-right axis... */
const MOVES: readonly { value: `${Motion["kind"]}-${Axis}`; label: string }[] = [
  { value: "turn-y", label: "Tilts forward / back" },
  { value: "turn-z", label: "Turns left / right" },
  { value: "turn-x", label: "Rolls sideways" },
  { value: "slide-x", label: "Slides forward / back" },
  { value: "slide-y", label: "Slides left / right" },
  { value: "slide-z", label: "Slides up / down" },
];

// ------------------------------------------------------------------------------ the timeline

function RunMarks({ run, end }: { run: SimPreview; end: number }) {
  const t = useStore(playback, (p) => p.t);
  const analysis = useAnalysis();
  const hits = useMemo(() => {
    if (!analysis) return [];
    // the checks give metres along the path: the times the simulated robot was there
    const timeAt = (s: number) => run.t[Math.max(0, run.s.findIndex((x) => x >= s))] ?? end;
    return collisions(analysis).map((c) => ({ from: timeAt(c.sFrom), to: timeAt(c.sTo), message: c.message }));
  }, [analysis, run, end]);
  return (
    <>
      {run.bump?.air.map((a, i) => (
        <span
          key={`air${i}`}
          className="mark-air"
          data-testid="run-air"
          style={{ left: percent(a.from, end), width: percent(a.to - a.from, end) }}
          data-tip={`Off the ground for about ${(a.to - a.from).toFixed(2)} s: nothing steers or brakes`}
        />
      ))}
      {hits.map((h, i) => (
        <span key={i} className="mark-problem error" style={{ left: percent(h.from, end), width: `max(4px, ${percent(h.to - h.from, end)})` }} data-tip={h.message} />
      ))}
      {run.events.map((e, i) =>
        Number.isFinite(e.t) ? (
          <span key={i} className={["mark-event", e.t <= t && t > 0 && "fired", e.t > end * 0.85 && "before"].filter(Boolean).join(" ")} style={{ left: percent(e.t, end) }}>
            <span>{e.name}</span>
          </span>
        ) : null,
      )}
    </>
  );
}

function RunBar({ run, chooseModels, choosing }: { run: SimPreview | null; chooseModels: () => void; choosing: boolean }) {
  const end = run?.t.at(-1) ?? 0;
  const speeds = useMemo(() => (run ? runSpeeds(run) : []), [run]);
  const cost = run?.bump?.costSeconds;
  return (
    <footer className="bottom-bar" aria-label="Timeline">
      <PlayButton disabled={!run} testId="run-play" end={end} />
      <div className="bottom-main">
        <TimeStrip times={run?.t ?? []} speeds={speeds} end={end || 1} label="Time in the run" testId="run-timeline">
          {run && <RunMarks run={run} end={end} />}
        </TimeStrip>
        <div className="bottom-foot">
          {run?.bump && run.bump.air.length > 0 && (
            <span className="hint">
              <i className="air-key" /> Off the ground for {run.bump.air.reduce((sum, a) => sum + a.to - a.from, 0).toFixed(2)} s: nothing steers or brakes
            </span>
          )}
          {run && <span className="hint end">Strays up to {(run.maxCrossTrackMeters * 100).toFixed(0)} cm from the path</span>}
        </div>
      </div>
      <div className="bottom-side">
        <div className="stats-row">
          {run && <Stat value={Number.isFinite(run.finishSeconds) ? run.arriveSeconds.toFixed(2) : "never"} unit={Number.isFinite(run.finishSeconds) ? "s" : undefined} label={Number.isFinite(run.finishSeconds) ? `arrives, settles by ${run.finishSeconds.toFixed(2)} s` : "finishes"} />}
          {cost !== undefined && Number.isFinite(cost) && (
            <Stat value={`${cost < 0 ? "−" : "+"}${Math.abs(cost).toFixed(2)}`} unit="s" label="cost of the bump" tip="How much later it finishes than the same run on a flat floor" testId="run-bump" />
          )}
        </div>
        <button type="button" className="btn big" aria-pressed={choosing} onClick={chooseModels} data-testid="run-models">
          Models and motion
        </button>
      </div>
    </footer>
  );
}

// ------------------------------------------------------------------------------ the side panel

function ModelRow({ kind, model, loading, plain }: { kind: ModelKind; model: Model | null; loading: Loading | null; plain: string }) {
  const found = useStore(models, (m) => m.found);
  const options = found.filter((a) => a.kind === kind);
  const names = [...new Set([...options.map((a) => a.name), ...(model ? [model.name] : [])])];
  return (
    <div className="run-model">
      <SelectField
        label={kind === "robot" ? "Robot" : "Field"}
        value={loading?.name ?? model?.name ?? ""}
        options={[{ value: "", label: plain }, ...names.map((n) => ({ value: n, label: n }))]}
        onChange={(name) => {
          const asset = options.find((a) => a.name === name);
          if (asset) void loadAsset(asset);
          else if (name === "") clearModel(kind);
        }}
        testId={`run-${kind}`}
      />
      {loading && (
        <p className="run-loading" role="status">
          <span style={{ width: `${(loading.done / loading.of) * 100}%` }} />
          Preparing the model: {loading.done} of {loading.of} {loading.of === 1 ? "file" : "files"}
        </p>
      )}
    </div>
  );
}

function MotionRow({ motion, model, events, run, change, remove, highlight }: {
  motion: Motion;
  model: Model;
  events: readonly string[];
  run: SimPreview | null;
  change: (m: Motion) => void;
  remove: () => void;
  highlight: (part: number | null) => void;
}) {
  const names = [...new Set([...events, ...(motion.event === START ? [] : [motion.event])])];
  const fires = motion.event === START ? 0 : run?.events.find((e) => e.name === motion.event)?.t;
  return (
    <div className="run-motion" onPointerEnter={() => highlight(motion.part)} onPointerLeave={() => highlight(null)} data-testid="run-motion">
      <SelectField label="When" value={motion.event} options={[{ value: START, label: "The path starts" }, ...names.map((n) => ({ value: n, label: n }))]} onChange={(event) => change({ ...motion, event })} />
      <SelectField
        label="This part"
        value={String(motion.part)}
        options={model.parts.map((p, i) => ({ value: String(i), label: `${i}: ${p.name || "part"}` }))}
        onChange={(part) => {
          change({ ...motion, part: Number(part) });
          highlight(Number(part));
        }}
      />
      <SelectField
        label="Does this"
        value={`${motion.kind}-${motion.axis}`}
        options={MOVES}
        onChange={(move) => {
          const [kind, axis] = move.split("-") as [Motion["kind"], Axis];
          change({ ...motion, kind, axis, to: kind === motion.kind ? motion.to : kind === "turn" ? 45 : 0.2 });
        }}
      />
      <div className="run-motion-numbers">
        <NumberField label="To" value={motion.to} unit={motion.kind === "turn" ? "°" : "m"} onCommit={(to) => change({ ...motion, to })} />
        <NumberField label="Takes" value={motion.seconds} unit="s" min={0} max={10} step={0.1} onCommit={(seconds) => change({ ...motion, seconds })} />
        <IconButton
          label="Show it: jump to just after it"
          disabled={fires === undefined || !Number.isFinite(fires)}
          onClick={() => playback.set({ t: Math.min((fires ?? 0) + motion.seconds, run?.t.at(-1) ?? 0), playing: false })}
        >
          <SkipForward size={15} />
        </IconButton>
        <IconButton label="Remove this motion" onClick={remove}>
          <Trash2 size={15} />
        </IconButton>
      </div>
      {motion.event !== START && !events.includes(motion.event) && <p className="hint">This path has no {motion.event} event, so nothing happens here.</p>}
    </div>
  );
}

function Panel({ run, highlight }: { run: SimPreview | null; highlight: (part: number | null) => void }) {
  const m = useStore(models, (s) => s);
  const path = useActivePath();
  const rig = useStore(rigs, (s) => (m.robot && s.byModel[m.robot.name]) || NO_RIG);
  const list = rig.motions;
  const picker = useRef<HTMLInputElement>(null);
  const glbPicker = useRef<HTMLInputElement>(null);
  const hasBumps = useEditor((s) => bumpsOf(s.project.field).length > 0);
  const bumpsOn = useStore(simSettings, (s) => s.bumps);
  const events = [...new Set(path.spec.events.map((e) => e.name))];
  const robot = m.robot;
  const set = (next: readonly Motion[]) => robot && setRig(robot.name, { ...rig, motions: next });
  const carry = (part: number, carrier: string) => {
    if (!robot) return;
    const { [part]: _, ...others } = rig.carriedBy;
    setRig(robot.name, { ...rig, carriedBy: carrier === "" ? others : { ...others, [part]: Number(carrier) } });
  };
  return (
    <aside className="run-panel" aria-label="Models and motion">
      <section>
        <h2>Models</h2>
        <ModelRow kind="robot" model={robot} loading={m.loadingRobot} plain="Plain chassis" />
        {robot?.config.plainFrontDegrees !== undefined && (
          <SelectField label="Its front in CAD" value={String(robot.config.plainFrontDegrees)} options={FRONTS} onChange={(v) => setPlainFront(Number(v))} testId="run-front" />
        )}
        <ModelRow kind="field" model={m.field} loading={m.loadingField} plain="Flat picture" />
        <Button onClick={() => glbPicker.current?.click()} testId="run-pick-glb">
          <FileUp size={15} /> Choose a robot file (.glb)
        </Button>
        <input
          ref={glbPicker}
          type="file"
          className="sr-only"
          aria-label="Choose a robot .glb file"
          accept=".glb"
          onChange={(e) => {
            const file = e.target.files?.[0];
            if (file) void loadGlb(file);
            e.target.value = "";
          }}
        />
        <p className="hint">From SolidCraft: File &gt; Export, as GLB.</p>
        <Button onClick={() => picker.current?.click()} testId="run-pick">
          <FolderOpen size={15} /> Choose a model folder
        </Button>
        <input
          ref={picker}
          type="file"
          className="sr-only"
          aria-label="Choose an AdvantageScope model folder"
          webkitdirectory=""
          multiple
          onChange={(e) => {
            if (e.target.files?.length) void loadPicked(e.target.files);
            e.target.value = "";
          }}
        />
        <p className="hint">The folder AdvantageScope uses: Help &gt; Show Assets Folder there. Models you choose stay on this computer.</p>
        {m.error && (
          <p className="run-error" role="alert">
            {m.error}
          </p>
        )}
      </section>
      {hasBumps && (
        <section>
          <h2>Bump</h2>
          <Switch label="Drive over the bumps" checked={bumpsOn} testId="run-bumps" onChange={(bumps) => simSettings.set({ bumps })} />
          {bumpsOn && run && <p className="hint" data-testid="run-bump-words">{bumpWords(run)}</p>}
        </section>
      )}
      {robot && !m.loadingRobot && (
        <section>
          <h2>Moving parts</h2>
          {robot.parts.length === 0 ? (
            <p className="hint">This model is one piece: only parts exported as model_0.glb onwards can move.</p>
          ) : (
            <>
              {list.map((motion) => (
                <MotionRow
                  key={motion.id}
                  motion={motion}
                  model={robot}
                  events={events}
                  run={run}
                  highlight={highlight}
                  change={(next) => set(list.map((x) => (x.id === motion.id ? next : x)))}
                  remove={() => {
                    highlight(null);
                    set(list.filter((x) => x.id !== motion.id));
                  }}
                />
              ))}
              <Button onClick={() => set([...list, { id: crypto.randomUUID(), event: events[0] ?? START, part: 0, kind: "turn", axis: "y", to: 45, seconds: 0.4 }])} testId="run-add-motion">
                <Plus size={15} /> Add a motion
              </Button>
              <p className="hint">{events.length === 0 ? "Add event markers in the editor (M) to move parts along the way. " : ""}An animation of the mechanism, not a test of its command.</p>
              {robot.parts.length > 1 && (
                <details className="run-carried">
                  <summary>Which part carries which</summary>
                  {robot.parts.map((p, i) => (
                    <div key={i} onPointerEnter={() => highlight(i)} onPointerLeave={() => highlight(null)}>
                      <SelectField
                        label={`${i}: ${p.name || "part"} is on`}
                        value={String(rig.carriedBy[i] ?? "")}
                        options={[
                          { value: "", label: "The chassis" },
                          ...robot.parts.flatMap((q, j) => (j === i || rides(rig, j, i) ? [] : [{ value: String(j), label: `${j}: ${q.name || "part"}` }])),
                        ]}
                        onChange={(carrier) => carry(i, carrier)}
                      />
                    </div>
                  ))}
                </details>
              )}
            </>
          )}
        </section>
      )}
    </aside>
  );
}

// ------------------------------------------------------------------------------ the view

export default function Run3D() {
  const host = useRef<HTMLDivElement>(null);
  const scene = useRef<RunScene | null>(null);
  const [camera, setCamera] = useState<CameraMode>("follow");
  const [station, setStation] = useState<Station>(2);
  const [panel, setPanel] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);
  const path = useActivePath();
  const field = useEditor((s) => s.project.field);
  const settings = useEditor((s) => s.project.robot);
  const simState = useStore(sim, (s) => s);
  const run = simState.input?.spec === path.spec ? currentRun(simState) : null;
  const alliance = useEditor((s) => s.view.alliance);
  const blueFrame = useEditor((s) => s.project.settings.blueFrame);
  const frame: FieldFrame = alliance === "blue" ? blueFrame : "RED";
  // what is drawn; the timeline's numbers are the same on both sides
  const shown = useMemo(() => run && runOnField(run, frame), [run, frame]);
  const plan = useAnalysis();
  const robot = useStore(models, (m) => m.robot);
  const fieldModel = useStore(models, (m) => m.field);
  const rig = useStore(rigs, (s) => (robot && s.byModel[robot.name]) || NO_RIG);

  useEffect(() => {
    void startModels();
    let made: RunScene;
    try {
      made = new RunScene(host.current!);
    } catch {
      setFailed("This browser can't draw 3D here (WebGL is off or missing).");
      return;
    }
    scene.current = made;
    // the simulated run is longer than the plan the editor plays
    return () => {
      playback.set({ t: 0, playing: false });
      made.dispose();
      scene.current = null;
    };
  }, []);

  useEffect(() => scene.current?.setField(fieldModel, field), [fieldModel, field]);
  const { bumperLengthMeters, bumperWidthMeters } = settings;
  const { wheelRadiusMeters } = settings.config;
  const moduleHalfMeters = settings.config.moduleRadiusMeters / Math.SQRT2;
  useEffect(
    () => scene.current?.setRobot(robot, { bumperLengthMeters, bumperWidthMeters, moduleHalfMeters, wheelRadiusMeters }),
    [robot, bumperLengthMeters, bumperWidthMeters, moduleHalfMeters, wheelRadiusMeters],
  );
  const wheels = useMemo(() => (shown ? wheelTrack(shown, moduleHalfMeters, wheelRadiusMeters) : null), [shown, moduleHalfMeters, wheelRadiusMeters]);
  useEffect(() => {
    const events = plan ? path.spec.events.map((_, i) => flipPoint(frame, plan.events.find((e) => e.index === i) ?? { x: Number.NaN, y: Number.NaN })) : [];
    const line = plan ? Array.from(plan.stations.x, (x, i) => flipPoint(frame, { x, y: plan.stations.y[i]! })) : [];
    scene.current?.setPath(plan ? { x: line.map((p) => p.x), y: line.map((p) => p.y), v: plan.stations.v, top: settings.config.maxWheelMetersPerSecond, events } : null);
  }, [plan, path.spec, settings.config.maxWheelMetersPerSecond, field, frame]);

  // The robot follows the playback clock outside React: one update per drawn frame, and only when it moved
  useEffect(() => {
    let next = 0;
    let last = Number.NaN;
    const start = path.spec.waypoints[0];
    if (!shown && start) {
      const heading = flipHeading(frame, Number.isNaN(start.headingRadians) ? 0 : start.headingRadians);
      scene.current?.setRun({ ...flipPoint(frame, { x: start.xMeters, y: start.yMeters }), heading }, [], []);
    }
    const place = () => {
      const { t } = playback.get();
      if (shown && wheels && t !== last) {
        last = t;
        const offsets = robot?.parts.map((_, i) => partOffset(rig.motions, shown.events, i, t)) ?? [];
        scene.current?.setRun(runPoseAt(shown, t), offsets, shown.events.map((e) => e.t <= t), rig.carriedBy, wheelsAt(wheels, shown, t));
      }
    };
    place();
    const tick = () => {
      place();
      scene.current?.draw();
      next = requestAnimationFrame(tick);
    };
    next = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(next);
  }, [shown, wheels, robot, rig, path.spec, frame]);
  useEffect(() => scene.current?.setCamera(camera), [camera]);
  useEffect(() => scene.current?.setStation(station, frame), [station, frame]);

  const drawn = isDrawn(path.spec);
  const simFailed = drawn && simState.input?.spec === path.spec && simState.result && !simState.result.ok ? simState.result.error : null;
  return (
    <div className="stage" data-testid="run-page">
      <div className="stage-top">
        <div className="run-stage">
          <div ref={host} className="run-canvas" data-testid="run-canvas" />
          <div className="run-top">
            <Segmented label="Camera" value={camera} options={cameras(alliance === "red")} onChange={setCamera} />
            {camera === "driver" && <Segmented label="Driver station" value={`${station}`} options={STATIONS} onChange={(s) => setStation(Number(s) as Station)} />}
            <IconButton label="Put the camera back" onClick={() => scene.current?.setCamera(camera)}>
              <RotateCcw size={16} />
            </IconButton>
            <Segmented label="Alliance" value={alliance} options={ALLIANCES} onChange={(a) => setView({ alliance: a })} />
            <ViewSwitch />
          </div>
          {(failed || !drawn || simFailed) && (
            <div className="run-message" role="status">
              <p>{failed ?? (simFailed ? `This path can't be driven: ${simFailed}` : "This path has nothing to drive yet.")}</p>
              {!failed && (
                <Button variant="primary" onClick={() => setView3d(false)}>
                  {drawn ? "Fix it in 2D" : "Draw it first"}
                </Button>
              )}
            </div>
          )}
        </div>
        {panel && (
          <div className="run-side">
            <IconButton label="Hide this panel" className="run-close" onClick={() => setPanel(false)}>
              <X size={16} />
            </IconButton>
            <Panel run={run} highlight={(part) => scene.current?.highlight(part)} />
          </div>
        )}
      </div>
      <RunBar run={run} choosing={panel} chooseModels={() => setPanel(!panel)} />
    </div>
  );
}
