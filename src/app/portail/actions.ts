"use server";

import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import { COOKIE_PORTAL, PORTAL_MAX_AGE, signPortalSession } from "@/lib/auth";
import { authenticatePortal, changePortalPassword, getPortalContext } from "@/lib/customer-portal";
import { checkRateLimit, resetRateLimit } from "@/lib/rate-limit";

async function setPortalCookie(companyId: string, customerId: string, version: number) {
  (await cookies()).set(COOKIE_PORTAL, signPortalSession(companyId, customerId, version), {
    httpOnly: true, sameSite: "lax", secure: process.env.NODE_ENV === "production", path: "/", maxAge: PORTAL_MAX_AGE,
  });
}

export async function portalLoginAction(_prev: { error?: string } | null, form: FormData): Promise<{ error?: string }> {
  const email = String(form.get("email") ?? "").trim().toLowerCase();
  const password = String(form.get("password") ?? "");
  if (!email || !password) return { error: "Email et mot de passe requis." };

  const ip = ((await headers()).get("x-forwarded-for") ?? "").split(",")[0].trim() || "local";
  const key = `portal:${email}:${ip}`;
  const limit = checkRateLimit(key, 6, 15 * 60_000);
  if (!limit.allowed) return { error: "Trop de tentatives. Réessayez dans quelques minutes." };

  const auth = await authenticatePortal(email, password);
  if (!auth) return { error: "Identifiants incorrects ou accès désactivé." };
  resetRateLimit(key);
  await setPortalCookie(auth.companyId, auth.customerId, auth.version);
  redirect(auth.mustChange ? "/portail/mot-de-passe" : "/portail");
}

export async function portalLogoutAction() {
  (await cookies()).delete(COOKIE_PORTAL);
  redirect("/connexion");
}

export async function portalPasswordAction(_prev: { error?: string } | null, form: FormData): Promise<{ error?: string }> {
  const ctx = await getPortalContext();
  if (!ctx) redirect("/connexion");
  const current = String(form.get("current") ?? "");
  const next = String(form.get("password") ?? "");
  if (next !== String(form.get("confirm") ?? "")) return { error: "Les deux mots de passe ne correspondent pas." };
  try {
    const version = await changePortalPassword(ctx.company.id, ctx.customer.id, current, next);
    await setPortalCookie(ctx.company.id, ctx.customer.id, version);
  } catch (e) {
    return { error: e instanceof Error ? e.message : "Modification impossible." };
  }
  redirect("/portail?ok=mdp");
}
