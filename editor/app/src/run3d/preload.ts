// The 3D view's code, its field and the robot's model load in the background once the editor is up, so switching to
// 3D is instant. The switch shows how far they are, and opens when they are done (or have failed: the view says why).

import { createStore } from "../state/store.ts";
import { models, startModels } from "./models.ts";

export interface Preload {
  /** 0 to 1. */
  readonly done: number;
  readonly state: "loading" | "ready" | "failed";
}

export const preload = createStore<Preload>({ done: 0, state: "loading" });

const FIELD_PICTURE = "/field-2026.png";
let picture = FIELD_PICTURE;
/** The field's picture: the copy already downloaded, once there is one. */
export const fieldPicture = () => picture;

/** Shares of the bar, about what each takes. */
const SHARE = { code: 0.2, robot: 0.4, field: 0.4 };

let view: Promise<typeof import("../ui/editor/Run3D.tsx")> | null = null;

/** The 3D view's code (asked for again if it failed). */
export function loadView(): Promise<typeof import("../ui/editor/Run3D.tsx")> {
  view ??= import("../ui/editor/Run3D.tsx").catch((e: unknown) => {
    view = null;
    throw e;
  });
  return view;
}

async function loadPicture(progress: (share: number) => void): Promise<void> {
  const response = await fetch(FIELD_PICTURE);
  if (!response.ok || !response.body) return;
  const size = Number(response.headers.get("content-length")) || 2.5e6;
  const chunks: Uint8Array<ArrayBuffer>[] = [];
  let got = 0;
  const reader = response.body.getReader();
  for (let next = await reader.read(); !next.done; next = await reader.read()) {
    chunks.push(next.value);
    got += next.value.length;
    progress(Math.min(1, got / size));
  }
  picture = URL.createObjectURL(new Blob(chunks, { type: "image/png" }));
}

let running = false;

/** Loads everything the 3D view needs, once; after a failure, tries again. */
export async function startPreload(): Promise<void> {
  if (running || preload.get().state === "ready") return;
  running = true;
  let code = 0;
  let robot = 0;
  let field = 0;
  const show = () => preload.set((p) => ({ state: "loading", done: Math.max(p.done, SHARE.code * code + SHARE.robot * robot + SHARE.field * field) }));
  preload.set({ done: 0, state: "loading" });
  // a model being prepared: its files are the bar
  const unsubscribe = models.subscribe(() => {
    const { loadingRobot, loadingField } = models.get();
    if (loadingRobot) robot = Math.max(robot, loadingRobot.done / loadingRobot.of);
    if (loadingField) field = Math.max(field, loadingField.done / loadingField.of);
    show();
  });
  try {
    await Promise.all([
      loadView().then(() => {
        code = 1;
        show();
      }),
      startModels().then(async () => {
        robot = 1;
        show();
        if (models.get().field) return;
        // without a field model the floor is the picture; offline, the view does without it
        await loadPicture((share) => {
          field = Math.max(field, share);
          show();
        }).catch(() => undefined);
      }),
    ]);
    preload.set({ done: 1, state: "ready" });
  } catch {
    preload.set({ done: 0, state: "failed" });
  } finally {
    unsubscribe();
    running = false;
  }
}
