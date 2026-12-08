import { connection } from "next/server";
import { redirect } from "next/navigation";
import { getSuperAdminContext } from "@/lib/superadmin";
import { prisma } from "@/lib/prisma";
import { ClassicGlyph } from "@/components/classic/icons";

export const instant = false;

function platformLabel(p: string): string {
  const v = p.toLowerCase().replace(/^(tauri|electron)[-_ ]?\d*[-_ ]?/, "");
  if (v.startsWith("win")) return "Windows";
  if (v.startsWith("mac") || v.startsWith("darwin")) return "macOS";
  if (v.startsWith("linux")) return "Linux";
  return v ? v.charAt(0).toUpperCase() + v.slice(1) : "Poste de travail";
}

const fmt = (d: Date | null) => (d ? d.toISOString().slice(0, 16).replace("T", " ") : "—");

/** Listing des postes desktop de toutes les entreprises (supervision). */
export default async function SuperadminPostesPage() {
  await connection();
  const ctx = await getSuperAdminContext();
  if (!ctx) redirect("/connexion");

  const devices = await prisma.device.findMany({
    orderBy: [{ revokedAt: "asc" }, { lastSeenAt: "desc" }],
    take: 500,
    select: {
      id: true, name: true, platform: true, userId: true, lastSeenAt: true, lastSyncAt: true, revokedAt: true, createdAt: true,
      company: { select: { name: true } },
      agency: { select: { code: true, name: true } },
    },
  });
  const users = await prisma.user.findMany({
    where: { id: { in: [...new Set(devices.map((d) => d.userId))] } },
    select: { id: true, name: true, email: true },
  });
  const userById = new Map(users.map((u) => [u.id, u]));
  const weekAgo = new Date(new Date().getTime() - 7 * 24 * 3600 * 1000);
  const active = devices.filter((d) => !d.revokedAt);
  const online = active.filter((d) => d.lastSeenAt >= weekAgo);

  return (
    <div className="page-stack" style={{ display: "flex", flexDirection: "column", gap: 20 }}>
      <div className="page-head">
        <div>
          <span className="eyebrow">Supervision plateforme</span>
          <h1>Postes desktop</h1>
          <p>Postes Windows enregistrés par les entreprises pour le travail hors ligne et la synchronisation.</p>
        </div>
      </div>

      <section className="sa-kpis">
        {[
          { label: "Postes enregistrés", value: devices.length, icon: "desktop" as const },
          { label: "Postes actifs", value: active.length, icon: "security" as const },
          { label: "Vus sur 7 jours", value: online.length, icon: "activity" as const },
          { label: "Révoqués", value: devices.length - active.length, icon: "exit" as const },
        ].map((k) => (
          <article className="sa-kpi" key={k.label}>
            <ClassicGlyph icon={k.icon} size={20} />
            <span><small>{k.label}</small><b>{k.value}</b></span>
          </article>
        ))}
      </section>

      <section className="card">
        <header className="card-head"><div><h2>Listing des postes</h2><p>{devices.length} poste(s), toutes entreprises confondues.</p></div></header>
        <div className="table-wrap">
          <table className="tbl">
            <thead><tr><th>Poste</th><th>Entreprise</th><th>Agence</th><th>Utilisateur</th><th>Dernière activité</th><th>Dernière synchro</th><th>Statut</th></tr></thead>
            <tbody>
              {devices.map((d) => {
                const u = userById.get(d.userId);
                return (
                  <tr key={d.id}>
                    <td><div className="cell-strong">{d.name}</div><div className="cell-muted" style={{ fontSize: 11 }}>{platformLabel(d.platform)} · enregistré le {d.createdAt.toISOString().slice(0, 10)}</div></td>
                    <td>{d.company.name}</td>
                    <td className="cell-muted">{d.agency ? `${d.agency.code} — ${d.agency.name}` : "—"}</td>
                    <td>{u ? <><div>{u.name}</div><div className="cell-muted" style={{ fontSize: 11 }}>{u.email}</div></> : "—"}</td>
                    <td className="cell-muted num">{fmt(d.lastSeenAt)}</td>
                    <td className="cell-muted num">{fmt(d.lastSyncAt)}</td>
                    <td>
                      <span className={`pill ${d.revokedAt ? "red" : d.lastSeenAt >= weekAgo ? "green" : "gray"}`}>
                        <i />{d.revokedAt ? "Révoqué" : d.lastSeenAt >= weekAgo ? "Actif" : "Inactif"}
                      </span>
                    </td>
                  </tr>
                );
              })}
              {devices.length === 0 && <tr><td colSpan={7} style={{ textAlign: "center", padding: 24, color: "var(--muted)" }}>Aucun poste desktop enregistré.</td></tr>}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
