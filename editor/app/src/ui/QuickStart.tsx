// The first-run quick start: how to draw a swerve path in six lines. Shown over the field until it is
// dismissed (remembered in this browser), and always at the top of the help dialog.

import { createStore, useStore } from "../state/store.ts";

export const QUICK_START: readonly string[] = [
  "Draw (W, on for a new path): each click on the field adds the next point (after a robot you clicked, or on the end); Esc or right-click when done. Select (V): click and drag what is there; a click never adds a point.",
  "Every point is a robot pose: drag the knob on its ring to turn it (15° steps; Alt turns freely).",
  "Points without a heading are pass-through: the robot blends between the set ones.",
  "Drag the path to insert a point; right-click a point to set its heading, lock it or delete it.",
  "Everything else is a tool on the left: click it, then the field (Esc cancels). Drag the tools into the order you like. Q and E turn the selected point 5°.",
  "Optimise path reshapes the curves and speeds and leaves your points where they are; lock a point to keep it put even when it may move them.",
];

/** The same with fingers, for a phone or a tablet. */
export const QUICK_START_TOUCH: readonly string[] = [
  "Draw: each tap on the field adds the next point. Select: tap or drag what is there.",
  "Two fingers zoom and move the field. One finger moves it where there is nothing to drag.",
  "Every point is a robot pose: drag the knob on its ring to turn it. Points without a heading are pass-through.",
  "Drag the path to insert a point. Hold a finger on a point to set its heading, lock it or delete it.",
  "For the other tools, tap the tool, then the field.",
  "Optimise path reshapes the curves and speeds and leaves your points where they are.",
];
const touch = () => typeof matchMedia === "function" && matchMedia("(hover: none) and (pointer: coarse)").matches;

const SEEN_KEY = "pathEditor.quickStartSeen";

function seen(): boolean {
  try {
    return localStorage.getItem(SEEN_KEY) === "1";
  } catch {
    return false;
  }
}

/** The quick-start list, for the overlay and the help dialog. */
export function QuickStartList() {
  return (
    <ol className="quick-start-list">
      {(touch() ? QUICK_START_TOUCH : QUICK_START).map((line) => (
        <li key={line}>{line}</li>
      ))}
    </ol>
  );
}

const overlay = createStore({ open: !seen() });

/** Shows the quick start over the field again (Robot page, Editor). */
export function showQuickStart(): void {
  overlay.set({ open: true });
}

/** The first-run card over the field; "Got it" hides it for good (the Robot page or ? show it again). */
export function QuickStartOverlay() {
  const open = useStore(overlay, (s) => s.open);
  if (!open) return null;
  const dismiss = () => {
    try {
      localStorage.setItem(SEEN_KEY, "1");
    } catch {
      // private mode: it shows again next time
    }
    overlay.set({ open: false });
  };
  return (
    <div className="quick-start" role="dialog" aria-label="Quick start" data-testid="quick-start">
      <h2>Quick start</h2>
      <QuickStartList />
      <button type="button" className="btn primary" onClick={dismiss} data-testid="quick-start-dismiss">
        Got it
      </button>
    </div>
  );
}
