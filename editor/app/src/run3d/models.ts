// The 3D view's robot and field models, in AdvantageScope's folder format (config.json, model.glb, and
// model_0.glb onwards for the parts that move), or a robot as one .glb from CAD. The user picks them and they never
// leave their computer. In development they also come from AdvantageScope's own folders (advantagescope-dev.ts).
// A plain swerve drive (chassis.ts) is shown until another is chosen; team 5712's robot ships with the editor as one to
// choose. The slimmed models are kept in IndexedDB, so the next visit shows them at once.

import { createStore } from "../state/store.ts";
import type { CondensedMesh, CondenseOptions } from "./condense.ts";
import { placePlain } from "./plainGlb.ts";
import robotUrl from "./robots/2026.robot?url";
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
  /** A .glb picked on its own: how far it is turned to face forward, degrees (plainGlb.ts places it). */
  readonly plainFrontDegrees?: number;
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
  /** It ships with the editor, as one file (pack.ts). */
  readonly packed?: string;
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

/** Team 5712's robot, from tools/pack-robot.mjs. */
export const OUR_ROBOT: Asset = { kind: "robot", name: "5712's 2026 robot", config: { name: "5712's 2026 robot" }, files: {}, signature: robotUrl, packed: robotUrl };

export const models = createStore<ModelsState>({ robot: null, field: null, loadingRobot: null, loadingField: null, found: [OUR_ROBOT], error: null });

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

/** The choice of our robot, kept as a word: its file ships with the editor. */
const OURS = "ours";
type Choice = Model | typeof OURS | null;

/** Last time's choice: null if the plain one was, undefined if nothing was. */
async function remembered(kind: ModelKind): Promise<Choice | undefined> {
  try {
    const db = await database();
    return await new Promise((resolve) => {
      const get = db.transaction("models").objectStore("models").get(kind);
      get.onsuccess = () => {
        const saved = get.result as { version: number; model: Choice } | undefined;
        resolve(saved?.version === VERSION ? saved.model : undefined);
        db.close();
      };
      get.onerror = () => {
        resolve(undefined);
        db.close();
      };
    });
  } catch {
    return undefined;
  }
}

/** Keeps the choice: null for the plain one. */
async function remember(kind: ModelKind, model: Choice): Promise<void> {
  try {
    const db = await database();
    const write = db.transaction("models", "readwrite");
    write.objectStore("models").put({ version: VERSION, model }, kind);
    write.oncomplete = write.onabort = () => db.close();
  } catch {
    // no room, or a private window: it is slimmed again next time
  }
}

// ------------------------------------------------------------------------------ loading

function read(job: ModelJob): Promise<Extract<ModelAnswer, { ok: true }>> {
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL("./modelWorker.ts", import.meta.url), { type: "module" });
    worker.onmessage = (e: MessageEvent<ModelAnswer>) => {
      worker.terminate();
      if (e.data.ok) resolve(e.data);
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

/** A .glb picked on its own has no placement in its config: it comes from the model. */
function placed(config: AssetConfig, base: CondensedMesh): AssetConfig {
  return config.plainFrontDegrees === undefined ? config : { ...config, ...placePlain(base, config.plainFrontDegrees) };
}

export async function loadAsset(asset: Asset): Promise<void> {
  const { kind } = asset;
  const mine = ++newest[kind];
  const show = (loading: Loading | null) => models.set(kind === "robot" ? { loadingRobot: loading } : { loadingField: loading });
  const names = asset.packed ? ["model"] : ["model.glb", ...(asset.config.components ?? []).map((_, i) => `model_${i}.glb`)];
  let done = 0;
  models.set({ error: null });
  show({ name: asset.name, done, of: names.length });
  try {
    if (asset.packed) {
      const { meshes, config } = await read({ source: asset.packed });
      if (newest[kind] !== mine) return;
      const base = meshes[0]!;
      models.set({ [kind]: { kind, name: asset.name, signature: asset.signature, config: { ...(config as AssetConfig), name: asset.name }, base, parts: meshes.slice(1) } });
      await remember(kind, OURS);
      return;
    }
    const meshes = new Array<CondensedMesh>(names.length);
    const queue = names.map((name, i) => ({ name, i }));
    const work = async () => {
      for (let next = queue.shift(); next; next = queue.shift()) {
        const source = asset.files[next.name];
        if (!source) throw new Error(`the folder has no ${next.name}`);
        meshes[next.i] = (await read({ source, options: OPTIONS[kind] })).meshes[0]!;
        if (newest[kind] === mine) show({ name: asset.name, done: ++done, of: names.length });
      }
    };
    await Promise.all(Array.from({ length: WORKERS }, work));
    if (newest[kind] !== mine) return;
    const model: Model = { kind, name: asset.name, signature: asset.signature, config: placed(asset.config, meshes[0]!), base: meshes[0]!, parts: meshes.slice(1) };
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

/** Loads one .glb as the robot, as CAD exports it. */
export async function loadGlb(file: File): Promise<void> {
  if (!/\.glb$/i.test(file.name)) {
    models.set({ error: `${file.name} isn't a .glb file. Export the robot as GLB.` });
    return;
  }
  const config: AssetConfig = { name: file.name.replace(/\.glb$/i, ""), plainFrontDegrees: 0 };
  const asset = assetFrom(config, { "model.glb": file }, `${file.name}:${file.size}:${file.lastModified}`);
  models.set((s) => ({ found: [asset, ...s.found.filter((a) => a.kind !== "robot" || a.name !== asset.name)] }));
  await loadAsset(asset);
}

/** Turns a robot picked as a .glb so another side of its CAD is the front. */
export function setPlainFront(degrees: number): void {
  const { robot } = models.get();
  if (robot?.config.plainFrontDegrees === undefined) return;
  const turned: Model = { ...robot, config: placed({ ...robot.config, plainFrontDegrees: degrees }, robot.base) };
  models.set({ robot: turned });
  void remember("robot", turned);
}

let started: Promise<void> | null = null;

/** The models the 3D view opens with, once they are ready: last time's, else the plain ones; in development, also the field AdvantageScope has. */
export function startModels(): Promise<void> {
  return (started ??= firstModels());
}

async function firstModels(): Promise<void> {
  const [chosen, chosenField] = await Promise.all([remembered("robot"), remembered("field")]);
  const robot = chosen === OURS ? null : chosen;
  const field = chosenField === OURS ? null : chosenField; // (only a robot ships)
  models.set({ robot: robot ?? null, field: field ?? null });
  await Promise.all([chosen === OURS && loadAsset(OUR_ROBOT), import.meta.env.DEV && advantageScopeModels(robot, field)]);
}

async function advantageScopeModels(robot: Model | null | undefined, field: Model | null | undefined): Promise<void> {
  try {
    const listed = (await (await fetch("/@advantagescope/index.json")).json()) as { config: AssetConfig; files: Record<string, string>; signature: string }[];
    const found = listed.filter((l) => !l.config.isFTC).map((l) => assetFrom(l.config, l.files, l.signature));
    models.set((s) => ({ found: [...s.found, ...found] }));
    // the 2026 field unless another was chosen
    const firstField = found.find((a) => a.kind === "field" && a.name.startsWith("2026"));
    const loads: Promise<void>[] = [];
    for (const [kind, now] of [["robot", robot], ["field", field]] as const) {
      const asset = now ? (found.find((a) => a.kind === kind && a.name === now.name && a.signature !== now.signature) ?? null) : kind === "field" && field === undefined ? firstField : null;
      if (asset) loads.push(loadAsset(asset));
    }
    await Promise.all(loads);
  } catch {
    // AdvantageScope isn't on this computer
  }
}
