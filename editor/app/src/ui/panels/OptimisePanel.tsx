// The optimiser, the main way to shape a path: the Optimise path button with its progress and result in
// the same corner by the timeline, and its settings: whether it may move waypoints, and which are locked.

import { CHECKS } from "../../compute/analysis.ts";
import type { Stuck } from "../../compute/findPath.ts";
import { blockedMessage, named, whatMoves, whyFixed } from "../../compute/optimiser.ts";
import { setPinned } from "../../model/edits.ts";
import { isDrawn } from "../../model/project.ts";
import { editPath } from "../../state/editor.ts";
import { applyOptimise, cancelOptimise, discardOptimise, optimiser, startOptimise } from "../../state/optimiser.ts";
import { useStore } from "../../state/store.ts";
import { showLists } from "../../state/ui.ts";
import type { ReactNode } from "react";
import { Lock, LockOpen, SlidersHorizontal, Zap } from "lucide-react";
import { formatNumber, IconButton, NumberField, Switch } from "../controls.tsx";
import { useActivePath, useAnalysis } from "./common.tsx";

const STOPPED = {
  evaluations: "Used its budget",
  time: "Stopped by the clock",
  converged: "Converged",
  cancelled: "Stopped",
};

const cm = (meters: number) => `${formatNumber(Math.max(0, 100 * meters), 0)} cm`;

/** How close the path's swept bumpers come to the obstacles and the wall (the optimiser's hard rule). */
export function Clearance() {
  const a = useAnalysis();
  if (!a) return null;
  const c = a.minClearanceMeters;
  const margin = CHECKS.bumperMarginMeters;
  const bumper = a.checks.filter((k) => k.kind === "bumper");
  const hit = bumper.find((k) => k.severity === "error") ?? bumper[0];
  const what = hit?.what ? named(hit.what) : "an obstacle";
  const text = !Number.isFinite(c)
    ? "No obstacles on this field."
    : c >= margin
      ? `Clears obstacles by ${cm(c)}.`
      : c > 0
        ? `Only ${cm(c)} from ${what} (it needs ${cm(margin)}): Optimise finds a way clear.`
        : `The bumpers hit ${what} (red on the path): Optimise finds a way clear.`;
  return (
    <span className={`hint clearance${c < margin ? " bad" : ""}`} data-testid="optimise-clearance">
      {text}
    </span>
  );
}

/** The run in hand for this path, as the buttons and the result both read it. */
function useOptimise() {
  const path = useActivePath();
  const o = useStore(optimiser, (s) => s);
  const r = forResult(o);
  const running = o.status === "running";
  const forThisPath = o.pathId === path.id;
  const saved = o.beforeSeconds - o.bestSeconds;
  const locked = path.spec.waypoints.map((_, i) => path.pinned[i] === true || path.links[i] !== null);
  const options = { moveWaypoints: o.moveWaypoints, corridorMeters: o.corridorMeters, locked, shaped: path.shaped, segment: o.segment };
  // the curve can always be reshaped once there is one: never greyed out for a path with an end
  const drawn = isDrawn(path.spec);
  const found = forThisPath ? o.found : null;
  const tight = found?.tight ?? null;
  const blocked = forThisPath && r && !r.clear && (!tight || tight.hits) ? r : null;
  // moved points or a route are worth applying unless it still hits, faster or not; else only when something changed
  const applicable = found !== null && !blocked && (found.moved.length > 0 || found.routed !== null || found.result.changed);
  return { path, o, r, running, forThisPath, saved, options, drawn, found, tight, blocked, applicable };
}

const count = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;

/** Why a point that is too close was left there, and what to do. */
function stuckMessage({ waypoint, what, clearanceMeters, why }: Stuck): string {
  const where = clearanceMeters > 0 ? `is ${formatNumber(100 * clearanceMeters, 1)} cm from ${named(what)} and needs ${cm(CHECKS.bumperMarginMeters)}` : `sits in ${named(what)}`;
  const fix = why === "locked" ? "Unlock it or move it." : why === "named" ? "It's on a named point: move that." : "Drag it out.";
  return `Point ${waypoint} ${where}. ${fix}`;
}

