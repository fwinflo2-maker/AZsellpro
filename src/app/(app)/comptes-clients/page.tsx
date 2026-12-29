import Link from "next/link";
import { connection } from "next/server";
import { notFound, redirect } from "next/navigation";
import { ArrowLeft, Pencil, UsersRound } from "lucide-react";
import { getSessionContext } from "@/lib/session";
import { canManageClientAccounts } from "@/lib/classic-home";
import { listClientAccounts } from "@/lib/client-accounts";
import { accountScope, suggestLogin } from "@/lib/customer-portal";
import { prisma } from "@/lib/prisma";
import { Window, Stat } from "@/components/window";
import { PdfPreviewButton } from "@/components/pdf-preview-button";
import { dateFr, fcfa } from "@/lib/format";
import { DOC_LABEL, PAYMENT_LABELS, STATUS_LABELS } from "@/lib/document-helpers";
import { AccountList } from "./account-list";
import { AccessForm, BuyerForm } from "./access-form";

export const instant = false;

/** Comptes clients : liste complète (en compte et comptoir), puis profil avec `?id=`. */
export default async function ClientAccountsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  await connection();
  const ctx = await getSessionContext();
  if (!ctx) redirect("/connexion");
  if (!canManageClientAccounts(ctx)) redirect("/espace");
  const companyId = ctx.companyId!;
  const sp = await searchParams;
  const id = typeof sp.id === "string" ? sp.id : null;
  const rows = await listClientAccounts(companyId);

  if (!id) {
    const initialKind = sp.type === "comptoir" ? "counter" : sp.type === "compte" ? "customer" : "all";
    return (
      <Window domain="ventes" eyebrow="Tiers" title="Comptes clients" subtitle="Clients en compte et clients comptoir : informations, activités et accès à l'espace client." icon={UsersRound}>
        <AccountList rows={rows} initialKind={initialKind} />
      </Window>
    );
  }

  const client = rows.find((r) => r.id === id);
  if (!client) notFound();
  const scope = await accountScope(companyId, client.id);
  const suggestedLogin = client.access?.login ?? await suggestLogin(companyId, client.id, client.name);
  const [documents, payments] = await Promise.all([
    prisma.salesDocument.findMany({
      where: scope.documents,
      orderBy: { issueDate: "desc" },
      take: 200,
      select: { id: true, type: true, reference: true, issueDate: true, total: true, paidAmount: true, status: true },
    }),
    prisma.customerPayment.findMany({
      where: scope.payments,
      orderBy: { paidAt: "desc" },
      take: 200,
      select: { id: true, paidAt: true, method: true, amount: true, reference: true, document: { select: { reference: true } } },
    }),
  ]);

  return (
    <Window domain="ventes" eyebrow={client.kind === "counter" ? "Client comptoir" : `Client ${client.code}`} title={client.name}
      subtitle={[client.phone, client.address, client.email, client.agency].filter(Boolean).join(" · ") || "Aucune coordonnée enregistrée."} icon={UsersRound}
      actions={<>
        <PdfPreviewButton url={`/api/comptes-clients/releve/pdf?id=${encodeURIComponent(client.id)}`} title={`Relevé — ${client.name}`} label="Imprimer le relevé" className="btn btn-primary btn-sm" />
        {client.kind === "customer" && <Link href={`/clients?id=${client.id}`} className="btn btn-secondary btn-sm"><Pencil size={14} /> Modifier la fiche</Link>}
        <Link href="/comptes-clients" className="btn btn-secondary btn-sm"><ArrowLeft size={14} /> Tous les clients</Link>
      </>}>
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(170px, 1fr))", gap: 12, marginBottom: 14 }}>
        <Stat label="Achats" value={fcfa(client.purchases)} hint={`${client.invoices} facture(s)`} />
        <Stat label="Réglé" value={fcfa(client.paid)} tone="green" />
        <Stat label="Avances versées" value={fcfa(client.advances)} />
        <Stat label={client.balance < -0.005 ? "Reste à payer" : "Solde en sa faveur"} value={fcfa(Math.abs(client.balance))} tone={client.balance < -0.005 ? "red" : "green"} />
      </div>

      <div className="win-split">
        <div style={{ display: "flex", flexDirection: "column", gap: 18 }}>
          <AccessForm key={client.id} accountId={client.id} access={client.access} suggestedLogin={suggestedLogin} />
          {client.kind === "counter" && <BuyerForm key={`b-${client.id}`} accountId={client.id} name={client.name} phone={client.phone ?? ""} />}
        </div>

        <div style={{ display: "flex", flexDirection: "column", gap: 18 }}>
          <section className="card">
            <header className="card-head"><div><h2>Règlements et avances</h2><p>{payments.length} versement(s)</p></div></header>
            <div className="table-wrap">
              <table className="tbl tbl-compact">
                <thead><tr><th>Date</th><th>Objet</th><th>Mode</th><th className="num">Montant</th><th>Reçu</th></tr></thead>
                <tbody>
                  {payments.map((p) => (
                    <tr key={p.id}>
                      <td>{dateFr(p.paidAt)}</td>
                      <td className="mono">{p.document?.reference ?? "Avance"}</td>
                      <td className="cell-muted">{PAYMENT_LABELS[p.method] ?? p.method}</td>
                      <td className="num cell-strong">{fcfa(Number(p.amount))}</td>
                      <td><PdfPreviewButton url={`/api/reglements/${p.id}/pdf?kind=client`} title={`Reçu — ${client.name}`} label="Reçu" className="btn btn-secondary btn-sm" /></td>
                    </tr>
                  ))}
                  {payments.length === 0 && <tr><td colSpan={5} style={{ textAlign: "center", padding: 20, color: "var(--muted)" }}>Aucun versement.</td></tr>}
                </tbody>
              </table>
            </div>
          </section>

          <section className="card">
            <header className="card-head"><div><h2>Achats et documents</h2><p>{documents.length} pièce(s)</p></div></header>
            <div className="table-wrap">
              <table className="tbl tbl-compact">
                <thead><tr><th>Document</th><th>Date</th><th className="num">Montant</th><th className="num">Réglé</th><th>Statut</th><th /></tr></thead>
                <tbody>
                  {documents.map((d) => (
                    <tr key={d.id}>
                      <td><Link href={`/documents/${d.id}`} className="cell-strong mono">{d.reference}</Link><div className="cell-muted" style={{ fontSize: 11 }}>{DOC_LABEL[d.type]}</div></td>
                      <td>{dateFr(d.issueDate)}</td>
                      <td className="num">{fcfa(Number(d.total))}</td>
                      <td className="num cell-muted">{fcfa(Number(d.paidAmount))}</td>
                      <td className="cell-muted">{STATUS_LABELS[d.status] ?? d.status}</td>
                      <td><PdfPreviewButton url={`/api/documents/${d.id}/pdf`} title={`${DOC_LABEL[d.type]} ${d.reference}`} label="Aperçu" className="btn btn-secondary btn-sm" /></td>
                    </tr>
                  ))}
                  {documents.length === 0 && <tr><td colSpan={6} style={{ textAlign: "center", padding: 20, color: "var(--muted)" }}>Aucun document.</td></tr>}
                </tbody>
              </table>
            </div>
          </section>
        </div>
      </div>
    </Window>
  );
}
