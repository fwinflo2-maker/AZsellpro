import Link from "next/link";
import { redirect } from "next/navigation";
import { connection } from "next/server";
import { Landmark, Percent, ReceiptText, Scale } from "lucide-react";
import { getSessionContext } from "@/lib/session";
import { getTaxSummary } from "@/lib/fiscalite";
import { fcfa } from "@/lib/format";
import { Stat } from "@/components/ui";
import { getCentimesRate } from "@/lib/centimes";
import { prisma } from "@/lib/prisma";
import { getDefaultVatRate, getItemTaxRates } from "@/lib/sales";
import { suggestVat } from "@/lib/vat-congo";
import { applySuggestedVatAction, saveCentimesAction } from "./actions";

export const instant = false;

export default async function FiscalitePage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  await connection();
  const ctx = await getSessionContext();
  if (!ctx) redirect("/connexion");
  if (!ctx.can("tax", "view")) redirect("/espace");

  const params = await searchParams;
  const period = (Array.isArray(params.periode) ? params.periode[0] : params.periode) ?? "month";
  const companyId = ctx.companyId!;
  const t = await getTaxSummary(companyId, period);
  const canEdit = ctx.can("tax", "edit") || ctx.can("administration", "edit");
  const [centimesRate, defaultRate, itemRates, items] = await Promise.all([
    getCentimesRate(companyId),
    getDefaultVatRate(companyId),
    getItemTaxRates(companyId),
    prisma.item.findMany({ where: { companyId, isActive: true }, select: { id: true, sku: true, name: true }, orderBy: { name: "asc" } }),
  ]);
  // Articles dont le taux diffère de celui que prévoient les annexes 3 et 5.
  const toReview = items.flatMap((i) => {
    const suggestion = suggestVat(i.name);
    const current = itemRates.get(i.id) ?? defaultRate;
    return suggestion && suggestion.rate !== current ? [{ ...i, current, suggestion }] : [];
  });

  return (
    <div className="page-stack" style={{ display: "flex", flexDirection: "column", gap: 20 }}>
      <header className="page-head">
        <div>
          <span className="eyebrow">DGI · {t.period}</span>
          <h1>Fiscalité</h1>
          <p>TVA collectée et déductible calculées depuis les écritures comptables postées.</p>
        </div>
        <nav className="seg" aria-label="Période">
          {[["month", "Mois"], ["year", "Année"], ["all", "Tout"]].map(([k, l]) => (
            <Link key={k} className={period === k ? "is-active" : undefined} aria-current={period === k ? "page" : undefined} href={`/fiscalite?periode=${k}`}>{l}</Link>
          ))}
        </nav>
      </header>

      <section className="grid" style={{ gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))" }}>
        <Stat label="TVA collectée (443)" value={fcfa(t.tvaCollectee)} unit="FCFA" sub="Facturée sur les ventes" icon={ReceiptText} />
        <Stat label="TVA déductible (445)" value={fcfa(t.tvaDeductible)} unit="FCFA" sub="Récupérable sur les achats" icon={Percent} />
        <Stat
          label="TVA nette à payer (444)"
          value={fcfa(t.netTva)}
          unit="FCFA"
          sub={t.netTva >= 0 ? "Collectée − déductible" : "Crédit de TVA reportable (4449)"}
          icon={Scale}
        />
        <Stat label="Retenues à la source (447)" value={fcfa(t.retenues)} unit="FCFA" sub="Reverse charge / retenues" icon={Landmark} />
      </section>

      <article className="card">
        <header className="card-head">
          <div>
            <h2>Centimes additionnels</h2>
            <p>5 % du montant de la TVA (soit 18,9 % au total sur un article à 18 %). Les entreprises au régime du forfait ne les facturent pas.</p>
          </div>
          <span className={`pill ${centimesRate ? "green" : "gray"}`}><i />{centimesRate ? "Appliqués" : "Non appliqués"}</span>
        </header>
        {canEdit && (
          <form action={saveCentimesAction} className="card-body" style={{ display: "flex", gap: 12, flexWrap: "wrap", alignItems: "center" }}>
            <label style={{ display: "flex", gap: 8, alignItems: "center" }}>
              <input type="checkbox" name="enabled" defaultChecked={centimesRate > 0} />
              Ajouter les centimes additionnels aux ventes
            </label>
            <button type="submit" className="btn btn-primary btn-sm">Enregistrer</button>
          </form>
        )}
      </article>

      <article className="card">
        <header className="card-head">
          <div>
            <h2>TVA des articles</h2>
            <p>Loi de finances 2026 : annexe 3 (exonérés) et annexe 5 (taux réduit de 5 %). Proposition faite d&apos;après la désignation : vérifiez chaque ligne avant de la cocher.</p>
          </div>
        </header>
        {toReview.length === 0 ? (
          <p className="card-body" style={{ color: "var(--muted)" }}>Aucun article reconnu avec un taux différent.</p>
        ) : (
          <form action={applySuggestedVatAction}>
            <div className="table-wrap">
              <table className="tbl">
                <thead><tr><th /><th>Article</th><th>Catégorie de l&apos;annexe</th><th className="num">Taux actuel</th><th className="num">Taux proposé</th></tr></thead>
                <tbody>
                  {toReview.map((i) => (
                    <tr key={i.id}>
                      <td>{canEdit && <input type="checkbox" name="item" value={i.id} aria-label={`Appliquer à ${i.name}`} />}</td>
                      <td><span className="cell-strong num">{i.sku}</span> {i.name}</td>
                      <td>{i.suggestion.label}</td>
                      <td className="num">{i.current} %</td>
                      <td className="num cell-strong">{i.suggestion.rate === 0 ? "Exonéré" : `${i.suggestion.rate} %`}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {canEdit && <div className="card-body"><button type="submit" className="btn btn-primary btn-sm">Appliquer aux articles cochés</button></div>}
          </form>
        )}
      </article>

      <article className="card">
        <header className="card-head"><div><h2>Taux configurés</h2><p>Référentiel fiscal de la société</p></div></header>
        <div className="table-wrap" style={{ marginTop: 8 }}>
          <table className="tbl">
            <thead><tr><th>Code</th><th>Libellé</th><th>Type</th><th className="num">Taux</th><th>État</th></tr></thead>
            <tbody>
              {t.rates.map((r) => (
                <tr key={r.code}>
                  <td className="cell-strong num">{r.code}</td>
                  <td>{r.label}</td>
                  <td><span className={`pill ${r.type === "VAT" ? "blue" : "amber"}`}><i />{r.type === "VAT" ? "TVA" : "Retenue"}</span></td>
                  <td className="num cell-strong">{r.rate} %</td>
                  <td><span className="pill green"><i />Actif</span></td>
                </tr>
              ))}
              {t.rates.length === 0 && <tr><td colSpan={5} style={{ textAlign: "center", padding: 20, color: "var(--muted)" }}>Aucun taux configuré.</td></tr>}
            </tbody>
          </table>
        </div>
      </article>
    </div>
  );
}
