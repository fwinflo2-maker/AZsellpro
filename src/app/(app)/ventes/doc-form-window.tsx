"use client";

import { confirmBelowCost } from "@/lib/below-cost-confirm";
import { tell } from "@/lib/dialogs";
import { useMemo, useState, useTransition, type FormEvent } from "react";
import { centimesOn } from "@/lib/vat-congo";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ClipboardList, FileSignature, Plus, Trash2, Truck, Store, UserRound } from "lucide-react";
import { CashFlowVisual } from "@/components/cash-flow-visual";
import { Window, Flash, fieldInput } from "@/components/window";
import { Spinner } from "@/components/spinner";
import { amount } from "@/lib/format";
import { createSalesDocAction, invoiceSalesDocAction } from "./actions";
import { DocumentPreview } from "@/components/document-preview";
import { STATUS_PILL, type SalesDoc } from "./types";
import { ComboSelect } from "@/components/combo-select";

const META = {
  QUOTE: { title: "Nouveau devis / proforma", noun: "devis", icon: FileSignature, help: "Proposition commerciale — convertible ensuite en commande ou en facture (le stock sort à la validation de la facture)." },
  ORDER: { title: "Nouvelle commande client", noun: "commande", icon: ClipboardList, help: "Commande ferme du client — convertible ensuite en bon de livraison." },
  DELIVERY: { title: "Nouveau bon de livraison", noun: "bon de livraison", icon: Truck, help: "Livraison de marchandises — convertible ensuite en facture." },
} as const;

interface Line { key: number; itemId: string; description: string; quantity: string; unitPrice: string; discount: string }
const newLine = (key: number): Line => ({ key, itemId: "", description: "", quantity: "1", unitPrice: "0", discount: "0" });

