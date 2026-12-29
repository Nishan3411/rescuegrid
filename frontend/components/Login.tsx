"use client";
import { useState } from "react";
import { send } from "@/lib/api";
import type { Me } from "@/lib/types";

export function Login({ onSignIn, error: initial }: { onSignIn: (m: Me) => void; error: string }) {
  const [error, setError] = useState(initial);
  const [busy, setBusy] = useState(false);

  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    setBusy(true);
    setError("");
    try {
      onSignIn(await send<Me>("POST", "/api/login", { username: f.get("username"), password: f.get("password") }));
    } catch (err) {
      setError((err as Error).message);
      setBusy(false);
    }
  }

  return (
    <main className="login">
      <div className="login-map" aria-hidden="true" />
      <form onSubmit={submit} className="login-card">
        <p className="sim-tag">Simulation</p>
        <h1>RescueGrid</h1>
        <p className="lede">A flood response exercise on a digital twin of Vadodara. Teams, drones and missions are simulated. Do not use it for real rescue decisions.</p>
        <label className="field"><span>Username</span>
          <input name="username" autoComplete="username" required autoFocus maxLength={40} />
        </label>
        <label className="field"><span>Password</span>
          <input name="password" type="password" autoComplete="current-password" required maxLength={200} />
        </label>
        {error && <p className="notice bad" role="alert">{error}</p>}
        <button className="btn primary wide" disabled={busy}>{busy ? "Signing in" : "Sign in"}</button>
        <p className="hint">The accounts observer, operator, commander and admin are created on the first start. Their passwords are printed in the terminal.</p>
      </form>
    </main>
  );
}
