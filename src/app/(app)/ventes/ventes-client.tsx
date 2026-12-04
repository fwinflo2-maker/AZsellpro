"use client";

import { useMemo, useState, useTransition } from "react";
import Link from "next/link";
import { ArrowRight, CheckCircle2, Plus, Printer } from "lucide-react";
import { ModulePage } from "@/components/module-page";
import { Spinner } from "@/components/spinner";
import { amount } from "@/lib/format";
import { InvoiceForm } from "./invoice-form";
import { validateSalesDocAction, convertSalesDocAction } from "./actions";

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
  agencyCode: string;
  lines: number;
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
  { key: "QUOTE", label: "Devis" },
  { key: "ORDER", label: "Commandes" },
  { key: "DELIVERY", label: "Livraisons" },
  { key: "INVOICE", label: "Factures" },
] as const;

const NEXT_LABEL: Record<string, string> = {
  QUOTE: "→ Commande",
  ORDER: "→ Livraison",
  DELIVERY: "→ Facture",
};

const CREATABLE_TYPES = [
  { key: "QUOTE", label: "Devis" },
  { key: "ORDER", label: "Commande" },
  { key: "DELIVERY", label: "Bon de livraison" },
  { key: "INVOICE", label: "Facture" },
] as const;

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
}) {
  const [tab, setTab] = useState<string>("ALL");
  const [docType, setDocType] = useState<string>("INVOICE");
  const [showForm, setShowForm] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pendingId, setPendingId] = useState<string | null>(null);
  const [, startTransition] = useTransition();

  const filtered = useMemo(() => {
    let list = props.docs;
    if (props.agencyFilter) list = list.filter((d) => d.agencyCode === props.agencyFilter);
    if (tab !== "ALL") list = list.filter((d) => d.type === tab);
    return list;
  }, [props.docs, props.agencyFilter, tab]);

  function run(id: string, action: (id: string) => Promise<{ ok: boolean; error?: string; reference?: string }>) {
    setError(null);
    setPendingId(id);
    startTransition(async () => {
      const res = await action(id);
      setPendingId(null);
      if (!res.ok) setError(res.error ?? "Erreur.");
    });
  }

  const totalTtc = filtered.reduce((s, d) => s + d.total, 0);
  const totalEncaisse = filtered.reduce((s, d) => s + d.paid, 0);

  return (
    <ModulePage moduleKey="ventes">
      {error && <p className="form-error" style={{ marginBottom: 12 }}>{error}</p>}
      <section className="card">
        <header className="card-head">
          <div>
            <h2>Documents commerciaux</h2>
            <p>Cycle devis → commande → livraison → facture. La facture validée débite le stock et génère l&apos;écriture SYSCOHADA.</p>
          </div>
          {props.canCreate && (
            <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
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

        <div className="seg" style={{ marginTop: 10 }} role="tablist" aria-label="Type de document">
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
              {filtered.map((doc) => (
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
                      href={`/documents/${doc.id}`}
                      title="Aperçu / impression du document"
                      aria-label={`Imprimer ${doc.reference}`}
                      style={{ display: "inline-grid", marginRight: 6, verticalAlign: "middle" }}
                    >
                      <Printer size={14} />
                    </a>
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
                  </td>
                </tr>
              ))}
              {filtered.length === 0 && (
                <tr><td colSpan={10} style={{ textAlign: "center", padding: 28, color: "var(--muted)" }}>
                  Aucun document — créez un devis, une commande, une livraison ou une facture.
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
          onClose={() => setShowForm(false)}
        />
      )}
    </ModulePage>
  );
}
