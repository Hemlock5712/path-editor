// 2D (draw it) or 3D (watch the simulated robot drive it), in the same place in both. 3D fills like a bar while it
// loads in the background, and can be pressed when it is ready.

import { preload, startPreload } from "../../run3d/preload.ts";
import { useStore } from "../../state/store.ts";
import { setView3d, ui } from "../../state/ui.ts";

export function ViewSwitch() {
  const on = useStore(ui, (s) => s.view3d);
  const { done, state } = useStore(preload, (s) => s);
  const loading = state === "loading";
  const percent = Math.round(100 * done);
  return (
    <div className="segmented view-switch" role="radiogroup" aria-label="Field view">
      <button type="button" role="radio" aria-checked={!on} onClick={() => setView3d(false)} data-tip="Draw the path" data-testid="view-2d">
        2D
      </button>
      <span
        className="view-3d"
        data-tip={loading ? `Loading the 3D view: ${percent} %` : state === "failed" ? "The 3D view didn't load: click to try again" : "Watch it drive"}
      >
        <button type="button" role="radio" aria-checked={on} disabled={loading} onClick={() => (state === "failed" ? void startPreload() : setView3d(true))} data-testid="view-3d">
          3D
        </button>
        {loading && (
          <span className="view-3d-bar" role="progressbar" aria-label="Loading the 3D view" aria-valuemin={0} aria-valuemax={100} aria-valuenow={percent}>
            <span style={{ width: `${percent}%` }} />
          </span>
        )}
      </span>
    </div>
  );
}
