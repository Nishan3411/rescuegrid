// Opens every page of a disposable RescueGrid in a real browser: errors, blocked resources, overflow at every supported
// size, accessibility rules in both themes, and the main tasks in the roles that may do them.
//   npm run build && npm run check        (the first run scans the clip, which takes a minute or two)
// DEMO_DATA=<folder> starts from a copy of a folder that scripts/demo.py prepared before. STATIC_DIR=<folder> tests another build.
import { AxeBuilder } from "@axe-core/playwright";
import { chromium } from "@playwright/test";
import { spawn } from "node:child_process";
import { cpSync, existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const root = resolve(import.meta.dirname, "../.."), port = Number(process.env.PORT ?? 7556), base = `http://127.0.0.1:${port}`, PASSWORD = "demo-password-1";
const problems = [], sizes = [[1920, 1080], [1728, 1117], [1512, 982], [1440, 900], [1366, 768], [1280, 800], [1024, 768], [768, 1024], [430, 932], [390, 844], [375, 812]];
const folder = mkdtempSync(join(tmpdir(), "rescuegrid-check-"));
if (process.env.DEMO_DATA) cpSync(process.env.DEMO_DATA, folder, { recursive: true });
const python = [join(root, ".venv/bin/python"), "python3"].find((p) => p === "python3" || existsSync(p));
const server = spawn(process.env.PYTHON ?? python, ["scripts/demo.py", "--port", String(port), "--dir", folder, "--stage", "busy", "--password", PASSWORD], { cwd: root, stdio: ["ignore", "ignore", "pipe"], env: { ...process.env, ...(process.env.STATIC_DIR && { RESCUEGRID_STATIC_DIR: process.env.STATIC_DIR }) } });
let trouble = "";
server.stderr.on("data", (d) => { trouble = (trouble + d).slice(-3000); });
const end = () => { server.kill(); rmSync(folder, { recursive: true, force: true }); };
for (let i = 0; ; i++) {
  if (server.exitCode !== null || i > 900) { console.error(`The server did not start.\n${trouble}`); end(); process.exit(1); }
  if (await fetch(`${base}/healthz`).then((r) => r.ok, () => false)) break;
  await new Promise((r) => setTimeout(r, 500));
}

const browser = await chromium.launch({ executablePath: process.env.CHROMIUM || undefined, args: process.platform === "darwin" ? ["--use-angle=metal", "--enable-gpu", "--ignore-gpu-blocklist"] : ["--use-angle=swiftshader", "--enable-unsafe-swiftshader"] });
const states = {};
for (const role of ["observer", "operator", "commander", "admin"]) {
  const c = await browser.newContext({ baseURL: base }), r = await c.request.post("/api/login", { headers: { "X-RescueGrid": "1" }, data: { username: role, password: PASSWORD } });
  if (!r.ok()) problems.push(`sign in as ${role}: ${r.status()}`);
  states[role] = await c.storageState();
  await c.close();
}
const settle = async (page) => { await page.waitForFunction(() => document.querySelector("h1") && !document.querySelector(".boot:not(:has(h1))"), null, { timeout: 30_000 }); await page.waitForLoadState("networkidle").catch(() => {}); await page.waitForTimeout(120); };
const open = async (path, { as = "operator", ...options } = {}) => {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, reducedMotion: "reduce", baseURL: base, storageState: as ? states[as] : undefined, acceptDownloads: true, ...options });
  const page = await context.newPage();
  page.setDefaultTimeout(12_000);
  page.on("pageerror", (e) => problems.push(`${path}: ${e.message}`));
  page.on("console", (m) => { if (["error", "warning"].includes(m.type()) && !/status of 4\d\d|GPU stall/.test(m.text())) problems.push(`${path}: ${m.text().slice(0, 300)}`); });
  await page.goto(path);
  await settle(page).catch(() => problems.push(`${path}: still loading after 30 seconds`));
  return page;
};
const axe = async (page, where) => {
  await page.evaluate(() => { scrollTo(0, 0); document.querySelector("#content")?.scrollTo(0, 0); });
  await page.waitForTimeout(80);
  const { violations } = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21aa", "wcag22aa"]).exclude("iframe").analyze();
  for (const v of violations) problems.push(`${where}: ${v.id}, ${v.help}: ${v.nodes.slice(0, 3).map((n) => `${n.target.join(" ")} ${n.any[0]?.message ?? n.all[0]?.message ?? ""}`).join(" | ")}`);
};

