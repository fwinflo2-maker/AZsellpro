import { connection } from "next/server";
import { redirect } from "next/navigation";
import { getSessionContext } from "@/lib/session";
import { getAvatar } from "@/lib/user-avatar";
import { getPasswordPolicy } from "@/lib/security";
import { AccountClient } from "./account-client";

export const instant = false;

/** Fenêtre « Mon compte » : photo, coordonnées, mot de passe (tous profils). */
export default async function MonComptePage() {
  await connection();
  const ctx = await getSessionContext();
  if (!ctx?.dbUser || !ctx.companyId) redirect("/connexion");
  const user = ctx.dbUser;
  const [avatar, policy] = await Promise.all([getAvatar(ctx.companyId, user.id), getPasswordPolicy(ctx.companyId)]);

  return (
    <div className="page-stack" style={{ maxWidth: 980 }}>
      <header className="page-head">
        <div>
          <span className="eyebrow">Mon compte</span>
          <h1>Mes paramètres</h1>
          <p>Photo de profil, coordonnées et mot de passe. Le nom affiché sur votre compte est géré par l&apos;administrateur de l&apos;entreprise.</p>
        </div>
      </header>
      <AccountClient canEditIdentity={ctx.can("administration", "edit")}
        user={{
          name: user.name,
          email: user.email,
          phone: user.phone ?? "",
          role: ctx.profile.roleLabel,
          agencies: ctx.agencies.map((a) => `${a.code} — ${a.name}`).join(", ") || "Toutes les agences",
          lastLoginAt: user.lastLoginAt ? user.lastLoginAt.toISOString().slice(0, 16).replace("T", " ") : "—",
          passwordChangedAt: user.passwordChangedAt ? user.passwordChangedAt.toISOString().slice(0, 10) : "—",
          totpEnabled: user.totpEnabled,
        }}
        avatar={avatar}
        policyHint={`${policy.minLength} caractères minimum${[
          policy.requireUpper && "une majuscule", policy.requireLower && "une minuscule",
          policy.requireDigit && "un chiffre", policy.requireSpecial && "un caractère spécial",
        ].filter(Boolean).map((x) => `, ${x}`).join("")}.`}
      />
    </div>
  );
}
