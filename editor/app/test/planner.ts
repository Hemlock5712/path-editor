// The robot's planner for tests, one kept per robot, outline and field (as compute/optimiserWorker.ts does).
import { rust, RustPosePlanner } from "../../core/src/index.ts";

const kept = new Map<string, RustPosePlanner>();

export function plannerFor(numbers: number[]): RustPosePlanner {
  const key = numbers.join();
  const planner = kept.get(key) ?? new RustPosePlanner(rust(), numbers);
  kept.set(key, planner);
  return planner;
}
