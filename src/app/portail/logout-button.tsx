"use client";

import { useState } from "react";
import { LogOut } from "lucide-react";

/** Même déconnexion que l'interface employés : API logout puis retour à /connexion. */
export function PortalLogoutButton() {
  const [busy, setBusy] = useState(false);
  async function logout() {
    setBusy(true);
    try { await fetch("/api/auth/logout", { method: "POST" }); } catch { /* on redirige quand même */ }
    window.location.assign("/connexion");
  }
  return (
    <button type="button" className="btn btn-sm" onClick={logout} disabled={busy}>
      <LogOut size={14} /> {busy ? "Déconnexion…" : "Déconnexion"}
    </button>
  );
}
