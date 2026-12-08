// Suivi des abonnements par le superadmin (module pur, serveur et client).
// Indicatif : une échéance dépassée n'interrompt jamais l'accès.

export const SUBSCRIPTION_KEY = "platform.subscription";
export const PLANS = ["Essai", "Mensuel", "Trimestriel", "Annuel", "Gratuit"] as const;

export interface Subscription {
  plan: string;
  /** Date d'échéance AAAA-MM-JJ, vide = sans échéance. */
  expiresAt: string;
  note: string;
}

export type SubscriptionState = "none" | "ok" | "soon" | "expired";

/** « soon » = échéance dans les 15 jours. */
export function subscriptionState(sub: Subscription | null, today: string): SubscriptionState {
  if (!sub) return "none";
  if (!sub.expiresAt) return "ok";
  if (sub.expiresAt < today) return "expired";
  const days = (Date.parse(sub.expiresAt) - Date.parse(today)) / 86_400_000;
  return days <= 15 ? "soon" : "ok";
}

export function readSubscription(value: unknown): Subscription | null {
  if (!value || typeof value !== "object") return null;
  const v = value as Record<string, unknown>;
  const str = (x: unknown) => (typeof x === "string" ? x : "");
  return { plan: str(v.plan), expiresAt: str(v.expiresAt), note: str(v.note) };
}
