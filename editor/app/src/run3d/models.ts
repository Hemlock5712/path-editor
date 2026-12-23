// The Run page's robot and field models, in AdvantageScope's folder format (config.json, model.glb, and
// model_0.glb onwards for the parts that move). They come from a folder the user picks, which never leaves
// their computer, or in development from AdvantageScope's own folders (advantagescope-dev.ts). The slimmed
// models are kept in IndexedDB, so the next visit shows them at once.

import { createStore } from "../state/store.ts";
import type { CondensedMesh, CondenseOptions } from "./condense.ts";
import type { ModelAnswer, ModelJob } from "./modelWorker.ts";

export interface Turn {
  readonly axis: "x" | "y" | "z";
  readonly degrees: number;
}

interface AssetConfig {
  readonly name: string;
  readonly rotations?: readonly Turn[];
  readonly position?: readonly [number, number, number];
  readonly components?: readonly { readonly zeroedRotations?: readonly Turn[]; readonly zeroedPosition?: readonly [number, number, number] }[];
  /** Only a field has it. */
  readonly widthInches?: number;
  readonly isFTC?: boolean;
}

export type ModelKind = "robot" | "field";

/** An asset folder that could be loaded: its config, and where its .glb files are. */
export interface Asset {
  readonly kind: ModelKind;
  readonly name: string;
  readonly config: AssetConfig;
  /** By file name: a picked file, or a URL. */
  readonly files: Readonly<Record<string, Blob | string>>;
  /** Changes when the files do. */
  readonly signature: string;
}

export interface Model {
  readonly kind: ModelKind;
  readonly name: string;
  readonly signature: string;
  readonly config: AssetConfig;
  readonly base: CondensedMesh;
  readonly parts: readonly CondensedMesh[];
}

export interface Loading {
  readonly name: string;
  readonly done: number;
  readonly of: number;
}

export interface ModelsState {
  readonly robot: Model | null;
  readonly field: Model | null;
  readonly loadingRobot: Loading | null;
  readonly loadingField: Loading | null;
  /** Assets there are to choose from without picking a folder. */
  readonly found: readonly Asset[];
  readonly error: string | null;
}

export const models = createStore<ModelsState>({ robot: null, field: null, loadingRobot: null, loadingField: null, found: [], error: null });

/** Raise when condense.ts or the options below change what a file turns into. */
const VERSION = 3;
const OPTIONS: Record<ModelKind, CondenseOptions> = {
  robot: { errorMeters: 0.002, smallestMeters: 0.015 },
  field: { errorMeters: 0.006, smallestMeters: 0.05 },
};
const WORKERS = 3;

// ------------------------------------------------------------------------------ the browser's copy

function database(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const open = indexedDB.open("myelin-models", 1);
    open.onupgradeneeded = () => open.result.createObjectStore("models");
    open.onsuccess = () => resolve(open.result);
    open.onerror = () => reject(open.error ?? new Error("no database"));
  });
}

async function remembered(kind: ModelKind): Promise<Model | null> {
  try {
    const db = await database();
    return await new Promise((resolve) => {
      const get = db.transaction("models").objectStore("models").get(kind);
      get.onsuccess = () => {
        const saved = get.result as { version: number; model: Model } | undefined;
        resolve(saved?.version === VERSION ? saved.model : null);
        db.close();
      };
      get.onerror = () => {
        resolve(null);
        db.close();
      };
    });
  } catch {
    return null;
  }
}

async function remember(kind: ModelKind, model: Model | null): Promise<void> {
  try {
    const db = await database();
    const write = db.transaction("models", "readwrite");
    if (model) write.objectStore("models").put({ version: VERSION, model }, kind);
    else write.objectStore("models").delete(kind);
    write.oncomplete = write.onabort = () => db.close();
  } catch {
    // no room, or a private window: it is slimmed again next time
  }
}

// ------------------------------------------------------------------------------ loading

function slim(job: ModelJob): Promise<CondensedMesh> {
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL("./modelWorker.ts", import.meta.url), { type: "module" });
    worker.onmessage = (e: MessageEvent<ModelAnswer>) => {
      worker.terminate();
      if (e.data.ok) resolve(e.data.mesh);
      else reject(new Error(e.data.error));
    };
    worker.onerror = (e) => {
      worker.terminate();
      reject(new Error(e.message || "the model reader stopped"));
    };
    worker.postMessage(job);
  });
}

const newest: Record<ModelKind, number> = { robot: 0, field: 0 };

