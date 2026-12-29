"use client";
import { useEffect, useRef, useState } from "react";
import { send, upload } from "@/lib/api";
import { useApp } from "@/lib/context";
import type { Clip, Detection } from "@/lib/types";
import { Empty, Notice, Section, Status, Tag } from "../ui";

const KIND = { synthetic: "Synthetic", real: "Real footage", upload: "Uploaded" };

/** Video with the tracked boxes of each candidate drawn at the current time. */
function Player({ clip, detections }: { clip: Clip; detections: Detection[] }) {
  const video = useRef<HTMLVideoElement>(null);
  const [t, setT] = useState(0);
  useEffect(() => {
    let id = 0;
    const step = () => { setT(video.current?.currentTime ?? 0); id = requestAnimationFrame(step); };
    id = requestAnimationFrame(step);
    return () => cancelAnimationFrame(id);
  }, []);
  const s = clip.stats;
  const boxes = s ? detections.flatMap((d) => {
    const near = d.trail.reduce<Detection["trail"][number] | null>((b, o) => (Math.abs(o.t - t) < Math.abs((b?.t ?? 1e9) - t) ? o : b), null);
    return near && Math.abs(near.t - t) <= 0.26 ? [{ d, box: near.box, score: near.s }] : [];
  }) : [];
  return (
    <div className="player">
      <video ref={video} src={`/api/clips/${clip.id}/video`} controls muted playsInline preload="metadata" aria-label={clip.title} />
      {s && <svg viewBox={`0 0 ${s.width} ${s.height}`} aria-hidden="true">
        {boxes.map(({ d, box, score }) => (
          <g key={d.id} className={d.status}>
            <rect x={box[0]} y={box[1]} width={box[2]! - box[0]!} height={box[3]! - box[1]!} vectorEffect="non-scaling-stroke" />
            <text x={box[0]} y={box[1]! - 8} fontSize={s.width / 48}>#{d.id} {score.toFixed(2)}</text>
          </g>))}
      </svg>}
    </div>
  );
}

export function FootagePanel() {
  const { clips, detections, can, act, open } = useApp();
  const [id, setId] = useState(clips[0]?.id);
  const [busy, setBusy] = useState(false);
  const clip = clips.find((c) => c.id === id) ?? clips[0];
  const form = useRef<HTMLFormElement>(null);

  async function add(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    if (!(f.get("telemetry") as File)?.size) f.delete("telemetry");
    setBusy(true);
    let made = 0;
    if (await act(async () => { made = (await upload<{ id: number }>("/api/clips", f)).id; }, "Footage added")) { form.current?.reset(); setId(made); }
    setBusy(false);
  }

  if (!clip) return <Empty>No footage yet. Add a file below.</Empty>;
  const mine = detections.filter((d) => d.clip_id === clip.id);
  return (
    <>
      <div className="tabs" role="group" aria-label="Clips">
        {clips.map((c) => <button key={c.id} aria-pressed={c.id === clip.id} onClick={() => setId(c.id)}>{c.title}</button>)}
      </div>
      <Player key={clip.id} clip={clip} detections={mine} />
      <p className="tags"><Tag tone={clip.kind === "synthetic" ? "warn" : ""}>{KIND[clip.kind]}</Tag><Status value={clip.status} /><Tag>{clip.located ? "Has drone telemetry" : "No telemetry"}</Tag></p>
      {clip.status === "processing" && <div className="progress"><progress max={1} value={clip.progress ?? 0} aria-label="Scanning" /><span>{Math.round((clip.progress ?? 0) * 100)} %</span></div>}
      {clip.status === "failed" && <Notice tone="bad">Scan failed: {clip.error}</Notice>}
      {(clip.status === "ready" || clip.status === "failed") && (
        <button className="btn primary" disabled={!can("verify")} onClick={() => void act(() => send("POST", `/api/clips/${clip.id}/process`), "Scan started")}>Scan for people</button>)}
      {clip.status === "done" && clip.stats && (
        <>
          <p>{clip.stats.boxes} boxes in {clip.stats.frames_sampled} sampled frames became <strong>{clip.stats.candidates} candidate{clip.stats.candidates === 1 ? "" : "s"}</strong>. {clip.stats.short_tracks_dropped} short track{clip.stats.short_tracks_dropped === 1 ? " was" : "s were"} dropped.</p>
          {mine.some((d) => d.status === "pending") && <button className="btn primary" onClick={() => open("verify")}>Review candidates</button>}
        </>)}
      {!clip.located && <Notice>Without telemetry the camera position is unknown. You place each person on the map by hand.</Notice>}
      <p className="hint">{clip.credit}</p>

      {can("verify") && (
        <Section title="Add footage">
          <form ref={form} onSubmit={add} className="stack">
            <label className="field"><span>Title</span><input name="title" required maxLength={120} /></label>
            <label className="field"><span>Video (MP4, WebM or MOV)</span><input name="video" type="file" required accept=".mp4,.webm,.mov,.m4v" /></label>
            <label className="field"><span>Telemetry (JSON, optional)</span><input name="telemetry" type="file" accept=".json" /></label>
            <button className="btn" disabled={busy}>{busy ? "Uploading" : "Add footage"}</button>
          </form>
          <p className="hint">Files stay on this computer. The first three minutes are scanned.</p>
        </Section>)}
    </>
  );
}
