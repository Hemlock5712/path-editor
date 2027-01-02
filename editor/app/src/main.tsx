import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App.tsx";
import "@fontsource-variable/figtree/index.css";
import "./theme.css";
import "./phone.css"; // last: it changes what the others say
import { loadRust } from "./compute/loadRust.ts";
import { isTauri } from "./io/native.ts";
import { watchForUpdates } from "./state/update.ts";
import { installTestHook } from "./testHook.ts";

// Read-only, for the browser tests: the active path's preview numbers and poses, unrounded
installTestHook();

// The installable app (PWA): the service worker caches the app so it opens offline. Not in development,
// not under test automation (each test starts clean).
if (import.meta.env.PROD && "serviceWorker" in navigator && !navigator.webdriver && !isTauri()) {
  window.addEventListener("load", () => void navigator.serviceWorker.register("/sw.js").catch(() => undefined));
  watchForUpdates();
}

const root = createRoot(document.getElementById("root")!);
// drawing a path needs the Rust maths
loadRust().then(
  () =>
    root.render(
      <StrictMode>
        <App />
      </StrictMode>,
    ),
  (e: Error) => root.render(<p>The editor didn't load: {e.message}. Reload the page to try again.</p>),
);
