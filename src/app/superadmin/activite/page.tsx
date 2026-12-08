import Form from "next/form";
import Link from "next/link";
import { connection } from "next/server";
import { redirect } from "next/navigation";
import { getSuperAdminContext } from "@/lib/superadmin";
import { prisma } from "@/lib/prisma";

export const instant = false;

const TAKE = 150;

function fmtDate(d: Date) {
  return d.toISOString().slice(0, 16).replace("T", " ");
}

export default async function SuperadminActivityPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  await connection();
  const ctx = await getSuperAdminContext();
  if (!ctx) redirect("/connexion");
  const params = await searchParams;
  const companyId = typeof params.company === "string" ? params.company : "";
  const q = typeof params.q === "string" ? params.q.trim() : "";

  const where = {
    ...(companyId ? { companyId } : {}),
    ...(q
      ? {
          OR: [
            { action: { contains: q } },
            { entity: { contains: q } },
            { detail: { contains: q } },
          ],
        }
      : {}),
  };

  const [logs, companies] = await Promise.all([
    prisma.auditLog.findMany({
      where,
      orderBy: { createdAt: "desc" },
      take: TAKE,
    }),
    prisma.company.findMany({ select: { id: true, name: true }, orderBy: { name: "asc" } }),
  ]);

  const companyIds = [...new Set(logs.map((l) => l.companyId))];
  const userIds = [...new Set(logs.map((l) => l.userId).filter((x): x is string => Boolean(x)))];
  const [companyRows, userRows] = await Promise.all([
    prisma.company.findMany({ where: { id: { in: companyIds } }, select: { id: true, name: true } }),
    prisma.user.findMany({ where: { id: { in: userIds } }, select: { id: true, name: true, email: true } }),
  ]);
  const companyName = new Map(companyRows.map((c) => [c.id, c.name]));
  const userName = new Map(userRows.map((u) => [u.id, `${u.name} (${u.email})`]));

  return (
    <div className="page-stack" style={{ display: "flex", flexDirection: "column", gap: 20 }}>
      <div className="page-head">
        <div>
          <span className="eyebrow">Supervision plateforme</span>
          <h1>Activité globale</h1>
          <p>Journal d’audit consolidé de toutes les entreprises (lecture seule, {TAKE} dernières entrées max).</p>
        </div>
        <div className="head-actions">
          <Link className="btn btn-secondary" href="/superadmin">Retour au tableau de bord</Link>
        </div>
      </div>

      <section className="card">
        <header className="card-head">
          <Form action="/superadmin/activite" style={{ display: "flex", gap: 10, flexWrap: "wrap", alignItems: "center", width: "100%" }}>
            <select name="company" defaultValue={companyId} style={{ height: 36, padding: "0 10px", borderRadius: 9, border: "1px solid var(--line)", background: "var(--surface)", fontSize: 12.5, color: "var(--ink)" }}>
              <option value="">Toutes les entreprises</option>
              {companies.map((c) => (
                <option key={c.id} value={c.id}>{c.name}</option>
              ))}
            </select>
            <input
              type="search" name="q" defaultValue={q} placeholder="Action, entité ou détail…"
              style={{ height: 36, minWidth: 220, padding: "0 12px", borderRadius: 9, border: "1px solid var(--line)", background: "var(--surface)", fontSize: 12.5, color: "var(--ink)" }}
            />
            <button className="btn btn-primary btn-sm" type="submit">Filtrer</button>
            {(companyId || q) && <Link className="btn btn-secondary btn-sm" href="/superadmin/activite">Réinitialiser</Link>}
          </Form>
        </header>
        <div className="table-wrap">
          <table className="tbl">
            <thead>
              <tr>
                <th>Date</th>
                <th>Entreprise</th>
                <th>Utilisateur</th>
                <th>Action</th>
                <th>Entité</th>
                <th>Détail</th>
                <th>IP</th>
              </tr>
            </thead>
            <tbody>
              {logs.map((l) => (
                <tr key={l.id}>
                  <td className="cell-muted num" style={{ whiteSpace: "nowrap" }}>{fmtDate(l.createdAt)}</td>
                  <td className="cell-strong">
                    {companyName.get(l.companyId) ?? (
                      <Link href={`/superadmin/entreprises/${l.companyId}`} style={{ color: "var(--accent-strong)" }}>
                        {l.companyId.slice(0, 8)}…
                      </Link>
                    )}
                  </td>
                  <td className="cell-muted">{l.userId ? userName.get(l.userId) ?? l.userId.slice(0, 8) : "—"}</td>
                  <td><span className="pill blue"><i />{l.action}</span></td>
                  <td className="cell-muted">{l.entity}{l.entityId ? ` · ${l.entityId.slice(0, 8)}` : ""}</td>
                  <td className="cell-muted" style={{ maxWidth: 320 }}>{l.detail ?? "—"}</td>
                  <td className="cell-muted num">{l.ip ?? "—"}</td>
                </tr>
              ))}
              {logs.length === 0 && (
                <tr><td colSpan={7} style={{ textAlign: "center", padding: 24, color: "var(--muted)" }}>Aucune entrée d’audit.</td></tr>
              )}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
