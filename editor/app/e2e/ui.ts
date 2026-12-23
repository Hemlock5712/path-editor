// Getting to the controls that live in a menu or in the lists panel.

import { expect, type Page } from "@playwright/test";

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
  if (!(await button.isVisible())) await clickIn(page, "view-menu", "lists-toggle");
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
