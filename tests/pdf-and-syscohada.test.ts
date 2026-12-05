import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { OHADA_STANDARD } from "../src/lib/ohada-plan";
import {
  amountInWords,
  amountWordsPrefix,
  interpolateTemplate,
  type PrintDocumentData,
} from "../src/lib/document-helpers";
import { generateDocumentPdfBuffer } from "../src/lib/pdf/document-pdf";
import { generateExecutiveReportPdf } from "../src/lib/pdf/report-pdf";

function check(name: string, fn: () => void | Promise<void>) {
  return Promise.resolve()
    .then(fn)
    .then(() => console.log(`✓ ${name}`))
    .catch((err) => {
      console.error(`✗ ${name}`);
      throw err;
    });
}

function makeSampleDoc(overrides: Partial<PrintDocumentData["doc"]> = {}, lineCount = 4): PrintDocumentData {
  const lines = Array.from({ length: lineCount }, (_, idx) => {
    const qty = idx + 1;
    const pu = 12500 + idx * 1500;
    const discount = idx % 2 === 0 ? 5 : 0;
    const total = Math.round(qty * pu * (1 - discount / 100) * 1.18);
    return {
      id: `line-${idx + 1}`,
      sku: `ART-${String(idx + 1).padStart(3, "0")}`,
      unit: idx % 2 === 0 ? "pcs" : "kg",
      description: `Article SYSCOHADA révisé n°${idx + 1} — Équipement professionnel`,
      quantity: qty,
      unitPrice: pu,
      discount,
      taxRate: 18,
      total,
    };
  });
  const total = lines.reduce((s, l) => s + l.total, 0);
  const ht = Math.round(total / 1.18);
  const taxTotal = total - ht;

  return {
    doc: {
      id: "doc-test-001",
      reference: "FAC-2026-0042",
      type: "INVOICE",
      typeLabel: "FACTURE",
      status: "VALIDATED",
      statusLabel: "Validée",
      issueDate: "2026-12-04",
      dueDate: "2027-01-03",
      currency: "FCFA",
      subtotal: ht,
      discount: 2500,
      taxTotal,
      total,
      paidAmount: Math.round(total * 0.4),
      paymentMethod: "bank",
      parentReference: null,
      parentTypeLabel: null,
      creatorName: "Jean-Paul Mbemba",
      partyRoleLabel: "Facturé à",
      ...overrides,
    },
    lines,
    payments: [
      { id: "pay-1", date: "2026-12-04", method: "Virement bancaire", amount: Math.round(total * 0.4), reference: "VIR-9981" },
    ],
    customer: {
      name: "Société Congo Distribution SARL",
      code: "CLI-0018",
      address: "Avenue Amilcar Cabral, Brazzaville",
      phone: "+242 06 600 12 34",
      email: "compta@congodistrib.cg",
      paymentTermsDays: 30,
    },
    agency: {
      name: "Agence Centrale Brazzaville",
      code: "BZV-01",
      address: "Centre-Ville, Brazzaville",
      phone: "+242 05 510 20 30",
    },
    company: {
      name: "AZsellpro Distribution SA",
      legalForm: "SA",
      taxId: "NIU-M202500019283",
      rccm: "CG-BZV-01-2025-B12-00142",
      shareCapital: 50_000_000,
      address: "Boulevard Denis Sassou Nguesso, Brazzaville",
      phone: "+242 06 800 90 00",
      email: "contact@azsellpro.cg",
      logoUrl: "/logo.jpg",
      currency: "FCFA",
      country: "République du Congo",
      bankName: "BGFI Bank Congo",
      bankAccount: "CG42 1000 1001 0000 1234 5678 901",
    },
    template: {
      name: "Modèle Standard",
      headerText: "Facturation conforme SYSCOHADA révisé — {societe}",
      footerText: "Règlement à 30 jours sur compte {societe} — Réf {reference}",
      legalMentions: "Tout retard de paiement entraîne des pénalités légales.",
      showLogo: true,
      showPrices: true,
    },
  };
}