export async function loadAsset(asset: Asset): Promise<void> {
  const { kind } = asset;
  const mine = ++newest[kind];
  const show = (loading: Loading | null) => models.set(kind === "robot" ? { loadingRobot: loading } : { loadingField: loading });
  const names = ["model.glb", ...(asset.config.components ?? []).map((_, i) => `model_${i}.glb`)];
  let done = 0;
  models.set({ error: null });
  show({ name: asset.name, done, of: names.length });
  try {
    const meshes = new Array<CondensedMesh>(names.length);
    const queue = names.map((name, i) => ({ name, i }));
    const work = async () => {
      for (let next = queue.shift(); next; next = queue.shift()) {
        const source = asset.files[next.name];
        if (!source) throw new Error(`the folder has no ${next.name}`);
        meshes[next.i] = await slim({ source, options: OPTIONS[kind] });
        if (newest[kind] === mine) show({ name: asset.name, done: ++done, of: names.length });
      }
    };
    await Promise.all(Array.from({ length: WORKERS }, work));
    if (newest[kind] !== mine) return;
    const model: Model = { kind, name: asset.name, signature: asset.signature, config: asset.config, base: meshes[0]!, parts: meshes.slice(1) };
    models.set({ [kind]: model });
    await remember(kind, model);
  } catch (e) {
    if (newest[kind] === mine) models.set({ error: `Couldn't load ${asset.name}: ${e instanceof Error ? e.message : String(e)}` });
  } finally {
    if (newest[kind] === mine) show(null);
  }
}

/** Back to the plain robot or field. */
export function clearModel(kind: ModelKind): void {
  newest[kind]++;
  models.set(kind === "robot" ? { robot: null, loadingRobot: null } : { field: null, loadingField: null });
  void remember(kind, null);
}

export function assetFrom(config: AssetConfig, files: Asset["files"], signature: string): Asset {
  return { kind: config.widthInches === undefined ? "robot" : "field", name: config.name, config, files, signature };
}

/** Loads the robot and the field found in a picked folder: an asset folder, or one that holds several. */
export async function loadPicked(list: FileList): Promise<void> {
  const folders = new Map<string, File[]>();
  for (const f of list) {
    const folder = f.webkitRelativePath.split("/").slice(0, -1).join("/");
    folders.set(folder, [...(folders.get(folder) ?? []), f]);
  }
  const assets: Asset[] = [];
  for (const files of folders.values()) {
    const config = files.find((f) => f.name === "config.json");
    if (!config || !files.some((f) => f.name === "model.glb")) continue;
    try {
      const signature = files.map((f) => `${f.name}:${f.size}:${f.lastModified}`).sort().join("|");
      assets.push(assetFrom(JSON.parse(await config.text()) as AssetConfig, Object.fromEntries(files.map((f) => [f.name, f])), signature));
    } catch {
      // not an asset's config
    }
  }
  if (assets.length === 0) {
    models.set({ error: "That folder has no AdvantageScope model in it (a config.json beside a model.glb)." });
    return;
  }
  models.set((s) => ({ found: [...assets, ...s.found.filter((a) => !assets.some((b) => b.kind === a.kind && b.name === a.name))] }));
  await Promise.all((["robot", "field"] as const).map((kind) => assets.find((a) => a.kind === kind)).map((a) => a && loadAsset(a)));
}

let started = false;

/** On the first visit to the Run page: last time's models, or in development the ones AdvantageScope has. */
export async function startModels(): Promise<void> {
  if (started) return;
  started = true;
  const [robot, field] = await Promise.all([remembered("robot"), remembered("field")]);
  models.set({ robot, field });
  if (!import.meta.env.DEV) return;
  try {
    const listed = (await (await fetch("/@advantagescope/index.json")).json()) as { config: AssetConfig; files: Record<string, string>; signature: string }[];
    const found = listed.filter((l) => !l.config.isFTC).map((l) => assetFrom(l.config, l.files, l.signature));
    models.set((s) => ({ found: [...s.found, ...found] }));
    // the 2026 robot and field unless another was chosen
    const first = (kind: ModelKind) => found.find((a) => a.kind === kind && a.name.startsWith("2026")) ?? null;
    for (const [kind, now] of [["robot", robot], ["field", field]] as const) {
      const asset = now ? (found.find((a) => a.kind === kind && a.name === now.name && a.signature !== now.signature) ?? null) : first(kind);
      if (asset) void loadAsset(asset);
    }
  } catch {
    // AdvantageScope isn't on this computer
  }
}
