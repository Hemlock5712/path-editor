// Run: the simulated robot driving the active path in 3D. The run is the Sim preview's (the robot's follower on
// a simulated drivetrain); the robot is the team's own model, and its parts move when the path's events fire,
// as the panel on the right says. One timeline holds the speed, the events and where the bumpers hit.

import { Bot, FolderOpen, Pause, Play, Plus, RotateCcw, SkipForward, Trash2, X } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { clearModel, loadAsset, loadPicked, models, startModels, type Loading, type Model, type ModelKind } from "../../run3d/models.ts";
import { NO_RIG, partOffset, rides, rigs, setRig, START, type Axis, type Motion } from "../../run3d/motion.ts";
import { runPoseAt, runSpeeds } from "../../run3d/run.ts";
import { wheelsAt, wheelTrack } from "../../run3d/wheels.ts";
import { RunScene, type CameraMode } from "../../run3d/scene.ts";
import { currentRun, sim, simSettings } from "../../sim/state.ts";
import type { SimPreview } from "../../sim/preview.ts";
import { bumpWords } from "../../sim/bumpWords.ts";
import { bumpsOf } from "../../sim/bump.ts";
import { isDrawn } from "../../model/project.ts";
import { stepPlayback, togglePlay } from "../../state/actions.ts";
import { playback } from "../../state/analysis.ts";
import { setActivePath } from "../../state/editor.ts";
import { useStore } from "../../state/store.ts";
import { setPage } from "../../state/ui.ts";
import { Button, IconButton, NumberField, Segmented, SelectField, Switch } from "../controls.tsx";
import { collisions } from "../draw.ts";
import { useActivePath, useAnalysis, useEditor } from "../panels/common.tsx";
import "../../run3d/run.css";

const CAMERAS: readonly { value: CameraMode; label: string; tip: string }[] = [
  { value: "follow", label: "Follow", tip: "Stays with the robot: drag to look round it, scroll to zoom" },
  { value: "field", label: "Field", tip: "The whole field: drag to turn it, right-drag to move, scroll to zoom" },
  { value: "top", label: "Top", tip: "Straight down, like the editor: drag to move, scroll to zoom" },
  { value: "driver", label: "Driver", tip: "From behind the blue wall" },
];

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

function Timeline({ run }: { run: SimPreview }) {
  const t = useStore(playback, (p) => p.t);
  const analysis = useAnalysis();
  const ref = useRef<HTMLDivElement>(null);
  const end = run.t.at(-1) ?? 1;
  const speeds = useMemo(() => runSpeeds(run), [run]);
  const top = Math.max(0.5, ...speeds);
  const area = useMemo(() => {
    const line = speeds.map((v, i) => `${((run.t[i]! / end) * 1000).toFixed(1)},${(40 - (v / top) * 36).toFixed(1)}`);
    return `0,40 ${line.join(" ")} 1000,40`;
  }, [speeds, run, end, top]);
  const hits = useMemo(() => {
    if (!analysis) return [];
    // the checks give metres along the path: the times the simulated robot was there
    const timeAt = (s: number) => run.t[Math.max(0, run.s.findIndex((x) => x >= s))] ?? end;
    return collisions(analysis).map((c) => ({ from: timeAt(c.sFrom), to: timeAt(c.sTo), message: c.message }));
  }, [analysis, run, end]);
  const seek = (clientX: number) => {
    const r = ref.current!.getBoundingClientRect();
    playback.set({ t: Math.min(1, Math.max(0, (clientX - r.left) / r.width)) * end, playing: false });
  };
  const percent = (time: number) => `${Math.min(100, (time / end) * 100)}%`;
  return (
    <div
      ref={ref}
      className="run-timeline"
      role="slider"
      tabIndex={0}
      aria-label="Time in the run"
      aria-valuemin={0}
      aria-valuemax={end}
      aria-valuenow={t}
      aria-valuetext={`${t.toFixed(2)} s`}
      data-testid="run-timeline"
      onPointerDown={(e) => {
        if (e.button !== 0) return;
        e.currentTarget.setPointerCapture(e.pointerId);
        seek(e.clientX);
      }}
      onPointerMove={(e) => {
        if (e.currentTarget.hasPointerCapture(e.pointerId)) seek(e.clientX);
      }}
      onKeyDown={(e) => {
        if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
        e.preventDefault();
        stepPlayback(e.key === "ArrowLeft" ? -0.02 : 0.02);
      }}
    >
      <svg viewBox="0 0 1000 40" preserveAspectRatio="none" aria-hidden="true">
        <polygon points={area} />
      </svg>
      {run.bump?.air.map((a, i) => (
        <span
          key={`air${i}`}
          className="run-air"
          data-testid="run-air"
          style={{ left: percent(a.from), width: `${((a.to - a.from) / end) * 100}%` }}
          data-tip={`Off the ground for about ${(a.to - a.from).toFixed(2)} s: nothing steers or brakes`}
        />
      ))}
      {hits.map((h, i) => (
        <span key={i} className="run-hit" style={{ left: percent(h.from), width: `max(4px, ${((h.to - h.from) / end) * 100}%)` }} data-tip={h.message} />
      ))}
      {run.events.map((e, i) =>
        Number.isFinite(e.t) ? (
          <span key={i} className={e.t <= t ? "run-flag fired" : "run-flag"} style={{ left: percent(e.t) }}>
            <span className={e.t > end * 0.8 ? "before" : undefined}>{e.name}</span>
          </span>
        ) : null,
      )}
      <span className="run-head" style={{ left: percent(t) }} />
    </div>
  );
}

