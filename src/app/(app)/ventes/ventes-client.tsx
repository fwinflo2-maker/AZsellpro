"use client";

import { useMemo, useState, useTransition, type CSSProperties } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowRight, Banknote, CheckCircle2, FileDown, Plus, Printer, RotateCcw, X } from "lucide-react";
import { ModulePage } from "@/components/module-page";
import { Spinner } from "@/components/spinner";
import { amount } from "@/lib/format";
import { InvoiceForm } from "./invoice-form";
import {
  validateSalesDocAction,
  convertSalesDocAction,
  registerPaymentAction,
  createCreditNoteAction,
} from "./actions";

interface SalesDocLine {
  itemId: string | null;
  description: string;
  quantity: number;
  unitPrice: number;
  discount: number;
  taxRate: number;
}

interface SalesDoc {
  id: string;
  reference: string;
  type: string;
  typeLabel: string;
  customer: string;
  customerId: string;
  date: string;
  dueDate: string;
  total: number;
  paid: number;
  status: string;
  statusKey: string;
  agency: string;
  agencyId: string;
  agencyCode: string;
  lines: number;
  lineItems: SalesDocLine[];
  parentId: string | null;
  createdBy: string | null;
}

const STATUS_PILL: Record<string, string> = {
  Payée: "green",
  Partielle: "blue",
  Validée: "teal",
  Brouillon: "gray",
  Annulée: "red",
};

const TYPE_TABS = [
  { key: "ALL", label: "Tous" },
  { key: "QUOTE", label: "Devis / Proformas" },
  { key: "ORDER", label: "Commandes" },
  { key: "DELIVERY", label: "Livraisons" },
  { key: "INVOICE", label: "Factures" },
  { key: "CREDIT_NOTE", label: "Avoirs" },
] as const;

const NEXT_LABEL: Record<string, string> = {
  QUOTE: "→ Commande",
  ORDER: "→ Livraison",
  DELIVERY: "→ Facture",
};

const CREATABLE_TYPES = [
  { key: "QUOTE", label: "Devis / Proforma" },
  { key: "ORDER", label: "Commande" },
  { key: "DELIVERY", label: "Bon de livraison" },
  { key: "INVOICE", label: "Facture" },
] as const;

const inputStyle: CSSProperties = {
  width: "100%",
  padding: "8px 10px",
  borderRadius: 8,
  border: "1px solid var(--line)",
  background: "var(--surface)",
  font: "inherit",
  fontSize: 13,
  color: "var(--ink)",
};

