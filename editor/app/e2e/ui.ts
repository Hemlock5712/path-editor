// Getting to the controls that live in a menu or in the lists panel.

import { expect, type Page } from "@playwright/test";

/** Where a field point is on the page, once the field is drawn and has stayed put for three frames: a slow computer is
 *  still moving it when the test asks. */
export async function pointOnField(page: Page, x: number, y: number): Promise<{ x: number; y: number }> {
  await expect(page.getByTestId("field")).toBeVisible();
  let at: { x: number; y: number } | null = null;
  // (waitForFunction takes an async function's promise for its answer)
  const look = () =>
    page.evaluate(async ([fx, fy]) => {
      const now = () => {
        const p = (window as unknown as { pathEditorTest: { toCanvas(x: number, y: number): [number, number] | null } }).pathEditorTest.toCanvas(fx!, fy!);
        const box = document.querySelector('[data-testid="field"]')?.getBoundingClientRect();
        return p && box ? { x: box.x + p[0], y: box.y + p[1] } : null;
      };
      const first = now();
      for (let i = 0; first && i < 3; i++) {
        await new Promise((done) => requestAnimationFrame(done));
        const next = now();
        if (next?.x !== first.x || next.y !== first.y) return null;
      }
      return first;
    }, [x, y]);
  await expect.poll(async () => (at = await look()), { intervals: [20] }).not.toBeNull();
  return at!;
}

/** Opens a menu (project-menu, path-menu or view-menu), does something in it, and leaves it closed. */
export async function inMenu(page: Page, menu: string, act: () => Promise<unknown>): Promise<void> {
  const button = page.getByTestId(menu);
  if ((await button.getAttribute("aria-expanded")) !== "true") await button.click();
  await act();
  await closeMenu(page, menu);
}

export async function closeMenu(page: Page, menu: string): Promise<void> {
  const button = page.getByTestId(menu);
  if ((await button.getAttribute("aria-expanded")) === "true") await page.keyboard.press("Escape");
  await expect(button).toHaveAttribute("aria-expanded", "false");
}

export const clickIn = (page: Page, menu: string, testId: string) => inMenu(page, menu, () => page.getByTestId(testId).click());

/** Shows the lists panel on one of its tabs. */
export async function openList(page: Page, tab: string): Promise<void> {
  const button = page.getByTestId(`inspector-tab-${tab}`);
  const edge = page.getByTestId("lists-edge");
  if ((await edge.getAttribute("aria-expanded")) !== "true") await edge.click();
  await button.click();
}

/** Unfolds the rest of the selected point's card. */
export async function openMore(page: Page): Promise<void> {
  const fold = page.getByTestId("card-more");
  if ((await fold.getAttribute("aria-expanded")) !== "true") await fold.click();
}

/** Puts the selected item's card away, as you would when it covers where you want to click. */
export async function closeCard(page: Page): Promise<void> {
  const close = page.getByTestId("inspector-back");
  if (await close.isVisible()) await close.click();
}

/** Runs in the page before the app: window.showDirectoryPicker returns a folder kept in localStorage. */
export function installMockFolder(): void {
  const KEY = "mockFolder";
  const load = (): Record<string, string> => JSON.parse(localStorage.getItem(KEY) ?? "{}");
  const store = (files: Record<string, string>) => localStorage.setItem(KEY, JSON.stringify(files));
  const notFound = () => new DOMException("not found", "NotFoundError");

  const fileHandle = (path: string, name: string) => ({
    kind: "file" as const,
    name,
    async getFile() {
      const text = load()[path];
      if (text === undefined) throw notFound();
      return new File([text], name);
    },
    async createWritable() {
      let text = "";
      return {
        async write(data: string) {
          text += data;
        },
        async close() {
          const files = load();
          files[path] = text;
          store(files);
        },
      };
    },
  });

  const dirHandle = (prefix: string, name: string): unknown => ({
    kind: "directory" as const,
    name,
    async getDirectoryHandle(child: string, options?: { create?: boolean }) {
      const p = `${prefix}${child}/`;
      const exists = Object.keys(load()).some((k) => k.startsWith(p));
      if (!exists && !options?.create) throw notFound();
      return dirHandle(p, child);
    },
    async getFileHandle(child: string, options?: { create?: boolean }) {
      const p = `${prefix}${child}`;
      if (load()[p] === undefined && !options?.create) throw notFound();
      return fileHandle(p, child);
    },
    async removeEntry(child: string) {
      const files = load();
      if (files[`${prefix}${child}`] === undefined) throw notFound();
      delete files[`${prefix}${child}`];
      store(files);
    },
    async *entries() {
      const seen = new Set<string>();
      for (const k of Object.keys(load())) {
        if (!k.startsWith(prefix)) continue;
        const rest = k.slice(prefix.length);
        const part = rest.split("/")[0]!;
        if (seen.has(part)) continue;
        seen.add(part);
        yield [part, rest.includes("/") ? dirHandle(`${prefix}${part}/`, part) : fileHandle(k, part)];
      }
    },
  });

  (window as unknown as { showDirectoryPicker: () => Promise<unknown> }).showDirectoryPicker = async () => dirHandle("", "robot-project");
}

export async function folderFile(page: Page, path: string): Promise<string | undefined> {
  return page.evaluate((p) => (JSON.parse(localStorage.getItem("mockFolder") ?? "{}") as Record<string, string>)[p], path);
}
