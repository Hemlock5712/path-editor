// An open auto, in Draw's place: the field with the robot driving all of it (the Plan page's player), its timeline, and its
// steps in a row (AutoSteps.tsx). Click a step to change, move or remove it.

import { ArrowLeft, ArrowRight, Pencil, Trash2, TriangleAlert } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { AUTO_SECONDS, autoProblems, commandSeconds, insertStep, moveStep, removeStep, replaceStep, setCommandSeconds, setResetPose, type Auto, type AutoStep } from "../../model/autos.ts";
import { eventNames, isDrawn, type Project } from "../../model/project.ts";
import { playAuto } from "../../plan/autoItem.ts";
import { createPlayer, type Player, type Scene } from "../../plan/player.ts";
import { models, startModels } from "../../run3d/models.ts";
import { startPreload } from "../../run3d/preload.ts";
import { autoRuns, startAutoRuns } from "../../state/autoRuns.ts";
import { editProject, setActivePath } from "../../state/editor.ts";
import { useStore } from "../../state/store.ts";
import { IconButton, NumberField, SelectField, Switch } from "../controls.tsx";
import { NameField } from "../NameField.tsx";
import { useEditor } from "../panels/common.tsx";
import { autoKeys } from "../shortcuts.ts";
import { AddButton, nameOf, StepsRow } from "./AutoSteps.tsx";
import { Stat } from "../TimeStrip.tsx";
import "../../run3d/run.css";
import "../../plan/player.css";
import "./auto.css";

/** The picked step's settings, under the row. */
function StepCard({ project, auto, at, move, removed }: { project: Project; auto: Auto; at: number; move: (from: number, to: number) => void; removed: () => void }) {
  const step = auto.steps[at]!;
  const name = nameOf(project, step);
  return (
    <div className="auto-card" role="group" aria-label={`Step ${at + 1}, ${name}`} data-testid="auto-card">
      {step.kind === "command" ? (
        <>
          <NameField label="Command" value={step.name} names={eventNames(removeStep(project, auto.id, at))} onCommit={(to) => editProject("Change step", (p) => replaceStep(p, auto.id, at, { kind: "command", name: to }))} testId="auto-command" />
          <NumberField
            label="Takes about"
            unit="s"
            value={commandSeconds(project, step.name)}
            min={0}
            step={0.1}
            decimals={2}
            title={`For the preview, wherever ${step.name} runs. On the robot, the next step waits until it finishes`}
            onCommit={(v) => editProject("Command time", (p) => setCommandSeconds(p, step.name, v))}
            testId="auto-seconds"
          />
        </>
      ) : (
        <>
          <SelectField
            label="Path"
            value={step.id}
            options={project.paths.filter((p) => isDrawn(p.spec) || p.id === step.id).map((p) => ({ value: p.id, label: p.name }))}
            onChange={(id) => editProject("Change step", (p) => replaceStep(p, auto.id, at, { kind: "path", id }))}
            testId="auto-path"
          />
          <button type="button" className="btn" onClick={() => setActivePath(step.id)} data-testid="auto-edit-path">
            <Pencil size={15} /> Draw it
          </button>
        </>
      )}
      <span className="auto-card-end">
        <IconButton label="Move earlier" onClick={() => move(at, at - 1)} disabled={at === 0} testId="auto-earlier">
          <ArrowLeft size={17} />
        </IconButton>
        <IconButton label="Move later" onClick={() => move(at, at + 1)} disabled={at === auto.steps.length - 1} testId="auto-later">
          <ArrowRight size={17} />
        </IconButton>
        <IconButton
          label="Remove from the auto"
          onClick={() => {
            removed();
            editProject("Remove step", (p) => removeStep(p, auto.id, at));
          }}
          testId="auto-remove"
        >
          <Trash2 size={17} />
        </IconButton>
      </span>
    </div>
  );
}

