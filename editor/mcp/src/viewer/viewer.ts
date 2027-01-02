// The card Claude shows: the editor's own field drawing (ui/draw.ts), playing the paths the server sends, with a form that
// saves them. It works no path maths out; the server's numbers are read by the core, as in the editor.

import { App } from "@modelcontextprotocol/ext-apps";
import type { CondensedMesh } from "../../../app/src/run3d/condense.ts";
import type { Model } from "../../../app/src/run3d/models.ts";
import { unpack as unpackRobot } from "../../../app/src/run3d/pack.ts";
import { setFieldPicture } from "../../../app/src/run3d/picture.ts";
import { createPlayer, driveSeconds, el, icon, totalSeconds, type Child } from "../../../app/src/plan/player.ts";
import { comparisonTable } from "../../../app/src/plan/table.ts";
import { teamMaps, type MapsData } from "../../../app/src/plan/teamMapView.ts";
import { Stage3D } from "../../../app/src/plan/stage3d.ts";
import { unpack, type SaveAnswer, type ViewData, type ViewItem } from "../../../app/src/plan/wire.ts";

/** The editor's typeface, base64 (build.mjs). From memory: the page's rules block fonts from anywhere else. */
declare const FIGTREE: string;
/** The field's part of the editor's picture, as a data: URL (build.mjs). */
declare const FIELD_PICTURE: string;

const root = document.getElementById("viewer")!;
const app = new App({ name: "Myelin viewer", version: "0.1.0" }, { availableDisplayModes: ["inline", "fullscreen"] });

const typeface = new FontFace("Figtree Variable", Uint8Array.from(atob(FIGTREE), (c) => c.charCodeAt(0)), { weight: "300 900" }).load().then(
  (f) => void document.fonts.add(f),
  () => {}, // the system's will do
);

const GROW = '<path d="M14 4h6v6M20 4l-7 7M10 20H4v-6M4 20l7-7" fill="none"/>';

/** Our robot for 3D, once in a page. */
let ours: Promise<Model> | null = null;
function ourRobot(): Promise<Model> {
  ours ??= readRobot().catch((e: unknown) => {
    ours = null;
    throw e;
  });
  return ours;
}
async function readRobot(): Promise<Model> {
  const r = await app.readServerResource({ uri: "myelin://robots/2026" });
  const file = r.contents[0];
  if (!file || !("blob" in file)) throw new Error("no robot came");
  const bytes = Uint8Array.from(atob(file.blob), (c) => c.charCodeAt(0));
  const { config, meshes } = (await unpackRobot(bytes.buffer)) as { config: unknown; meshes: CondensedMesh[] };
  return { kind: "robot", name: "5712's 2026 robot", signature: "", config: config as Model["config"], base: meshes[0]!, parts: meshes.slice(1) };
}

async function fieldPicture(): Promise<null> {
  const picture = new Image();
  picture.src = FIELD_PICTURE;
  await picture.decode();
  setFieldPicture(FIELD_PICTURE, { x: 0, y: 0, w: picture.naturalWidth, h: picture.naturalHeight });
  return null;
}

/** Calls one of the server's viewer tools; throws with its words when it says no. */
async function ask<T>(name: string, args: Record<string, unknown>): Promise<T> {
  const r = await app.callServerTool({ name, arguments: args });
  const said = r.content?.find((c) => c.type === "text")?.text ?? "";
  if (r.isError) throw new Error(said || "That didn't work.");
  return unpack<T>(said);
}

/** Tells Claude what the user did here, for its next answer. Not every app takes it. */
function tell(words: string): void {
  void app.updateModelContext({ content: [{ type: "text", text: words }] }).catch(() => {});
}

const message = (words: string) => root.replaceChildren(el("p", { class: "v-wait" }, words));

// ------------------------------------------------------------------------------ one plan on screen

