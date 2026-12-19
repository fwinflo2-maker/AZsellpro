import { NextResponse } from "next/server";
import { getSessionContext } from "@/lib/session";
import { prisma } from "@/lib/prisma";
import { generateDocumentPdfBuffer } from "@/lib/pdf/document-pdf";
import { pdfResponse } from "@/lib/pdf/pdf-response";
import { isHexColor, PDF_TEMPLATES } from "@/lib/pdf/pdf-templates";
import type { PrintDocumentData } from "@/lib/document-helpers";

// Aperçu d'un modèle de document : vraie facture PDF générée par le moteur
// des documents, avec la société de l'utilisateur et des lignes d'exemple.
// GET /api/modeles-pdf/apercu?modele=<id>&couleur=<hex>
// POST { modele, couleur, nom, logo } : aperçu pendant l’onboarding, avec la
// raison sociale et le logo saisis mais pas encore enregistrés.

const SAMPLE_LINES: [string, string, number, number, number, number][] = [
  ["CIM-50", "Ciment CPJ 42,5 — sac de 50 kg", 40, 6500, 0, 18],
  ["FER-10", "Fer à béton HA 10 mm — barre de 12 m", 25, 4200, 5, 18],
  ["PEI-20", "Peinture acrylique blanche — seau 20 L", 6, 38500, 0, 18],
  ["RIZ-25", "Riz parfumé long grain — sac de 25 kg", 12, 17500, 0, 5],
  ["SRV-LIV", "Livraison et déchargement sur chantier", 1, 25000, 0, 18],
];

interface PreviewInput { modele?: unknown; couleur?: unknown; nom?: unknown; logo?: unknown }

export async function GET(request: Request) {
  const url = new URL(request.url);
  return preview({ modele: url.searchParams.get("modele"), couleur: url.searchParams.get("couleur") });
}

export async function POST(request: Request) {
  const body = (await request.json().catch(() => ({}))) as PreviewInput;
  return preview(body);
}

async function preview(input: PreviewInput) {
  const ctx = await getSessionContext();
  if (!ctx?.companyId) return NextResponse.json({ error: "Non authentifié." }, { status: 401 });
  const id = typeof input.modele === "string" ? input.modele : "signature";
  const tpl = PDF_TEMPLATES.find((t) => t.id === id) ?? PDF_TEMPLATES[0];
  const color = input.couleur;
  const typedName = (typeof input.nom === "string" ? input.nom : "").trim().slice(0, 120);
  const typedLogo = typeof input.logo === "string" && /^data:image\/(png|jpeg|webp);base64,/.test(input.logo) && input.logo.length < 1_400_000 ? input.logo : null;

  const company = await prisma.company.findUnique({ where: { id: ctx.companyId } });
  if (!company) return NextResponse.json({ error: "Entreprise introuvable." }, { status: 404 });
  const agency = ctx.agencies[0] ? await prisma.agency.findUnique({ where: { id: ctx.agencies[0].id } }) : null;

  const lines = SAMPLE_LINES.map(([sku, description, quantity, unitPrice, discount, taxRate], i) => {
    const ht = quantity * unitPrice * (1 - discount / 100);
    return { id: String(i), sku, description, quantity, unitPrice, discount, taxRate, total: Math.round(ht * (1 + taxRate / 100)) };
  });
  const gross = SAMPLE_LINES.reduce((a, [, , q, p]) => a + q * p, 0);
  const subtotal = Math.round(SAMPLE_LINES.reduce((a, [, , q, p, r]) => a + q * p * (1 - r / 100), 0));
  const total = lines.reduce((a, l) => a + l.total, 0);
  const today = new Date().toISOString().slice(0, 10);
  const due = new Date(Date.now() + 30 * 86400000).toISOString().slice(0, 10);

  const data: PrintDocumentData = {
    doc: {
      id: "apercu", reference: `FA-${today.slice(0, 4)}-00042`, type: "INVOICE", typeLabel: "Facture", status: "VALIDATED", statusLabel: "Validée",
      issueDate: today, dueDate: due, currency: company.currency,
      subtotal, discount: gross - subtotal, taxTotal: total - subtotal, total, paidAmount: 150000,
      paymentMethod: "bank", creatorName: ctx.dbUser?.name ?? null, partyRoleLabel: "Facturé à",
    },
    lines,
    payments: [{ id: "p1", date: today, method: "Virement", amount: 150000, reference: "Acompte" }],
    customer: { name: "Établissements Exemple & Fils", code: "CLI-0007", address: "Avenue de l'Indépendance, Brazzaville", phone: "+242 06 000 00 00", email: "contact@exemple.cg" },
    agency: agency ? { name: agency.name, code: agency.code, address: agency.address, phone: agency.phone } : null,
    company: {
      name: typedName || company.name, legalForm: company.legalForm, taxId: company.taxId, rccm: company.rccm,
      shareCapital: company.shareCapital != null ? Number(company.shareCapital) : null,
      address: company.address, phone: company.phone, email: company.email, logoUrl: typedLogo ?? company.logoUrl,
      currency: company.currency, country: company.country,
      pdfTemplate: { id: tpl.id, color: isHexColor(color) ? color : null },
    },
    template: {
      name: tpl.name, headerText: null,
      footerText: `Modèle « ${tpl.name} » — aperçu avec des données d'exemple.`,
      legalMentions: "Merci pour votre confiance. Paiement à 30 jours fin de mois.",
      showLogo: true, showPrices: true,
    },
  };

  const pdf = await generateDocumentPdfBuffer(data);
  return pdfResponse(pdf, `inline; filename="apercu-${tpl.id}.pdf"`);
}
