"use client";
import { useEffect, useState } from "react";
import { get } from "@/lib/api";
import { useApp } from "@/lib/context";
import { pct } from "@/lib/format";
import type { SatInfo } from "@/lib/types";
import { Notice, Section } from "../ui";

const LAYERS = [["", "No satellite layer"], ["rgb", "True colour, 8 October 2024"], ["s1_before", "Radar, 16 August 2024 (before)"], ["s1_during", "Radar, 28 August 2024 (during the flood)"],
  ["open_water", "New open water found by radar"], ["ndwi", "Permanent water (water index)"]] as const;

export function SatellitePanel() {
  const { setLayers, state } = useApp();
  const [info, setInfo] = useState<SatInfo | null>(null);
  const [error, setError] = useState("");
  const [layer, setLayer] = useState("");
  useEffect(() => { get<SatInfo>("/api/satellite").then(setInfo).catch((e: Error) => setError(e.message)); }, []);
  const choose = (v: string) => { setLayer(v); setLayers({ overlay: v ? `/api/satellite/${v}.png` : null }); };
  const now = info?.comparison.find((c) => Math.abs(c.stage_m - state.stage) < 0.02) ?? info?.comparison[2];

  return (
    <>
      <p>Real Sentinel images of Vadodara. The second radar pass was at 06:32 on 28 August 2024, during the actual flood.</p>
      <fieldset className="radio"><legend>Show on the map</legend>
        {LAYERS.map(([v, l]) => <label key={v}><input type="radio" name="layer" checked={layer === v} onChange={() => choose(v)} />{l}</label>)}
      </fieldset>
      {error && <Notice tone="bad">{error}</Notice>}
      {info && now && (
        <Section title="Radar compared with the flood model">
          <p>Radar found {now.radar_open_water_km2} km² of new open water. The model floods {now.model_km2} km² at {now.stage_m} m.</p>
          <table className="grid"><thead><tr><th>River stage</th><th className="n">Radar water inside the model</th><th className="n">Model seen by radar</th><th className="n">Overlap (IoU)</th></tr></thead>
            <tbody>{info.comparison.map((c) => <tr key={c.stage_m}><th scope="row">{c.stage_m} m</th><td className="n">{pct(c.radar_water_inside_model)}</td><td className="n">{pct(c.model_seen_by_radar, 1)}</td><td className="n">{c.iou.toFixed(3)}</td></tr>)}</tbody></table>
          <Notice tone="warn">This does not validate the model. Between buildings and under trees, water makes radar brighter instead of darker, so this method misses most city flooding. That applies to {pct(now.model_area_radar_blind)} of the modelled area.</Notice>
        </Section>)}
      {info && <p className="hint">{info.credit}. Water index threshold {info.ndwi_threshold.toFixed(2)}, permanent water {info.permanent_water_km2} km².</p>}
    </>
  );
}
