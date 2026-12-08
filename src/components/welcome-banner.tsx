// Bandeau de bienvenue des tableaux de bord direction / administration :
// salutation nominative, notifications, messages, validations et chiffres du mois.
// Composant serveur — chaque donnée est chargée indépendamment (jamais bloquant).

import Link from "next/link";
import { Bell, Bot, ClipboardCheck, MessagesSquare, Sparkles, UserPlus } from "lucide-react";
import { RobotFace } from "@/components/assistant-robot";
import { AziAskButton } from "@/components/azi-ask-button";
import type { SessionContext } from "@/lib/session";
import { scopeAgencyIds } from "@/lib/session";
import { unreadCount } from "@/lib/notifications";
import { chatUnread } from "@/lib/chat";
import { pendingCountForUser } from "@/lib/approvals";
import { canAccessDirection, canViewPerformance, directionSynthesis } from "@/lib/direction";
import { teamPerformance } from "@/lib/team-performance";
import { fcfa } from "@/lib/format";

const safe = async <T,>(p: Promise<T>, fallback: T): Promise<T> => {
  try { return await p; } catch { return fallback; }
};

function greeting() {
  // Heure locale Afrique centrale / de l'Ouest (UTC+1).
  const h = Number(new Intl.DateTimeFormat("fr-FR", { hour: "numeric", hour12: false, timeZone: "Africa/Lagos" }).format(new Date()));
  return h >= 18 || h < 4 ? "Bonsoir" : "Bonjour";
}

const plural = (n: number, one: string, many: string) => `${n} ${n > 1 ? many : one}`;

export async function WelcomeBanner({ ctx }: { ctx: SessionContext }) {
  if (!ctx.dbUser || !ctx.companyId) return null;
  const companyId = ctx.companyId;
  const user = ctx.dbUser;
  const agencyIds = scopeAgencyIds(ctx);
  const withFigures = canAccessDirection(ctx) || canViewPerformance(ctx);

  const [notif, chat, approvals, synth, perf] = await Promise.all([
    safe(unreadCount(companyId, user.id, user.roleId, ctx.agencyIds), 0),
    safe(chatUnread(companyId, user.id), { messages: 0, invites: 0 }),
    safe(pendingCountForUser(ctx), 0),
    withFigures ? safe(directionSynthesis(companyId, agencyIds, "month", null), null) : Promise.resolve(null),
    withFigures ? safe(teamPerformance(companyId, agencyIds, "month", null), null) : Promise.resolve(null),
  ]);

  const firstName = ctx.profile.name.split(/\s+/)[0] || ctx.profile.name;
  const parts: string[] = [];
  if (notif) parts.push(plural(notif, "notification non lue", "notifications non lues"));
  if (chat.messages) parts.push(plural(chat.messages, "nouveau message", "nouveaux messages"));
  if (chat.invites) parts.push(plural(chat.invites, "invitation de groupe", "invitations de groupe"));
  if (approvals) parts.push(plural(approvals, "validation en attente", "validations en attente"));
  const status = parts.length
    ? `Vous avez ${parts.join(", ").replace(/, ([^,]*)$/, " et $1")}.`
    : "Aucune notification ni message en attente : tout est à jour.";

  let summary = "";
  if (synth) {
    const k = synth.kpis;
    const trend = synth.variations.ca;
    summary = k.caCount
      ? `Ce mois-ci : ${fcfa(k.ca)} de chiffre d'affaires HT sur ${plural(k.caCount, "facture", "factures")}${trend != null ? ` (${trend >= 0 ? "+" : ""}${trend} % par rapport au mois précédent)` : ""}.`
      : "Aucune facture n'a encore été émise ce mois-ci.";
    const best = perf?.members.find((m) => m.revenue > 0);
    if (best) summary += ` Meilleur vendeur : ${best.name}.`;
  }

  return (
    <section className="welcome" aria-label="Bienvenue">
      <span className="welcome-bot" aria-hidden="true"><RobotFace /></span>
      <div className="welcome-speech">
        <small className="welcome-from">Azi, votre assistant</small>
        <h2>{greeting()} {firstName} 👋</h2>
        <p>{status}{summary ? ` ${summary}` : ""}</p>
        <div className="welcome-chips">
          {withFigures && <AziAskButton className="hot" question="Fais-moi le résumé commercial du mois"><Sparkles size={13} /> Résumé détaillé par Azi</AziAskButton>}
          <AziAskButton><Bot size={13} /> Poser une question à Azi</AziAskButton>
          <Link href="/notifications" className={notif ? "hot" : ""}><Bell size={13} /> Notifications{notif ? ` (${notif})` : ""}</Link>
          <Link href="/messagerie" className={chat.messages ? "hot" : ""}><MessagesSquare size={13} /> Messages{chat.messages ? ` (${chat.messages})` : ""}</Link>
          {chat.invites > 0 && <Link href="/messagerie" className="hot"><UserPlus size={13} /> Invitations ({chat.invites})</Link>}
          {approvals > 0 && <Link href="/validation" className="hot"><ClipboardCheck size={13} /> Validations ({approvals})</Link>}
        </div>
      </div>
      {synth && (
        <div className="welcome-figures">
          <div><small>CA HT du mois</small><b>{fcfa(synth.kpis.ca)}</b></div>
          <div><small>Marge commerciale</small><b>{fcfa(synth.kpis.marge)}</b>{synth.kpis.margeRate != null && <small>{synth.kpis.margeRate} % du CA</small>}</div>
          <div><small>Encaissements du mois</small><b>{fcfa(perf?.totals.collected ?? 0)}</b></div>
          <div><small>Créances clients</small><b>{fcfa(synth.kpis.receivable)}</b></div>
          <div><small>Trésorerie bancaire</small><b>{fcfa(synth.kpis.treasury)}</b></div>
        </div>
      )}
    </section>
  );
}