function show(data: ViewData): () => void {
  let item = data.items[0]!;
  const player = createPlayer({
    scene: { project: data.project, alliance: data.view.alliance },
    height(width) {
      const full = app.getHostContext()?.displayMode === "fullscreen";
      return full ? Math.max(260, window.innerHeight - (root.offsetHeight - player.stage.offsetHeight)) : Math.round(Math.max(280, Math.min(width * 0.56, 640)));
    },
    three: async (host) => new Stage3D(host, { project: data.project, alliance: data.view.alliance }, { field: fieldPicture, robot: data.ourRobot ? ourRobot : null }),
  });
  const stats = el("div", { class: "stats-row" });
  const items = el("div", { class: "v-items", role: "group", "aria-label": "Cycles" });
  const saveButton = el("div", { class: "v-save-button" });
  const save = el("div", { class: "v-save" });

  const look = (i: ViewItem) => i !== item && (choose(i), player.play(), tell(`In the viewer the user is looking at ${i.title} (${i.id}).`));
  const table = data.comparison && comparisonTable(data.comparison, data.items, look);

  function choose(next: ViewItem): void {
    item = next;
    table?.choose(item);
    items.replaceChildren(
      ...data.items.map((i) => el("button", { type: "button", class: "v-item", "aria-pressed": String(i === item), click: () => look(i) }, el("b", {}, i.note), el("span", {}, i.title))),
    );
    const stat = (value: string, label: string) => el("div", { class: "stat" }, el("strong", {}, value, el("small", {}, " s")), el("span", {}, label));
    const [whole, driving] = [totalSeconds(item), driveSeconds(item)];
    stats.replaceChildren(...(item.legs.length === 0 ? [el("div", { class: "stat" }, el("strong", {}, item.note), el("span", {}, "as tracked"))] : [...(driving < whole ? [stat(whole.toFixed(2), item.before ? "in all" : "a cycle")] : []), stat(driving.toFixed(2), "driving")]));
    saveClosed();
    player.choose(item);
  }

  // ---------------------------------------------------------------- saving

  const button = (label: string, kind: string, click: () => void) => el("button", { type: "button", class: `btn ${kind}`, click }, label);

  /** The form away: the button alone, and what came of the last save. */
  function saveClosed(note: Child = null): void {
    const legs = item.legs.filter((l) => l.save !== null);
    saveButton.replaceChildren(...(legs.length > 0 && data.folder ? [button("Save as paths", "primary big", () => saveForm(legs.map((l) => l.save!.name)))] : []));
    const words = note ?? (legs.length > 0 && !data.folder ? el("p", { class: "v-muted" }, "To save this, ask Claude to open your robot project, or a folder to keep paths in.") : null);
    save.hidden = !words;
    save.replaceChildren(...(words ? [words] : []));
  }

  function saveForm(names: readonly string[], problem: string | null = null): void {
    const known = el("datalist", { id: "paths" }, ...data.folder!.paths.map((p) => el("option", { value: p })));
    const inputs = item.legs.flatMap((l) => l.save ?? []).map(({ label }, i) => ({ label, input: el("input", { value: names[i] ?? "", list: "paths", spellcheck: "false", autocomplete: "off" }) }));
    const go = () => void send(inputs.map((i) => i.input.value), null);
    for (const { input } of inputs) input.addEventListener("keydown", (e) => e.key === "Enter" && go());
    saveButton.replaceChildren();
    save.hidden = false;
    save.replaceChildren(
      el("p", { class: problem ? "v-bad" : "v-muted" }, problem ?? `${inputs.length} ${inputs.length === 1 ? "path" : "paths"}, saved in ${data.folder!.name}. Clear a name to leave that one out.`),
      ...inputs.map(({ label, input }) => el("label", {}, label, input)),
      known,
      button("Save", "primary", go),
      button("Cancel", "", () => saveClosed()),
    );
    inputs[0]?.input.focus();
  }

  async function send(names: readonly string[], seen: string | null): Promise<void> {
    for (const b of save.querySelectorAll("button")) b.disabled = true;
    const from = item;
    try {
      const a = await ask<SaveAnswer>("viewer_save", { id: from.id, names, seen });
      if (from !== item) return;
      if (a.taken) replaceQuestion(names, a);
      else saved(a);
    } catch (e) {
      if (from === item) saveForm(names, (e as Error).message);
    }
  }

  function replaceQuestion(names: readonly string[], a: SaveAnswer): void {
    const taken = a.taken!;
    save.replaceChildren(
      el("p", {}, el("b", {}, `Replace ${taken.map((q) => q.name).join(" and ")}?`)),
      ...taken.map((q) =>
        el(
          "p",
          { class: "v-muted" },
          `${q.name}: ${q.nowSeconds === null ? "doesn't plan now" : `${q.nowSeconds.toFixed(2)} s now`}, ${q.newSeconds.toFixed(2)} s new.`,
          q.loses.length > 0 && el("span", { class: "v-bad" }, ` You would lose ${q.loses.join(" and ")}.`),
          q.copies.length > 0 && ` Its linked copies change too: ${q.copies.join(", ")}.`,
        ),
      ),
      button("Use another name", "primary", () => saveForm(names)),
      button(taken.length === 1 ? "Replace it" : "Replace them", "v-replace", () => void send(names, a.seen!)),
      button("Cancel", "", () => saveClosed()),
    );
  }

  function saved(a: SaveAnswer): void {
    const names = a.saved!.join(", ");
    tell(`The user saved ${names} from the viewer.${a.also!.length > 0 ? ` Linked copies changed: ${a.also!.join(", ")}.` : ""}`);
    const words = el("p", {}, `Saved ${names}.`, a.also!.length > 0 && ` Linked copies changed too: ${a.also!.join(", ")}.`, el("span", { class: "v-muted" }, ` ${a.note ? `${a.note} ` : ""}If Myelin is open, open the project again there before saving.`));
    const undo = button("Undo", "", () => {
      undo.disabled = true;
      ask("viewer_undo", { undo: a.undo! }).then(
        () => (tell(`The user undid saving ${names}.`), saveClosed(el("p", { class: "v-muted" }, "Undone: your files are as they were."))),
        (e: Error) => saveClosed(el("p", { class: "v-bad" }, e.message)),
      );
    });
    save.replaceChildren(words, undo);
  }

  // ---------------------------------------------------------------- the card

  const canGrow = app.getHostContext()?.availableDisplayModes?.includes("fullscreen") === true;
  const grow = el("button", { type: "button", class: "icon-btn", "aria-label": "Full screen", click: () => void app.requestDisplayMode({ mode: app.getHostContext()?.displayMode === "fullscreen" ? "inline" : "fullscreen" }).catch(() => {}) }, icon(GROW));
  root.replaceChildren(
    el(
      "div",
      { class: "v-head" },
      el("div", { class: "v-brand" }, el("strong", {}, "Myelin"), el("span", { class: "project-name" }, data.folder?.name ?? "no project open")),
      el("h1", {}, data.heading === data.folder?.name ? "" : data.heading),
      canGrow && grow,
    ),
    ...(data.items.length > 1 && !table ? [items] : []),
    player.stage,
    player.bar,
    ...(table ? [table.root] : []),
    save,
  );
  player.bar.append(el("div", { class: "bottom-side" }, stats, saveButton));
  choose(item);
  if (!matchMedia("(prefers-reduced-motion: reduce)").matches) player.play();
  void typeface.then(() => player.draw());
  return () => player.dispose();
}

