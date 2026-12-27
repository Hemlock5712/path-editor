// The Plan page's what-ifs: setting them up, and the table that compares them.

import { Plus, Trash2 } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { MOTORS, type MotorName } from "../../model/motors.ts";
import { spotsOn, type Board } from "../../plan/board.ts";
import { changesIn, type Comparison } from "../../plan/compare.ts";
import { comparisonTable, type Table } from "../../plan/table.ts";
import type { ViewItem } from "../../plan/wire.ts";
import { blockable, MOST_WHAT_IFS, NOTHING_CHANGED, type WhatIf } from "../../plan/whatIf.ts";
import { changeBoard, plan, usePlanProject } from "../../state/plan.ts";
import { Button, NumberField, Segmented, SelectField, Switch, TextField } from "../controls.tsx";

const COMPARE_ON: readonly { value: Board["compareOn"]; label: string }[] = [
  { value: "pickups", label: "Each pickup" },
  { value: "auto", label: "An auto" },
];

/** Its value there, or blank for the same as the user's robot. */
type RobotNumber = "lengthInches" | "widthInches" | "heightInches" | "weightPounds" | "driveGearRatio" | "wheelDiameterInches";
const ROBOT: readonly { key: RobotNumber; label: string; unit: string; min: number; max: number }[] = [
  { key: "lengthInches", label: "Length", unit: "in", min: 10, max: 60 },
  { key: "widthInches", label: "Width", unit: "in", min: 10, max: 60 },
  { key: "heightInches", label: "Height", unit: "in", min: 5, max: 80 },
  { key: "weightPounds", label: "Weight", unit: "lb", min: 20, max: 250 },
  { key: "driveGearRatio", label: "Gear ratio", unit: ": 1", min: 2, max: 20 },
  { key: "wheelDiameterInches", label: "Wheels", unit: "in", min: 2, max: 8 },
];
const TIMES = [
  { key: "pickupSeconds", label: "Pick up", unit: "s", min: 0, max: 30 },
  { key: "scoreSeconds", label: "Score", unit: "s", min: 0, max: 30 },
  { key: "maxMetersPerSecond", label: "Top speed", unit: "m/s", min: 0.1, max: 20 },
] as const;

function Editor({ whatIf, change }: { whatIf: WhatIf; change: (part: Partial<WhatIf>) => void }) {
  const gaps = blockable(usePlanProject().project.field);
  const number = (f: { key: string; label: string; unit: string; min: number; max: number }, value: number | undefined, set: (v: number | undefined) => void) => (
    <NumberField key={f.key} label={f.label} unit={f.unit} decimals={2} min={f.min} max={f.max} value={value ?? Number.NaN} blank="same" blankValue={Number.NaN} onCommit={(v) => set(Number.isNaN(v) ? undefined : v)} testId={`whatif-${f.key}`} />
  );
  const others = whatIf.blocked.filter((b) => !gaps.some((g) => g.name === b));
  return (
    <div className="whatif-editor">
      <TextField label="Name" value={whatIf.name} validate={(v) => (v.trim() ? null : "Give it a name")} onCommit={(name) => change({ name: name.trim().slice(0, 60) })} testId="whatif-name" />
      <div className="grid2">{ROBOT.map((f) => number(f, whatIf.robot[f.key], (v) => change({ robot: { ...whatIf.robot, [f.key]: v } })))}</div>
      <SelectField
        label="Drive motors"
        value={whatIf.robot.motor ?? "same"}
        options={[{ value: "same", label: "Same" }, ...MOTORS.map(({ value, label }) => ({ value: value as string, label }))]}
        onChange={(v) => change({ robot: { ...whatIf.robot, motor: v === "same" ? undefined : (v as MotorName) } })}
        testId="whatif-motor"
      />
      <div className="grid2">{TIMES.map((f) => number(f, whatIf[f.key], (v) => change({ [f.key]: v })))}</div>
      <Switch label="Tired battery" checked={whatIf.tired} onChange={(tired) => change({ tired })} testId="whatif-tired" />
      <fieldset>
        <legend>A robot parked in</legend>
        {gaps.map((g) => (
          <label key={g.name}>
            <input type="checkbox" checked={whatIf.blocked.includes(g.name)} onChange={(e) => change({ blocked: e.target.checked ? [...whatIf.blocked, g.name] : whatIf.blocked.filter((b) => b !== g.name) })} />
            <span>
              {g.name}
              <small>
                {(g.widthMeters / 0.0254).toFixed(0)} in wide{g.roof ? `, under ${(g.roof.heightMeters / 0.0254).toFixed(2)} in tall` : ""}
              </small>
            </span>
          </label>
        ))}
        {others.length > 0 && <p className="hint">And {others.map((b) => (typeof b === "string" ? b : `${b.x.toFixed(1)}, ${b.y.toFixed(1)}`)).join(", ")}.</p>}
      </fieldset>
    </div>
  );
}

