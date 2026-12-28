// The path menu, under the open path's or auto's name in the top bar: the project's autos, and its paths with a small preview of each (click to
// open one; double-click, F2 or Rename to rename it; right-click for more), and the open path's own settings.

import { ChevronDown, Copy, CornerDownRight, FlipHorizontal2, Link2, Pencil, Plus, Trash2 } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { isValidPathName, type EditorPath, type Project } from "../../model/project.ts";
import { duplicateAuto, duplicatePath, newAuto, newPath, removeActiveAuto, removeActivePath, unlinkActivePath } from "../../state/actions.ts";
import { analysis, geometryOf } from "../../state/analysis.ts";
import { useStore } from "../../state/store.ts";
import type { Auto } from "../../model/autos.ts";
import { activeAuto, editPath, editProject, notify, openAuto, setActivePath } from "../../state/editor.ts";
import { openContextMenu, ui } from "../../state/ui.ts";
import { withSpec } from "../../model/edits.ts";
import { BUMPERS, tractionMetersPerSecondSquared, wheelSpeedCapMetersPerSecond } from "../../../../core/src/index.ts";
import { Button, formatNumber, NumberField, Popover, SelectField } from "../controls.tsx";
import { FootprintSelect } from "../inspector/Items.tsx";
import { useActivePath, useEditor } from "../panels/common.tsx";

/** A path drawn small: the field's outline and the path, in its colour. */
function Preview({ path, field }: { path: EditorPath; field: Project["field"] }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const c = ref.current;
    if (!c) return;
    const dpr = window.devicePixelRatio || 1;
    const W = 92;
    const H = 46;
    c.width = W * dpr;
    c.height = H * dpr;
    const ctx = c.getContext("2d")!;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.fillStyle = "#303134";
    ctx.fillRect(0, 0, W, H);
    const k = Math.min((W - 4) / field.lengthMeters, (H - 4) / field.widthMeters);
    const px = (x: number) => W / 2 + x * k;
    const py = (y: number) => H / 2 - y * k;
    ctx.strokeStyle = "rgba(255,255,255,0.18)";
    ctx.lineWidth = 1;
    ctx.strokeRect(px(-field.lengthMeters / 2), py(field.widthMeters / 2), field.lengthMeters * k, field.widthMeters * k);
    ctx.beginPath();
    ctx.moveTo(px(0), py(field.widthMeters / 2));
    ctx.lineTo(px(0), py(-field.widthMeters / 2));
    ctx.stroke();
    const g = geometryOf(path.spec);
    ctx.strokeStyle = path.colour;
    ctx.lineWidth = 2.4;
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    ctx.beginPath();
    if (g) {
      const n = 48;
      for (let i = 0; i <= n; i++) {
        const p = g.sample((g.lengthMeters * i) / n);
        if (i === 0) ctx.moveTo(px(p.xMeters), py(p.yMeters));
        else ctx.lineTo(px(p.xMeters), py(p.yMeters));
      }
    } else {
      path.spec.waypoints.forEach((w, i) => (i === 0 ? ctx.moveTo(px(w.xMeters), py(w.yMeters)) : ctx.lineTo(px(w.xMeters), py(w.yMeters))));
    }
    ctx.stroke();
    const start = path.spec.waypoints[0];
    if (start) {
      ctx.fillStyle = "#f3f2ef";
      ctx.fillRect(px(start.xMeters) - 1.5, py(start.yMeters) - 1.5, 3, 3);
    }
  }, [path.spec, path.colour, field]);
  return <canvas ref={ref} aria-hidden="true" />;
}

type Named = Pick<EditorPath, "id" | "name">;

function validName(others: readonly Named[], id: string, name: string, what: "path" | "auto"): string | null {
  if (!isValidPathName(name)) return `${what === "path" ? "A path" : "An auto"} name is letters, digits, _ and -, starting with a letter`;
  if (others.some((p) => p.id !== id && p.name === name)) return `Another ${what} has that name`;
  return null;
}

