"use client";
import { useEffect, useMemo, useRef, useState } from "react";
import { send, upload } from "@/lib/api";
import { pickId, useApp } from "@/lib/context";
import { gridRef, plural } from "@/lib/format";
import type { Clip, Detection } from "@/lib/types";
import { Empty, Modal, Note, Page, Section, Status, Tag } from "../ui";

const KIND = { synthetic: "Synthetic footage", real: "Real footage", upload: "Uploaded" };

/** Video with the tracked boxes, and one lane per candidate that shows when it is in the picture. */
function Player({ clip, detections, start }: { clip: Clip; detections: Detection[]; start: Detection | null }) {
  const video = useRef<HTMLVideoElement>(null), { go } = useApp(), [t, setT] = useState(0), [length, setLength] = useState(clip.stats?.duration_s ?? 0);
  useEffect(() => {
    let id = 0;
    const step = () => { setT(video.current?.currentTime ?? 0); id = requestAnimationFrame(step); };
    id = requestAnimationFrame(step);
    return () => cancelAnimationFrame(id);
  }, []);
  const seek = (v: number) => { if (video.current) video.current.currentTime = v; };
  const first = start?.t_first;
  useEffect(() => { if (first !== undefined) seek(Math.max(0, first - 0.5)); }, [first]);
  const s = clip.stats, boxes = s ? detections.flatMap((d) => {
    const near = d.trail.reduce<Detection["trail"][number] | null>((b, o) => (Math.abs(o.t - t) < Math.abs((b?.t ?? 1e9) - t) ? o : b), null);
    return near && Math.abs(near.t - t) <= 0.26 ? [{ d, box: near.box, score: near.s }] : [];
  }) : [];
  return (
    <>
      <div className="player">
        <video ref={video} src={`/api/clips/${clip.id}/video`} controls muted playsInline preload="metadata" aria-label={clip.title} onLoadedMetadata={(e) => setLength(e.currentTarget.duration)} />
        {s && <svg viewBox={`0 0 ${s.width} ${s.height}`} aria-hidden="true">{boxes.map(({ d, box, score }) => <g key={d.id} className={d.status}><rect x={box[0]} y={box[1]} width={box[2]! - box[0]!} height={box[3]! - box[1]!} vectorEffect="non-scaling-stroke" /><text x={box[0]} y={box[1]! - 8} fontSize={s.width / 52}>{d.id}: {score.toFixed(2)}</text></g>)}</svg>}
      </div>
      {detections.length > 0 && length > 0 && <div className="lanes" role="group" aria-label="When each candidate is in the picture">
        {[...detections].sort((a, b) => a.t_first - b.t_first).map((d) => <div key={d.id}><button className="link small" onClick={() => (d.status === "pending" ? go("/review/", `detection-${d.id}`) : d.incident_id ? go("/registry/", `incident-${d.incident_id}`) : seek(d.t_best))}>{d.id}</button>
          <button className={`lane ${d.status}`} style={{ left: `calc(34px + (100% - 34px) * ${d.t_first / length})`, width: `max(6px, calc((100% - 34px) * ${(d.t_last - d.t_first) / length}))` }} aria-label={`Candidate ${d.id}, ${d.status}, from second ${d.t_first.toFixed(0)}. Jump there`} title={`Candidate ${d.id}, score ${d.score.toFixed(2)}`} onClick={() => seek(d.t_first)} /></div>)}
        <i style={{ left: `calc(34px + (100% - 34px) * ${Math.min(1, t / length)})` }} /></div>}
    </>
  );
}

/** Views of the simulated drones, drawn from the twin about five times a second. */
function DroneViews() {
  const { state, feed, follow, world } = useApp(), refs = useRef(new Map<string, HTMLCanvasElement>());
  useEffect(() => {
    const t = setInterval(() => { if (!document.hidden) for (const [k, c] of refs.current) { const b = c.getBoundingClientRect(); if (b.bottom > 0 && b.top < innerHeight) feed(k, c); } }, 200);
    return () => clearInterval(t);
  }, [feed]);
  if (!state.drones.length) return <Empty title="No drone is flying">Start an approved search and each drone gets a view here.</Empty>;
  return <ul className="views">{state.drones.map((d) => { const k = `drone-${d.mission}-${d.id}`; return <li key={k}><button onClick={() => follow(k)} aria-label={`Follow drone ${d.id}`}><canvas width={640} height={360} ref={(el) => { if (el) refs.current.set(k, el); else refs.current.delete(k); }} aria-hidden="true" />
    <span className="osd"><b>{d.id}</b><span>{Math.round(d.alt)} m</span><span>{gridRef(d.x, d.y, world.height)}</span><span>{Math.round(d.battery)} %</span></span><span className="mock">Rendered from the twin</span></button></li>; })}</ul>;
}

