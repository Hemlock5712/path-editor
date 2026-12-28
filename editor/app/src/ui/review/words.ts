// Review's words and colours. What it says comes from the log and the planner: what happened, not whose fault it was.

import type { Cause, Loss, TimedStep } from "../../match/lost.ts";
import type { Why } from "../../match/why.ts";
import { indexAt } from "../../match/readMatch.ts";
import type { Series } from "../../match/worker.ts";

/** As --wait, --slow and --longer in review.css. */
export const COLOUR: Record<Cause, string> = { wait: "#ffc46b", slow: "#b79cff", longer: "#ff9088" };
export const CAUSE: Record<Cause, string> = { wait: "waiting", slow: "slow drive", longer: "longer way" };

/** The space holds a number and its unit on one line, here and below. */
export const secondsText = (s: number) => `${s.toFixed(1)}\u00a0s`;

export function clock(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds + 1e-6));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

const mean = (v: readonly number[]) => v.reduce((a, b) => a + b, 0) / v.length;

export function lowestBattery(battery: Series | null, steps: readonly { readonly from: number; readonly to: number }[]): number | null {
  if (!battery || battery.t.length === 0) return null;
  let low = Infinity;
  for (const s of steps) for (let i = indexAt(battery.t, s.from); i < battery.t.length && battery.t[i]! <= s.to; i++) low = Math.min(low, battery.v[i]!);
  return Number.isFinite(low) && low > 0 ? low : null;
}

/** Under this a drive is short of battery, volts: the motors have a quarter less to push with. */
const LOW_BATTERY = 9.5;

/** What the log says about some losses of one kind. */
export function reason(cause: Cause, kind: TimedStep["kind"], steps: readonly TimedStep[], why: Why | null, after: readonly (number | null)[], battery: Series | null): string {
  const some = steps.length > 1;
  if (cause === "wait") {
    if (kind === "drive") return "It stood still on the way.";
    const seen = after.filter((a) => a !== null);
    if (why && seen.length > 0) return `${why.signal.name} turned true ${secondsText(mean(seen))} after arriving${some ? ", on average" : ""}.`;
    return "Longer than your quicker stops of this kind.";
  }
  const drives = steps.filter((s) => s.drive);
  if (drives.length === 0) return "Slower than your quickest one.";
  if (cause === "longer") return `It went ${some ? "up to " : ""}${Math.max(...drives.map((s) => s.wideMeters)).toFixed(1)}\u00a0m wide of the quickest way.`;
  const [did, could] = [mean(drives.map((s) => s.topSpeed)), mean(drives.map((s) => s.drive!.topSpeed))];
  const low = lowestBattery(battery, steps);
  const volts = low !== null && low < LOW_BATTERY ? ` The battery fell to ${low.toFixed(1)}\u00a0V.` : "";
  return (could - did > 0.2 ? `It reached ${did.toFixed(1)}\u00a0m/s; the quickest reaches ${could.toFixed(1)}\u00a0m/s.` : "Its top speed was fine: the time went speeding up, turning or settling.") + volts;
}

export const lossReason = (l: Loss, why: Why | null, battery: Series | null) => reason(l.cause, l.kind, l.steps.map((s) => s.step), why, why?.after ?? [], battery);
