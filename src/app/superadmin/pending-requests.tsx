"use client";

import { useState, useTransition } from "react";
import { Check, X } from "lucide-react";
import { toggleCompanyAction } from "./actions";
import { Spinner } from "@/components/spinner";

interface PendingCompany {
  id: string;
  name: string;
  legalForm: string;
  email: string;
  createdAt: string;
}

export function PendingRequests({ companies }: { companies: PendingCompany[] }) {
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  if (companies.length === 0) return null;

  function decide(c: PendingCompany, approve: boolean) {
    const action = approve ? "Approuver et activer" : "Refuser";
    const ok = window.confirm(`${action} la demande de l'entreprise « ${c.name} » ?`);
    if (!ok) return;
    setError(null);
    startTransition(async () => {
      const res = await toggleCompanyAction(c.id, approve);
      if (!res.ok) setError(res.error ?? "Erreur.");
    });
  }

  return (
    <section className="card" style={{ borderColor: "var(--accent-line)" }}>
      <header className="card-head">
        <div>
          <h2>Demandes d&apos;inscription en attente</h2>
          <p>{companies.length} entreprise(s) attendent votre décision. L&apos;entreprise ne peut pas se connecter tant qu&apos;elle n&apos;est pas approuvée.</p>
        </div>
      </header>
      {error && <p className="form-error" style={{ margin: "0 16px 10px" }}>{error}</p>}
      <div className="table-wrap">
        <table className="tbl">
          <tbody>
            {companies.map((c) => (
              <tr key={c.id}>
                <td>
                  <span className="cell-strong">{c.name}</span>
                  <div className="cell-muted">
                    {[c.legalForm, c.email, `inscrite le ${c.createdAt}`].filter(Boolean).join(" · ")}
                  </div>
                </td>
                <td style={{ textAlign: "right", whiteSpace: "nowrap" }}>
                  <button className="btn btn-primary btn-sm" onClick={() => decide(c, true)} disabled={pending}>
                    {pending ? <Spinner size={13} /> : <><Check size={14} /> Approuver</>}
                  </button>{" "}
                  <button className="btn btn-secondary btn-sm" onClick={() => decide(c, false)} disabled={pending}>
                    <X size={14} /> Refuser
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}