/** Optimise path and its settings. */
export function OptimiseButtons() {
  const { path, o, options, drawn } = useOptimise();
  return (
    <div className="optimise-buttons">
        <button
          type="button"
          className="btn big"
          onClick={() => startOptimise()}
          disabled={!drawn}
          data-tip={
            drawn
              ? `${whatMoves(path.spec, options)} It keeps the bumpers ${cm(CHECKS.bumperMarginMeters)} clear of obstacles and the wall, moving a point that is too close and routing round what is in the way (${formatNumber(o.budgetSeconds, 1)} s budget).`
              : "Draw the path first: press W and click the field for its start and end"
          }
          data-testid="optimise-path"
        >
          <Zap size={16} />
          Optimise path
        </button>
      <IconButton label="Optimiser settings" onClick={() => showLists("optimise")} testId="optimise-settings">
        <SlidersHorizontal size={17} />
      </IconButton>
    </div>
  );
}

/**
 * The corner by the timeline: the plan's numbers (children) over Optimise path. While there is a result it takes
 * their place, with Apply and Discard where the button was; the field shows the new shape dashed.
 */
export function OptimiseBox({ children }: { children: ReactNode }) {
  const { o, running, forThisPath, saved, options, found, tight, blocked, applicable } = useOptimise();
  const shown = forThisPath && o.status !== "idle";
  if (!shown) {
    return (
      <>
        {children}
        <OptimiseButtons />
      </>
    );
  }
  const done = o.status === "done" && o.result !== null;
  const same = done && !applicable && !blocked;
  const change = Math.abs(saved) < 0.005 ? null : saved > 0 ? `${formatNumber(saved, 2)} s faster` : `${formatNumber(-saved, 2)} s slower`;
  return (
    <>
      <div role="status" className="optimise" data-testid="optimise-status" data-tip={done ? `${o.evaluations} plans tried. ${STOPPED[o.result!.stoppedBy]}.` : undefined}>
        {!blocked && !same && o.status !== "error" && Number.isFinite(o.bestSeconds) && (
          <p className="optimise-times">
            {formatNumber(o.beforeSeconds, 2)} s → <strong>{formatNumber(o.bestSeconds, 2)} s</strong>
          </p>
        )}
        {running && <p>{o.evaluations} plans tried…</p>}
        {o.status === "error" && <p className="field-error">{o.error}</p>}
        {same && <p>{o.result!.clear ? "Already the quickest it can find." : "The path is unchanged."}</p>}
        {done && applicable && found && !tight && (
          <p>
            {found.moved.length > 0 || found.routed ? (
              <span data-testid="route-note">
                {found.moved.map((m) => `Moves point ${m.waypoint} ${formatNumber(100 * m.meters, 1)} cm clear of ${named(m.from)}. `)}
                {found.routed && <Routed {...found.routed} />}
              </span>
            ) : (
              change && `${change[0]!.toUpperCase()}${change.slice(1)}. `
            )}
            Clears obstacles by {cm(o.result!.clearanceMeters)}.
          </p>
        )}
        {tight && !tight.hits && (
          <p className="tight-route" role="alert" data-testid="route-tight">
            {found && found.stuck.length > 0
              ? found.stuck.map(stuckMessage).join(" ")
              : `Only ${formatNumber(100 * tight.clearanceMeters, 1)} cm from ${named(tight.what)} at the marked spot. It needs ${cm(CHECKS.bumperMarginMeters)}.`}
          </p>
        )}
        {blocked && (
          <p className="field-error" role="alert">
            {found && found.stuck.length > 0 ? found.stuck.map(stuckMessage).join(" ") : `${blockedMessage(blocked, options)} It's marked on the field.`}
          </p>
        )}
      </div>
      <div className="optimise-buttons">
        {running ? (
          <button type="button" className="btn big" onClick={cancelOptimise} data-tip="Stop and keep the best so far" data-testid="optimise-cancel">
            Stop
          </button>
        ) : (
          <>
            {applicable && (
              <button type="button" className={tight ? "btn big" : "btn big primary"} onClick={applyOptimise} data-tip="Use the dashed path (one undo step)" data-testid="optimise-apply">
                {tight ? "Apply anyway" : "Apply"}
              </button>
            )}
            <button type="button" className="btn big" onClick={discardOptimise} data-tip={applicable ? "Keep the path as it was" : undefined} data-testid="optimise-discard">
              {applicable ? "Discard" : "OK"}
            </button>
          </>
        )}
      </div>
    </>
  );
}