function Upload({ onClose, onMade }: { onClose: () => void; onMade: (id: number) => void }) {
  const { act } = useApp(), [busy, setBusy] = useState(false);
  async function add(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    if (!(f.get("telemetry") as File)?.size) f.delete("telemetry");
    setBusy(true);
    let made = 0;
    if (await act(async () => { made = (await upload<{ id: number }>("/api/clips", f)).id; }, "Footage added")) { onMade(made); onClose(); }
    setBusy(false);
  }
  return <Modal label="Add footage" className="box" onClose={onClose}><h2>Add footage</h2><p className="soft">Files stay on this computer. The first three minutes are scanned.</p>
    <form onSubmit={add} className="stack" style={{ marginTop: 16 }}><label className="field"><span>Title</span><input name="title" data-first required maxLength={120} /></label><label className="field"><span>Video (MP4, WebM or MOV)</span><input name="video" type="file" required accept=".mp4,.webm,.mov,.m4v" /></label>
      <label className="field"><span>Telemetry (JSON, optional)</span><input name="telemetry" type="file" accept=".json" /><small>Without it the camera position is unknown and you place each person by hand.</small></label>
      <p className="btns"><button type="button" className="btn" onClick={onClose}>Cancel</button><button className="btn go" disabled={busy}>{busy ? "Uploading" : "Add footage"}</button></p></form></Modal>;
}

export function Feeds() {
  const { clips, detections, can, act, go, selected, select } = useApp(), [adding, setAdding] = useState(false);
  const wanted = pickId(selected, "detection"), start = useMemo(() => detections.find((d) => d.id === wanted) ?? null, [detections, wanted]), id = start?.clip_id ?? pickId(selected, "clip") ?? clips[0]?.id, clip = clips.find((c) => c.id === id) ?? clips[0];
  const mine = detections.filter((d) => d.clip_id === clip?.id), waiting = mine.filter((d) => d.status === "pending").length;
  return (
    <Page title="Camera feeds" about="Footage to search for people, and what the simulated drones would see." end={can("verify") && <button className="btn" onClick={() => setAdding(true)}>Add footage</button>}>
      {adding && <Upload onClose={() => setAdding(false)} onMade={(n) => select(`clip-${n}`)} />}
      <ul className="clips" aria-label="Clips">{clips.map((c) => <li key={c.id}><button aria-pressed={c.id === clip?.id} onClick={() => select(`clip-${c.id}`)}><b>{c.title}</b><small>{KIND[c.kind]}</small><Status value={c.status} /></button></li>)}</ul>
      {!clip ? <Empty title="No footage yet" /> : <div className="stack">
        <Player key={clip.id} clip={clip} detections={mine} start={start} />
        <div className="under"><Tag tone={clip.kind === "synthetic" ? "decide" : ""}>{KIND[clip.kind]}</Tag><Tag>{clip.located ? "With telemetry" : "No telemetry"}</Tag>
          {clip.status === "done" && clip.stats && <span className="small">{plural(clip.stats.boxes, "box", "boxes")} in {clip.stats.frames_sampled} frames became <b>{plural(clip.stats.candidates, "candidate")}</b>. {plural(clip.stats.short_tracks_dropped, "short track")} dropped.</span>}
          {(clip.status === "ready" || clip.status === "failed") && <button className="btn go" disabled={!can("verify")} onClick={() => void act(() => send("POST", `/api/clips/${clip.id}/process`), "Scan started")}>Scan for people</button>}
          {waiting > 0 && <button className="btn go" onClick={() => go("/review/", `detection-${mine.find((d) => d.status === "pending")!.id}`)}>Review {plural(waiting, "candidate")}</button>}</div>
        {clip.status === "processing" && <div className="meter"><progress max={1} value={clip.progress ?? 0} aria-label="Scan progress" /><span>{Math.round((clip.progress ?? 0) * 100)} %</span></div>}
        {clip.status === "failed" && <Note tone="danger">The scan failed: {clip.error}</Note>}
        {!clip.located && <Note>This clip has no telemetry, so nobody knows where the camera was. You place each person on the map by hand.</Note>}
        <p className="hint">{clip.credit}</p></div>}
      <Section title="From the simulated drones"><DroneViews /><p className="hint" style={{ marginTop: 10 }}>These pictures are drawn from the digital twin. They are not camera images, and nobody is searched for in them.</p></Section>
    </Page>
  );
}
