"use client";

import { askConfirm, tell } from "@/lib/dialogs";
import { useState, useTransition } from "react";
import { Zap } from "lucide-react";
import { Spinner } from "@/components/spinner";
import { enterGodModeAction } from "./god-mode";

export function GodModeButton({ companyId, companyName, compact, to = "/espace", label = "Mode God", userId, userLabel }: { companyId: string; companyName: string; userId?: string; userLabel?: string; compact?: boolean; to?: string; label?: string }) {
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  async function enter() {
    const msg = userId
      ? `Entrer dans « ${companyName} » avec le compte ${userLabel ?? ""} (mode God, 2 h) ?`
      : `Entrer dans « ${companyName} » avec tous les droits (mode God, 2 h) ?`;
    if (!await askConfirm(msg)) return;
    setError(null);
    startTransition(async () => {
      const res = await enterGodModeAction(companyId, userId);
      if (res.ok) window.location.assign(to);
      else if (compact) tell(res.error ?? "Erreur.");
      else setError(res.error ?? "Erreur.");
    });
  }

  return (
    <>
      <button type="button" className={compact ? "icon-btn" : to === "/espace" ? "btn btn-primary btn-sm" : "btn btn-secondary btn-sm"} onClick={enter} disabled={pending}
        title={userId ? "Mode God : entrer avec ce compte" : "Mode God : entrer avec tous les droits"} aria-label={`Mode God pour ${companyName}`}>
        {pending ? <Spinner size={13} /> : <Zap size={14} />}{compact ? null : ` ${label}`}
      </button>
      {error && <p className="form-error">{error}</p>}
    </>
  );
}