"use client";

import { useState, useTransition, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { Unlock, Vault, Wallet } from "lucide-react";
import { CashFlowVisual } from "@/components/cash-flow-visual";
import { EntryHint } from "@/components/entry-hint";
import { fieldInput } from "@/components/window";
import { Spinner } from "@/components/spinner";
import { openSessionAction } from "./actions";
import type { CashRegister } from "./data";

/** Ouverture d'une caisse fermée : sur les sessions et sur le décaissement. */
export function OpenRegisterForm(props: { registers: CashRegister[]; onError: (message: string | null) => void; onOpened: () => void; mustChoose?: boolean }) {
  const router = useRouter();
  const [chosen, setChosen] = useState("");
  const [opening, setOpening] = useState("");
  const [pending, startTransition] = useTransition();
  // Une seule caisse fermée : elle est déjà choisie, sauf pour l'administrateur qui choisit lui-même.
  const registerId = chosen || (!props.mustChoose && props.registers.length === 1 ? props.registers[0].id : "");

  function submit(e: FormEvent) {
    e.preventDefault();
    props.onError(null);
    if (!registerId) return props.onError("Choisissez la caisse à ouvrir.");
    startTransition(async () => {
      const res = await openSessionAction({ registerId, openingAmount: Number(opening) || 0 });
      if (!res.ok) return props.onError(res.error ?? "Erreur.");
      setChosen("");
      setOpening("");
      props.onOpened();
      router.refresh();
    });
  }

  return (
    <form className="card win-form" onSubmit={submit}>
      <header className="card-head"><div><h2>Ouvrir une caisse</h2><p>Saisissez le fond de caisse compté à l&apos;ouverture.</p></div></header>
      <div className="card-body">
        <CashFlowVisual
          from={{ icon: Vault, label: "Origine", name: "Caisse coffre" }}
          to={{ icon: Wallet, label: "Caisse", name: props.registers.find((r) => r.id === registerId)?.name ?? "À choisir" }}
          value={Number(opening)}
          empty="Fond"
        />
        <div className="form-grid-2">
          <label className="field"><span>Caisse</span>
            <select style={fieldInput} value={registerId} onChange={(e) => setChosen(e.target.value)}>
              <option value="">— Choisir —</option>
              {props.registers.map((r) => <option key={r.id} value={r.id}>{r.name} ({r.agency})</option>)}
            </select>
          </label>
          <label className="field"><span>Fond de caisse (FCFA)</span>
            <input style={fieldInput} type="number" min={0} value={opening} onChange={(e) => setOpening(e.target.value)} placeholder="0" />
          </label>
        </div>
      </div>
      <EntryHint debit="571 Caisse (fond d'ouverture)" credit="571 Caisse coffre" note="La part non couverte par le coffre va au 471. À la clôture, la recette passe au coffre par le 585 et l'écart au 658 ou au 758." />
      <footer className="win-form-foot">
        <button type="submit" className="btn btn-primary" disabled={pending}>{pending ? <><Spinner size={13} /> Ouverture…</> : <><Unlock size={14} /> Ouvrir la caisse</>}</button>
      </footer>
    </form>
  );
}
