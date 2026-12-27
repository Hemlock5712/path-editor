// What-ifs side by side: a column each, a row for each trip, and what the one picked does differently. A cell plays its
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

export function comparisonTable({ job, columns, rows }: Comparison, items: readonly ViewItem[], pick: (item: ViewItem) => void): Table {
  const buttons = new Map<string, HTMLButtonElement>();
  const heads = columns.map((c, i) => el("th", { scope: "col" }, c.name, el("small", {}, c.changes.join(", ") || (i === 0 ? "your robot" : "nothing changed"))));
  const said = el("p", { class: "v-why", "aria-live": "polite" });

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
      {},
      cutOff > 0 ? el("span", { class: "v-none bad" }, `can't do ${cutOff}`) : seconds !== null && el("b", {}, `${seconds.toFixed(2)} s`),
      i > 0 && shared > 0 && against(gap, SAME_SECONDS * shared),
      i > 0 && shared > 0 && shared < rows.length && el("small", {}, `on ${shared}`),
    );

  const root = el(
    "div",
    { class: "v-compare" },
    el(
      "div",
      { class: "v-table" },
      el(
        "table",
        {},
        el("thead", {}, el("tr", {}, el("td", {}), ...heads)),
        el("tbody", {}, ...rows.map((r) => el("tr", {}, el("th", { scope: "row" }, r.label), ...r.cells.map((c, i) => cell(c, r.cells[0]!, i))))),
        rows.length > 1 && el("tfoot", {}, el("tr", {}, el("th", { scope: "row" }, "All of them"), ...columns.map(total))),
      ),
    ),
    said,
  );
  return {
    root,
    choose(item) {
      for (const [id, b] of buttons) b.setAttribute("aria-pressed", String(id === item?.id));
      heads.forEach((h, i) => h.classList.toggle("on", i === item?.whatIf?.column));
      const at = item?.whatIf;
      const chosen = at && rows[at.row]?.cells[at.column];
      const first = at && columns[0]!.name;
      said.replaceChildren(
        ...(!item || !chosen
          ? []
          : [el("b", {}, `${item.title}: `), at!.column === 0 ? "what the others are compared with." : chosen.why.length > 0 ? `${chosen.why.join("; ")}.` : rows[at!.row]!.cells[0]?.seconds == null ? `"${first}" has no way to do this.` : `drives the same as "${first}".`]),
      );
    },
  };
}
