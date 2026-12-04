import { redirect } from "next/navigation";
import { connection } from "next/server";
import Link from "next/link";
import { getSessionContext } from "@/lib/session";
import { listNotifications } from "@/lib/notifications";
import { markAllReadAction } from "./actions";

export const instant = false;

const TYPE_PILL: Record<string, string> = {
  validation: "amber",
  alert: "red",
  info: "blue",
  security: "violet",
};
const TYPE_LABEL: Record<string, string> = {
  validation: "Validation",
  alert: "Alerte",
  info: "Information",
  security: "Sécurité",
};

export default async function NotificationsPage() {
  await connection();
  const ctx = await getSessionContext();
  if (!ctx?.dbUser) redirect("/connexion");

  const notifications = await listNotifications(ctx.companyId!, ctx.dbUser.id, ctx.dbUser.roleId, ctx.agencyIds);
  const unread = notifications.filter((n) => !n.readAt).length;

  return (
    <div className="page-stack">
      <section className="card">
        <header className="card-head">
          <div>
            <h2>Notifications</h2>
            <p>{unread} non lue(s) — destinées à votre profil et à vos agences.</p>
          </div>
          {unread > 0 && (
            <form action={markAllReadAction}>
              <button className="btn btn-secondary btn-sm" type="submit">Tout marquer comme lu</button>
            </form>
          )}
        </header>
        <div className="table-wrap" style={{ marginTop: 8 }}>
          <table className="tbl">
            <thead><tr><th style={{ width: 90 }}>Type</th><th>Message</th><th>Date</th><th /></tr></thead>
            <tbody>
              {notifications.map((n) => (
                <tr key={n.id} style={{ background: n.readAt ? undefined : "var(--surface-2)" }}>
                  <td><span className={`pill ${TYPE_PILL[n.type] ?? "gray"}`}><i />{TYPE_LABEL[n.type] ?? n.type}</span></td>
                  <td>
                    <div className="cell-strong">{n.title}</div>
                    {n.body && <div className="cell-muted" style={{ fontSize: 12 }}>{n.body}</div>}
                  </td>
                  <td className="cell-muted">{n.createdAt.toLocaleString("fr-FR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" })}</td>
                  <td style={{ textAlign: "right" }}>
                    {n.href && <Link className="btn btn-secondary btn-sm" href={n.href}>Ouvrir</Link>}
                  </td>
                </tr>
              ))}
              {notifications.length === 0 && (
                <tr><td colSpan={4} style={{ textAlign: "center", padding: 28, color: "var(--muted)" }}>Aucune notification.</td></tr>
              )}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
