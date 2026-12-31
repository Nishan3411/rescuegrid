import { readFileSync } from "node:fs";
import { expect } from "@playwright/test";

export const pages = ["/", "/measurements/", "/docs/"];
const { found, answers, flood } = JSON.parse(readFileSync(new URL("../data/recorded.json", import.meta.url), "utf8"));

/** Ride the story, judge the twelve pictures, raise the river, try to get around the second person, find the measurements and the installation. */
export async function task(page) {
  const story = page.locator("[data-story]");
  await expect(story).toHaveAttribute("data-mode", "live", { timeout: 25_000 });
  const ride = (stage) => page.evaluate((k) => { document.documentElement.style.scrollBehavior = "auto"; const e = document.querySelector("[data-story]"); scrollTo(0, e.offsetTop + (k / 7) * (e.offsetHeight - innerHeight)); }, stage);
  const names = story.locator(".names-3d");
  await ride(4.1);
  await expect(names.locator(".guess").first()).toBeVisible();
  await ride(5.3);
  await expect(story.getByText("Confirmed by an operator")).toBeVisible();
  await ride(6);
  await expect(story.getByText("Waiting for a second person")).toBeVisible();
  await expect(names.getByText("No way for a truck")).toBeVisible();
  await ride(6.6);
  await expect(story.getByText("Approved by a second person")).toBeAttached();

  const find = page.locator("#find");
  await find.scrollIntoViewIfNeeded();
  await expect(find.locator(".house")).toHaveAttribute("d", /M/, { timeout: 10_000 });
  const say = { person: "Someone new", again: "Already counted", nobody: "Not a person" };
  await find.getByRole("button", { name: say.nobody }).click();
  await find.getByRole("button", { name: "Take the last one back" }).click();
  for (const f of found.slice(0, 11)) await find.getByRole("button", { name: say[f.kind] }).click();
  await find.getByRole("button", { name: say.person }).focus();
  await page.keyboard.press("1");
  await expect(find.getByRole("heading", { name: "Ten. That is right." })).toBeVisible();
  await expect(find.locator(".truth")).toHaveCount(10);
  await find.getByRole("button", { name: "Start again" }).click();
  await find.getByRole("button", { name: "Show me the answer" }).click();
  await expect(find.getByRole("heading", { name: "Ten people." })).toBeVisible();

  const river = page.locator("#river"), pull = river.getByRole("slider");
  const colour = () => river.locator("canvas").evaluate((c) => { const d = c.getContext("2d").getImageData(1030, 420, 40, 40).data; let b = 0; for (let i = 0; i < d.length; i += 4) b += d[i + 2] - d[i]; return b / (d.length / 4); });
  await pull.focus();
  await page.keyboard.press("Home");
  await expect(river.locator(".river-trip")).not.toContainText("No route");
  await expect(river.locator(".river-n")).toContainText("0.0 km²");
  await page.waitForTimeout(200);
  const dry = await colour();
  await page.keyboard.press("End");
  await expect(river.locator(".river-trip")).toContainText("No route");
  await expect(river.locator(".river-n")).toContainText(`${flood.km2.at(-1).toFixed(1)} km²`);
  await page.waitForTimeout(200);
  expect(await colour()).toBeGreaterThan(dry + 30);

  const gate = page.locator("#sign");
  for (const [name, what] of [["Start it without a signature", "early"], ["Sign as an operator", "sign"], ["Sign your own plan", "own"], ["Sign a plan that has changed", "changed"], ["Go around the program", "direct"]]) {
    await gate.getByRole("button", { name }).click();
    await expect(gate).toContainText(answers.find((a) => a.what === what).answer);
  }
  await expect(gate.locator(".gate-plan .signed")).toHaveText("Waiting for a second person");
  await gate.getByRole("button", { name: "Ask a second person" }).click();
  await expect(gate.locator(".gate-plan .signed")).toHaveText("Approved by a second person");

  const nav = page.getByRole("navigation", { name: "Main" });
  await nav.getByRole("link", { name: "Measurements" }).click();
  await expect(page.getByRole("heading", { level: 1 })).toContainText("what it misses");
  await nav.getByRole("link", { name: "Install" }).click();
  await expect(page).toHaveURL(/\/docs\/$/);
  await expect(page.getByText("python -m rescuegrid").first()).toBeVisible();
}
