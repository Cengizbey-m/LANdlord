import AxeBuilder from "@axe-core/playwright";
import { expect, type Page, test } from "@playwright/test";

const station = (page: Page, id: string) => page.getByRole("article", { name: id, exact: true });

/** The PC that the card lends to the visitor, and the address of its screen. */
async function open(page: Page): Promise<{ mine: string; screen: string }> {
  await page.goto("/");
  const screen = (await page.getByRole("link", { name: /Open the screen/ }).getAttribute("href"))!;
  return { mine: new URL(screen).pathname.split("/").pop()!, screen };
}

async function accessible(page: Page, where: string) {
  const { violations } = await new AxeBuilder({ page }).analyze();
  expect(violations.map(({ id, nodes }) => [id, nodes.map(({ target }) => target.join(" "))]), where).toEqual([]);
}

test("a visitor starts a PC, its own screen goes on, and the bill comes at the end", async ({ page, context }) => {
  const { mine, screen } = await open(page);
  const kiosk = await context.newPage();
  await kiosk.goto(screen);
  await expect(kiosk.getByText("Ask at the counter to start")).toBeVisible();

  await station(page, mine).getByRole("button", { name: "Start" }).click();
  await page.getByLabel("Player").fill("Somebody rude");
  await page.getByLabel("2 h").check();
  await page.getByRole("button", { name: "Start, $18.08 at most" }).click();
  await expect(station(page, mine).getByText("S.", { exact: true })).toBeVisible();
  await expect(page.getByText("rude")).toHaveCount(0);
  await expect(kiosk.getByRole("timer")).toHaveText(/^1:59:\d\d$/);

  await station(page, mine).getByRole("button", { name: "End" }).click();
  await expect(page.getByRole("dialog", { name: "Receipt for S." })).toContainText("$2.26");
  await page.getByRole("button", { name: "Paid" }).click();
  await expect(kiosk.getByText("Ask at the counter to start")).toBeVisible();
});

test("only one of two counters gets the seat", async ({ page }) => {
  await open(page);
  await page.getByRole("button", { name: "Press both" }).click();
  const answers = page.getByRole("listitem").filter({ hasText: "counter:" });
  await expect(answers).toHaveCount(2);
  await expect(answers.filter({ hasText: /got pc-\d\d/ })).toHaveCount(1);
  await expect(answers.filter({ hasText: "already has a player" })).toHaveCount(1);
});

test("fits the screen, logs no errors and has nothing for axe to complain about", async ({ page }) => {
  const errors: string[] = [];
  page.on("console", (message) => message.type() === "error" && errors.push(message.text()));
  page.on("pageerror", (error) => errors.push(error.message));

  const { mine, screen } = await open(page);
  await accessible(page, "the floor");
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBe(0);
  await station(page, mine).getByRole("button", { name: "Start" }).click();
  await accessible(page, "the start form");
  await page.getByRole("button", { name: /at most/ }).click();
  await station(page, mine).getByRole("button", { name: "End" }).click();
  await expect(page.getByRole("dialog", { name: /Receipt/ })).toBeVisible();
  await accessible(page, "the receipt");
  await page.goto(screen);
  await accessible(page, "the locked screen");
  expect(errors).toEqual([]);
});

test("goes to sleep when nobody touches it, so a forgotten tab does not keep the server awake", async ({ page }) => {
  await page.clock.install();
  await open(page);
  let closed = false;
  page.on("websocket", (socket) => socket.on("close", () => (closed = true)));
  await page.reload();
  await expect(page.getByRole("status")).toHaveText("Live");
  await page.clock.runFor("14:00");
  await page.getByRole("heading", { name: "Consoles" }).click();
  await page.clock.runFor("14:00");
  await expect(page.getByRole("status")).toBeVisible();
  await page.clock.runFor("02:00");
  await expect(page.getByRole("heading", { name: "Your shift is over" })).toBeVisible();
  expect(closed).toBe(true);
  await page.getByRole("button", { name: "Start another one" }).click();
  await expect(page.getByRole("status")).toHaveText("Live");
});
