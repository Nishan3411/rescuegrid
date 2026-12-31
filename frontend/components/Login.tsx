"use client";
import { useState } from "react";
import { send } from "@/lib/api";
import type { Me } from "@/lib/types";
import { Mark } from "./icons";

export function Login({ onSignIn, error: initial }: { onSignIn: (m: Me) => void; error: string }) {
  const [error, setError] = useState(initial), [busy, setBusy] = useState(false);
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
      <form onSubmit={submit} className="login-form stack">
        <p className="brand"><Mark size={34} />RescueGrid</p>
        <h1>Sign in to the exercise</h1>
        <p className="soft">A flood response simulation on a digital twin of Vadodara. Teams, drones and missions are simulated. Never use it for real rescue decisions.</p>
        <label className="field"><span>Username</span><input name="username" autoComplete="username" autoCapitalize="none" required autoFocus maxLength={40} /></label>
        <label className="field"><span>Password</span><input name="password" type="password" autoComplete="current-password" required maxLength={200} /></label>
        {error && <p className="note danger" role="alert">{error}</p>}
        <button className="btn go wide" disabled={busy}>{busy ? "Signing in" : "Sign in"}</button>
        <details className="small"><summary className="link">Which account do I use?</summary>
          <p className="soft" style={{ marginTop: 8 }}>The first start creates four accounts: observer looks, operator reviews and plans, commander approves, admin manages accounts. Their passwords are printed in the terminal and saved in the data folder.</p></details>
      </form>
    </main>
  );
}