export function WhatIfs({ board }: { board: Board }) {
  const [open, setOpen] = useState<number | null>(null);
  const { project } = usePlanProject();
  const { whatIfs } = board;
  const set = (next: readonly WhatIf[]) => changeBoard({ whatIfs: next });
  const add = () => {
    let n = whatIfs.length + 1;
    while (whatIfs.some((w) => w.name === `What if ${n}`)) n++;
    set([...whatIfs, { ...NOTHING_CHANGED, name: `What if ${n}` }]);
    setOpen(whatIfs.length);
  };
  // the ways through beside the hub; a block somewhere else is by hand
  const ways = blockable(project.field).filter((g) => g.roof || g.bump);
  const blockAll = () => {
    set(ways.slice(0, MOST_WHAT_IFS).map((g) => ({ ...NOTHING_CHANGED, name: `${g.name[0]!.toUpperCase()}${g.name.slice(1)} blocked`, blocked: [g.name] })));
    setOpen(null);
  };
  const known = new Set(spotsOn(board, project.namedPoints).map((s) => s.name));
  return (
    <section aria-label="What-ifs">
      <h2>What if…</h2>
      <p className="hint">Each is your robot below with only these changes.</p>
      <ul className="whatifs">
        {whatIfs.map((w, i) => (
          <li key={i} className={open === i ? "whatif open" : "whatif"}>
            <div className="whatif-row">
              <button type="button" className="whatif-name" aria-expanded={open === i} onClick={() => setOpen(open === i ? null : i)}>
                {w.name}
                <small>{changesIn(w).join(", ") || "Nothing changed yet"}</small>
              </button>
              <button type="button" className="icon-btn" aria-label={`Remove ${w.name}`} onClick={() => (set(whatIfs.filter((_, j) => j !== i)), setOpen(null))}>
                <Trash2 size={16} />
              </button>
            </div>
            {open === i && <Editor whatIf={w} change={(part) => set(whatIfs.map((x, j) => (j === i ? { ...x, ...part } : x)))} />}
            {[...(w.score ?? []), ...(w.pickup ?? [])].some((n) => !known.has(n)) && <p className="plan-problem">It uses a spot that isn't on this field.</p>}
          </li>
        ))}
      </ul>
      <div className="whatif-add">
        <Button onClick={add} disabled={whatIfs.length >= MOST_WHAT_IFS} testId="whatif-add">
          <Plus size={16} /> Add a what-if
        </Button>
        {whatIfs.length === 0 && ways.length > 0 && (
          <Button onClick={blockAll} testId="whatif-block">
            Block each way through
          </Button>
        )}
      </div>
      <Segmented label="Drive them on" value={board.compareOn} options={COMPARE_ON} onChange={(compareOn) => changeBoard({ compareOn })} />
      <Switch label="Compare with your robot as it is" checked={board.withCurrent} onChange={(withCurrent) => changeBoard({ withCurrent })} testId="whatif-current" />
    </section>
  );
}

export function Comparing({ comparison, items, item }: { comparison: Comparison; items: readonly ViewItem[]; item: ViewItem | null }) {
  const box = useRef<HTMLDivElement>(null);
  const table = useRef<Table | null>(null);
  useEffect(() => {
    table.current = comparisonTable(comparison, items, (picked) => plan.set({ item: picked }));
    box.current!.replaceChildren(table.current.root);
  }, [comparison, items]);
  useEffect(() => table.current?.choose(item), [item, comparison, items]);
  return <div className="plan-compare" ref={box} data-testid="plan-compare" />;
}
