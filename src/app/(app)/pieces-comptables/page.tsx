// Fenêtre « Pièces comptables » : toutes les écritures (caisse, coffre, banque,
// ventes, achats, opérations diverses), chacune avec aperçu et PDF.

import Form from "next/form";
import Link from "next/link";
import { redirect } from "next/navigation";
import { connection } from "next/server";
import { FileDown, Files } from "lucide-react";
import type { Prisma } from "@prisma/client";
import { getSessionContext } from "@/lib/session";
import { prisma } from "@/lib/prisma";
import { canSeePieces, pieceScope } from "@/lib/accounting-piece";
import { todayIso } from "@/lib/account-statement";
import { PdfPreviewButton } from "@/components/pdf-preview-button";
import { Window, fieldInput } from "@/components/window";
import { amount, dateFr } from "@/lib/format";

export const instant = false;

const PAGE_SIZE = 50;
const isDate = (v: unknown): v is string => typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(v));

export default async function PiecesComptablesPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  await connection();
  const ctx = await getSessionContext();
  if (!ctx?.companyId) redirect("/connexion");
  if (!canSeePieces(ctx)) redirect("/espace");

  const sp = await searchParams;
  const today = todayIso();
  const from = isDate(sp.du) ? sp.du : `${today.slice(0, 7)}-01`;
  const until = isDate(sp.au) ? sp.au : today;
  const journal = typeof sp.journal === "string" ? sp.journal : "";
  const q = typeof sp.q === "string" ? sp.q.trim() : "";
  const page = Math.max(1, Math.floor(Number(sp.page)) || 1);

  const where: Prisma.JournalEntryWhereInput = {
    AND: [
      pieceScope(ctx),
      { entryDate: { gte: new Date(from), lte: new Date(until) } },
      journal ? { journal: { code: journal } } : {},
      q ? { OR: [{ label: { contains: q } }, { reference: { contains: q } }] } : {},
    ],
  };
  const [journals, total, entries] = await Promise.all([
    prisma.journal.findMany({ where: { companyId: ctx.companyId }, select: { code: true, label: true }, orderBy: { code: "asc" } }),
    prisma.journalEntry.count({ where }),
    prisma.journalEntry.findMany({
      where,
      include: { journal: { select: { code: true } }, lines: { select: { debit: true } } },
      orderBy: [{ entryDate: "desc" }, { createdAt: "desc" }],
      skip: (page - 1) * PAGE_SIZE,
      take: PAGE_SIZE,
    }),
  ]);
  const pages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const link = (n: number) => `/pieces-comptables?${new URLSearchParams({ du: from, au: until, journal, q, page: String(n) })}`;

  return (
    <Window
      domain="comptabilite"
      eyebrow="Comptabilité"
      title="Pièces comptables"
      subtitle={`${total} pièce(s) du ${dateFr(from)} au ${dateFr(until)} — caisse, coffre, banque, ventes, achats, opérations diverses.`}
      icon={Files}
    >
      <Form key={`${from}-${until}-${journal}-${q}`} className="card" action="/pieces-comptables" style={{ padding: 12, display: "flex", gap: 10, flexWrap: "wrap", alignItems: "flex-end" }}>
        <label className="field" style={{ margin: 0, flex: "1 1 220px" }}><span>Journal / secteur</span>
          <select style={fieldInput} name="journal" defaultValue={journal}>
            <option value="">Tous</option>
            {journals.map((j) => <option key={j.code} value={j.code}>{j.code} — {j.label}</option>)}
          </select>
        </label>
        <label className="field" style={{ margin: 0, flex: "1 1 220px" }}><span>Libellé ou n° de pièce</span><input style={fieldInput} name="q" defaultValue={q} /></label>
        <label className="field" style={{ margin: 0, flex: "0 0 160px" }}><span>Du</span><input style={fieldInput} type="date" name="du" defaultValue={from} /></label>
        <label className="field" style={{ margin: 0, flex: "0 0 160px" }}><span>Au</span><input style={fieldInput} type="date" name="au" defaultValue={until} /></label>
        <button className="btn btn-primary btn-sm" type="submit">Afficher</button>
      </Form>
      <section className="card">
        <div className="table-wrap">
          <table className="tbl tbl-compact">
            <thead><tr><th>Date</th><th>Journal</th><th>N° pièce</th><th>Libellé</th><th className="num">Montant</th><th>Document</th></tr></thead>
            <tbody>
              {entries.map((e) => {
                const url = `/api/pieces/${e.id}/pdf?source=ecriture`;
                return (
                  <tr key={e.id}>
                    <td>{dateFr(e.entryDate)}</td>
                    <td>{e.journal.code}</td>
                    <td className="cell-muted">{e.reference ?? "—"}</td>
                    <td className="cell-wrap">{e.label}</td>
                    <td className="num cell-strong">{amount(e.lines.reduce((s, l) => s + Number(l.debit), 0))}</td>
                    <td>
                      <div style={{ display: "flex", gap: 6 }}>
                        <PdfPreviewButton url={url} title={e.reference ?? e.label} label="Aperçu" className="btn btn-secondary btn-sm" />
                        <a className="btn btn-secondary btn-sm" href={url} download aria-label={`Télécharger ${e.reference ?? e.label}`}><FileDown size={13} /></a>
                      </div>
                    </td>
                  </tr>
                );
              })}
              {entries.length === 0 && <tr><td colSpan={6} style={{ textAlign: "center", padding: 24, color: "var(--muted)" }}>Aucune pièce comptable sur la période.</td></tr>}
            </tbody>
          </table>
        </div>
        {pages > 1 && (
          <footer style={{ display: "flex", gap: 8, alignItems: "center", justifyContent: "flex-end", padding: 10 }}>
            {page > 1 && <Link className="btn btn-secondary btn-sm" href={link(page - 1)}>Précédent</Link>}
            <span className="cell-muted">Page {page} / {pages}</span>
            {page < pages && <Link className="btn btn-secondary btn-sm" href={link(page + 1)}>Suivant</Link>}
          </footer>
        )}
      </section>
    </Window>
  );
}
