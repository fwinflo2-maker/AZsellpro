import { logoDisplayUrl } from "@/lib/logo-cutout";
import Link from "next/link";
import { connection } from "next/server";
import { redirect } from "next/navigation";
import { DocStatus, DocType } from "@prisma/client";
import { AlertTriangle, CheckCircle2, CreditCard, Download, Eye, FileText, Inbox, KeyRound, Receipt, Truck, Undo2, Wallet } from "lucide-react";
import { accountScope, getPortalContext } from "@/lib/customer-portal";
import { prisma } from "@/lib/prisma";
import { fcfa, dateFr } from "@/lib/format";
import { DOC_LABEL, PAYMENT_LABELS, STATUS_LABELS } from "@/lib/document-helpers";
import { PortalLogoutButton } from "./logout-button";
import { WelcomeSound } from "@/components/welcome-sound";

export const instant = false;

const n = (v: unknown) => Number(v ?? 0);
const SHOWN = [DocStatus.VALIDATED, DocStatus.PARTIALLY_PAID, DocStatus.PAID];

/** Tableau de bord du client : solde, factures, devis, avoirs et règlements. */
export default async function PortalHomePage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  await connection();
  const ctx = await getPortalContext();
  if (!ctx) redirect("/connexion");
  if (ctx.access.mustChange) redirect("/portail/mot-de-passe");
  const sp = await searchParams;
  const { company, customer } = ctx;

  const scope = await accountScope(company.id, customer.id);
  const [docs, payments] = await Promise.all([
    prisma.salesDocument.findMany({
      where: { AND: [scope.documents, { status: { in: SHOWN }, type: { in: [DocType.INVOICE, DocType.QUOTE, DocType.ORDER, DocType.CREDIT_NOTE, DocType.DELIVERY] } }] },
      orderBy: { issueDate: "desc" },
      take: 300,
      select: { id: true, type: true, reference: true, issueDate: true, dueDate: true, total: true, paidAmount: true, status: true },
    }),
    prisma.customerPayment.findMany({
      where: scope.payments,
      orderBy: { paidAt: "desc" },
      take: 100,
      select: { id: true, paidAt: true, method: true, amount: true, reference: true, document: { select: { reference: true } } },
    }),
  ]);

  const invoices = docs.filter((d) => d.type === DocType.INVOICE);
  const open = invoices.filter((d) => d.status !== DocStatus.PAID);
  const credits = docs.filter((d) => d.type === DocType.CREDIT_NOTE);
  const due = open.reduce((s, d) => s + n(d.total) - n(d.paidAmount), 0)
    - credits.reduce((s, d) => s + n(d.total) - n(d.paidAmount), 0);
  const today = new Date();
  const overdue = open.filter((d) => d.dueDate && d.dueDate < today);
  const overdueAmount = overdue.reduce((s, d) => s + n(d.total) - n(d.paidAmount), 0);
  const others = docs.filter((d) => d.type !== DocType.INVOICE);

  const totalPaid = payments.reduce((s, p) => s + n(p.amount), 0);
  const advances = payments.filter((p) => !p.document).reduce((s, p) => s + n(p.amount), 0);
  const firstName = customer.name.split(/\s+/)[0];
  const docIcon = (t: DocType) => (t === DocType.QUOTE ? <FileText size={15} /> : t === DocType.DELIVERY ? <Truck size={15} /> : <Undo2 size={15} />);
  const docTone = (t: DocType) => (t === DocType.DELIVERY ? "green" : t === DocType.CREDIT_NOTE ? "amber" : "");

  const logoSrc = await logoDisplayUrl(company.logoUrl);
  const pdf = (id: string) => `/api/portail/documents/${id}/pdf`;

  return (
    <div className="portal">
      <WelcomeSound />
      <div className="portal-hero">
        <div className="portal-hero-in">
          <header className="portal-head">
            <div className="portal-brand">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              {logoSrc ? <img src={logoSrc} alt="" /> : <div className="portal-brand-mark">{company.name.slice(0, 1).toUpperCase()}</div>}
              <span>{company.name} · Espace client</span>
            </div>
            <div className="portal-head-actions">
              <Link href="/portail/mot-de-passe" className="btn btn-sm"><KeyRound size={14} /> Mot de passe</Link>
              <PortalLogoutButton />
            </div>
          </header>

          <div className="portal-welcome">
            <div>
              <small>{customer.kind === "counter" ? "Client comptoir" : `Compte client ${customer.code}`}</small>
              <h1>Bonjour, {firstName}</h1>
              <p>Retrouvez vos factures, devis, avoirs et règlements en un seul endroit.</p>
            </div>
            <div className={`portal-balance ${overdueAmount > 0 ? "is-late" : ""}`}>
              <small>Solde à régler</small>
              <b>{fcfa(Math.max(0, due))}</b>
              <em>{overdueAmount > 0 ? `dont ${fcfa(overdueAmount)} échu` : open.length > 0 ? `${open.length} facture(s) ouverte(s)` : "Vous êtes à jour, merci !"}</em>
            </div>
          </div>
        </div>
      </div>

      <main className="portal-main">
        {sp.ok === "mdp" && <p className="form-success">Votre mot de passe a été enregistré.</p>}

        <section className="portal-kpis">
          <article className="pt-kpi"><div className="pt-ico"><Wallet size={21} /></div><div><small>Factures ouvertes</small><b>{open.length}</b><em>sur {invoices.length} facture(s)</em></div></article>
          <article className="pt-kpi"><div className={`pt-ico ${overdueAmount > 0 ? "red" : "green"}`}>{overdueAmount > 0 ? <AlertTriangle size={21} /> : <CheckCircle2 size={21} />}</div><div><small>Échu</small><b style={{ color: overdueAmount > 0 ? "var(--red)" : undefined }}>{fcfa(overdueAmount)}</b><em>{overdue.length} facture(s) en retard</em></div></article>
          <article className="pt-kpi"><div className="pt-ico amber"><Receipt size={21} /></div><div><small>Avances versées</small><b>{fcfa(advances)}</b><em>{customer.kind === "counter" ? "non rattachées à une facture" : `délai de règlement : ${customer.paymentTermsDays} jours`}</em></div></article>
          <article className="pt-kpi"><div className="pt-ico green"><CreditCard size={21} /></div><div><small>Total réglé</small><b>{fcfa(totalPaid)}</b><em>{payments.length} paiement(s)</em></div></article>
        </section>

        <section className="pt-card">
          <header className="pt-card-head"><div><h2>Mes factures</h2><p>Consultez chaque facture, imprimez-la ou téléchargez-la en PDF.</p></div><span className="pt-count">{invoices.length}</span></header>
          <div className="table-wrap">
            <table className="tbl">
              <thead><tr><th>N°</th><th>Date</th><th>Échéance</th><th className="num">Montant TTC</th><th>Règlement</th><th className="num">Reste</th><th>Statut</th><th /></tr></thead>
              <tbody>
                {invoices.map((d) => {
                  const rest = n(d.total) - n(d.paidAmount);
                  const pct = n(d.total) > 0 ? Math.min(100, Math.round((n(d.paidAmount) / n(d.total)) * 100)) : 0;
                  const late = d.status !== DocStatus.PAID && d.dueDate && d.dueDate < today;
                  return (
                    <tr key={d.id}>
                      <td className="cell-strong mono">{d.reference}</td>
                      <td>{dateFr(d.issueDate)}</td>
                      <td style={{ color: late ? "var(--red)" : undefined }}>{d.dueDate ? dateFr(d.dueDate) : "—"}</td>
                      <td className="num">{fcfa(n(d.total))}</td>
                      <td style={{ minWidth: 120 }}><span className="cell-muted" style={{ fontSize: 11.5 }}>{fcfa(n(d.paidAmount))} · {pct}%</span><div className="pt-progress"><i style={{ width: `${pct}%` }} /></div></td>
                      <td className="num cell-strong">{fcfa(rest)}</td>
                      <td><span className={`pill ${d.status === DocStatus.PAID ? "green" : late ? "red" : "amber"}`}><i />{late ? "En retard" : STATUS_LABELS[d.status] ?? d.status}</span></td>
                      <td style={{ textAlign: "right", whiteSpace: "nowrap" }}><Link className="pt-dl" href={`/portail/documents/${d.id}`}><Eye size={13} /> Aperçu</Link> <a className="pt-dl" href={pdf(d.id)} aria-label="Télécharger le PDF"><Download size={13} /> PDF</a></td>
                    </tr>
                  );
                })}
                {invoices.length === 0 && <tr><td colSpan={8}><div className="pt-empty"><Inbox size={28} />Aucune facture pour le moment.</div></td></tr>}
              </tbody>
            </table>
          </div>
        </section>

        <div className="portal-grid">
          <section className="pt-card">
            <header className="pt-card-head"><div><h2>Devis, commandes, livraisons &amp; avoirs</h2></div><span className="pt-count">{others.length}</span></header>
            <div className="table-wrap">
              <table className="tbl">
                <thead><tr><th>Document</th><th>Date</th><th className="num">Montant</th><th /></tr></thead>
                <tbody>
                  {others.map((d) => (
                    <tr key={d.id}>
                      <td><span className={`pt-doc-ico ${docTone(d.type)}`}>{docIcon(d.type)}</span><span style={{ display: "inline-block", verticalAlign: "middle" }}><div className="cell-strong mono">{d.reference}</div><div className="cell-muted" style={{ fontSize: 11 }}>{DOC_LABEL[d.type]}</div></span></td>
                      <td>{dateFr(d.issueDate)}</td>
                      <td className="num">{fcfa(n(d.total))}</td>
                      <td style={{ textAlign: "right", whiteSpace: "nowrap" }}><Link className="pt-dl" href={`/portail/documents/${d.id}`}><Eye size={13} /> Aperçu</Link> <a className="pt-dl" href={pdf(d.id)} aria-label="Télécharger le PDF"><Download size={13} /> PDF</a></td>
                    </tr>
                  ))}
                  {others.length === 0 && <tr><td colSpan={4}><div className="pt-empty"><Inbox size={28} />Aucun document.</div></td></tr>}
                </tbody>
              </table>
            </div>
          </section>

          <section className="pt-card">
            <header className="pt-card-head"><div><h2>Mes règlements</h2></div><span className="pt-count">{payments.length}</span></header>
            <div className="table-wrap">
              <table className="tbl">
                <thead><tr><th>Date</th><th>Moyen</th><th>Facture</th><th className="num">Montant</th></tr></thead>
                <tbody>
                  {payments.map((p) => (
                    <tr key={p.id}>
                      <td>{dateFr(p.paidAt)}</td>
                      <td>{PAYMENT_LABELS[p.method] ?? p.method}{p.reference && <div className="cell-muted" style={{ fontSize: 11 }}>{p.reference}</div>}</td>
                      <td className="mono">{p.document?.reference ?? "Avance"}</td>
                      <td className="num cell-strong" style={{ color: "var(--green)" }}>{fcfa(n(p.amount))}</td>
                    </tr>
                  ))}
                  {payments.length === 0 && <tr><td colSpan={4}><div className="pt-empty"><Inbox size={28} />Aucun règlement.</div></td></tr>}
                </tbody>
              </table>
            </div>
          </section>
        </div>

        <footer className="portal-foot">
          {company.name}{company.address ? ` · ${company.address}` : ""}{company.phone ? ` · ${company.phone}` : ""}{company.email ? ` · ${company.email}` : ""}
        </footer>
      </main>
    </div>
  );
}