function RunBar({ run }: { run: SimPreview }) {
  const playing = useStore(playback, (p) => p.playing);
  const t = useStore(playback, (p) => p.t);
  const speeds = useMemo(() => runSpeeds(run), [run]);
  const speed = speeds[Math.min(speeds.length - 1, Math.round(t / (run.t[1]! - run.t[0]!)))] ?? 0;
  return (
    <div className="run-bar">
      <button type="button" className="run-play" onClick={togglePlay} aria-label={playing ? "Pause" : "Play"} data-tip={playing ? "Pause|Space" : "Play|Space"} data-testid="run-play">
        {playing ? <Pause size={18} /> : <Play size={18} />}
      </button>
      <Timeline run={run} />
      <dl className="run-numbers">
        <div>
          <dt>time</dt>
          <dd>
            {t.toFixed(2)}
            <small> / {Number.isFinite(run.finishSeconds) ? run.finishSeconds.toFixed(2) : "never finishes"} s</small>
          </dd>
        </div>
        <div>
          <dt>speed</dt>
          <dd>
            {speed.toFixed(1)}
            <small> m/s</small>
          </dd>
        </div>
        {run.bump && Number.isFinite(run.bump.costSeconds) && (
          <div data-tip="How much later it finishes than the same run on a flat floor">
            <dt>bump</dt>
            <dd data-testid="run-bump">
              {run.bump.costSeconds < 0 ? "−" : "+"}
              {Math.abs(run.bump.costSeconds).toFixed(2)}
              <small> s</small>
            </dd>
          </div>
        )}
      </dl>
    </div>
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
        <ModelRow kind="field" model={m.field} loading={m.loadingField} plain="Flat picture" />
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
        <p className="hint">The folder AdvantageScope uses: Help &gt; Show Assets Folder there. It stays on this computer.</p>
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
      {robot && (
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

// ------------------------------------------------------------------------------ the page

export default function RunPage() {
  const host = useRef<HTMLDivElement>(null);
  const scene = useRef<RunScene | null>(null);
  const [camera, setCamera] = useState<CameraMode>("follow");
  const [panel, setPanel] = useState(true);
  const [failed, setFailed] = useState<string | null>(null);
  const path = useActivePath();
  const paths = useEditor((s) => s.project.paths);
  const field = useEditor((s) => s.project.field);
  const settings = useEditor((s) => s.project.robot);
  const simState = useStore(sim, (s) => s);
  const run = simState.input?.spec === path.spec ? currentRun(simState) : null;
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
  const wheels = useMemo(() => (run ? wheelTrack(run, moduleHalfMeters, wheelRadiusMeters) : null), [run, moduleHalfMeters, wheelRadiusMeters]);
  useEffect(() => {
    const events = plan ? path.spec.events.map((_, i) => plan.events.find((e) => e.index === i) ?? { x: Number.NaN, y: Number.NaN }) : [];
    scene.current?.setPath(plan ? { x: plan.stations.x, y: plan.stations.y, v: plan.stations.v, top: settings.config.maxWheelMetersPerSecond, events } : null);
  }, [plan, path.spec, settings.config.maxWheelMetersPerSecond, field]);
  useEffect(() => scene.current?.setCamera(camera), [camera]);

  // The robot follows the playback clock outside React: one update per drawn frame, and only when it moved
  useEffect(() => {
    let frame = 0;
    let last = Number.NaN;
    const start = path.spec.waypoints[0];
    if (!run && start) scene.current?.setRun({ x: start.xMeters, y: start.yMeters, heading: Number.isNaN(start.headingRadians) ? 0 : start.headingRadians }, [], []);
    const tick = () => {
      const { t } = playback.get();
      if (run && wheels && t !== last) {
        last = t;
        const offsets = robot?.parts.map((_, i) => partOffset(rig.motions, run.events, i, t)) ?? [];
        scene.current?.setRun(runPoseAt(run, t), offsets, run.events.map((e) => e.t <= t), rig.carriedBy, wheelsAt(wheels, run, t));
      }
      scene.current?.draw();
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [run, wheels, robot, rig, path.spec]);

  const drawn = isDrawn(path.spec);
  const simFailed = drawn && simState.input?.spec === path.spec && simState.result && !simState.result.ok ? simState.result.error : null;
  return (
    <div className="run" data-testid="run-page">
      <div className="run-stage">
        <div ref={host} className="run-canvas" data-testid="run-canvas" />
        <div className="run-top">
          <SelectField label="Path" inline value={path.id} options={paths.map((p) => ({ value: p.id, label: p.name }))} onChange={setActivePath} />
          <Segmented label="Camera" value={camera} options={CAMERAS} onChange={setCamera} />
          <IconButton label="Put the camera back" onClick={() => scene.current?.setCamera(camera)}>
            <RotateCcw size={15} />
          </IconButton>
          <span className="spacer" />
          {!panel && (
            <Button onClick={() => setPanel(true)}>
              <Bot size={15} /> Models and motion
            </Button>
          )}
        </div>
        {(failed || !drawn || simFailed) && (
          <div className="run-message" role="status">
            <p>{failed ?? (simFailed ? `This path can't be driven: ${simFailed}` : "This path has nothing to drive yet.")}</p>
            {!failed && (
              <Button variant="primary" onClick={() => setPage("editor")}>
                {drawn ? "Fix it in the editor" : "Draw it in the editor"}
              </Button>
            )}
          </div>
        )}
        {run && <RunBar run={run} />}
      </div>
      {panel && (
        <div className="run-side">
          <IconButton label="Hide this panel" className="run-close" onClick={() => setPanel(false)}>
            <X size={15} />
          </IconButton>
          <Panel run={run} highlight={(part) => scene.current?.highlight(part)} />
        </div>
      )}
    </div>
  );
}
