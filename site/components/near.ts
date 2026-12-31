"use client";

import { type RefObject, useEffect, useState } from "react";
import { type Twin, loadTwin } from "~/scene/load";
import { BASE, data } from "./repo";

/** The city, loaded when the element is about to be seen. The 3D scene uses the same download. */
export function useTwin(ref: RefObject<HTMLElement | null>): Twin | null | undefined {
  const [twin, setTwin] = useState<Twin | null>();
  useEffect(() => {
    let gone = false;
    const seen = new IntersectionObserver(([e]) => {
      if (!e?.isIntersecting) return;
      seen.disconnect();
      loadTwin(BASE, data.world.rows * data.world.cols).then((t) => { if (!gone) setTwin(t); }, () => { if (!gone) setTwin(null); });
    }, { rootMargin: "900px" });
    seen.observe(ref.current!);
    return () => { gone = true; seen.disconnect(); };
  }, [ref]);
  return twin;
}
