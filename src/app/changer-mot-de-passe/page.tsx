import { connection } from "next/server";
import { redirect } from "next/navigation";
import { ShieldCheck } from "lucide-react";
import { ChangePasswordForm } from "@/components/change-password-form";
import { getSessionContext } from "@/lib/session";

export const instant = false;

export default async function ChangerMotDePassePage() {
  await connection();
  const ctx = await getSessionContext();
  if (!ctx) redirect("/connexion");
  if (!ctx.dbUser?.mustChangePassword) redirect("/espace");

  return (
    <div className="login-scene">
      <main className="login-glass" style={{ maxWidth: 440 }}>
        <div style={{ display: "flex", flexDirection: "column", gap: 6, marginBottom: 18 }}>
          <span style={{ fontSize: 10, fontWeight: 750, letterSpacing: "1.4px", textTransform: "uppercase", color: "var(--accent-strong)" }}>
            AZsellpro+ · Sécurité
          </span>
          <h1 style={{ margin: 0, fontSize: 22, color: "var(--ink)" }}>Changer votre mot de passe</h1>
          <p style={{ margin: 0, color: "var(--muted)", fontSize: 12.5 }}>
            Connecté en tant que <b style={{ color: "var(--ink-2)" }}>{ctx.dbUser.name}</b>
          </p>
        </div>
        <ChangePasswordForm />
      </main>
      <footer className="login-foot">
        <ShieldCheck size={13} />
        <span>Mot de passe temporaire · © 2026 AZsellpro+</span>
      </footer>
    </div>
  );
}
