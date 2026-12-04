import { connection } from "next/server";
import { redirect } from "next/navigation";
import { getSuperAdminContext } from "@/lib/superadmin";
import { SuperadminShell } from "./shell";

export const instant = false;

export default async function SuperadminLayout({ children }: { children: React.ReactNode }) {
  await connection();
  const ctx = await getSuperAdminContext();
  if (!ctx) redirect("/connexion");

  return (
    <SuperadminShell admin={{ name: ctx.admin.name, email: ctx.admin.email }}>
      {children}
    </SuperadminShell>
  );
}