const pages = ["/", "/twin/", "/disaster/", "/weather/", "/fleet/", "/feeds/", "/review/", "/satellite/", "/registry/", "/registry/?sel=incident-3", "/priority/?sel=incident-6", "/routes/", "/allocation/", "/approvals/?sel=mission-7", "/approvals/?sel=mission-5", "/comms/", "/timeline/", "/playback/", "/reports/", "/settings/", "/nowhere/"];
const queue = [...pages.map((p) => [p, "operator"]), ["/", null], ["/approvals/?sel=mission-7", "commander"], ["/settings/", "admin"], ["/review/", "observer"]];
const views = queue.length;
const looks = async () => {
  for (let next = queue.shift(); next; next = queue.shift()) {
    const [path, as] = next, page = await open(path, { as }), name = `${path} (${as ?? "signed out"})`;
    try {
      const n = await page.locator("h1").count();
      if (n !== 1) problems.push(`${name}: ${n} main headings`);
      await axe(page, `${name} night`);
      await page.evaluate(() => { document.documentElement.dataset.theme = "day"; });
      await page.waitForTimeout(60);
      await axe(page, `${name} day`);
      for (const [width, height] of sizes) {
        await page.setViewportSize({ width, height });
        await page.waitForTimeout(80);
        const over = await page.evaluate(() => { const m = document.querySelector("#content"); return Math.max(document.documentElement.scrollWidth - innerWidth, m ? m.scrollWidth - m.clientWidth : 0); });
        if (over > 0) problems.push(`${name} at ${width}: ${over}px too wide`);
      }
      await axe(page, `${name} phone`);
    } catch (e) { problems.push(`${name}: ${e.message.split("\n")[0]}`); }
    await page.context().close();
  }
};

let done = 0;
const step = async (name, run) => { try { await run(); done++; } catch (e) { problems.push(`${name}: ${e.message.split("\n").slice(0, 4).join(" ")}`); } };
const expect = (ok, text) => { if (!ok) throw new Error(text); };
const go = async (p, name) => { await p.getByRole("navigation", { name: "Pages" }).getByRole("link", { name: new RegExp(`^${name}`) }).click(); await p.getByRole("heading", { level: 1, name }).waitFor(); };
const said = (p, text) => p.getByText(text).first().waitFor();
const button = (p, name) => p.getByRole("button", { name, exact: true });
const save = async (p, run) => { const [d] = await Promise.all([p.waitForEvent("download"), run()]); return { name: d.suggestedFilename(), data: readFileSync(await d.path()) }; };
const clickMap = async (p, fx, fy) => { const b = await p.locator(".map canvas").boundingBox(); await p.mouse.click(b.x + b.width * fx, b.y + b.height * fy); };