export function VentesClient(props: {
  docs: SalesDoc[];
  customers: { id: string; name: string; code: string }[];
  items: { id: string; name: string; sku: string; salePrice: number }[];
  agencies: { id: string; name: string; code: string }[];
  defaultAgencyId: string;
  canChooseAgency: boolean;
  canCreate: boolean;
  canValidate: boolean;
  agencyFilter: string | null;
  currentUserId: string | null;
  vatRate: number;
}) {
  const router = useRouter();
  const [tab, setTab] = useState<string>("ALL");
  const [search, setSearch] = useState("");
  const [docType, setDocType] = useState<string>("INVOICE");
  const [showForm, setShowForm] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [pendingId, setPendingId] = useState<string | null>(null);
  const [, startTransition] = useTransition();

  // Encaissement client
  const [payDoc, setPayDoc] = useState<SalesDoc | null>(null);
  const [payAmount, setPayAmount] = useState(0);
  const [payMethod, setPayMethod] = useState<"cash" | "bank" | "mobile_money" | "check">("cash");
  const [payRef, setPayRef] = useState("");
  const [payPending, setPayPending] = useState(false);

  // Création d'avoir
  const [creditDoc, setCreditDoc] = useState<SalesDoc | null>(null);
  const [creditLines, setCreditLines] = useState<(SalesDocLine & { maxQty: number })[]>([]);
  const [creditPending, setCreditPending] = useState(false);

  const filtered = useMemo(() => {
    let list = props.docs;
    if (props.agencyFilter) list = list.filter((d) => d.agencyCode === props.agencyFilter);
    if (tab !== "ALL") list = list.filter((d) => d.type === tab);
    const q = search.trim().toLowerCase();
    if (q) {
      list = list.filter(
        (d) =>
          d.reference.toLowerCase().includes(q) ||
          d.customer.toLowerCase().includes(q) ||
          d.agency.toLowerCase().includes(q) ||
          d.status.toLowerCase().includes(q),
      );
    }
    return list;
  }, [props.docs, props.agencyFilter, tab, search]);

  function run(id: string, action: (id: string) => Promise<{ ok: boolean; error?: string; reference?: string }>) {
    setError(null);
    setNotice(null);
    setPendingId(id);
    startTransition(async () => {
      const res = await action(id);
      setPendingId(null);
      if (!res.ok) setError(res.error ?? "Erreur.");
      else {
        if (res.reference) setNotice(`Document ${res.reference} créé.`);
        router.refresh();
      }
    });
  }

  function openPaymentModal(doc: SalesDoc) {
    setError(null);
    setNotice(null);
    setPayDoc(doc);
    setPayAmount(Math.max(0, Math.round((doc.total - doc.paid) * 100) / 100));
    setPayMethod("cash");
    setPayRef("");
  }

  function submitPayment() {
    if (!payDoc) return;
    setError(null);
    setPayPending(true);
    startTransition(async () => {
      const res = await registerPaymentAction({
        customerId: payDoc.customerId,
        documentId: payDoc.id,
        method: payMethod,
        amount: payAmount,
        reference: payRef.trim() || undefined,
      });
      setPayPending(false);
      if (res.ok) {
        setNotice(res.pending ? "Règlement soumis au circuit d'approbation." : `Encaissement enregistré sur ${payDoc.reference}.`);
        setPayDoc(null);
        router.refresh();
      } else {
        setError(res.error ?? "Erreur lors de l'encaissement.");
      }
    });
  }

  function openCreditModal(doc: SalesDoc) {
    setError(null);
    setNotice(null);
    setCreditDoc(doc);
    setCreditLines(doc.lineItems.map((l) => ({ ...l, maxQty: l.quantity })));
  }

  function submitCreditNote() {
    if (!creditDoc) return;
    const validLines = creditLines
      .filter((l) => l.quantity > 0)
      .map((l) => ({
        itemId: l.itemId,
        description: l.description,
        quantity: l.quantity,
        unitPrice: l.unitPrice,
        discount: l.discount,
        taxRate: l.taxRate,
      }));
    if (!validLines.length) {
      setError("Saisissez au moins une quantité à avoirer.");
      return;
    }
    setError(null);
    setCreditPending(true);
    startTransition(async () => {
      const res = await createCreditNoteAction({
        customerId: creditDoc.customerId,
        agencyId: creditDoc.agencyId,
        parentId: creditDoc.id,
        lines: validLines,
      });
      setCreditPending(false);
      if (res.ok) {
        setNotice(`Avoir ${res.reference ?? ""} créé en brouillon — validez-le pour réintégrer le stock et générer l'écriture.`);
        setCreditDoc(null);
        router.refresh();
      } else {
        setError(res.error ?? "Erreur lors de la création de l'avoir.");
      }
    });
  }

  const totalTtc = filtered.reduce((s, d) => s + d.total, 0);
  const totalEncaisse = filtered.reduce((s, d) => s + d.paid, 0);

  return (
    <ModulePage moduleKey="ventes">
      {notice && (
        <p style={{ marginBottom: 12, padding: "10px 14px", borderRadius: 10, background: "var(--green-soft, #ecfdf5)", color: "var(--green)", fontSize: 13 }}>
          {notice}
        </p>
      )}
      {error && <p className="form-error" style={{ marginBottom: 12 }}>{error}</p>}
      <section className="card">
        <header className="card-head">
          <div>
            <h2>Documents commerciaux</h2>
            <p>Cycle devis → commande → livraison → facture → avoir. La facture validée débite le stock et génère l&apos;écriture SYSCOHADA.</p>
          </div>
          {props.canCreate && (
            <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
              <Link className="btn btn-secondary btn-sm" href="/ventes/factures/nouvelle" title="Formulaire de facture pleine page">
                Facture détaillée
              </Link>
              <select
                aria-label="Type de document"
                value={docType}
                onChange={(e) => setDocType(e.target.value)}
                style={{ padding: "7px 10px", borderRadius: 8, border: "1px solid var(--line)", background: "var(--surface)", font: "inherit", fontSize: 13 }}
              >
                {CREATABLE_TYPES.map((t) => <option key={t.key} value={t.key}>{t.label}</option>)}
              </select>
              <button className="btn btn-primary btn-sm" onClick={() => setShowForm(true)}>
                <Plus size={14} /> Nouveau
              </button>
            </div>
          )}
        </header>

        <div style={{ display: "flex", gap: 10, alignItems: "center", justifyContent: "space-between", flexWrap: "wrap", marginTop: 10 }}>
          <div className="seg" role="tablist" aria-label="Type de document">
            {TYPE_TABS.map((t) => (
              <button
                key={t.key}
                role="tab"
                aria-selected={tab === t.key}
                className={tab === t.key ? "is-active" : undefined}
                onClick={() => setTab(t.key)}
              >
                {t.label}
              </button>
            ))}
          </div>
          <input
            aria-label="Rechercher un document"
            style={{ ...inputStyle, width: 240, padding: "7px 10px", fontSize: 12.5 }}
            placeholder="Rechercher réf., client, statut…"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </div>

        <div className="table-wrap" style={{ marginTop: 8 }}>
          <table className="tbl">
            <thead>
              <tr>
                <th>Référence</th><th>Type</th><th>Client</th><th>Date</th><th>Échéance</th>
                <th className="num">Total TTC</th><th className="num">Encaissé</th>
                <th>Statut</th><th>Agence</th><th />
              </tr>
            </thead>
            <tbody>
              {filtered.map((doc) => {
                const canPay =
                  props.canCreate &&
                  doc.type === "INVOICE" &&
                  (doc.statusKey === "VALIDATED" || doc.statusKey === "PARTIALLY_PAID") &&
                  doc.total - doc.paid > 0.01;
                const canCredit =
                  props.canCreate &&
                  doc.type === "INVOICE" &&
                  (doc.statusKey === "VALIDATED" || doc.statusKey === "PARTIALLY_PAID" || doc.statusKey === "PAID");

                return (
                  <tr key={doc.id}>
                    <td className="cell-strong num">{doc.reference}</td>
                    <td><span className="pill gray"><i />{doc.typeLabel}</span></td>
                    <td className="cell-strong">{doc.customer}</td>
                    <td className="cell-muted">{doc.date}</td>
                    <td className="cell-muted">{doc.dueDate}</td>
                    <td className="num cell-strong">{amount(doc.total)}</td>
                    <td className="num">{amount(doc.paid)}</td>
                    <td><span className={`pill ${STATUS_PILL[doc.status] ?? "gray"}`}><i />{doc.status}</span></td>
                    <td className="cell-muted">{doc.agency}</td>
                    <td style={{ textAlign: "right", whiteSpace: "nowrap" }}>
                      <a
                        className="icon-btn"
                        href={`/api/documents/${doc.id}/pdf`}
                        download
                        title={`Télécharger ${doc.reference}.pdf`}
                        aria-label={`Télécharger le PDF ${doc.reference}`}
                        style={{ display: "inline-grid", marginRight: 4, verticalAlign: "middle", color: "var(--accent-strong)" }}
                      >
                        <FileDown size={14} />
                      </a>
                      <Link
                        className="icon-btn"
                        href={`/documents/${doc.id}`}
                        title="Aperçu / impression du document"
                        aria-label={`Aperçu ${doc.reference}`}
                        style={{ display: "inline-grid", marginRight: 6, verticalAlign: "middle" }}
                      >
                        <Printer size={14} />
                      </Link>
                      {doc.statusKey === "DRAFT" && props.canValidate && (
                        <button className="btn btn-secondary btn-sm" disabled={pendingId === doc.id}
                          onClick={() => run(doc.id, validateSalesDocAction)}>
                          {pendingId === doc.id ? <Spinner size={13} /> : <CheckCircle2 size={13} />} Valider
                        </button>
                      )}
                      {doc.statusKey === "VALIDATED" && NEXT_LABEL[doc.type] && props.canCreate && (
                        <button className="btn btn-secondary btn-sm" disabled={pendingId === doc.id}
                          title={NEXT_LABEL[doc.type]}
                          onClick={() => run(doc.id, convertSalesDocAction)}>
                          {pendingId === doc.id ? <Spinner size={13} /> : <ArrowRight size={13} />} {pendingId === doc.id ? "…" : NEXT_LABEL[doc.type].replace("→ ", "")}
                        </button>
                      )}
                      {canPay && (
                        <button
                          className="btn btn-primary btn-sm"
                          style={{ marginLeft: 4 }}
                          onClick={() => openPaymentModal(doc)}
                          title="Enregistrer un règlement client"
                        >
                          <Banknote size={13} /> Encaisser
                        </button>
                      )}
                      {canCredit && (
                        <button
                          className="btn btn-secondary btn-sm"
                          style={{ marginLeft: 4 }}
                          onClick={() => openCreditModal(doc)}
                          title="Émettre un avoir sur cette facture"
                        >
                          <RotateCcw size={13} /> Avoir
                        </button>
                      )}
                    </td>
                  </tr>
                );
              })}
              {filtered.length === 0 && (
                <tr><td colSpan={10} style={{ textAlign: "center", padding: 28, color: "var(--muted)" }}>
                  Aucun document — créez un devis, une commande, une livraison, une facture ou un avoir.
                </td></tr>
              )}
            </tbody>
          </table>
        </div>
        <div className="tbl-foot">
          <span>{filtered.length} document(s) · {TYPE_TABS.find((t) => t.key === tab)?.label}</span>
          <span>Total TTC : <b className="num">{amount(totalTtc)} FCFA</b> · Encaissé : <b className="num">{amount(totalEncaisse)} FCFA</b></span>
        </div>
      </section>

      {showForm && (
        <InvoiceForm
          docType={docType}
          customers={props.customers}
          items={props.items}
          agencies={props.agencies}
          defaultAgencyId={props.defaultAgencyId}
          canChooseAgency={props.canChooseAgency}
          vatRate={props.vatRate}
          onClose={() => setShowForm(false)}
        />
      )}

      {payDoc && (
        <div className="modal-backdrop" onClick={() => setPayDoc(null)}>
          <div className="modal-card" style={{ maxWidth: 440 }} onClick={(e) => e.stopPropagation()}>
            <header className="modal-head">
              <div>
                <h3>Encaisser {payDoc.reference}</h3>
                <p>{payDoc.customer} — Reste à payer : {amount(Math.max(0, payDoc.total - payDoc.paid))} FCFA</p>
              </div>
              <button className="icon-btn" onClick={() => setPayDoc(null)} aria-label="Fermer"><X size={16} /></button>
            </header>
            <div className="modal-body">
              <div className="form-grid-2">
                <label className="field">
                  <span>Montant encaissé (FCFA)</span>
                  <input
                    style={inputStyle}
                    type="number"
                    min={1}
                    max={Math.max(1, payDoc.total - payDoc.paid)}
                    step="any"
                    value={payAmount}
                    onChange={(e) => setPayAmount(Number(e.target.value))}
                  />
                </label>
                <label className="field">
                  <span>Mode de paiement</span>
                  <select style={inputStyle} value={payMethod} onChange={(e) => setPayMethod(e.target.value as typeof payMethod)}>
                    <option value="cash">Espèces (571)</option>
                    <option value="bank">Virement bancaire (521)</option>
                    <option value="mobile_money">Mobile Money (521)</option>
                    <option value="check">Chèque (511)</option>
                  </select>
                </label>
                <label className="field" style={{ gridColumn: "1 / -1" }}>
                  <span>Référence pièce (optionnel)</span>
                  <input style={inputStyle} value={payRef} onChange={(e) => setPayRef(e.target.value)} placeholder="N° chèque, virement, transaction MM…" />
                </label>
              </div>
            </div>
            <footer className="modal-foot">
              <button className="btn btn-secondary" onClick={() => setPayDoc(null)}>Annuler</button>
              <button className="btn btn-primary" disabled={payPending || !(payAmount > 0)} onClick={submitPayment}>
                {payPending ? <><Spinner size={13} /> Encaissement…</> : "Enregistrer l'encaissement"}
              </button>
            </footer>
          </div>
        </div>
      )}

      {creditDoc && (
        <div className="modal-backdrop" onClick={() => setCreditDoc(null)}>
          <div className="modal-card" style={{ maxWidth: 620 }} onClick={(e) => e.stopPropagation()}>
            <header className="modal-head">
              <div>
                <h3>Émettre un avoir sur {creditDoc.reference}</h3>
                <p>{creditDoc.customer} — Ajustez les quantités à réintégrer (0 = ligne exclue).</p>
              </div>
              <button className="icon-btn" onClick={() => setCreditDoc(null)} aria-label="Fermer"><X size={16} /></button>
            </header>
            <div className="modal-body">
              <div className="table-wrap">
                <table className="tbl">
                  <thead>
                    <tr>
                      <th>Désignation</th>
                      <th className="num" style={{ width: 90 }}>Facturé</th>
                      <th className="num" style={{ width: 100 }}>Qté avoir</th>
                      <th className="num" style={{ width: 110 }}>P.U. HT</th>
                    </tr>
                  </thead>
                  <tbody>
                    {creditLines.map((l, idx) => (
                      <tr key={idx}>
                        <td className="cell-strong">{l.description}</td>
                        <td className="num cell-muted">{l.maxQty}</td>
                        <td>
                          <input
                            style={inputStyle}
                            type="number"
                            min={0}
                            max={l.maxQty}
                            step="any"
                            value={l.quantity}
                            onChange={(e) => {
                              const q = Math.max(0, Math.min(l.maxQty, Number(e.target.value) || 0));
                              setCreditLines((prev) => prev.map((x, i) => (i === idx ? { ...x, quantity: q } : x)));
                            }}
                          />
                        </td>
                        <td className="num">{amount(l.unitPrice)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
            <footer className="modal-foot">
              <button className="btn btn-secondary" onClick={() => setCreditDoc(null)}>Annuler</button>
              <button className="btn btn-primary" disabled={creditPending} onClick={submitCreditNote}>
                {creditPending ? <><Spinner size={13} /> Création…</> : "Créer l'avoir"}
              </button>
            </footer>
          </div>
        </div>
      )}
    </ModulePage>
  );
}
