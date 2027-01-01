"use client";

import { useEffect, useRef } from "react";
import { spot, useSpace } from "@/components/space";
import { write } from "@/twin/stage";
import type { Crowd } from "~/scene/crowd";

/** Two hundred people on a plain, in four ranks. Those the model found get a colour. The numbers beside it say the same. */
export function Seen({ ranks }: { ranks: [string, number][] }) {
  const names = useRef<HTMLDivElement>(null);
  const { canvas, space, depth, id } = useSpace<Crowd>(async (c, o) => { const m = await import("~/scene/crowd"); return m.crowd(c, ranks.map(([name, share]) => ({ name, share })), { ...o, names: (l) => write(names.current?.children, l) }); });
  useEffect(() => {
    if (depth !== "deep") return;
    const seen = new IntersectionObserver(([e]) => { if (e?.isIntersecting) { space.current?.start(); seen.disconnect(); } }, { threshold: 0.55 });
    seen.observe(canvas.current!);
    return () => seen.disconnect();
  }, [depth, canvas, space]);
  if (depth === "flat") return null;
  return (
    <figure className="crowd" data-depth={depth} onPointerMove={(e) => { const [x, y, w, h] = spot(e); space.current?.pointer((x / w) * 2 - 1, (y / h) * 2 - 1); }} onPointerLeave={() => space.current?.pointer(0, 0)}>
      <div className="crowd-pic" role="img" aria-label="Four ranks of fifty people, from near to far. In the nearest most are coloured, because the model found them. In the farthest nobody is."><canvas key={id} ref={canvas} className="deep" /><div className="tags-3d" ref={names}>{ranks.map(([t]) => <b key={t} />)}</div></div>
      <figcaption>Each figure stands for two of every hundred people of that size. Blue: the model found them. How many is measured; which ones is drawn by lot.</figcaption>
    </figure>
  );
}