function RenameInput({ named, others, what, rename, done }: { named: Named; others: readonly Named[]; what: "path" | "auto"; rename: (name: string) => void; done: () => void }) {
  const [text, setText] = useState(named.name);
  const finish = (keep: boolean) => {
    const t = text.trim();
    if (keep && t !== named.name) {
      const problem = validName(others, named.id, t, what);
      if (problem) notify(problem, "error");
      else rename(t);
    }
    done();
  };
  return (
    <input
      className="rename-input"
      aria-label={what === "path" ? "Path name" : "Auto name"}
      data-testid={`${what}-name`}
      autoFocus
      value={text}
      onFocus={(e) => e.target.select()}
      onChange={(e) => setText(e.target.value)}
      onBlur={() => finish(true)}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === "Enter") finish(true);
        if (e.key === "Escape") finish(false);
      }}
      onClick={(e) => e.stopPropagation()}
    />
  );
}

/** A linked copy's badge (following its source), or a source's (followed by its copies), with Unlink. */
function LinkBadge({ path, paths }: { path: EditorPath; paths: readonly EditorPath[] }) {
  const source = path.mirrorOf ? paths.find((q) => q.id === path.mirrorOf!.id) : undefined;
  const copies = paths.filter((q) => q.mirrorOf?.id === path.id);
  if (!source && copies.length === 0) return null;
  return (
    <span className="link-badge" data-testid={`link-${path.name}`}>
      <Link2 size={11} />
      {source ? `follows ${source.name}` : `followed by ${copies.map((c) => c.name).join(", ")}`}
      <button
        type="button"
        className="link"
        onClick={(e) => {
          e.stopPropagation();
          if (source) unlinkActivePath(path.id);
          else for (const c of copies) unlinkActivePath(c.id);
        }}
        data-testid={`unlink-${path.name}`}
      >
        Unlink
      </button>
    </span>
  );
}

/** How the active path's plan stands: an error, a warning, fine, or not known yet (still planning). */
function useActiveLevel(): "error" | "warning" | "ok" | null {
  const spec = useEditor((s) => s.project.paths.find((p) => p.id === s.activePathId)?.spec);
  return useStore(analysis, (a) => {
    if (!spec || a.spec !== spec || !a.result || spec.waypoints.length < 2) return null;
    if (!a.result.ok) return "error";
    const checks = a.result.checks;
    if (checks.some((c) => c.severity === "error")) return "error";
    return checks.some((c) => c.severity === "warning") ? "warning" : "ok";
  });
}

