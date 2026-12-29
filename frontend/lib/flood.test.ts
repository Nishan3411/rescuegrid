import assert from "node:assert/strict";
import { test } from "node:test";
import { depthAt, floodedFraction, stageAt, waterIndex } from "./flood.ts";
import { clock, km, minutes } from "./format.ts";

const grid = {
  ground: new Float32Array(4), riverZ: new Float32Array(4),
  hand: new Float32Array([0, 1, 1, 4]), fill: new Float32Array([0, 1, 3, 4]),
};

test("a low cell behind a ridge stays dry until the ridge is overtopped", () => {
  assert.equal(depthAt(grid, 2, 2.5), 0);
  assert.equal(depthAt(grid, 2, 3.5), 2.5);
  assert.equal(floodedFraction(grid, 2), 0.5);
});

test("water sheet covers quads with any wet corner and nothing else", () => {
  assert.equal(waterIndex(grid, 2, 2, 0.5).length, 6);
  assert.equal(waterIndex(grid, 2, 2, 0).length, 0);
});

test("stage interpolates and clamps", () => {
  assert.equal(stageAt([1, 3], 0.5), 2);
  assert.equal(stageAt([1, 3], -4), 1);
  assert.equal(stageAt([1, 3], 9), 3);
  assert.equal(stageAt([2], 1), 2);
});

test("formatting", () => {
  assert.equal(minutes(125), "2 min");
  assert.equal(minutes(3900), "1 h 05 min");
  assert.equal(km(1234), "1.2 km");
  assert.deepEqual(clock("2024-08-24T00:00+05:30", 62.5), { day: "26 Aug", time: "14:30" });
});
