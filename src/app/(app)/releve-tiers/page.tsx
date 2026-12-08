// Fenêtre « Relevé de compte tiers » (Party Ledger) : écritures d'un client ou
// d'un fournisseur sur la période, solde d'ouverture, débit, crédit, solde
// progressif et lettrage — accessible sans droit comptable (commercial,
// acheteur) puisque limité au compte du tiers.

import Form from "next/form";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { connection } from "next/server";
import { BookOpen } from "lucide-react";
import { getSessionContext } from "@/lib/session";
import { prisma } from "@/lib/prisma";
import { attributedLines } from "@/lib/tiers-ledger";
import { canSeeTiersBalance, parseUntil } from "@/lib/tiers-balance";
import { Window, Stat, StatRow, fieldInput } from "@/components/window";
import { amount, dateFr } from "@/lib/format";

export const instant = false;

const str = (v: string | string[] | undefined) => (typeof v === "string" ? v : undefined);
const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
const signed = (v: number) => (Math.abs(v) < 0.005 ? "0" : `${amount(Math.abs(v))} ${v > 0 ? "D" : "C"}`);

export default async function ReleveTiersPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  await connection();
  const ctx = await getSessionContext();
  if (!ctx) redirect("/connexion");
  const sp = await searchParams;
  const kind = str(sp.type) === "fournisseurs" ? "supplier" : "customer";
  if (!canSeeTiersBalance(ctx, kind)) redirect("/espace");
  const isC = kind === "customer";
  const id = str(sp.id);
  if (!id) redirect(`/creances-dettes?type=${isC ? "clients" : "fournisseurs"}`);

  const party = isC
    ? await prisma.customer.findFirst({ where: { id, companyId: ctx.companyId! }, select: { id: true, code: true, name: true, phone: true, address: true } })
    : await prisma.supplier.findFirst({ where: { id, companyId: ctx.companyId! }, select: { id: true, code: true, name: true, phone: true, address: true } });
  if (!party) notFound();

  const until = parseUntil(str(sp.au));
  const fromRaw = str(sp.du);
  const fiscal = await prisma.fiscalYear.findFirst({
    where: { companyId: ctx.companyId!, startDate: { lte: until }, endDate: { gte: until } },
    select: { startDate: true },
  });
  const from = fromRaw && /^\d{4}-\d{2}-\d{2}$/.test(fromRaw)
    ? new Date(`${fromRaw}T00:00:00`)
    : fiscal?.startDate ?? new Date(until.getFullYear(), 0, 1);

  const { lines, accountOf } = await attributedLines(ctx.companyId!, kind, { until, agencyIds: ctx.agency ? [ctx.agency.id] : null });
  const mine = lines.filter((l) => l.partyId === party.id).sort((a, b) => a.entry.entryDate.getTime() - b.entry.entryDate.getTime() || a.entry.id.localeCompare(b.entry.id));
  let opening = 0;
  const period = [];
  for (const l of mine) {
    if (l.entry.entryDate < from) opening += l.debit - l.credit;
    else period.push(l);
  }
  let running = opening;
  const rows = period.map((l) => { running += l.debit - l.credit; return { ...l, running }; });
  const totD = period.reduce((s, l) => s + l.debit, 0);
  const totC = period.reduce((s, l) => s + l.credit, 0);
  const closing = opening + totD - totC;
  const acc = accountOf.get(party.id);
  const canLedger = ctx.can("accounting", "view");
  const base = `/releve-tiers?type=${isC ? "clients" : "fournisseurs"}&id=${party.id}`;

  return (
    <Window
      domain="tiers"
      eyebrow={`Relevé de compte ${isC ? "client" : "fournisseur"} · SYSCOHADA`}
      title={`${party.name} (${party.code})`}
      subtitle={`Compte ${acc?.code ?? (isC ? "411" : "401")} — du ${dateFr(from)} au ${dateFr(until)}.`}
      icon={BookOpen}
      actions={
        <>
          <Link className="btn btn-secondary btn-sm" href={`${isC ? "/clients" : "/fournisseurs"}?id=${party.id}`}>Fiche</Link>
          {canLedger && acc && <Link className="btn btn-secondary btn-sm" href={`/comptabilite/grand-livre?compte=${acc.id}`}>Grand livre</Link>}
        </>
      }
    >
      <Form className="card" action="/releve-tiers" style={{ padding: 12, display: "flex", gap: 10, flexWrap: "wrap", alignItems: "flex-end" }}>
        <input type="hidden" name="type" value={isC ? "clients" : "fournisseurs"} />
        <input type="hidden" name="id" value={party.id} />
        <label className="field" style={{ margin: 0, flex: "0 0 160px" }}><span>Du</span><input style={fieldInput} type="date" name="du" defaultValue={iso(from)} /></label>
        <label className="field" style={{ margin: 0, flex: "0 0 160px" }}><span>Au</span><input style={fieldInput} type="date" name="au" defaultValue={iso(until)} /></label>
        <button className="btn btn-primary btn-sm" type="submit">Afficher</button>
        <Link className="btn btn-secondary btn-sm" href={`${base}&du=2000-01-01&au=${iso(until)}`}>Depuis l&apos;origine</Link>
      </Form>

      <StatRow>
        <Stat label="Solde d'ouverture" value={signed(opening)} />
        <Stat label="Mouvements débit" value={amount(totD)} />
        <Stat label="Mouvements crédit" value={amount(totC)} />
        <Stat label="Solde de clôture" value={signed(closing)} tone={(isC ? closing < 0 : closing > 0) ? "amber" : "accent"}
          hint={Math.abs(closing) < 0.005 ? "Compte soldé" : isC ? (closing > 0 ? "Le client nous doit" : "Avance reçue (419)") : (closing < 0 ? "Nous devons au fournisseur" : "Avance versée (409)")} />
      </StatRow>

      <section className="card">
        <div className="table-wrap">
          <table className="tbl">
            <thead>
              <tr><th>Date</th><th>Jnl</th><th>Pièce</th><th>Libellé</th><th className="num">Débit</th><th className="num">Crédit</th><th className="num">Solde</th><th>Let.</th></tr>
            </thead>
            <tbody>
              <tr className="cell-muted">
                <td>{dateFr(from)}</td><td>AN</td><td /><td>Solde d&apos;ouverture (report)</td>
                <td className="num">{opening > 0 ? amount(opening) : ""}</td><td className="num">{opening < 0 ? amount(-opening) : ""}</td>
                <td className="num">{signed(opening)}</td><td />
              </tr>
              {rows.map((l, i) => (
                <tr key={`${l.entry.id}-${i}`}>
                  <td>{dateFr(l.entry.entryDate)}</td>
                  <td className="cell-muted">{l.entry.journal.code}</td>
                  <td className="cell-muted num">{l.entry.reference ?? ""}</td>
                  <td>{l.entry.label}</td>
                  <td className="num">{l.debit ? amount(l.debit) : ""}</td>
                  <td className="num">{l.credit ? amount(l.credit) : ""}</td>
                  <td className="num cell-strong">{signed(l.running)}</td>
                  <td className="cell-muted">{l.lettrage ?? ""}</td>
                </tr>
              ))}
              {rows.length === 0 && <tr><td colSpan={8} style={{ textAlign: "center", padding: 24, color: "var(--muted)" }}>Aucun mouvement sur la période.</td></tr>}
            </tbody>
            <tfoot>
              <tr className="cell-strong">
                <td colSpan={4}>Totaux de la période · solde de clôture</td>
                <td className="num">{amount(totD)}</td><td className="num">{amount(totC)}</td>
                <td className="num">{signed(closing)}</td><td />
              </tr>
            </tfoot>
          </table>
        </div>
      </section>
    </Window>
  );
}
