"use client";
import { useState } from "react";
import { send } from "@/lib/api";
import { useApp } from "@/lib/context";
import { pct } from "@/lib/format";
import { Facts, Section, Slider, Status, Tag } from "../ui";

export function SituationPanel() {
  const { state, teams, incidents, detections, can, act, focus, open } = useApp();
  const [peak, setPeak] = useState(state.peak_stage);
  const f = state.flood;
  const active = incidents.filter((i) => i.status !== "closed");
  const pending = detections.filter((d) => d.status === "pending").length;
  const people = (s: string[]) => active.filter((i) => s.includes(i.status)).reduce((n, i) => n + i.people, 0);

  return (
    <>
      <Facts items={[
        ["Still waiting", people(["open", "assigned"])], ["On board", people(["on_board"])],
        ["At a hospital", people(["delivered"])], ["Flooded", `${f.flooded_km2} km²`],
        ["Map under water", pct(f.flooded_fraction)], ["Roads closed to trucks", `${f.roads_impassable_km} km`],
      ]} />
      {pending > 0 && <p className="next">{pending} detection{pending > 1 ? "s" : ""} not reviewed. <button className="link-btn" onClick={() => open("verify")}>Review them</button></p>}
      {!active.length && !pending && <p className="next">Nobody has been found yet. <button className="link-btn" onClick={() => open("footage")}>Scan drone footage</button></p>}

      <Section title="Teams">
        <ul className="rows">
          {teams.map((t) => {
            const live = state.teams.find((l) => l.id === t.id);
            return (
              <li key={t.id}>
                <button className="row" onClick={() => focus(live?.x ?? t.x, live?.y ?? t.y, 900)}>
                  <span className={`glyph ${t.mode}`} aria-hidden="true" />
                  <span className="grow"><strong>{t.name}</strong><small>{t.seats} seats, {t.kits} medical kits, from {t.base_name}</small></span>
                  {live?.held && <Tag tone="bad">holding</Tag>}{live?.source === "mqtt" && <Tag>MQTT</Tag>}
                  <Status value={t.state} label={t.state === "active" ? "under way" : t.state === "pending" ? "plan waiting" : undefined} />
                </button>
              </li>
            );
          })}
        </ul>
        <p className="hint">Bases are fire stations from OpenStreetMap. The teams are invented for the exercise.</p>
      </Section>

      <Section title="Flood scenario">
        <Slider label="Highest river stage" min={2} max={9} step={0.25} value={peak} unit=" m" disabled={!can("configure")} onChange={setPeak}
          help={can("configure") ? "Metres above the river surface in the elevation data." : "Only the commander can change this."} />
        {peak !== state.peak_stage && <button className="btn" onClick={() => void act(() => send("POST", "/api/scenario", { peak_stage: peak }), "Flood scenario changed")}>Apply {peak} m</button>}
        <p className="hint">The timing follows real rainfall of 24 to 29 August 2024 (ERA5). The height is a scenario setting, not a measurement of that flood.</p>
        {state.mqtt && <p className="hint">MQTT {state.mqtt.connected ? "connected" : "disconnected"}: {state.mqtt.accepted} positions accepted, {state.mqtt.rejected} rejected.</p>}
      </Section>
    </>
  );
}