/** What the planner put in. */
function Routed({ added, removed, headings }: { added: number; removed: number; headings: number }) {
  return (
    <>
      Adds {(added > 0 || headings === 0) && count(added, "point")}
      {added > 0 && headings > 0 && " and "}
      {headings > 0 && (
        <>
          <span className="planned-headings">{count(headings, "heading")}</span> so the robot fits
        </>
      )}
      {removed > 0 ? ` (replacing ${count(removed, "pass-through point")})` : ""}.{" "}
    </>
  );
}

function forResult(o: ReturnType<typeof optimiser.get>) {
  return o.status === "done" ? o.result : null;
}

export function OptimiserSettings() {
  const path = useActivePath();
  const o = useStore(optimiser, (s) => s);
  const running = o.status === "running";
  const linked = path.spec.waypoints.map((_, i) => path.links[i] !== null);
  const why = whyFixed(path.spec, linked, o.segment);
  const n = path.spec.waypoints.length;
  const setSegment = (from: number, to: number) =>
    optimiser.set({ segment: Number.isNaN(from) || Number.isNaN(to) ? null : [Math.round(from), Math.round(to)] });
  return (
    <>
      <p className="hint">
        Optimise path finds the quickest way through your points that keeps the bumpers at least {cm(CHECKS.bumperMarginMeters)} clear of
        obstacles and the wall. It reshapes the curve first and leaves your points and headings where they are. A point that is itself too
        close moves just far enough, and if no curve is clear it adds points round what is in the way. It says what it changed, and nothing
        changes until you Apply. Lock a point to keep it exactly where it is. The same budget and seed give the same path every time.
      </p>
      <Switch
        label="Also move unlocked waypoints"
        checked={o.moveWaypoints}
        onChange={(on) => optimiser.set({ moveWaypoints: on })}
        testId="optimise-move-waypoints"
        title="Let it move the interior waypoints that aren't locked, within the corridor, keeping their headings. The start, the end, locked points, named points and zone anchors never move."
      />
      <div className="grid2">
        {o.moveWaypoints && (
          <NumberField label="Corridor" unit="m" min={0.01} value={o.corridorMeters} onCommit={(v) => optimiser.set({ corridorMeters: v })} />
        )}
        <NumberField label="Budget" unit="s" min={0.2} value={o.budgetSeconds} onCommit={(v) => optimiser.set({ budgetSeconds: v })} />
        <NumberField label="Seed" decimals={0} value={o.seed} onCommit={(v) => optimiser.set({ seed: Math.round(v) })} />
      </div>
      <Switch label="Tangent scales too" checked={o.optimiseScales} onChange={(on) => optimiser.set({ optimiseScales: on })} />
      <div className="grid2" data-tip="Only change the path between these two waypoints; blank = the whole path">
        <NumberField
          label="Only between waypoint"
          decimals={0}
          blank="start"
          blankValue={Number.NaN}
          value={o.segment ? o.segment[0] : Number.NaN}
          onCommit={(v) => setSegment(v, o.segment ? o.segment[1] : n - 1)}
        />
        <NumberField
          label="and waypoint"
          decimals={0}
          blank="end"
          blankValue={Number.NaN}
          value={o.segment ? o.segment[1] : Number.NaN}
          onCommit={(v) => setSegment(o.segment ? o.segment[0] : 0, v)}
        />
      </div>
      <div className="field">
        <span className="field-label">Locked waypoints</span>
        <div className="locks" role="group" aria-label="Locked waypoints">
          {path.spec.waypoints.map((_, i) => {
            const isLocked = path.pinned[i] === true;
            // (linked waypoints come back as locked: say why)
            const reason = why[i] === "locked" ? "linked to a named point" : why[i]!;
            return (
              <button
                key={i}
                type="button"
                className="pin-chip"
                aria-pressed={isLocked || reason !== null}
                aria-label={`Lock waypoint ${i}`}
                disabled={reason !== null || running}
                data-tip={reason ?? (isLocked ? "Locked: the optimiser never moves it" : "Lock it so the optimiser never moves it")}
                onClick={() => editPath(isLocked ? "Unlock" : "Lock", (p) => setPinned(p, i, !isLocked))}
              >
                {isLocked || reason !== null ? <Lock size={11} /> : <LockOpen size={11} />}
                {i}
              </button>
            );
          })}
        </div>
      </div>
    </>
  );
}
