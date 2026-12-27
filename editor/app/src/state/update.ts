// Whether a newer Myelin is out than the one open. Opening the app gets the newest by itself (sw-plugin.ts); one left open
// looks now and then, and when it is looked at again, and the top bar then has a button to load it.

import { createStore } from "./store.ts";

export const update = createStore<{ readonly ready: boolean }>({ ready: false });

const EVERY_MS = 30 * 60_000;
/** Coming back to the window looks again, but not more often than this. */
const LEAST_MS = 20_000;

/** The script and styles a page is made of: version.json lists the newest's. */
const mine = () => new Set([...document.querySelectorAll<HTMLElement>('script[type="module"][src], link[rel="stylesheet"][href]')].map((e) => new URL(e.getAttribute("src") ?? e.getAttribute("href")!, location.href).pathname));

let looked = 0;
async function look(): Promise<void> {
  if (update.get().ready || !navigator.onLine || Date.now() - looked < LEAST_MS) return;
  looked = Date.now();
  try {
    const { files } = (await (await fetch("/version.json", { cache: "no-store" })).json()) as { files: string[] };
    const here = mine();
    if (files.length > 0 && files.some((f) => !here.has(f))) update.set({ ready: true });
  } catch {
    // offline, or a site from before it had one
  }
}

export function watchForUpdates(): void {
  setInterval(() => void look(), EVERY_MS);
  document.addEventListener("visibilitychange", () => document.visibilityState === "visible" && void look());
  window.addEventListener("focus", () => void look());
  window.addEventListener("online", () => void look());
  // a part of this version that is gone from the site
  window.addEventListener("vite:preloadError", () => update.set({ ready: true }));
}

/** Loads it. The browser asks first if there are unsaved changes. */
export const loadUpdate = () => location.reload();