function PathList() {
  const paths = useEditor((s) => s.project.paths);
  const field = useEditor((s) => s.project.field);
  const activeId = useEditor((s) => (s.activeAutoId ? null : s.activePathId));
  const [renaming, setRenaming] = useState<string | null>(null);
  const level = useActiveLevel();

  const menuFor = (p: EditorPath, x: number, y: number) => {
    setActivePath(p.id);
    openContextMenu(x, y, `Path ${p.name}`, [
      { label: "Rename", icon: <Pencil size={14} />, shortcut: "F2", run: () => setRenaming(p.id) },
      { label: "Duplicate", icon: <Copy size={14} />, run: duplicatePath },
      { label: "New path from its end", icon: <CornerDownRight size={14} />, run: () => newPath() },
      { label: "Flip or mirror…", icon: <FlipHorizontal2 size={14} />, run: () => ui.set({ transformOpen: true }) },
      "separator",
      { label: "Delete", icon: <Trash2 size={14} />, danger: true, disabled: paths.length <= 1, run: removeActivePath },
    ]);
  };

  return (
    <section className="path-list" aria-label="Paths">
      <h2>Paths</h2>
      <ul
        className="path-cards"
        role="tablist"
        aria-label="Paths"
        aria-orientation="vertical"
        onDoubleClick={(e) => {
          // the rail's empty space: a new path, ready to draw
          if (e.target === e.currentTarget) newPath();
        }}
      >
        {paths.map((p) => {
          const g = geometryOf(p.spec);
          return (
            <li key={p.id} role="presentation">
              <div
                role="tab"
                tabIndex={p.id === (activeId ?? paths[0]!.id) ? 0 : -1}
                aria-selected={p.id === activeId}
                aria-label={p.name}
                className="path-card"
                data-testid={`tab-${p.name}`}
                onClick={() => setActivePath(p.id)}
                onDoubleClick={() => setRenaming(p.id)}
                onContextMenu={(e) => {
                  e.preventDefault();
                  menuFor(p, e.clientX, e.clientY);
                }}
                onKeyDown={(e) => {
                  if (e.key === "F2") setRenaming(p.id);
                  if (e.key === "ArrowDown" || e.key === "ArrowUp") {
                    e.preventDefault();
                    e.stopPropagation();
                    const i = paths.indexOf(p) + (e.key === "ArrowDown" ? 1 : -1);
                    const next = paths[(i + paths.length) % paths.length]!;
                    setActivePath(next.id);
                    (e.currentTarget.parentElement?.parentElement?.children[paths.indexOf(next)]?.firstElementChild as HTMLElement | null)?.focus();
                  }
                }}
              >
                <Preview path={p} field={field} />
                <span>
                  {renaming === p.id ? (
                    <RenameInput named={p} others={paths} what="path" rename={(name) => editPath("Rename path", (q) => ({ ...q, name }))} done={() => setRenaming(null)} />
                  ) : (
                    <span className="name">
                      <span className="colour" style={{ background: p.colour }} />
                      <span>{p.name}</span>
                      {p.id === activeId && level && level !== "ok" && (
                        <i className={`path-level ${level}`} aria-label={level === "error" ? "has errors" : "has warnings"} data-tip={level === "error" ? "The checks found an error" : "The checks found a warning"} />
                      )}
                    </span>
                  )}
                  <span className="meta">
                    {p.spec.waypoints.length} points{g ? `, ${formatNumber(g.lengthMeters, 1)} m` : ""}
                    {p.spec.events.length > 0 ? `, ${p.spec.events.length} ${p.spec.events.length === 1 ? "event" : "events"}` : ""}
                  </span>
                  <LinkBadge path={p} paths={paths} />
                </span>
              </div>
            </li>
          );
        })}
      </ul>
      <Button onClick={() => newPath()} title="A new path, starting where this one ends" testId="new-path">
        <Plus size={16} />
        New path
      </Button>
      {activeId && (
        <div className="path-actions">
          <Button onClick={() => setRenaming(activeId)} title="Rename this path|F2" testId="rename-path">
            Rename
          </Button>
          <Button onClick={duplicatePath} title="Duplicate this path" testId="duplicate-path">
            Copy
          </Button>
          <Button onClick={() => ui.set({ transformOpen: true })} title="Flip or mirror this path" testId="transform-path">
            Mirror
          </Button>
          <Button variant="danger" onClick={removeActivePath} disabled={paths.length <= 1} title="Delete this path" testId="delete-path">
            Delete
          </Button>
        </div>
      )}
    </section>
  );
}