/** Teams' maps, which play nothing and save nothing. */
function showMaps(data: MapsData): () => void {
  const maps = teamMaps(data);
  root.replaceChildren(el("div", { class: "v-head" }, el("div", { class: "v-brand" }, el("strong", {}, "Myelin")), el("h1", {}, data.heading)), maps.root);
  maps.draw();
  void typeface.then(() => maps.draw());
  return () => maps.dispose();
}

// ------------------------------------------------------------------------------ the conversation

let stop: (() => void) | null = null;

/** The view a result names, however the app passed it on: the Claude app sends the words, Claude Code its own copy of them. */
const viewIn = (result: unknown) => /view-[0-9a-f]{8}-[0-9a-f-]{27}/.exec(JSON.stringify(result) ?? "")?.[0];

app.ontoolresult = (result) => {
  stop?.();
  stop = null;
  const id = viewIn(result);
  if (result.isError || !id) {
    message(result.content?.find((c) => c.type === "text")?.text ?? "There is nothing to show.");
    return;
  }
  ask<ViewData | MapsData>("viewer_data", { view: id }).then(
    (data) => (stop = "maps" in data ? showMaps(data) : show(data)),
    (e: Error) => message(e.message),
  );
};
app.ontoolinput = () => message("Working it out…");
app.onteardown = () => {
  stop?.();
  return {};
};
void app.connect();
