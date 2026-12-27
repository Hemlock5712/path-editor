// What-ifs side by side: a row each, a column for each trip, and what the one picked does differently. A cell plays its
// route. Plain DOM, as the Plan page and the card Claude shows both use it (player.css).

import { SAME_SECONDS } from "./gearing.ts";
import type { Cell, Column, Comparison } from "./compare.ts";
import { el } from "./player.ts";
import type { ViewItem } from "./wire.ts";

export interface Table {
  readonly root: HTMLElement;
  /** Marks the one that is playing. */
  choose(item: ViewItem | null): void;
}

/** How much slower than the first, and which colour that is. */
function against(gap: number, same: number): HTMLElement {
  const close = Math.abs(gap) <= same;
  return el("small", { class: close ? "" : gap > 0 ? "slower" : "quicker" }, close ? "same" : `${gap > 0 ? "+" : "-"}${Math.abs(gap).toFixed(2)}`);
}

export function comparisonTable({ job, columns: whatIfs, rows: trips }: Comparison, items: readonly ViewItem[], pick: (item: ViewItem) => void): Table {
  const buttons = new Map<string, HTMLButtonElement>();
  const said = el("p", { class: "v-why", "aria-live": "polite" });
  const speeds = whatIfs.some((w) => Math.abs(w.allowed - whatIfs[0]!.allowed) > 0.05);

  const cell = (c: Cell | null, first: Cell | null, i: number) => {
    if (c === null) return el("td", {}, el("span", { class: "v-none" }, "not used"));
    const item = items.find((x) => x.id === c.item);
    if (c.seconds === null || !item) return el("td", {}, el("span", { class: "v-none bad" }, "no way"));
    const more = job === "auto" && first ? c.pickups - first.pickups : 0;
    const button = el(
      "button",
      { type: "button", "aria-pressed": "false", click: () => pick(item) },
      el("b", {}, `${c.seconds.toFixed(2)} s`),
      job === "auto" && el("small", { class: more < 0 ? "slower" : more > 0 ? "quicker" : "" }, `${c.pickups} ${c.pickups === 1 ? "pickup" : "pickups"}`),
      i > 0 && more === 0 && first?.seconds != null && against(c.seconds - first.seconds, SAME_SECONDS),
    );
    buttons.set(item.id, button);
    return el("td", {}, button);
  };
  const total = ({ total: seconds, cutOff, gap, shared }: Column, i: number) =>
    el(
      "td",
      { class: "v-total" },
      cutOff > 0 ? el("span", { class: "v-none bad" }, `can't do ${cutOff}`) : seconds !== null && el("b", {}, `${seconds.toFixed(2)} s`),
      i > 0 && shared > 0 && against(gap, SAME_SECONDS * shared),
      i > 0 && shared > 0 && shared < trips.length && el("small", {}, `on ${shared}`),
    );
  const rows = whatIfs.map((w, i) =>
    el(
      "tr",
      {},
      el("th", { scope: "row" }, w.name, el("small", {}, w.changes.filter((c) => !c.endsWith(":1 gearing") || !w.name.includes(c.slice(0, -8))).join(", ") || (i === 0 ? "your robot" : "nothing changed"))),
      ...trips.map((t) => cell(t.cells[i]!, t.cells[0]!, i)),
      trips.length > 1 && total(w, i),
      speeds && el("td", { class: "v-speed" }, `${w.allowed.toFixed(1)} m/s`),
    ),
  );
  const head = (name: string) => el("th", { scope: "col" }, name);
  const root = el(
    "div",
    { class: "v-compare" },
    el(
      "div",
      { class: "v-table" },
      el("table", {}, el("thead", {}, el("tr", {}, el("td", {}), ...trips.map((t) => head(t.label)), trips.length > 1 && head("All of them"), speeds && head("Top speed"))), el("tbody", {}, ...rows)),
    ),
    said,
  );
  return {
    root,
    choose(item) {
      for (const [id, b] of buttons) b.setAttribute("aria-pressed", String(id === item?.id));
      const at = item?.whatIf;
      rows.forEach((r, i) => r.classList.toggle("on", i === at?.column));
      const chosen = at && trips[at.row]?.cells[at.column];
      const first = whatIfs[0]!.name;
      said.replaceChildren(
        ...(!item || !at || !chosen
          ? []
          : [el("b", {}, `${item.title}: `), at.column === 0 ? "what the others are compared with." : chosen.why.length > 0 ? `${chosen.why.join("; ")}.` : trips[at.row]!.cells[0]?.seconds == null ? `"${first}" has no way to do this.` : `drives the same as "${first}".`]),
      );
    },
  };
}
