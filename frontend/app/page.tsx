"use client";
import { useEffect, useState } from "react";
import { App } from "@/components/App";
import { Login } from "@/components/Login";
import { ApiError, get } from "@/lib/api";
import type { Me } from "@/lib/types";

export default function Page() {
  const [me, setMe] = useState<Me | null>(null);
  const [status, setStatus] = useState<"checking" | "ready">("checking");
  const [error, setError] = useState("");

  useEffect(() => {
    get<Me>("/api/me").then(setMe).catch((e: ApiError) => { if (e.status !== 401) setError(e.message); })
      .finally(() => setStatus("ready"));
  }, []);

  if (status === "checking") return <p className="boot" role="status">Opening RescueGrid</p>;
  return me ? <App me={me} onSignOut={() => setMe(null)} /> : <Login onSignIn={setMe} error={error} />;
}
