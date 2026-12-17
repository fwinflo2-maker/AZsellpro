import { logoDisplayUrl } from "@/lib/logo-cutout";
import { redirect } from "next/navigation";
import { getCentimesRate } from "@/lib/centimes";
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

  const [catalog, agency, company, docSettings, vatRate, session] = await Promise.all([
    posCatalog(ctx.companyId!, agencyId),
    prisma.agency.findUnique({ where: { id: agencyId }, select: { code: true, name: true } }),
    prisma.company.findUnique({ where: { id: ctx.companyId! }, select: { name: true, address: true, phone: true, taxId: true, logoUrl: true } }),
    prisma.companySetting.findMany({
      where: { companyId: ctx.companyId!, key: { in: ["document.header", "document.footer"] } },
      select: { key: true, value: true },
    }),
    getDefaultVatRate(ctx.companyId!),
    prisma.cashSession.findFirst({
      where: { status: SessionStatus.OPEN, register: { agencyId, code: { not: "COFFRE" } } },
      include: { register: true },
      orderBy: { openedAt: "desc" },
    }),
  ]);
  const docMap = new Map(docSettings.map((s) => [s.key, typeof s.value === "string" ? s.value.trim() : ""]));

  const cashier = session
    ? await prisma.user.findUnique({ where: { id: session.openedById }, select: { name: true } })
    : null;

  const { listSalesReps } = await import("@/lib/sales-reps");
  const salesReps = await listSalesReps(ctx.companyId!, { activeOnly: true, agencyIds: [agencyId] });
  const { listCounterBuyers } = await import("@/lib/counter-buyers");
  const counterBuyers = await listCounterBuyers(ctx.companyId!);

  return (
    <PosScreen
      salesReps={salesReps.map((r) => ({ id: r.id, name: r.name }))}
      counterBuyers={counterBuyers.map((b) => ({ id: b.id, name: b.name, phone: b.phone }))}
      catalog={catalog}
      company={{
        name: company?.name ?? "AZsellpro+",
        address: company?.address ?? null,
        phone: company?.phone ?? null,
        taxId: company?.taxId ?? null,
        logoUrl: await logoDisplayUrl(company?.logoUrl),
        documentHeader: docMap.get("document.header") || null,
        documentFooter: docMap.get("document.footer") || null,
      }}
      agencyLabel={agency ? `${agency.code} — ${agency.name}` : ""}
      registerLabel={session ? `${session.register.code} — ${session.register.name}` : "Aucune caisse ouverte"}
      cashierName={cashier?.name ?? ctx.profile.name ?? "—"}
      sessionOpenedAt={session?.openedAt.toISOString() ?? null}
      sessionId={session?.id ?? null}
      canSell={ctx.can("pos", "create")}
      canClose={ctx.can("cash", "close")}
      vatRate={vatRate}
      centimesRate={await getCentimesRate(ctx.companyId!)}
    />
  );
}
