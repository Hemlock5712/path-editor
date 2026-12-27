// An auto's steps in a row (AutoPage.tsx): click one to pick it, drag it to another place, or add one between any two.

import { ArrowRight, ChevronDown, Clock, Plus, Route } from "lucide-react";
import { Fragment, useEffect, useRef, useState, type PointerEvent, type ReactNode } from "react";
import { commandSeconds, type Auto, type AutoStep } from "../../model/autos.ts";
import { eventNames, isDrawn, type Project } from "../../model/project.ts";
import { formatNumber, Popover } from "../controls.tsx";
import { NameField } from "../NameField.tsx";

export const nameOf = (project: Project, s: AutoStep) => (s.kind === "command" ? s.name : project.paths.find((p) => p.id === s.id)!.name);

/** How far the pointer moves before a press is a drag, px. */
const DRAG_PX = 5;

/** A button that offers what can be added: every path, every command the project already names, or a new one. */
export function AddStep({ project, add, className, label, testId, children }: { project: Project; add: (step: AutoStep) => void; className: string; label?: string; testId: string; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  const paths = project.paths.filter((p) => isDrawn(p.spec));
  const names = eventNames(project);
  const put = (step: AutoStep) => {
    setOpen(false);
    add(step);
  };
  return (
    <>
      <button ref={button} type="button" className={className} aria-label={label} title={label} aria-haspopup="dialog" aria-expanded={open} onClick={() => setOpen(!open)} data-testid={testId}>
        {children}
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
        {names.map((name) => (
          <button key={name} type="button" className="menu-item" onClick={() => put({ kind: "command", name })} data-testid={`auto-add-${name}`}>
            <Clock size={16} />
            {name}
          </button>
        ))}
        <NameField label="New command" value="" names={names} placeholder="shoot" onCommit={(name) => put({ kind: "command", name })} testId="auto-new-command" enterOnly />
      </Popover>
    </>
  );
}

/** The gap a pointer is nearest: 0 is before the first step. The row wraps, so the nearest line of steps comes first. */
export function gapAt(steps: readonly Pick<DOMRect, "left" | "right" | "top" | "bottom">[], x: number, y: number): number {
  const off = (v: number, from: number, to: number) => Math.max(from - v, 0, v - to);
  let best = 0;
  let least = Infinity;
  steps.forEach((r, i) => {
    const distance = off(y, r.top, r.bottom) * 1e4 + off(x, r.left, r.right);
    if (distance < least) {
      least = distance;
      best = x > (r.left + r.right) / 2 ? i + 1 : i;
    }
  });
  return best;
}

interface Drag {
  readonly from: number;
  readonly gap: number;
  readonly x: number;
  readonly y: number;
}

interface StepsRowProps {
  readonly project: Project;
  readonly auto: Auto;
  /** How long each step takes, once it is known. */
  readonly seconds: (i: number) => number | undefined;
  readonly picked: number | null;
  readonly running: number;
  readonly problem: (i: number) => boolean;
  readonly pick: (i: number | null) => void;
  readonly move: (from: number, to: number) => void;
  readonly insert: (at: number, step: AutoStep) => void;
}

export function StepsRow({ project, auto, seconds, picked, running, problem, pick, move, insert }: StepsRowProps) {
  const list = useRef<HTMLOListElement>(null);
  const press = useRef<{ x: number; y: number } | null>(null);
  /** The press was a drag, so the click that ends it picks nothing. */
  const dragged = useRef(false);
  const [drag, setDrag] = useState<Drag | null>(null);
  const dragging = drag !== null;

  useEffect(() => {
    if (!dragging) return;
    const cancel = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.stopPropagation();
      press.current = null;
      setDrag(null);
    };
    window.addEventListener("keydown", cancel, true);
    return () => window.removeEventListener("keydown", cancel, true);
  }, [dragging]);

  const down = (e: PointerEvent<HTMLButtonElement>) => {
    dragged.current = false;
    if (e.button !== 0 || auto.steps.length < 2) return;
    press.current = { x: e.clientX, y: e.clientY };
    e.currentTarget.setPointerCapture(e.pointerId);
  };
  const moved = (e: PointerEvent<HTMLButtonElement>, from: number) => {
    const p = press.current;
    if (!p || (!dragged.current && Math.hypot(e.clientX - p.x, e.clientY - p.y) < DRAG_PX)) return;
    dragged.current = true;
    const rects = [...list.current!.querySelectorAll(".auto-step")].map((b) => b.getBoundingClientRect());
    setDrag({ from, gap: gapAt(rects, e.clientX, e.clientY), x: e.clientX, y: e.clientY });
  };
  const up = () => {
    press.current = null;
    setDrag(null);
    if (drag && lands(drag, drag.gap)) move(drag.from, drag.gap > drag.from ? drag.gap - 1 : drag.gap);
  };
  const cancelled = () => {
    press.current = null;
    setDrag(null);
  };
  const gapClass = (i: number) => (drag && lands(drag, i) && drag.gap === i ? "auto-gap drop" : "auto-gap");

  return (
    <ol ref={list} className={dragging ? "dragging" : undefined} data-testid="auto-steps">
      {auto.steps.map((s, i) => {
        const path = s.kind === "path" ? project.paths.find((p) => p.id === s.id)! : null;
        const time = seconds(i);
        const name = nameOf(project, s);
        return (
          <Fragment key={i}>
            <li className={gapClass(i)}>
              {i > 0 && <ArrowRight size={14} aria-hidden="true" />}
              <AddStep project={project} add={(step) => insert(i, step)} className="auto-insert" label={`Add before ${name}`} testId={`auto-insert-${i}`}>
                <Plus size={14} />
              </AddStep>
            </li>
            <li>
              <button
                type="button"
                className={["auto-step", s.kind, i === running && "running", problem(i) && "problem", drag?.from === i && "lifted"].filter(Boolean).join(" ")}
                aria-pressed={i === picked}
                onPointerDown={down}
                onPointerMove={(e) => moved(e, i)}
                onPointerUp={up}
                onPointerCancel={cancelled}
                onClick={(e) => {
                  // a click from the keyboard has no press before it (detail 0)
                  if (e.detail === 0 || !dragged.current) pick(i === picked ? null : i);
                }}
                data-testid={`auto-step-${i}`}
              >
                {path ? <Route size={15} style={{ color: path.colour }} aria-label="Path" /> : <Clock size={15} aria-label="Command" />}
                {name}
                <small>{s.kind === "command" ? `~${formatNumber(commandSeconds(project, s.name), 2)} s` : time === undefined ? "…" : `${time.toFixed(2)} s`}</small>
              </button>
            </li>
          </Fragment>
        );
      })}
      {auto.steps.length > 0 && <li className={`${gapClass(auto.steps.length)} last`} aria-hidden="true" />}
      {drag && (
        <li className="auto-ghost" style={{ left: drag.x, top: drag.y }} aria-hidden="true">
          {nameOf(project, auto.steps[drag.from]!)}
        </li>
      )}
    </ol>
  );
}

/** Whether dropping in a gap moves the step: the ones on either side of it don't. */
const lands = (drag: Drag, gap: number) => gap !== drag.from && gap !== drag.from + 1;

/** The button at the end of the row. */
export function AddButton({ project, add }: { project: Project; add: (step: AutoStep) => void }) {
  return (
    <AddStep project={project} add={add} className="btn auto-add" testId="auto-add">
      <Plus size={16} /> Add <ChevronDown size={14} />
    </AddStep>
  );
}
