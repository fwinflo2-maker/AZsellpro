import { redirect } from "next/navigation";
import { prisma } from "@/lib/prisma";
import { requireBank, loadAccounts } from "../data";
import { NouveauCompteWindow } from "./nouveau-compte-window";

export const instant = false;

export default async function NouveauComptePage() {
  const ctx = await requireBank();
  if (!ctx.can("bank", "create")) redirect("/banque");
  const [accounts, agencies] = await Promise.all([
    loadAccounts(ctx),
    ctx.agencyIds.length
      ? prisma.agency.findMany({ where: { id: { in: ctx.agencyIds }, isActive: true }, select: { id: true, code: true, name: true }, orderBy: { code: "asc" } })
      : Promise.resolve([]),
  ]);
  return <NouveauCompteWindow accounts={accounts} agencies={agencies.map((a) => ({ id: a.id, label: `${a.code} — ${a.name}` }))} />;
}