async function run() {
  await check("SYSCOHADA révisé plan: 121/129, 131/139, 443/444/445, 511", () => {
    const byCode = new Map(OHADA_STANDARD.map(([code, label, cls]) => [code, { label, cls }]));
    assert.equal(byCode.get("121")?.label, "Report à nouveau créditeur");
    assert.equal(byCode.get("129")?.label, "Report à nouveau débiteur");
    assert.equal(byCode.get("131")?.label, "Résultat net : bénéfice");
    assert.equal(byCode.get("139")?.label, "Résultat net : perte");
    assert.equal(byCode.get("443")?.label, "État, TVA facturée");
    assert.equal(byCode.get("4431")?.label, "TVA facturée sur ventes");
    assert.equal(byCode.get("444")?.label, "État, TVA due ou crédit de TVA");
    assert.equal(byCode.get("445")?.label, "État, TVA récupérable");
    assert.equal(byCode.get("4452")?.label, "TVA récupérable sur achats");
    assert.equal(byCode.get("511")?.cls, 5);
    assert.equal(byCode.get("511")?.label, "Effets à encaisser");
  });

  await check("src/lib/ohada-plan.ts OHADA_STANDARD uses SYSCOHADA révisé accounts", () => {
    const planSrc = fs.readFileSync(path.join(process.cwd(), "src/lib/ohada-plan.ts"), "utf8");
    assert.match(planSrc, /\["443", "État, TVA facturée", 4\]/);
    assert.match(planSrc, /\["444", "État, TVA due ou crédit de TVA", 4\]/);
    assert.match(planSrc, /\["511", "Effets à encaisser", 5\]/);
    assert.match(planSrc, /\["131", "Résultat net : bénéfice", 1\]/);
    assert.match(planSrc, /\["139", "Résultat net : perte", 1\]/);
  });

  await check("amountInWords & template helpers", () => {
    assert.equal(amountInWords(0), "zéro franc CFA");
    assert.equal(amountInWords(80), "Quatre-vingts francs CFA");
    assert.equal(amountInWords(81), "Quatre-vingt-un francs CFA");
    assert.equal(amountInWords(154500), "Cent cinquante-quatre mille cinq cents francs CFA");
    assert.equal(amountInWords(1_000_000), "Un million de francs CFA");
    assert.equal(amountInWords(2_000_000), "Deux millions de francs CFA");
    assert.match(amountWordsPrefix("QUOTE"), /devis/i);
    assert.match(amountWordsPrefix("CREDIT_NOTE"), /avoir/i);
    const sample = makeSampleDoc();
    assert.equal(
      interpolateTemplate("{societe} — {reference} ({client})", sample),
      "AZsellpro Distribution SA — FAC-2026-0042 (Société Congo Distribution SARL)",
    );
  });

  await check("generateDocumentPdfBuffer renders valid PDFs for all 6 document types + multi-page", async () => {
    const types: { type: PrintDocumentData["doc"]["type"]; label: string; lines: number }[] = [
      { type: "INVOICE", label: "FACTURE", lines: 32 },
      { type: "QUOTE", label: "DEVIS", lines: 5 },
      { type: "DELIVERY", label: "BON DE LIVRAISON", lines: 4 },
      { type: "CREDIT_NOTE", label: "AVOIR", lines: 3 },
      { type: "PURCHASE_ORDER", label: "BON DE COMMANDE", lines: 6 },
      { type: "SUPPLIER_INVOICE", label: "FACTURE FOURNISSEUR", lines: 2 },
    ];

    for (const t of types) {
      const data = makeSampleDoc(
        {
          type: t.type,
          typeLabel: t.label,
          parentReference: t.type === "CREDIT_NOTE" ? "FAC-2026-0001" : null,
          parentTypeLabel: t.type === "CREDIT_NOTE" ? "Facture" : null,
        },
        t.lines,
      );
      if (t.type === "DELIVERY" && data.template) {
        data.template.showPrices = false;
      }
      const buf = await generateDocumentPdfBuffer(data);
      assert.ok(Buffer.isBuffer(buf), `${t.type} must return Buffer`);
      assert.ok(buf.byteLength > 8_000, `${t.type} PDF too small (${buf.byteLength} bytes)`);
      assert.equal(buf.subarray(0, 5).toString("ascii"), "%PDF-", `${t.type} missing PDF header`);
      assert.ok(buf.subarray(buf.byteLength - 32).toString("ascii").includes("%%EOF"), `${t.type} missing %%EOF`);
    }
  });

  await check("generateExecutiveReportPdf renders portrait & landscape multi-page PDFs", async () => {
    const rows = Array.from({ length: 45 }, (_, i) => [
      `411${i}`,
      `Client professionnel ${i + 1}`,
      "1\u202f250\u202f000 FCFA",
      "250\u202f000 FCFA",
      "1\u202f000\u202f000 FCFA",
      "Validé",
    ]);
    const pdf = await generateExecutiveReportPdf({
      company: {
        name: "AZsellpro Distribution SA",
        legalForm: "SA",
        taxId: "NIU-M2025",
        rccm: "CG-BZV-2025",
        address: "Brazzaville",
        phone: "+242 06 800 90 00",
        email: "contact@azsellpro.cg",
        logoUrl: "/logo.jpg",
      },
      title: "BALANCE DES TIERS — SYSCOHADA RÉVISÉ",
      subtitle: "Exercice 2026 — Toutes agences",
      badge: "SYSCOHADA RÉVISÉ",
      orientation: "landscape",
      meta: [
        ["Document", "Balance des tiers"],
        ["Volume", `${rows.length} ligne(s)`],
        ["Édité par", "Direction"],
      ],
      kpis: [
        { label: "Total créances", value: "45\u202f000\u202f000 FCFA" },
        { label: "Encaissements", value: "31\u202f500\u202f000 FCFA" },
        { label: "TVA facturée (443)", value: "6\u202f864\u202f407 FCFA" },
      ],
      tables: [
        {
          title: "Balance des tiers",
          headers: ["Compte", "Tiers", "Débit", "Crédit", "Solde", "Statut"],
          rows,
          numericCols: [2, 3, 4],
        },
      ],
      disclaimer: "Document généré conformément au référentiel SYSCOHADA révisé.",
    });
    assert.ok(pdf.byteLength > 10_000);
    assert.equal(pdf.subarray(0, 5).toString("ascii"), "%PDF-");
    assert.ok(pdf.subarray(pdf.byteLength - 32).toString("ascii").includes("%%EOF"));
  });

  console.log("All PDF & SYSCOHADA révisé checks passed.");
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
