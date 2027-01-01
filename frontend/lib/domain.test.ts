import assert from "node:assert/strict";
import { test } from "node:test";
import { positionAt, profile, scoreWith } from "./domain.ts";
import { clock, gridRef, km, minutes, plural } from "./format.ts";
import { NAV, PAGES, pageAt } from "./nav.ts";
import type { Incident } from "./types";

test("a grid square is named from the north-west corner", () => {
  assert.equal(gridRef(10, 6590, 6600), "A1-00");
  assert.equal(gridRef(5650, 4960, 6600), "F2-66");
  assert.equal(gridRef(5999, 1, 6600), "F7-95");
});
test("scenario hours are shown in Indian time", () => {
  assert.deepEqual(clock("2024-08-24T00:00:00+05:30", 62.5), { day: "26 Aug", time: "14:30" });
});
test("durations and distances", () => {
  assert.equal(minutes(1740), "29 min");
  assert.equal(minutes(3600 + 240), "1 h 04 min");
  assert.equal(km(944), "940 m");
  assert.equal(km(5230), "5.2 km");
  assert.equal(plural(1, "person", "people"), "1 person");
  assert.equal(plural(0, "team"), "0 teams");
});
test("a team stands between two points of its plan, and stays at the ends", () => {
  const p = { pts: [[0, 0], [100, 0], [100, 50]] as [number, number][], t: [0, 10, 20] };
  assert.deepEqual(positionAt(p, -5), [0, 0]);
  assert.deepEqual(positionAt(p, 5), [50, 0]);
  assert.deepEqual(positionAt(p, 15), [100, 25]);
  assert.deepEqual(positionAt(p, 99), [100, 50]);
});
test("a stop where nothing moves does not divide by zero", () => {
  assert.deepEqual(positionAt({ pts: [[0, 0], [10, 0], [10, 0], [20, 0]], t: [0, 5, 5, 10] }, 5), [10, 0]);
});
test("trial weights give a weighted average, and none gives zero", () => {
  const i = { priority: { factors: { depth: 1, people: 0.5 } } } as unknown as Incident;
  assert.equal(scoreWith(i, { depth: 1, people: 1 }), 75);
  assert.equal(scoreWith(i, { depth: 3, people: 0 }), 100);
  assert.equal(scoreWith(i, { depth: 0, people: 0 }), 0);
});
test("a depth profile covers the whole way in steps", () => {
  const p = profile([[0, 0], [90, 0]], (x) => x / 100, 30);
  assert.equal(p.m[p.m.length - 1], 90);
  assert.ok(p.m.every((m, i) => !i || m - p.m[i - 1]! <= 30.001));
  assert.equal(p.depth[p.depth.length - 1], 0.9);
});
test("every page has its own address and its own key", () => {
  assert.equal(PAGES.length, 18);
  assert.equal(new Set(PAGES.map((p) => p.path)).size, PAGES.length);
  assert.equal(new Set(PAGES.map((p) => p.key)).size, PAGES.length);
  assert.ok(NAV.every((g) => g.pages.length));
});
test("an address is found with and without the last slash", () => {
  assert.equal(pageAt("/review").name, "Detection review");
  assert.equal(pageAt("/review/").name, "Detection review");
  assert.equal(pageAt("/nowhere/").name, "Mission control");
});
