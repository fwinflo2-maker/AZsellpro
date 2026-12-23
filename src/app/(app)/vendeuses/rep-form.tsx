"use client";

import { askConfirm } from "@/lib/dialogs";
import Link from "next/link";
import { useState, useTransition, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { Plus, Save, Target, Trash2 } from "lucide-react";
import { Flash, fieldInput } from "@/components/window";
import { Spinner } from "@/components/spinner";
import { deleteSalesRepAction, saveSalesRepAction, setDayTargetAction } from "./actions";

interface Rep { id: string; name: string; phone: string | null; agencyId: string | null; dailyTarget: number; isActive: boolean }

/** Formulaire de la fiche vendeuse + objectif d'un jour précis. */
export function RepForm({ agencies, rep, today, newHref }: { agencies: { id: string; label: string }[]; rep: Rep | null; today: string; newHref: string }) {
  const router = useRouter();
  const [name, setName] = useState(rep?.name ?? "");
  const [phone, setPhone] = useState(rep?.phone ?? "");
  const [agencyId, setAgencyId] = useState(rep?.agencyId ?? (agencies.length === 1 ? agencies[0].id : ""));
  const [target, setTarget] = useState(rep ? String(rep.dailyTarget) : "");
  const [active, setActive] = useState(rep?.isActive ?? true);
  const [day, setDay] = useState(today);
  const [dayAmount, setDayAmount] = useState("");
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  function run(fn: () => Promise<{ ok: boolean; error?: string; notice?: string }>, after?: () => void) {
    setError(null);
    setNotice(null);
    startTransition(async () => {
      const res = await fn();
      if (!res.ok) return setError(res.error ?? "Erreur.");
      setNotice(res.notice ?? "Enregistré.");
      after?.();
      router.refresh();
    });
  }

  function submit(e: FormEvent) {
    e.preventDefault();
    if (!name.trim()) return setError("Le nom est obligatoire.");
    const t = Number(target || 0);
    if (!(t >= 0)) return setError("Objectif journalier invalide.");
    run(() => saveSalesRepAction({ id: rep?.id, name, phone, agencyId: agencyId || undefined, dailyTarget: t, isActive: active }), () => {
      if (!rep) { setName(""); setPhone(""); setTarget(""); }
    });
  }

  return (
    <div className="rep-side">
      <form className="card win-form" onSubmit={submit}>
        <header className="card-head">
          <div><h2>{rep ? `Fiche — ${rep.name}` : "Nouvelle vendeuse"}</h2><p>Nom, boutique et objectif de vente journalier (HT).</p></div>
          {rep && <Link className="btn btn-secondary btn-sm" href={newHref}><Plus size={14} /> Nouvelle</Link>}
        </header>
        <div className="card-body">
          <Flash notice={notice} error={error} />
          <div className="form-grid-2">
            <label className="field" style={{ gridColumn: "1 / -1" }}><span>Nom complet *</span>
              <input style={fieldInput} value={name} onChange={(e) => setName(e.target.value)} required autoFocus={!rep} />
            </label>
            <label className="field"><span>Téléphone</span><input style={fieldInput} value={phone} onChange={(e) => setPhone(e.target.value)} inputMode="tel" /></label>
            <label className="field"><span>Agence / boutique</span>
              <select style={fieldInput} value={agencyId} onChange={(e) => setAgencyId(e.target.value)}>
                <option value="">Toutes les agences</option>
                {agencies.map((a) => <option key={a.id} value={a.id}>{a.label}</option>)}
              </select>
            </label>
            <label className="field"><span>Objectif journalier (FCFA HT)</span>
              <input style={fieldInput} type="number" min={0} step={1000} value={target} onChange={(e) => setTarget(e.target.value)} placeholder="0" />
            </label>
            {rep && (
              <label className="field field-check"><input type="checkbox" checked={active} onChange={(e) => setActive(e.target.checked)} /><span>Vendeuse active</span></label>
            )}
          </div>
        </div>
        <footer className="win-form-foot">
          {rep && (
            <button type="button" className="btn btn-secondary" disabled={pending}
              onClick={async () => await askConfirm(`Supprimer « ${rep.name} » ? Si elle a déjà des ventes, elle sera seulement désactivée.`) && run(() => deleteSalesRepAction(rep.id), () => router.push(newHref))}>
              <Trash2 size={14} /> Supprimer
            </button>
          )}
          <button type="submit" className="btn btn-primary" disabled={pending}>{pending ? <Spinner size={13} /> : <Save size={14} />} {rep ? "Enregistrer" : "Ajouter la vendeuse"}</button>
        </footer>
      </form>

      {rep && (
        <form className="card win-form" onSubmit={(e) => {
          e.preventDefault();
          const v = dayAmount.trim() === "" ? null : Number(dayAmount);
          if (v != null && !(v >= 0)) return setError("Montant invalide.");
          run(() => setDayTargetAction(rep.id, day, v), () => setDayAmount(""));
        }}>
          <header className="card-head"><div><h2><Target size={15} style={{ verticalAlign: -2 }} /> Objectif d&apos;un jour précis</h2><p>Remplace l&apos;objectif par défaut ({rep.dailyTarget.toLocaleString("fr-FR")} FCFA) pour une journée. Laissez vide pour revenir au défaut.</p></div></header>
          <div className="card-body">
            <div className="form-grid-2">
              <label className="field"><span>Jour</span><input style={fieldInput} type="date" value={day} onChange={(e) => setDay(e.target.value)} required /></label>
              <label className="field"><span>Objectif (FCFA HT)</span><input style={fieldInput} type="number" min={0} step={1000} value={dayAmount} onChange={(e) => setDayAmount(e.target.value)} placeholder="Défaut" /></label>
            </div>
          </div>
          <footer className="win-form-foot"><button type="submit" className="btn btn-primary" disabled={pending}><Save size={14} /> Enregistrer l&apos;objectif</button></footer>
        </form>
      )}
    </div>
  );
}
