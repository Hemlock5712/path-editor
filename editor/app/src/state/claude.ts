// The Plan page's live link to Claude: Myelin's server for Claude (editor/mcp/src/link.ts) runs on this computer and answers
// at 127.0.0.1. The page sends it what it has, and gets Claude's plans and settings as they come.

import { version as NEWEST } from "../../../mcp/package.json" with { type: "json" };
import { localAccess } from "../nt4/localAccess.ts";
import { CLAUDE_PORT, PROTOCOL, type PageState } from "../plan/board.ts";
import { pack, unpack, type ViewData } from "../plan/wire.ts";
import { lineupWords } from "../plan/lineup.ts";
import { marksWords } from "../plan/marks.ts";
import { predictionWords, predictor } from "../plan/predict.ts";
import { WHENS } from "../plan/matchMap.ts";
import type { Setup } from "../plan/setup.ts";
import { alliances, takeSetups } from "./alliances.ts";
import { editor } from "./editor.ts";
import { inputs, moved, onShow, plan, planProject, showClaudes, takeBoard } from "./plan.ts";
import { session } from "./session.ts";
import { createStore } from "./store.ts";

export interface ClaudeState {
  readonly state: "off" | "connecting" | "on" | "lost";
  /** Why it isn't on, or what the browser will ask. */
  readonly message: string | null;
  /** What Claude is working out now. */
  readonly busy: string | null;
  /** A newer Myelin for Claude is out than the one connected. The site serves the page and that file from one commit. */
  readonly old: boolean;
  /** How that one gets here: it is fetched and waits for a restart, it is on its way, or the user installs it. */
  readonly update: Update;
}

type Update = "restart" | "coming" | "install";

export const claude = createStore<ClaudeState>({ state: "off", message: null, busy: null, old: false, update: "install" });

/** Connected, also while it is away for a moment. */
export const isLinked = ({ state }: ClaudeState) => state === "on" || state === "lost";

const WANTED = "pathEditor.claude";
/** Tests put the port elsewhere. */
const PORT = "pathEditor.claudePort";
const remember = (on: boolean) => {
  try {
    if (on) localStorage.setItem(WANTED, "1");
    else localStorage.removeItem(WANTED);
  } catch {
    // not remembered
  }
};
const stored = (key: string) => {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
};
const address = () => `http://127.0.0.1:${Number(stored(PORT)) || CLAUDE_PORT}`;

const NOT_THERE = "Couldn't find Claude on this computer. Open Claude with Myelin added to it, then try again.";
/** The two send each other different things: the older one is to be updated. */
const mismatch = (theirs: number, update: Update) =>
  theirs > PROTOCOL
    ? "This page is out of date. Reload it."
    : `Myelin in Claude is out of date. ${{ restart: "Close Claude fully and open it again.", coming: "It updates itself: in a few minutes, close Claude fully and open it again.", install: "Add it to Claude again." }[update]}`;
/** What its launcher says (editor/mcp/src/launcher.ts). One without a launcher says nothing. */
const UPDATES: Record<string, Update> = { ready: "restart", auto: "coming" };

/** Whether one version, such as 0.3.1, comes before another. */
export function before(a: string, b: string): boolean {
  const [x, y] = [a, b].map((v) => v.split(".").map(Number)) as [number[], number[]];
  const at = y.findIndex((n, i) => n !== (x[i] ?? 0));
  return at >= 0 && (x[at] ?? 0) < y[at]!;
}

let events: EventSource | null = null;
let timer = 0;

function pageState(): PageState {
  const { view } = editor.get();
  const { board, item, shown, from } = plan.get();
  const { code, event, lineup, part, show, when, marks, ...rest } = alliances.get();
  const off = [...lineup.ours, ...lineup.theirs].map((s) => s.team).filter((t) => rest.off.includes(t));
  const teleop = `teleop, ${{ time: "heat maps", shots: "shots", trips: "trips" }[show]}, ${WHENS.find((w) => w.value === when)!.label.toLowerCase()}${off.length > 0 ? `, without ${off.join(", ")}` : ""}`;
  const { robot, field, namedPoints, settings } = planProject();
  return {
    protocol: PROTOCOL,
    board,
    project: { robot, field, namedPoints, settings, label: session.get().files?.label ?? null, alliance: view.alliance },
    looking: onShow(plan.get()) === "match" ? code ? [lineupWords(code, lineup), part === "auto" ? "autos playing" : teleop, marksWords(marks[part], [...lineup.ours, ...lineup.theirs]), event && predictionWords(predictor(event).predict(lineup.ours.map((s) => s.team), lineup.theirs.map((s) => s.team))).replace(/^(?=.)/, "predicted ")].filter(Boolean).join("; ") : null : item && shown ? `${item.title}, ${item.note}${from === inputs() ? "" : from === null ? ", planned with another robot or field than what is open" : ", before the robot or field changed"}${moved(shown) ? `, before "${moved(shown)}" moved` : ""}` : null,
    event: code || null,
  };
}

