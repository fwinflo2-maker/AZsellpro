import Link from "next/link";
import { connection } from "next/server";
import { redirect } from "next/navigation";
import { getSuperAdminContext } from "@/lib/superadmin";
import { CreateCompany } from "../../create-company";

export const instant = false;

/** Création d'une entreprise (société + administrateur DG) par le superadmin. */
export default async function NewCompanyPage() {
  await connection();
  const ctx = await getSuperAdminContext();
  if (!ctx) redirect("/connexion");
  return (
    <div className="page-stack" style={{ display: "grid", gap: 16 }}>
      <div>
        <Link href="/superadmin/entreprises" className="cell-muted">← Entreprises</Link>
        <h1 style={{ margin: "6px 0 0", fontSize: 22 }}>Créer une entreprise</h1>
      </div>
      <CreateCompany />
    </div>
  );
}