function AutoList() {
  const autos = useEditor((s) => s.project.autos);
  const paths = useEditor((s) => s.project.paths);
  const openId = useEditor((s) => s.activeAutoId);
  const [renaming, setRenaming] = useState<string | null>(null);
  const steps = (a: Auto) => a.steps.map((s) => (s.kind === "command" ? s.name : paths.find((p) => p.id === s.id)!.name)).join(" → ");
  return (
    <section className="path-list auto-list" aria-label="Autos">
      <h2>Autos</h2>
      {autos.length > 0 && (
        <ul className="path-cards">
          {autos.map((a) => (
            <li key={a.id}>
              {renaming === a.id ? (
                <div className="path-card">
                  <RenameInput named={a} others={autos} what="auto" rename={(name) => editProject("Rename auto", (p) => ({ ...p, autos: p.autos.map((q) => (q.id === a.id ? { ...q, name } : q)) }))} done={() => setRenaming(null)} />
                </div>
              ) : (
                <button type="button" className="path-card" aria-pressed={a.id === openId} onClick={() => openAuto(a.id)} onDoubleClick={() => setRenaming(a.id)} onKeyDown={(e) => e.key === "F2" && setRenaming(a.id)} data-testid={`auto-${a.name}`}>
                  <span>
                    <span className="name">
                      <span>{a.name}</span>
                    </span>
                    <span className="meta">{steps(a) || "no steps yet"}</span>
                  </span>
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
      <Button onClick={newAuto} title="Paths and stops, one after another" testId="new-auto">
        <Plus size={16} />
        New auto
      </Button>
      {openId && (
        <div className="path-actions">
          <Button onClick={() => setRenaming(openId)} title="Rename this auto|F2" testId="rename-auto">
            Rename
          </Button>
          <Button onClick={duplicateAuto} title="Duplicate this auto" testId="duplicate-auto">
            Copy
          </Button>
          <Button variant="danger" onClick={removeActiveAuto} title="Delete this auto (its paths stay)" testId="delete-auto">
            Delete
          </Button>
        </div>
      )}
    </section>
  );
}

/** The open path's own limits and ends: blank limits are the robot's. */
function PathSettings() {
  const path = useActivePath();
  const spec = path.spec;
  const robot = useEditor((s) => s.project.robot);
  return (
    <section className="path-settings" aria-label="Path settings">
      <h2>{path.name} settings</h2>
      <div className="grid2">
        <NumberField
          label="Top speed"
          unit="m/s"
          value={spec.maxMetersPerSecond}
          blank={`robot ${formatNumber(wheelSpeedCapMetersPerSecond(robot.config), 1)}`}
          blankValue={Infinity}
          min={0.01}
          title="Blank: the robot's own. Set it only to make this path slower"
          onCommit={(v) => editPath("Top speed", (p) => withSpec(p, { maxMetersPerSecond: v }))}
        />
        <NumberField
          label="Max accel"
          unit="m/s²"
          value={spec.maxMetersPerSecondSquared}
          blank={`robot ${formatNumber(tractionMetersPerSecondSquared(robot.config), 1)}`}
          blankValue={Infinity}
          min={0.01}
          title="Blank: the robot's own. Set it only to make this path gentler"
          onCommit={(v) => editPath("Max acceleration", (p) => withSpec(p, { maxMetersPerSecondSquared: v }))}
        />
        <NumberField
          label="Start speed"
          unit="m/s"
          value={spec.startMetersPerSecond}
          min={0}
          title="Above 0 when the path before hands its speed on"
          onCommit={(v) => editPath("Start speed", (p) => withSpec(p, { startMetersPerSecond: v }))}
        />
        <NumberField
          label="End speed"
          unit="m/s"
          value={spec.endMetersPerSecond}
          min={0}
          title="Above 0 is a rolling end: the robot hands its speed to the next path"
          onCommit={(v) => editPath("End speed", (p) => withSpec(p, { endMetersPerSecond: v }))}
        />
      </div>
      <SelectField
        label="Between set headings"
        value={spec.headingMode}
        options={[
          { value: "hold", label: "Blend from one to the next" },
          { value: "faceTravel", label: "Face the way it's driving" },
        ]}
        onChange={(headingMode) => editPath("Heading mode", (p) => withSpec(p, { headingMode }))}
        testId="heading-mode"
      />
      {(robot.footprints.length > 0 || spec.startFootprint !== BUMPERS) && (
        <FootprintSelect
          label="Robot outline at the start"
          value={spec.startFootprint}
          testId="start-footprint"
          onChange={(startFootprint) => editPath("Start footprint", (p) => withSpec(p, { startFootprint }))}
        />
      )}
    </section>
  );
}

export function PathPicker() {
  const [open, setOpen] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  const path = useActivePath();
  const auto = useEditor(activeAuto);
  return (
    <>
      <button ref={button} type="button" className="path-picker" aria-haspopup="dialog" aria-expanded={open} data-tip="Paths, autos and this path's settings" onClick={() => setOpen(!open)} data-testid="path-menu">
        <span data-testid="path-title">{auto?.name ?? path.name}</span>
        <ChevronDown size={16} />
      </button>
      <Popover anchor={button} open={open} close={() => setOpen(false)} width={720} label="Paths and autos" className="path-menu">
        <PathList />
        <div className="path-menu-side">
          <AutoList />
          {!auto && <PathSettings />}
        </div>
      </Popover>
    </>
  );
}
