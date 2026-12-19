import { connection } from "next/server";
import { redirect } from "next/navigation";
import { getSessionContext } from "@/lib/session";
import { prisma } from "@/lib/prisma";
import { getSettings } from "@/lib/settings";
import { AdminTabs } from "../admin-tabs";
import { BrandingClient } from "./branding-client";
import { TemplatePicker } from "./template-picker";
import { PDF_TEMPLATE_KEY, parseTemplateChoice } from "@/lib/pdf/pdf-templates";

export const instant = false;

/** Fenêtre « Logo & en-tête des documents » du tableau de bord administrateur. */
export default async function IdentiteVisuellePage() {
  await connection();
  const ctx = await getSessionContext();
  if (!ctx) redirect("/connexion");
  if (!ctx.can("administration", "view")) redirect("/espace");
  if (ctx.profile.scope === "agency") redirect("/administration");
  const companyId = ctx.companyId!;

  const [company, docSettings] = await Promise.all([
    prisma.company.findUnique({
      where: { id: companyId },
      select: { name: true, legalForm: true, taxId: true, rccm: true, address: true, phone: true, email: true, logoUrl: true },
    }),
    getSettings(companyId, "document."),
  ]);
  const str = (k: string) => {
    const v = docSettings.get(k)?.value;
    return typeof v === "string" ? v : "";
  };
  const tplChoice = parseTemplateChoice(docSettings.get(PDF_TEMPLATE_KEY)?.value ?? null);

  return (
    <div className="page-stack">
      <header className="page-head">
        <div>
          <span className="eyebrow">Administration · Documents</span>
          <h1>Logo &amp; en-tête des documents</h1>
          <p>Chargez le logo et le papier à en-tête de l&apos;entreprise : ils sont repris automatiquement sur les factures, devis, proformas, bons de commande et de livraison, avoirs, tickets et rapports PDF.</p>
        </div>
      </header>
      <AdminTabs />
      <BrandingClient
        canEdit={ctx.can("administration", "edit")}
        company={{
          name: company?.name ?? "",
          legal: [company?.legalForm, company?.taxId && `NIU : ${company.taxId}`, company?.rccm && `RCCM : ${company.rccm}`].filter(Boolean).join(" · "),
          contact: [company?.address, company?.phone, company?.email].filter(Boolean).join(" · "),
        }}
        initial={{
          logoUrl: company?.logoUrl ?? "",
          headerImageUrl: str("document.header_image"),
          documentHeader: str("document.header"),
          documentFooter: str("document.footer"),
        }}
      />
      <TemplatePicker
        canEdit={ctx.can("administration", "edit")}
        companyName={company?.name ?? ""}
        logoUrl={company?.logoUrl ?? ""}
        initial={{ id: tplChoice.id, color: tplChoice.color ?? null }}
      />
    </div>
  );
}
