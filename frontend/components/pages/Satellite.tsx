"use client";
import { useEffect, useState } from "react";
import { useApp } from "@/lib/context";
import { pct } from "@/lib/format";
import { useApi } from "@/lib/useApi";
import type { SatInfo } from "@/lib/types";
import { Facts, Note, Page, Section } from "../ui";

const LAYERS = [["", "None", "The twin without an image"], ["rgb", "True colour", "Sentinel-2, 8 October 2024"], ["s1_before", "Radar before", "Sentinel-1, 16 August 2024"], ["s1_during", "Radar during the flood", "Sentinel-1, 28 August 2024, 06:32"], ["open_water", "New open water", "Darker in the second radar image"], ["ndwi", "Permanent water", "From the water index"]] as const;

export function Satellite() {
  const { setLayers, state } = useApp(), { data: info, error } = useApi<SatInfo>("/api/satellite"), [layer, setLayer] = useState<string>("s1_during");
  useEffect(() => { setLayers({ overlay: layer ? `/api/satellite/${layer}.png` : null }); }, [layer, setLayers]);
  const now = info?.comparison.find((c) => Math.abs(c.stage_m - state.stage) < 0.02) ?? info?.comparison[2];
  return (
    <Page title="Satellite" about="Real Sentinel images of Vadodara. The second radar pass came over during the actual flood of August 2024.">
      <fieldset><legend className="sr">Image on the map</legend><ul className="shots">{LAYERS.map(([v, l, h]) => <li key={v}><label><input type="radio" name="layer" checked={layer === v} onChange={() => setLayer(v)} />{v ? <img src={`/api/satellite/${v}.png`} width={120} height={132} alt="" loading="lazy" /> : <span className="none" />}<b>{l}</b><small>{h}</small></label></li>)}</ul></fieldset>
      {error && <Note tone="danger">{error}</Note>}
      {info && now && <Section title="Radar against the flood model"><div className="stack">
        <Facts items={[["New open water", <>{now.radar_open_water_km2} <small>km², radar</small></>], ["Model floods", <>{now.model_km2} <small>km² at {now.stage_m} m</small></>], ["Radar water in the model", pct(now.radar_water_inside_model)], ["Overlap (IoU)", now.iou.toFixed(3)]]} />
        <Note tone="decide">This does not validate the model. Between buildings and under trees water makes radar brighter, not darker, so this method misses most flooding in a city. That applies to {pct(now.model_area_radar_blind)} of the modelled area.</Note>
        <table className="tbl"><thead><tr><th>River stage</th><th className="n">Radar water inside the model</th><th className="n">Model seen by radar</th><th className="n">Overlap</th></tr></thead><tbody>{info.comparison.map((c) => <tr key={c.stage_m}><th scope="row">{c.stage_m} m</th><td className="n">{pct(c.radar_water_inside_model)}</td><td className="n">{pct(c.model_seen_by_radar, 1)}</td><td className="n">{c.iou.toFixed(3)}</td></tr>)}</tbody></table>
        <p className="hint">{info.credit}. Water index threshold {info.ndwi_threshold.toFixed(2)}, permanent water {info.permanent_water_km2} km².</p></div></Section>}
    </Page>
  );
}