export function AutoPage({ auto }: { auto: Auto }) {
  const project = useEditor((s) => s.project);
  const alliance = useEditor((s) => s.view.alliance);
  const runs = useStore(autoRuns, (s) => s.runs);
  const played = useMemo(() => playAuto(project, auto, (spec) => runs.get(spec)), [project, auto, runs]);
  const problems = useMemo(() => autoProblems(project, auto), [project, auto]);
  /** The picked step. `card` stays while that step is moved, so its settings keep the keyboard. */
  const [picked, setPicked] = useState<{ readonly at: number; readonly card: number } | null>(null);
  const [now, setNow] = useState({ t: 0, playing: false });
  const box = useRef<HTMLDivElement>(null);
  const player = useRef<Player | null>(null);
  const shown = useRef(played);
  /** The last time worked out, shown while a changed path is being planned. */
  if (played) shown.current = played;

  useEffect(() => startAutoRuns(), []);

  const failed = auto.steps.flatMap((s) => {
    const path = s.kind === "path" ? project.paths.find((p) => p.id === s.id)! : null;
    const run = path && runs.get(path.spec);
    return run && !run.ok ? [`${path.name} can't be planned: ${run.error}`] : [];
  });

  const scene = useMemo((): Scene => ({ alliance, project: { field: project.field, robot: project.robot, settings: project.settings, namedPoints: [] } }), [project.field, project.robot, project.settings, alliance]);
  const latest = useRef(scene);
  useEffect(() => {
    const p = createPlayer({
      scene: latest.current,
      height: () => null,
      onTime: (t, playing) => setNow((n) => (n.t === t && n.playing === playing ? n : { t, playing })),
      async three(host) {
        const { Stage3D } = await import("../../plan/stage3d.ts");
        return new Stage3D(host, latest.current, {
          async field() {
            await startPreload();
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
    autoKeys.toggle = p.toggle;
    return () => {
      player.current = null;
      autoKeys.toggle = null;
      p.dispose();
    };
    // a 3D view is made for one robot and side
  }, [alliance]);
  useEffect(() => {
    latest.current = scene;
    player.current?.set(scene);
  }, [scene]);
  useEffect(() => {
    if (played) player.current?.update(played.item);
  }, [played, alliance]);

  const times = played ?? shown.current;
  const total = times?.seconds ?? 0;
  const over = total > AUTO_SECONDS;
  // where the clock is; a step just picked keeps its place at its own start
  const running = times && total > 0 ? times.steps.findIndex((s) => now.t >= s.from && now.t < s.from + s.seconds) : -1;
  const at = picked !== null && picked.at < auto.steps.length ? picked.at : null;
  const choose = (i: number) => setPicked((p) => ({ at: i, card: (p?.card ?? 0) + 1 }));
  const pick = (i: number | null) => {
    if (i === null) return setPicked(null);
    choose(i);
    if (times?.steps[i]) player.current?.seek(times.steps[i].from);
  };
  const insert = (i: number, step: AutoStep) => {
    editProject("Add step", (p) => insertStep(p, auto.id, i, step));
    choose(i);
  };
  const move = (from: number, to: number) => {
    editProject("Move step", (p) => moveStep(p, auto.id, from, to));
    if (from === at) setPicked((p) => p && { ...p, at: to });
    else choose(to);
  };
  const said = [...failed, ...problems.map((p) => p.text), ...(over ? [`${(total - AUTO_SECONDS).toFixed(1)} s over the ${AUTO_SECONDS} s an auto has.`] : [])];

  return (
    <div className="auto-page" data-testid="auto-page">
      <div className="auto-field" ref={box} />
      <section className="auto-steps" aria-label="Steps">
        <div className="auto-row">
          <StepsRow
            project={project}
            auto={auto}
            seconds={(i) => times?.steps[i]?.seconds}
            picked={at}
            running={now.t > 0 ? running : -1}
            problem={(i) => problems.some((p) => p.step === i)}
            pick={pick}
            move={move}
            insert={insert}
          />
          <AddButton project={project} add={(step) => insert(at === null ? auto.steps.length : at + 1, step)} />
          <Switch
            label="Reset pose"
            checked={auto.resetPose}
            onChange={(on) => editProject("Reset pose", (p) => setResetPose(p, auto.id, on))}
            title="On the robot, start by setting its pose to where the first path starts"
            testId="auto-reset-pose"
          />
          <div className={over ? "auto-total over" : "auto-total"} data-testid="auto-total">
            <Stat value={played ? total.toFixed(2) : "…"} unit="s" label={`of ${AUTO_SECONDS} s`} />
          </div>
        </div>
        {at !== null && <StepCard key={picked!.card} project={project} auto={auto} at={at} move={move} removed={() => setPicked(null)} />}
        {auto.steps.length === 0 && <p className="hint">Add the first step.</p>}
        {said.length > 0 && (
          <ul className="auto-problems" aria-live="polite" data-testid="auto-problems">
            {said.map((text) => (
              <li key={text}>
                <TriangleAlert size={15} /> {text}
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
