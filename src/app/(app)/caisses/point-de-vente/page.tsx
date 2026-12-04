import { redirect } from "next/navigation";
import { connection } from "next/server";
import { SessionStatus } from "@prisma/client";
import { getSessionContext } from "@/lib/session";
import { posCatalog } from "@/lib/pos";
import { getDefaultVatRate } from "@/lib/sales";
import { prisma } from "@/lib/prisma";
import { PosScreen } from "./pos-screen";

export const instant = false;

export default async function PointDeVentePage() {
  await connection();
  const ctx = await getSessionContext();
  if (!ctx) redirect("/connexion");
  if (!ctx.can("pos", "view")) redirect("/espace");

  const agencyId = ctx.agency?.id ?? ctx.agencyIds[0];
  if (!agencyId) redirect("/espace");

  const [catalog, agency, company, vatRate, session] = await Promise.all([
    posCatalog(ctx.companyId!, agencyId),
    prisma.agency.findUnique({ where: { id: agencyId }, select: { code: true, name: true } }),
    prisma.company.findUnique({ where: { id: ctx.companyId! }, select: { name: true, address: true, phone: true, taxId: true } }),
    getDefaultVatRate(ctx.companyId!),
    prisma.cashSession.findFirst({
      where: { status: SessionStatus.OPEN, register: { agencyId } },
      include: { register: true },
      orderBy: { openedAt: "desc" },
    }),
  ]);

  const cashier = session
    ? await prisma.user.findUnique({ where: { id: session.openedById }, select: { name: true } })
    : null;

  return (
    <PosScreen
      catalog={catalog}
      company={company ?? { name: "AZsellpro+", address: null, phone: null, taxId: null }}
      agencyLabel={agency ? `${agency.code} — ${agency.name}` : ""}
      registerLabel={session ? `${session.register.code} — ${session.register.name}` : "Aucune caisse ouverte"}
      cashierName={cashier?.name ?? ctx.profile.name ?? "—"}
      sessionOpenedAt={session?.openedAt.toISOString() ?? null}
      sessionId={session?.id ?? null}
      canSell={ctx.can("pos", "create")}
      canClose={ctx.can("cash", "close")}
      vatRate={vatRate}
    />
  );
}