export function DocFormWindow(props: {
  docType: "QUOTE" | "ORDER" | "DELIVERY";
  customers: { id: string; name: string; code: string; isCounter?: boolean }[];
  counterBuyers: { id: string; name: string; phone: string | null }[];
  items: { id: string; name: string; sku: string; salePrice: number; taxRate?: number | null }[];
  agencies: { id: string; name: string; code: string }[];
  defaultAgencyId: string;
  canChooseAgency: boolean;
  vatRate: number;
  centimesRate: number;
  recent: SalesDoc[];
  invoices: SalesDoc[];
  initialCustomerId?: string;
  direct?: boolean;
}) {
  const meta = META[props.docType];
  const counterCustomer = props.customers.find((c) => c.isCounter) ?? null;
  const accountCustomers = props.customers.filter((c) => !c.isCounter);
  const router = useRouter();
  const [customerId, setCustomerId] = useState(props.initialCustomerId ?? counterCustomer?.id ?? "");
  const [agencyId, setAgencyId] = useState(props.defaultAgencyId);
  const [buyerName, setBuyerName] = useState("");
  const [buyerPhone, setBuyerPhone] = useState("");
  const [lines, setLines] = useState<Line[]>([newLine(1)]);
  const [error, setError] = useState<string | null>(null);
  const [preview, setPreview] = useState<{ id: string; reference: string } | null>(null);
  const [pending, startTransition] = useTransition();
  const nextKey = useMemo(() => Math.max(0, ...lines.map((l) => l.key)) + 1, [lines]);
  const upd = (key: number, patch: Partial<Line>) => setLines((ls) => ls.map((l) => (l.key === key ? { ...l, ...patch } : l)));
  const lineHt = (l: Line) => (Number(l.quantity) || 0) * (Number(l.unitPrice) || 0) * (1 - (Number(l.discount) || 0) / 100);
  const ht = lines.reduce((s, l) => s + lineHt(l), 0);
  const rateOf = (itemId: string) => props.items.find((i) => i.id === itemId)?.taxRate ?? props.vatRate;
  const tax = lines.reduce((s, l) => s + (lineHt(l) * rateOf(l.itemId)) / 100, 0);
  const mixedVat = lines.some((l) => rateOf(l.itemId) !== props.vatRate);
  const centimes = centimesOn(tax, props.centimesRate);

  const isCounter = props.customers.find((c) => c.id === customerId)?.isCounter ?? false;

  // Client choisi : ses factures ; sinon les derniers documents de ce type.
  const history = customerId && !isCounter ? props.invoices.filter((d) => d.customerId === customerId).slice(0, 10) : [];
  const listed = customerId && !isCounter ? history : props.recent;

  function submit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    const payload = lines.filter((l) => l.description.trim() && Number(l.quantity) > 0).map((l) => ({
      itemId: l.itemId || null,
      description: l.description.trim(),
      quantity: Number(l.quantity),
      unitPrice: Number(l.unitPrice) || 0,
      discount: Number(l.discount) || 0,
    }));
    if (!customerId) return setError("Choisissez un client.");
    if (isCounter && !buyerName.trim()) return setError("Indiquez le nom de l'acheteur (client comptoir).");
    if (!payload.length) return setError("Ajoutez au moins une ligne (article ou désignation libre).");
    startTransition(async () => {
      if (!(await confirmBelowCost({ lines: payload }))) return;
      const res = await createSalesDocAction({ type: props.docType, customerId, agencyId, lines: payload,
        counterBuyerName: isCounter ? buyerName.trim() : undefined,
        counterBuyerPhone: isCounter && buyerPhone.trim() ? buyerPhone.trim() : undefined,
      });
      if (!res.ok) return setError(res.error ?? "Erreur.");
      if (!res.documentId) return router.refresh();
      // Commande et livraison : la facture est générée et ouverte tout de suite.
      if (props.docType !== "QUOTE") {
        const invoiced = await invoiceSalesDocAction(res.documentId);
        if (invoiced.warning) tell(invoiced.warning);
        if (invoiced.ok && invoiced.documentId) return router.push(`/documents/${invoiced.documentId}`);
        tell(`${res.reference ?? "Document"} enregistré, mais la facture n'a pas été générée : ${invoiced.error ?? "erreur"}`);
      }
      router.push(`/documents/${res.documentId}`);
    });
  }

  return (
    <Window domain="ventes" eyebrow="Ventes" title={meta.title} subtitle={meta.help} icon={meta.icon}>
      <Flash error={error} />
      <DocumentPreview doc={preview} onClose={() => setPreview(null)} />
      {!props.customers.length ? (
        <section className="card" style={{ padding: 28, textAlign: "center", color: "var(--muted)" }}>
          Aucun client. <Link href="/clients" style={{ color: "var(--accent-strong)" }}>Créez d&apos;abord un client</Link>.
        </section>
      ) : (
        <div className="win-split wide-form">
          <form className="card win-form" onSubmit={submit}>
            <header className="card-head"><div><h2>Saisie</h2><p>{props.docType === "QUOTE" ? props.direct ? "Le document est généré aussitôt, prêt à imprimer." : "Créé en brouillon — facturable en un clic depuis « Documents de vente »." : "La facture est générée aussitôt, avec les contrôles de stock, de crédit et de caisse."}</p></div></header>
            <div className="card-body">
              <CashFlowVisual
                from={{ icon: Store, label: "Agence", name: props.agencies.find((a) => a.id === agencyId)?.name ?? "Agence" }}
                to={{ icon: UserRound, label: "Client", name: (isCounter ? buyerName.trim() : props.customers.find((c) => c.id === customerId)?.name) || "À choisir" }}
                value={ht + tax + centimes}
              />
              <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }} role="radiogroup" aria-label="Type de client">
                <button type="button" role="radio" aria-checked={isCounter} className={`btn btn-sm ${isCounter ? "btn-primary" : "btn-secondary"}`} disabled={!counterCustomer} onClick={() => counterCustomer && setCustomerId(counterCustomer.id)}>
                  Client comptoir (comptant)
                </button>
                <button type="button" role="radio" aria-checked={!isCounter} className={`btn btn-sm ${!isCounter ? "btn-primary" : "btn-secondary"}`} onClick={() => { if (isCounter) setCustomerId(accountCustomers[0]?.id ?? ""); }}>
                  Client enregistré
                </button>
              </div>
              <div className="form-grid-2">
                {!isCounter && (
                  <label className="field"><span>Client enregistré *</span>
                    <select style={fieldInput} value={customerId} onChange={(e) => setCustomerId(e.target.value)} autoFocus>
                      <option value="">— Choisir un client —</option>
                      {accountCustomers.map((c) => <option key={c.id} value={c.id}>{c.code} — {c.name}</option>)}
                    </select>
                  </label>
                )}
                {props.canChooseAgency && props.agencies.length > 1 && (
                  <label className="field"><span>Agence</span>
                    <select style={fieldInput} value={agencyId} onChange={(e) => setAgencyId(e.target.value)}>
                      {props.agencies.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
                    </select>
                  </label>
                )}
                {isCounter && (
                  <div className="counter-buyer-box">
                    <label className="field">
                      <span>Nom de l&apos;acheteur *</span>
                      <input
                        style={fieldInput} list="doc-counter-buyers" value={buyerName} maxLength={120} autoComplete="off" placeholder="Ex. : Mme Mabiala" aria-required
                        onChange={(e) => {
                          const v = e.target.value;
                          setBuyerName(v);
                          const known = props.counterBuyers.find((b) => b.name.toLowerCase() === v.trim().toLowerCase());
                          if (known?.phone && !buyerPhone) setBuyerPhone(known.phone);
                        }}
                      />
                      <datalist id="doc-counter-buyers">
                        {props.counterBuyers.map((b) => <option key={b.id} value={b.name}>{b.phone ?? ""}</option>)}
                      </datalist>
                    </label>
                    <label className="field">
                      <span>Téléphone (facultatif)</span>
                      <input style={fieldInput} type="tel" value={buyerPhone} maxLength={30} onChange={(e) => setBuyerPhone(e.target.value)} placeholder="Pour les relances" />
                    </label>
                    <small>Enregistré comme client comptoir (pas de compte client) — repris sur le document et ses conversions.</small>
                  </div>
                )}
              </div>
              <div className="table-wrap">
                <table className="tbl tbl-lines">
                  <thead><tr><th>Article / désignation</th><th className="num" style={{ width: 80 }}>Qté</th><th className="num" style={{ width: 110 }}>P.U. HT</th><th className="num" style={{ width: 75 }}>Rem. %</th><th className="num" style={{ width: 105 }}>Total HT</th><th style={{ width: 36 }} /></tr></thead>
                  <tbody>
                    {lines.map((l) => (
                      <tr key={l.key}>
                        <td>
                          <ComboSelect style={fieldInput} value={l.itemId} onChange={(e) => {
                            const it = props.items.find((i) => i.id === e.target.value);
                            upd(l.key, { itemId: e.target.value, description: it?.name ?? l.description, unitPrice: it ? String(it.salePrice) : l.unitPrice });
                          }}>
                            <option value="">— Article du catalogue —</option>
                            {props.items.map((i) => <option key={i.id} value={i.id}>{i.sku} · {i.name}</option>)}
                          </ComboSelect>
                          <input style={{ ...fieldInput, marginTop: 6 }} placeholder="Désignation libre…" value={l.description} onChange={(e) => upd(l.key, { description: e.target.value })} />
                        </td>
                        <td><input style={fieldInput} type="number" min={0} step="any" value={l.quantity} onChange={(e) => upd(l.key, { quantity: e.target.value })} /></td>
                        <td><input style={fieldInput} type="number" min={0} step="any" value={l.unitPrice} onChange={(e) => upd(l.key, { unitPrice: e.target.value })} /></td>
                        <td><input style={fieldInput} type="number" min={0} max={100} step="any" value={l.discount} onChange={(e) => upd(l.key, { discount: e.target.value })} /></td>
                        <td className="num cell-strong">{amount(lineHt(l))}</td>
                        <td><button type="button" className="icon-btn" disabled={lines.length === 1} aria-label="Supprimer la ligne" onClick={() => setLines((ls) => ls.filter((x) => x.key !== l.key))}><Trash2 size={14} /></button></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <div><button type="button" className="btn btn-secondary btn-sm" onClick={() => setLines((ls) => [...ls, newLine(nextKey)])}><Plus size={14} /> Ajouter une ligne</button></div>
              <div className="totals-box">
                <div><span>Total HT</span><b className="num">{amount(ht)} FCFA</b></div>
                <div><span>{mixedVat ? "TVA" : `TVA ${props.vatRate} %`}</span><b className="num">{amount(tax)} FCFA</b></div>
                {centimes > 0 && <div><span>Centimes additionnels {props.centimesRate} %</span><b className="num">{amount(centimes)} FCFA</b></div>}
                <div className="grand"><span>Total TTC</span><b className="num">{amount(ht + tax + centimes)} FCFA</b></div>
              </div>
            </div>
            <footer className="win-form-foot">
              <button type="submit" className="btn btn-primary" disabled={pending}>
                {pending ? <><Spinner size={13} /> Création…</> : <><Plus size={14} /> {props.docType === "QUOTE" ? "Créer le devis" : props.docType === "ORDER" ? "Créer la commande et la facture" : "Créer la livraison et la facture"}</>}
              </button>
            </footer>
          </form>

          <section className="card">
            <header className="card-head">
              <div><h2>{customerId && !isCounter ? "Historique du client" : "Derniers documents"}</h2><p>{customerId && !isCounter ? "Ses dernières factures — cliquez pour l'aperçu." : "Cliquez pour l'aperçu. Le suivi complet est dans « Documents de vente »."}</p></div>
              <Link className="btn btn-secondary btn-sm" href={`/ventes?tab=${props.docType}`}>Suivi</Link>
            </header>
            <div className="table-wrap">
              <table className="tbl">
                <thead><tr><th>Référence</th><th>Client</th><th className="num">Total TTC</th><th>Statut</th></tr></thead>
                <tbody>
                  {listed.map((d) => (
                    <tr key={d.id} className="is-clickable" onClick={() => setPreview(d)}>
                      <td><button type="button" className="link-btn num">{d.reference}</button></td>
                      <td>{d.customer}</td>
                      <td className="num">{amount(d.total)}</td>
                      <td><span className={`pill ${STATUS_PILL[d.statusKey] ?? "gray"}`}><i />{d.status}</span></td>
                    </tr>
                  ))}
                  {listed.length === 0 && <tr><td colSpan={4} style={{ textAlign: "center", padding: 24, color: "var(--muted)" }}>{customerId && !isCounter ? "Aucune facture pour ce client." : "Aucun document."}</td></tr>}
                </tbody>
              </table>
            </div>
          </section>
        </div>
      )}
    </Window>
  );
}
