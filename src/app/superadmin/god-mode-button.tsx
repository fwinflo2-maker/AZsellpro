"use client";

import { tell } from "@/lib/dialogs";
import { useState, useTransition } from "react";
import { Zap } from "lucide-react";
import { Popup } from "@/components/popup";
import { Spinner } from "@/components/spinner";
import { enterGodModeAction } from "./god-mode";

export function GodModeButton({ companyId, companyName, compact, to = "/espace", label = "Mode God", userId, userLabel }: { companyId: string; companyName: string; userId?: string; userLabel?: string; compact?: boolean; to?: string; label?: string }) {
  const [error, setError] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  const [write, setWrite] = useState(false);
  const [pending, startTransition] = useTransition();

  function enter() {
    setOpen(false);
    setError(null);
    startTransition(async () => {
      const res = await enterGodModeAction(companyId, userId, write);
      if (res.ok) window.location.assign(to);
      else if (compact) tell(res.error ?? "Erreur.");
      else setError(res.error ?? "Erreur.");
    });
  }

  return (
    <>
      <button type="button" className={compact ? "icon-btn" : to === "/espace" ? "btn btn-primary btn-sm" : "btn btn-secondary btn-sm"}
        onClick={() => { setWrite(false); setOpen(true); }} disabled={pending}
        title={userId ? "Mode God : entrer avec ce compte" : "Mode God : entrer avec tous les droits"} aria-label={`Mode God pour ${companyName}`}>
        {pending ? <Spinner size={13} /> : <Zap size={14} />}{compact ? null : ` ${label}`}
      </button>
      {error && <p className="form-error">{error}</p>}
      {open && (
        <Popup label="Mode God" onClose={() => setOpen(false)}>
          <div style={{ display: "flex", flexDirection: "column", gap: 14, textAlign: "left" }}>
            <h2 style={{ margin: 0 }}>Mode God — {companyName}</h2>
            <p style={{ margin: 0 }}>{userId ? `Entrer avec le compte ${userLabel ?? ""}` : "Entrer avec tous les droits"} (2 h).</p>
            <label style={{ display: "flex", gap: 10, alignItems: "flex-start" }}>
              <input type="checkbox" checked={write} onChange={(e) => setWrite(e.target.checked)} style={{ marginTop: 3 }} />
              <span><b>Activer la modification des données</b><br />Sans cette case, vous naviguez en mode diagnostic : lecture seule.</span>
            </label>
            <div style={{ display: "flex", gap: 8, justifyContent: "flex-end" }}>
              <button type="button" className="btn btn-secondary" onClick={() => setOpen(false)}>Annuler</button>
              <button type="button" className="btn btn-primary" onClick={enter}>{write ? "Entrer et modifier" : "Entrer en diagnostic"}</button>
            </div>
          </div>
        </Popup>
      )}
    </>
  );
}
