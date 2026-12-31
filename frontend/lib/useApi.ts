"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { get } from "./api";

/** Loads one resource, again whenever ``when`` changes. Old data stays visible while it reloads. */
export function useApi<T>(url: string, when: unknown = null): { data: T | null; error: string; again: () => void } {
  const [data, setData] = useState<T | null>(null), [error, setError] = useState(""), n = useRef(0);
  const again = useCallback(() => {
    const mine = ++n.current;
    get<T>(url).then((d) => { if (mine === n.current) { setData(d); setError(""); } }).catch((e: Error) => { if (mine === n.current) setError(e.message); });
  }, [url]);
  useEffect(again, [again, when]);
  return { data, error, again };
}
