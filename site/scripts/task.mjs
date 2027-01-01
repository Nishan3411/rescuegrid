import { readFileSync } from "node:fs";
import { expect } from "@playwright/test";

export const pages = ["/", "/measurements/", "/docs/"];
const { found, answers, flood } = JSON.parse(readFileSync(new URL("../data/recorded.json", import.meta.url), "utf8"));

/** Without a graphics card the site shows flat pictures on purpose. With one, this check insists on 3D. */
const card = async (page) => {
  const name = await page.evaluate(() => { const gl = document.createElement("canvas").getContext("webgl2"); if (!gl) return "none"; const info = gl.getExtension("WEBGL_debug_renderer_info"); return String(gl.getParameter(info ? info.UNMASKED_RENDERER_WEBGL : gl.RENDERER)); });
  const solid = !/^none$|swiftshader|llvmpipe|softpipe|software|basic render/i.test(name);
  if (!solid) console.log("No graphics card: the flat pictures are checked, the 3D scenes are not.");
  return solid;
};

/** Ride the story, judge the twelve pictures, raise the river, try to get around the second person, find the measurements and the installation. */
export async function task(page) {
  const story = page.locator("[data-story]");
  const solid = await card(page), depth = solid ? "deep" : "flat";
  await expect(story).toHaveAttribute("data-mode", solid ? "live" : "none", { timeout: 25_000 });
  const ride = (stage) => page.evaluate((k) => { document.documentElement.style.scrollBehavior = "auto"; const e = document.querySelector("[data-story]"); scrollTo(0, e.offsetTop + (k / 7) * (e.offsetHeight - innerHeight)); }, stage);
  const names = story.locator(".names-3d");
  if (solid) {
    await ride(4.1);
    await expect(names.locator(".guess").first()).toBeVisible();
    await ride(5.3);
    await expect(story.getByText("Confirmed by an operator")).toBeVisible();
    await ride(6);
    await expect(story.getByText("Waiting for a second person")).toBeVisible();
    await expect(names.getByText("No way for a truck")).toBeVisible();
    await ride(6.6);
    await expect(story.getByText("Approved by a second person")).toBeAttached();
  } else await expect(story.locator(".poster")).toBeVisible();

  const find = page.locator("#find");
  await find.scrollIntoViewIfNeeded();
  const street = find.locator(".find-map"), spots = street.locator(".spots-3d b");
  await expect(street).toHaveAttribute("data-depth", depth, { timeout: 25_000 });
  if (solid) await expect(spots.first()).toHaveAttribute("data-tone", "now");
  else await expect(street.locator(".spot[data-now]")).toHaveCount(1);
  const say = { person: "Someone new", again: "Already counted", nobody: "Not a person" };
  await find.getByRole("button", { name: say.nobody }).click();
  await find.getByRole("button", { name: "Take the last one back" }).click();
  for (const f of found.slice(0, 11)) await find.getByRole("button", { name: say[f.kind] }).click();
  await find.getByRole("button", { name: say.person }).focus();
  await page.keyboard.press("1");
  await expect(find.getByRole("heading", { name: "Ten. That is right." })).toBeVisible();
  await expect(street).toHaveAttribute("aria-label", /true position of all ten people/);
  const seen = (kind) => street.locator(solid ? `.spots-3d [data-tone="${kind}"]` : `.spot[data-say="${kind}"]`);
  await expect(seen("person")).toHaveCount(10);
  await expect(seen("again")).toHaveCount(2);
  await find.getByRole("button", { name: "Start again" }).click();
  await find.getByRole("button", { name: "Show me the answer" }).click();
  await expect(find.getByRole("heading", { name: "Ten people." })).toBeVisible();

  const river = page.locator("#river"), pull = river.getByRole("slider");
  const block = river.locator(".river-map");
  await block.scrollIntoViewIfNeeded();
  await expect(block).toHaveAttribute("data-depth", depth, { timeout: 25_000 });
  // How blue the middle of the block is, read from a picture of the page.
  const colour = async () => { await page.waitForTimeout(1800); const shot = (await block.screenshot()).toString("base64"); return page.evaluate(async (b64) => { const i = new Image(); i.src = `data:image/png;base64,${b64}`; await i.decode(); const c = document.createElement("canvas"); c.width = i.width; c.height = i.height; const x = c.getContext("2d"); x.drawImage(i, 0, 0); const d = x.getImageData(i.width * 0.3, i.height * 0.35, i.width * 0.4, i.height * 0.3).data; let b = 0; for (let k = 0; k < d.length; k += 4) b += d[k + 2] - d[k]; return b / (d.length / 4); }, shot); };
  await pull.focus();
  await page.keyboard.press("Home");
  await expect(river.locator(".river-trip")).not.toContainText("No route");
  await expect(river.locator(".river-n")).toContainText("0.0 km²");
  const dry = await colour();
  await page.keyboard.press("End");
  await expect(river.locator(".river-trip")).toContainText("No route");
  await expect(river.locator(".river-n")).toContainText(`${flood.km2.at(-1).toFixed(1)} km²`);
  expect(await colour()).toBeGreaterThan(dry + 20);

  const gate = page.locator("#sign");
  for (const [name, what] of [["Start it without a signature", "early"], ["Sign as an operator", "sign"], ["Sign your own plan", "own"], ["Sign a plan that has changed", "changed"], ["Go around the program", "direct"]]) {
    await gate.getByRole("button", { name }).click();
    await expect(gate).toContainText(answers.find((a) => a.what === what).answer);
  }
  await expect(gate.locator(".gate-plan .signed")).toHaveText("Waiting for a second person");
  await expect(gate.locator(".gate-map")).toHaveAttribute("aria-label", /closed barrier/);
  await gate.getByRole("button", { name: "Ask a second person" }).click();
  await expect(gate.locator(".gate-map")).toHaveAttribute("aria-label", /barrier is open/);
  await expect(gate.locator(".gate-plan .signed")).toHaveText("Approved by a second person");

  const nav = page.getByRole("navigation", { name: "Main" });
  await nav.getByRole("link", { name: "Measurements" }).click();
  await expect(page.getByRole("heading", { level: 1 })).toContainText("what it misses");
  await nav.getByRole("link", { name: "Install" }).click();
  await expect(page).toHaveURL(/\/docs\/$/);
  await expect(page.getByText("python -m rescuegrid").first()).toBeVisible();
}
