import { prisma } from "@/lib/prisma";
import { DEFAULT_PDF_STYLE, parseTemplateChoice, PDF_TEMPLATE_KEY, resolvePdfStyle, type PdfStyle } from "@/lib/pdf/pdf-templates";

/**
 * Modèle de documents de l'entreprise (clé `document.pdf_template`), pour les
 * rapports et états PDF. Sans `companyId`, prend l'entreprise de la session
 * (routes appelées depuis l'application) ; à défaut, la charte d'origine.
 */
export async function companyPdfStyle(companyId?: string | null): Promise<PdfStyle> {
  try {
    let id = companyId ?? null;
    if (!id) {
      const { getSessionContext } = await import("@/lib/session");
      id = (await getSessionContext())?.companyId ?? null;
    }
    if (!id) return DEFAULT_PDF_STYLE;
    const row = await prisma.companySetting.findFirst({ where: { companyId: id, key: PDF_TEMPLATE_KEY }, select: { value: true } });
    return row ? resolvePdfStyle(parseTemplateChoice(row.value)) : DEFAULT_PDF_STYLE;
  } catch {
    return DEFAULT_PDF_STYLE;
  }
}
