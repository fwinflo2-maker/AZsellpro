import Link from "next/link";
import { connection } from "next/server";
import { redirect } from "next/navigation";
import { getPortalContext } from "@/lib/customer-portal";
import { PortalPasswordForm } from "../login-form";

export const instant = false;

export default async function PortalPasswordPage() {
  await connection();
  const ctx = await getPortalContext();
  if (!ctx) redirect("/connexion");
  return (
    <div className="login-scene">
      <main className="login-glass">
        <div className="login-brand">
          <span className="login-hero-tag">{ctx.company.name} · Espace client</span>
          <h1>Choisir mon mot de passe</h1>
          <p>{ctx.access.mustChange ? "Vous utilisez un mot de passe provisoire : choisissez votre mot de passe personnel." : "Modifiez le mot de passe de votre espace client."}</p>
        </div>
        <PortalPasswordForm />
        {!ctx.access.mustChange && <Link href="/portail" className="btn btn-secondary" style={{ marginTop: 10, width: "100%", justifyContent: "center" }}>Retour</Link>}
      </main>
    </div>
  );
}
