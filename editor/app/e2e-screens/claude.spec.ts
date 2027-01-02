// The clips on the documentation site's Claude page: the real Plan page with Claude's real server (editor/mcp, built) on the
// other end. The spec asks what Claude would ask it. Saved to docs/public/clips/.
//
//   npm --prefix ../mcp run build && npx playwright test --config playwright.screens.config.ts claude.spec

import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { SIZE, on, record, tool } from "./recorder.ts";

const SLOW = { timeout: 45_000 };

test.use({ viewport: SIZE });
test.describe.configure({ mode: "parallel", timeout: 90_000 });

async function withClaude(page: Page, index: number, run: (claude: any) => Promise<void>) {
  // by a name TypeScript doesn't follow: the editor builds without editor/mcp's packages
  const helper = "../../mcp/test/claude.ts";
  const { startClaude } = await import(helper);
  const home = await mkdtemp(join(tmpdir(), "myelin-clip-"));
  const port = 20_000 + ((process.pid + index) % 20_000);
  const claude = await startClaude({ home, cwd: home, port });
  try {
    await page.addInitScript((p) => {
      localStorage.setItem("pathEditor.quickStartSeen", "1");
      localStorage.setItem("pathEditor.claudePort", String(p));
    }, port);
    await page.goto("/", { waitUntil: "domcontentloaded" });
    await page.getByTestId("page-plan").click();
    await expect(page.getByTestId("claude")).toBeVisible();
    await page.waitForTimeout(2500); // the field's picture
    await run(claude);
  } finally {
    await claude.close();
    await rm(home, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
}

test("connect the Plan page to Claude", async ({ page }, info) => {
  await withClaude(page, info.workerIndex, async () => {
    await record(page, "claude-connect", async () => {
      await tool(page, "claude");
      await page.waitForTimeout(900);
      await tool(page, "plan-claude");
      await expect(page.getByTestId("plan-claude")).toContainText("Claude connected", SLOW);
    });
  });
});

test("the fastest cycle from the middle", async ({ page }, info) => {
  await withClaude(page, info.workerIndex, async (claude) => {
    await page.getByTestId("claude").click();
    await page.getByTestId("plan-claude").click();
    await expect(page.getByTestId("plan-claude")).toContainText("Claude connected", SLOW);
    await page.keyboard.press("Escape");
    await expect(async () => expect((await claude.call("see_plan_page")).text).not.toContain("No Plan page")).toPass(SLOW);
    await record(page, "claude-cycle", async () => {
      const told = await claude.call("find_cycles", { score: ["upper shot", "front shot", "lower shot"], pickup: ["upper middle", "middle", "lower middle"] });
      console.log(told.text);
      const items = page.locator(".plan-item");
      await expect(items.first()).toBeVisible(SLOW);
      await page.waitForTimeout(5500);
      await on(page, items.nth(1));
      await page.waitForTimeout(3000);
    });
  });
});