const tasks = async () => {
  const p = await open("/"), boss = await open("/approvals/", { as: "commander" });
  await step("search: find a page and an incident from the keyboard", async () => {
    await p.keyboard.press("ControlOrMeta+k");
    await p.getByRole("combobox", { name: "Search" }).fill("weath");
    await p.waitForTimeout(150);
    await axe(p, "the search");
    await p.keyboard.press("Enter");
    await p.getByRole("heading", { level: 1, name: "Weather" }).waitFor();
    await p.keyboard.press("g"); await p.keyboard.press("m");
    await p.getByRole("heading", { level: 1, name: "Mission control" }).waitFor();
    await p.keyboard.press("?");
    await p.getByRole("dialog").waitFor();
    await axe(p, "the list of shortcuts");
    await p.keyboard.press("Escape");
  });
  await step("map: layers, flat view, a place by click, keyboard", async () => {
    await go(p, "Digital twin");
    await button(p, "Map layers").click();
    await axe(p, "the layer box");
    await p.getByRole("region", { name: "Map layers" }).getByLabel("Depth in classes").check();
    await button(p, "Map layers").click();
    await button(p, "Inspect a place").click();
    await clickMap(p, 0.5, 0.55);
    await p.getByText(/^[A-F][1-7]-\d\d$/).first().waitFor();
    await button(p, "Switch to the flat 2D view").click();
    await button(p, "Switch to the 3D view").click();
    await p.locator(".map").focus();
    await p.keyboard.press("ArrowRight");
    await p.keyboard.press("Home");
  });
  await step("timeline: look at another hour and come back", async () => {
    await p.getByRole("slider", { name: "Look at the flood at another time" }).focus();
    for (let i = 0; i < 6; i++) await p.keyboard.press("ArrowRight");
    await said(p, /^Looking at/);
    await button(p, "Back to now").click();
    await p.getByText(/^Looking at/).waitFor({ state: "detached" });
  });
  await step("review: confirm one with the keyboard, reject one with the mouse", async () => {
    await go(p, "Detection review");
    await said(p, "3 waiting.");
    await p.getByLabel("Where they are").selectOption("on_roof");
    await p.getByRole("heading", { level: 1 }).click();
    await p.keyboard.press("c");
    await said(p, /Candidate \d+ confirmed/);
    await said(p, "2 waiting.");
    await button(p, "Not a person R").or(p.getByRole("button", { name: /Not a person/ })).first().click();
    await said(p, /Candidate \d+ rejected/);
  });
  await step("registry: a phone report, filters, a saved view, CSV", async () => {
    await go(p, "Survivor registry");
    await button(p, "Add a phone report").click();
    await p.getByLabel("Grid square").fill("E4-52");
    await p.getByLabel("People", { exact: true }).fill("3");
    await axe(p, "the report form");
    await button(p, "Add incident").click();
    await said(p, "Incident added");
    await p.getByLabel("Status").selectOption("open");
    await button(p, "Save this view").click();
    await p.getByRole("list", { name: "Saved views" }).getByRole("button", { name: "Waiting" }).or(p.getByRole("list", { name: "Saved views" }).getByRole("button").first()).first().waitFor();
    const csv = await save(p, () => button(p, "CSV").click());
    expect(csv.name.includes("SIMULATION") && csv.data.toString().trim().split("\n").length >= 2, "the file is empty");
  });
  await step("allocation: hold a team back, propose, send for approval", async () => {
    await go(p, "Resource allocation");
    await button(p, "Hold back").first().click();
    await button(p, "Propose an assignment").click();
    await said(p, "Compared with sending the nearest free team each time");
    await axe(p, "a proposal");
    await button(p, "Send for approval").click();
    await p.getByRole("heading", { level: 1, name: "Mission approvals" }).waitFor();
    await said(p, "A second person has to approve");
    expect(await button(p, "Approve mission").count() === 0, "an operator can approve");
  });
  await step("approval: the commander approves, the operator starts, both see it", async () => {
    await boss.goto(`/approvals/${new URL(p.url()).search}`);
    await settle(boss);
    await button(boss, "Approve mission").click();
    await said(boss, /Mission \d+ approved/);
    await button(p, "Start mission").first().click();
    await said(p, /Simulated mission \d+ started/);
    await boss.getByText("Under way").nth(3).waitFor();
    await button(p, "Follow on the map").click();
    await said(p, /^Following/);
  });
  await step("clock: a change by one person reaches the other", async () => {
    await p.locator(".tline").getByRole("button", { name: /^(Run|Pause)$/ }).first().waitFor();
    if (await p.locator(".tline").getByRole("button", { name: "Pause" }).count()) { await p.locator(".tline").getByRole("button", { name: "Pause" }).click(); await boss.locator(".tline").getByRole("button", { name: "Run" }).waitFor(); }
    else { await p.locator(".tline").getByRole("button", { name: "Run" }).click(); await boss.locator(".tline").getByRole("button", { name: "Pause" }).waitFor(); await p.locator(".tline").getByRole("button", { name: "Pause" }).click(); }
  });
  await step("routes: truck and boat to someone who waits", async () => {
    await go(p, "Route planning");
    await p.getByRole("button", { name: /Find routes/ }).first().click();
    await p.getByRole("heading", { name: "Boat team" }).waitFor();
    await said(p, "A* and Dijkstra agree");
    await axe(p, "two routes");
  });
  await step("fleet: simulate a search before anyone approves it", async () => {
    await go(p, "Drone fleet");
    if (await button(p, "Plan another search").count()) await button(p, "Plan another search").click();
    await button(p, "Simulate the flight").click();
    await said(p, "Closest approach");
    await axe(p, "a simulated search");
  });
  await step("feeds: jump to a candidate in the clip, and drone views are drawn", async () => {
    await go(p, "Camera feeds");
    await p.getByRole("button", { name: /^Candidate 9,/ }).click();
    await p.waitForFunction(() => document.querySelector("video").currentTime > 5);
  });
  await step("satellite: a radar image over the map", async () => {
    await go(p, "Satellite");
    await p.getByRole("radio", { name: /Radar before/ }).check();
    await p.waitForTimeout(200);
  });
  await step("messages: draft with an area, approved by someone else, never sent", async () => {
    await go(p, "Communications");
    await button(p, "Write a message").click();
    await button(p, "Leave now").click();
    await axe(p, "a new message");
    await button(p, "Save as a draft").click();
    await said(p, "Draft saved");
    await go(boss, "Communications");
    await button(boss, "Approve").first().click();
    await said(boss, "It was not sent");
  });
  await step("priority: trial weights change the order for one person only", async () => {
    await go(boss, "Rescue priority");
    await button(boss, "Try other weights").click();
    await boss.getByRole("slider", { name: /^People/ }).fill("10");
    await said(boss, "You are looking at a trial order");
    await axe(boss, "trial weights");
    await button(boss, "Undo").click();
  });
  await step("timeline: play an event from its bar", async () => {
    await go(p, "Mission timeline");
    await p.getByRole("button", { name: /Play from here/ }).first().click();
    await p.getByRole("heading", { level: 1, name: "Playback" }).waitFor();
    const before = await p.getByRole("slider", { name: "Moment" }).inputValue();
    await button(p, "Play").click();
    await p.waitForFunction((v) => document.querySelector('input[aria-label="Moment"]').value !== v, before);
    await button(p, "Pause").last().click();
    await button(p, "Next event").click();
  });
  await step("reports: the PDF and the audit log", async () => {
    await go(p, "Reports");
    const pdf = await save(p, () => p.getByRole("link", { name: "Download PDF" }).or(button(p, "Download PDF")).first().click());
    expect(pdf.data.subarray(0, 4).toString() === "%PDF", "not a PDF");
    await p.getByRole("radio", { name: "Audit log" }).or(button(p, "Audit log")).or(p.getByRole("tab", { name: "Audit log" })).first().click();
    await said(p, /intact|unbroken/);
    await axe(p, "the audit log");
  });
  await step("observer: may look, not change", async () => {
    const o = await open("/allocation/", { as: "observer" });
    expect(await button(o, "Hold back").count() === 0, "an observer can hold teams back");
    await go(o, "Communications");
    expect(await button(o, "Write a message").count() === 0, "an observer can write messages");
    await o.context().close();
  });
  await step("phone: review from the tab bar, a larger map", async () => {
    const m = await open("/", { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
    await button(m, "Make the map bigger").click();
    await button(m, "Zoom in").click();
    await axe(m, "the large map on a phone");
    await button(m, "Make the map smaller").click();
    await m.getByRole("navigation", { name: "Main pages" }).getByRole("link", { name: /^Review/ }).click();
    await m.getByRole("heading", { level: 1, name: "Detection review" }).waitFor();
    await m.context().close();
  });
  await step("a browser without WebGL still shows every page", async () => {
    const c = await browser.newContext({ viewport: { width: 1440, height: 900 }, baseURL: base, storageState: states.operator }), q = await c.newPage();
    await q.addInitScript(() => { const get = HTMLCanvasElement.prototype.getContext; HTMLCanvasElement.prototype.getContext = function (k, ...a) { return /webgl/.test(k) ? null : get.call(this, k, ...a); }; });
    await q.goto("/");
    await said(q, "This browser cannot show the 3D map");
    await go(q, "Survivor registry");
    await c.close();
  });
  await step("new exercise: the commander starts over, and every page says it is empty", async () => {
    for (const id of await boss.evaluate(() => fetch("/api/missions").then((r) => r.json()).then((l) => l.filter((m) => ["pending", "approved", "active"].includes(m.status)).map((m) => m.id)))) await boss.evaluate((i) => fetch(`/api/missions/${i}/stop`, { method: "POST", headers: { "X-RescueGrid": "1", "content-type": "application/json" }, body: JSON.stringify({ note: "check" }) }), id);
    await go(boss, "Settings");
    await button(boss, "Start a new exercise").click();
    await axe(boss, "the question before a new exercise");
    await boss.getByRole("dialog").getByRole("button").last().click();
    await said(boss, "New exercise started");
    await said(boss, "Simulation, exercise 2");
    for (const name of ["Mission control", "Drone fleet", "Camera feeds", "Detection review", "Survivor registry", "Rescue priority", "Resource allocation", "Mission approvals", "Communications", "Mission timeline", "Playback"]) { await go(boss, name); await boss.waitForTimeout(120); await axe(boss, `${name}, empty`); }
    await boss.getByRole("button", { name: /^Account/ }).click();
    await boss.getByRole("button", { name: "Sign out" }).or(boss.getByRole("menuitem", { name: "Sign out" })).first().click();
    await boss.getByRole("heading", { name: "Sign in to the exercise" }).waitFor();
  });
  await p.context().close();
  await boss.context().close();
};

const began = Date.now();
if (!process.env.ONLY_TASKS) await Promise.all([looks(), looks(), looks()]);
await tasks();
await browser.close();
end();
const all = [...new Set(problems)];
if (all.length) { console.error(all.join("\n")); console.error(`\n${all.length} problems, ${done} tasks passed`); process.exit(1); }
console.log(`${views} views at ${sizes.length} sizes in both themes and ${done} tasks: no problems (${Math.round((Date.now() - began) / 1000)} s)`);