let sent = "";
function send(): void {
  const state = pack(pageState());
  if (state === sent) return;
  sent = state;
  fetch(`${address()}/page`, { method: "POST", headers: { "content-type": "application/json" }, body: state }).then(
    (r) => {
      if (r.status === 400) disconnect("Claude couldn't read this page. Reload it, and add Myelin to Claude again.");
    },
    () => {
      sent = ""; // it went away: the stream says so too, and this goes again when it is back
    },
  );
}
const sendSoon = () => {
  if (claude.get().state !== "on") return;
  clearTimeout(timer);
  timer = window.setTimeout(send, 120);
};
plan.subscribe(sendSoon);
alliances.subscribe(sendSoon);
editor.subscribe(sendSoon);
session.subscribe(sendSoon);

export async function connect(): Promise<void> {
  if (events) return;
  claude.set({ state: "connecting", message: null, busy: null });
  const access = await localAccess("localhost");
  if (access.state === "denied" || access.state === "blocked") {
    claude.set({ state: "off", message: access.state === "denied" ? "This site isn't allowed to reach apps on this computer. Allow it in the site settings (the icon left of the address bar), then connect again." : "This browser can't reach Claude from here. Use Chrome or Edge." });
    return;
  }
  if (access.state === "ask") claude.set({ message: "Your browser asks to let Myelin reach apps on this computer: allow it." });
  let reached = false;
  const stream = new EventSource(`${address()}/events`);
  events = stream;
  const on = (name: string, fn: (json: string) => void) => stream.addEventListener(name, (e) => fn((e as MessageEvent<string>).data));
  let version = "0"; // a copy from before it said
  on("version", (json) => (version = JSON.parse(json) as string));
  let update: Update = "install";
  on("update", (json) => (update = UPDATES[JSON.parse(json) as string] ?? "install"));
  on("hello", (json) => {
    const theirs = JSON.parse(json) as number;
    if (theirs !== PROTOCOL) return disconnect(mismatch(theirs, update));
    reached = true;
    remember(true);
    claude.set({ state: "on", message: null, old: before(version, NEWEST), update });
    sent = "";
    sendSoon();
  });
  // one that comes before this page has said anything is how it was: later ones are what Claude does
  on("board", (json) => takeBoard(JSON.parse(json), sent !== ""));
  on("busy", (json) => claude.set({ busy: JSON.parse(json) as string | null }));
  on("view", (json) => {
    const { id, data } = unpack<{ id: string; data: ViewData }>(json);
    showClaudes(id, data);
  });
  on("alliances", (json) => takeSetups(JSON.parse(json) as Setup[]));
  stream.onerror = () => {
    if (reached) {
      // Claude closed or is starting again: the browser keeps trying
      claude.set({ state: "lost", busy: null, message: "Lost Claude. Reconnecting when it is back." });
      if (stream.readyState === EventSource.CLOSED) disconnect("Lost Claude.");
      return;
    }
    disconnect(NOT_THERE);
  };
}

function disconnect(message: string | null = null): void {
  events?.close();
  events = null;
  clearTimeout(timer);
  claude.set({ state: "off", message, busy: null, old: false });
}

/** The user's choice: it stays off until asked for again. */
export function turnOff(): void {
  remember(false);
  disconnect();
}

/** Back to how it was last time, quietly: only when the browser won't ask anything. */
export async function reconnect(): Promise<void> {
  if (!stored(WANTED) || claude.get().state !== "off" || (await localAccess("localhost")).state !== "fine") return;
  await connect();
  // not there this time: no complaint, as nobody asked
  const quiet = claude.subscribe(() => {
    const { state, message } = claude.get();
    if (state === "connecting") return;
    quiet();
    if (state === "off" && message === NOT_THERE) claude.set({ message: null });
  });
}
