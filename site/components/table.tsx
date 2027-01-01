"use client";

import { type ReactNode, useEffect, useRef } from "react";

/** The picture of the control room lies on a table like a map, and stands up while the page is scrolled. */
export function Table({ children }: { children: ReactNode }) {
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const e = box.current!;
    if (matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    let frame = 0;
    const look = () => { frame = 0; const r = e.getBoundingClientRect(); e.style.setProperty("--p", Math.min(1, Math.max(0, (innerHeight * 0.98 - r.top) / (innerHeight * 0.72))).toFixed(4)); };
    const ask = () => { frame ||= requestAnimationFrame(look); };
    look();
    addEventListener("scroll", ask, { passive: true });
    addEventListener("resize", ask);
    return () => { cancelAnimationFrame(frame); removeEventListener("scroll", ask); removeEventListener("resize", ask); };
  }, []);
  return <div className="table-3d" ref={box}><div className="table-top">{children}{[[22, 40], [46, 62], [58, 30]].map(([x, y]) => <i key={x} aria-hidden style={{ left: `${x}%`, top: `${y}%` }} />)}</div></div>;
}
