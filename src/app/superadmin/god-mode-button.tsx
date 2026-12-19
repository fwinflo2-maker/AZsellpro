"use client";

import { useState, useTransition } from "react";
import { Zap } from "lucide-react";
import { Spinner } from "@/components/spinner";
import { enterGodModeAction } from "./god-mode";

export function GodModeButton({ companyId, companyName, compact, to = "/espace", label = "Mode God" }: { companyId: string; companyName: string; compact?: boolean; to?: string; label?: string }) {
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  function enter() {
    if (!window.confirm(`Entrer dans « ${companyName} » avec tous les droits (mode God, 2 h) ?`)) return;
    setError(null);
    startTransition(async () => {
      const res = await enterGodModeAction(companyId);
      if (res.ok) window.location.assign(to);
      else if (compact) window.alert(res.error ?? "Erreur.");
      else setError(res.error ?? "Erreur.");
    });
  }

  return (
    <>
      <button type="button" className={compact ? "icon-btn" : to === "/espace" ? "btn btn-primary btn-sm" : "btn btn-secondary btn-sm"} onClick={enter} disabled={pending}
        title="Mode God : entrer avec tous les droits" aria-label={`Mode God pour ${companyName}`}>
        {pending ? <Spinner size={13} /> : <Zap size={14} />}{compact ? null : ` ${label}`}
      </button>
      {error && <p className="form-error">{error}</p>}
    </>
  );
}