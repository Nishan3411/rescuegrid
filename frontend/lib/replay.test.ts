import assert from "node:assert/strict";
import { test } from "node:test";
import { hourOf, momentAt, readAt, sentence, topic } from "./replay.ts";
import type { AuditEntry, History, Mission, Team } from "./types";

const entry = (action: string, subject: string, detail: Record<string, unknown> = {}, seq = 1): AuditEntry => ({ seq, at: "2026-01-01T00:00:00+00:00", actor: "operator", action, subject, detail });
const teams = [{ id: "boat-1", name: "Boat 1", mode: "boat", base_name: "North", x: 1, y: 1 }] as unknown as Team[];
const rescue = { id: 3, kind: "rescue", plan: { kind: "rescue", team: "boat-1", mode: "boat", total_s: 720, pts: [[0, 0], [720, 0]], t: [0, 720] } } as unknown as Mission;
const history: History = {
  exercise: 1, hour: 62.3,
  tracks: [{ mission: 3, hour: [62, 62.1, 62.2, 62.3], elapsed: [0, 360, 360, 720], held: [false, false, true, false] }],
  entries: [entry("detection.confirm", "detection 5", { incident: 2, at_hour: 61.9 }), entry("incident.on_board", "incident 2", { at_hour: 62.1 }), entry("incident.report", "incident 4", { at_hour: 62.2 })],
};
const at = (hour: number) => momentAt(history, [rescue], teams, { North: { x: 50, y: 60 } }, hour);

test("a series is read between its points and held at its ends", () => {
  assert.equal(readAt([0, 10], [0, 100], 5), 50);
  assert.equal(readAt([0, 10], [0, 100], -1), 0);
  assert.equal(readAt([0, 10], [0, 100], 11), 100);
  assert.equal(readAt([], [], 1), 0);
});
test("a team waits at its station before its first mission", () => {
  const m = at(61.5);
  assert.deepEqual([m.units[0]!.x, m.units[0]!.y, m.units[0]!.state], [50, 60, "available"]);
  assert.deepEqual(m.running, []);
});
test("a team moves with the recorded progress and stands still while it holds", () => {
  assert.equal(Math.round(at(62.05).units[0]!.x), 180);
  assert.equal(at(62.15).units[0]!.x, 360);
  assert.deepEqual(at(62.15).running, [3]);
  assert.deepEqual(at(62.3).running, []);
});
test("people appear when they are confirmed and leave the map when they are on board", () => {
  assert.deepEqual(at(61.8).hidden.sort(), ["incident-2", "incident-4"]);
  assert.deepEqual(at(62).hidden, ["incident-4"]);
  assert.deepEqual(at(62.25).hidden, ["incident-2"]);
});
test("log entries read as sentences, and unknown ones still say what they are", () => {
  assert.equal(sentence(entry("mission.start", "mission 7")), "Mission 7 started");
  assert.equal(sentence(entry("detection.confirm", "detection 5", { incident: 2 })), "Detection 5 confirmed as incident 2");
  assert.equal(sentence(entry("clock.set", "clock", { hour: 62, running: true })), "Clock moved, clock started");
  assert.equal(sentence(entry("some.thing", "x 1")), "some thing, x 1");
});
test("entries have a kind and, when recorded, a scenario hour", () => {
  assert.equal(topic("clip.done"), "Search");
  assert.equal(topic("incident.report"), "People");
  assert.equal(topic("login"), "System");
  assert.equal(hourOf(entry("login", "x")), null);
});
