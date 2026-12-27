// An open auto, in Draw's place: the field with the robot driving all of it (the Plan page's player), its timeline, and its
// steps in a row. Click a step to change, move or remove it; what is added goes after it.

import { ArrowLeft, ArrowRight, ChevronDown, Clock, Pencil, Plus, Route, Trash2, TriangleAlert } from "lucide-react";
import { Fragment, useEffect, useMemo, useRef, useState } from "react";
import { AUTO_SECONDS, autoProblems, commandSeconds, insertStep, moveStep, removeStep, replaceStep, setCommandSeconds, type Auto, type AutoStep } from "../../model/autos.ts";
import { eventNames, isDrawn, type Project } from "../../model/project.ts";
import { playAuto } from "../../plan/autoItem.ts";
import { createPlayer, type Player, type Scene } from "../../plan/player.ts";
import { models, startModels } from "../../run3d/models.ts";
import { startPreload } from "../../run3d/preload.ts";
import { autoRuns, startAutoRuns } from "../../state/autoRuns.ts";
import { editProject, setActivePath } from "../../state/editor.ts";
import { useStore } from "../../state/store.ts";
import { formatNumber, IconButton, NumberField, Popover, SelectField, TextField } from "../controls.tsx";
import { useEditor } from "../panels/common.tsx";
import { autoKeys } from "../shortcuts.ts";
import { Stat } from "../TimeStrip.tsx";
import "../../run3d/run.css";
import "../../plan/player.css";
import "./auto.css";

const nameOf = (project: Project, s: AutoStep) => (s.kind === "command" ? s.name : project.paths.find((p) => p.id === s.id)!.name);

/** What can be added: every path, every command the project already names, or a new one. */
function AddStep({ project, add }: { project: Project; add: (step: AutoStep) => void }) {
  const [open, setOpen] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  const paths = project.paths.filter((p) => isDrawn(p.spec));
  const put = (step: AutoStep) => {
    setOpen(false);
    add(step);
  };
  return (
    <>
      <button ref={button} type="button" className="btn auto-add" aria-haspopup="dialog" aria-expanded={open} onClick={() => setOpen(!open)} data-testid="auto-add">
        <Plus size={16} /> Add <ChevronDown size={14} />
      </button>
      <Popover anchor={button} open={open} close={() => setOpen(false)} width={300} label="Add a step" className="auto-menu">
        {paths.length > 0 && <h2>Drive a path</h2>}
        {paths.map((p) => (
          <button key={p.id} type="button" className="menu-item" onClick={() => put({ kind: "path", id: p.id })} data-testid={`auto-add-${p.name}`}>
            <span className="auto-colour" style={{ background: p.colour }} />
            {p.name}
          </button>
        ))}
        <h2>Stop and run a command</h2>
        {eventNames(project).map((name) => (
          <button key={name} type="button" className="menu-item" onClick={() => put({ kind: "command", name })} data-testid={`auto-add-${name}`}>
            <Clock size={16} />
            {name}
          </button>
        ))}
        <TextField label="New command" value="" placeholder="shoot" onCommit={(name) => put({ kind: "command", name })} testId="auto-new-command" />
      </Popover>
    </>
  );
}

/** The picked step's settings, under the row. */
function StepCard({ project, auto, at, pick }: { project: Project; auto: Auto; at: number; pick: (at: number | null) => void }) {
  const step = auto.steps[at]!;
  const name = nameOf(project, step);
  const move = (to: number) => {
    editProject("Move step", (p) => moveStep(p, auto.id, at, to));
    pick(to);
  };
  return (
    <div className="auto-card" role="group" aria-label={`Step ${at + 1}, ${name}`} data-testid="auto-card">
      {step.kind === "command" ? (
        <>
          <TextField label="Command" value={step.name} options={eventNames(project)} onCommit={(to) => editProject("Change step", (p) => replaceStep(p, auto.id, at, { kind: "command", name: to }))} testId="auto-command" />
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
        <IconButton label="Move earlier" onClick={() => move(at - 1)} disabled={at === 0} testId="auto-earlier">
          <ArrowLeft size={17} />
        </IconButton>
        <IconButton label="Move later" onClick={() => move(at + 1)} disabled={at === auto.steps.length - 1} testId="auto-later">
          <ArrowRight size={17} />
        </IconButton>
        <IconButton
          label="Remove from the auto"
          onClick={() => {
            pick(null);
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
  const [picked, setPicked] = useState<number | null>(null);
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
  const at = picked !== null && picked < auto.steps.length ? picked : null;
  const pick = (i: number | null) => {
    setPicked(i);
    if (i !== null && times?.steps[i]) player.current?.seek(times.steps[i].from);
  };
  const add = (step: AutoStep) => {
    const i = at === null ? auto.steps.length : at + 1;
    editProject("Add step", (p) => insertStep(p, auto.id, i, step));
    setPicked(i);
  };
  const said = [...failed, ...problems.map((p) => p.text), ...(over ? [`${(total - AUTO_SECONDS).toFixed(1)} s over the ${AUTO_SECONDS} s an auto has.`] : [])];

  return (
    <div className="auto-page" data-testid="auto-page">
      <div className="auto-field" ref={box} />
      <section className="auto-steps" aria-label="Steps">
        <div className="auto-row">
          <ol data-testid="auto-steps">
            {auto.steps.map((s, i) => {
              const path = s.kind === "path" ? project.paths.find((p) => p.id === s.id)! : null;
              const time = times?.steps[i]?.seconds;
              return (
                <Fragment key={i}>
                  {i > 0 && (
                    <li className="auto-arrow" aria-hidden="true">
                      <ArrowRight size={14} />
                    </li>
                  )}
                  <li>
                    <button
                      type="button"
                      className={["auto-step", s.kind, i === running && now.t > 0 && "running", problems.some((p) => p.step === i) && "problem"].filter(Boolean).join(" ")}
                      aria-pressed={i === at}
                      onClick={() => pick(i === at ? null : i)}
                      data-testid={`auto-step-${i}`}
                    >
                      {path ? <Route size={15} style={{ color: path.colour }} aria-label="Path" /> : <Clock size={15} aria-label="Command" />}
                      {nameOf(project, s)}
                      <small>{s.kind === "command" ? `~${formatNumber(commandSeconds(project, s.name), 2)} s` : time === undefined ? "…" : `${time.toFixed(2)} s`}</small>
                    </button>
                  </li>
                </Fragment>
              );
            })}
          </ol>
          <AddStep project={project} add={add} />
          <div className={over ? "auto-total over" : "auto-total"} data-testid="auto-total">
            <Stat value={played ? total.toFixed(2) : "…"} unit="s" label={`of ${AUTO_SECONDS} s`} />
          </div>
        </div>
        {at !== null && <StepCard key={at} project={project} auto={auto} at={at} pick={pick} />}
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
