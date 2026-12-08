/**
 * TEST D'INTERCONNEXION — PROMPT 9 §13
 * Exécute les workflows réels des 8 profils sur MySQL et vérifie la cohérence.
 * Usage : npx tsx scripts/test-workflows.mts
 */
import { PrismaClient, DocType, DocStatus, PurchaseStatus, TransferStatus, SessionStatus } from "@prisma/client";
import {
  createSalesDocument, validateSalesDocument, convertSalesDocument,
  registerCustomerPayment, listSalesDocuments,
} from "../src/lib/sales";
import {
  createPurchaseOrder, orderPurchaseOrder, receivePurchaseOrder,
  createSupplierInvoice, paySupplierInvoice,
} from "../src/lib/purchases";
import {
  createTransfer, validateTransfer, shipTransfer, receiveTransfer, cancelTransfer,
} from "../src/lib/transfers";
import { openCashSession, closeCashSession } from "../src/lib/cash";
import {
  createBankAccount, bankOperation, setStatementBalance, setTransactionReconciled, listBankOverview,
} from "../src/lib/bank";
import { posCheckout, posCatalog } from "../src/lib/pos";

const prisma = new PrismaClient();
const COMPANY = "seed-company";

let passed = 0;
let failed = 0;
function ok(cond: boolean, label: string) {
  if (cond) { passed++; console.log(`  ✔ ${label}`); }
  else { failed++; console.log(`  ✘ ÉCHEC — ${label}`); }
}
async function throws(fn: () => Promise<unknown>, label: string) {
  try { await fn(); failed++; console.log(`  ✘ ÉCHEC — ${label} (aurait dû échouer)`); }
  catch { passed++; console.log(`  ✔ ${label}`); }
}

async function main() {
  // ─── Contexte : entités réelles ──────────────────────────────────────────
  const [agencies, users, items, customers, suppliers, registers] = await Promise.all([
    prisma.agency.findMany({ where: { companyId: COMPANY, isActive: true } }),
    prisma.user.findMany({ where: { companyId: COMPANY, isActive: true }, include: { role: true } }),
    prisma.item.findMany({ where: { companyId: COMPANY, isActive: true } }),
    prisma.customer.findMany({ where: { companyId: COMPANY, isActive: true } }),
    prisma.supplier.findMany({ where: { companyId: COMPANY, isActive: true } }),
    prisma.cashRegister.findMany({ where: { isActive: true } }),
  ]);
  const ag = (code: string) => agencies.find((a) => a.code === code)!;
  const usr = (email: string) => users.find((u) => u.email === email)!;
  const AGA = ag("AGA"), AGB = ag("AGB"), DEP = ag("DEP");
  const commercial = usr("commercial.a@azsellpro.ci");
  const respA = usr("resp.agence.a@azsellpro.ci");
  const respB = usr("resp.agence.b@azsellpro.ci");
  const caissier = usr("caissier.a@azsellpro.ci");
  const compta = usr("comptable@azsellpro.ci");
  const stock = usr("stock@azsellpro.ci");
  const acheteur = usr("acheteur@azsellpro.ci");
  const dg = usr("dg@azsellpro.ci");
  const admin = usr("admin@azsellpro.ci");

  const ctx = (u: typeof users[number], agency: typeof AGA, allAgencyIds?: string[]) => ({
    companyId: COMPANY,
    agencyId: agency.id,
    agencyIds: allAgencyIds ?? [agency.id],
    userId: u.id,
  });

  const itemA = items.find((i) => i.sku === "ART-A")!;
  const itemB = items.find((i) => i.sku === "ART-B")!;
  const customer = customers[0];
  const supplier = suppliers[0];

  console.log(`\n═══ SCÉNARIO 1 — VENTE COMPLÈTE (commercial → resp → stock → caissier → compta → DG) ═══`);

  // 1. Commercial crée un devis
  const ctxCom = ctx(commercial, AGA);
  const quote = await createSalesDocument(ctxCom, {
    type: DocType.QUOTE, customerId: customer.id,
    lines: [{ itemId: itemA.id, description: itemA.name, quantity: 2, unitPrice: Number(itemA.salePrice) }],
  });
  ok(quote.status === DocStatus.DRAFT && quote.reference.startsWith("DEV"), `Devis ${quote.reference} créé par le commercial (${quote.status})`);

  // 2. Le commercial ne peut pas valider (pas de droit validate en base)
  const commPerms = await prisma.rolePermission.findMany({ where: { roleId: commercial.roleId, module: "sales", action: "validate" } });
  ok(commPerms.length === 0, "Commercial : permission sales:validate absente en base");

  // 3. Responsable d'agence valide le devis
  const ctxResp = ctx(respA, AGA);
  const quoteV = await validateSalesDocument(ctxResp, quote.id);
  ok(quoteV.status === DocStatus.VALIDATED, "Devis validé par le responsable d'agence");

  // 4. Commercial convertit : devis → commande → livraison → facture
  const order = await convertSalesDocument(ctxCom, quote.id);
  ok(order.type === DocType.ORDER && order.parentId === quote.id && order.reference.startsWith("BC"), `Devis → commande ${order.reference}`);
  await validateSalesDocument(ctxResp, order.id);
  const delivery = await convertSalesDocument(ctxCom, order.id);
  ok(delivery.type === DocType.DELIVERY && delivery.reference.startsWith("BL"), `Commande → livraison ${delivery.reference}`);
  await validateSalesDocument(ctxResp, delivery.id);
  const invoice = await convertSalesDocument(ctxCom, delivery.id);
  ok(invoice.type === DocType.INVOICE && invoice.reference.startsWith("FAC"), `Livraison → facture ${invoice.reference}`);

  // 5. Anti-doublon : reconvertir la livraison échoue
  await throws(() => convertSalesDocument(ctxCom, delivery.id), "Double conversion bloquée (facture déjà créée)");

  // 6. Validation facture : stock OUT + écriture VE
  const stockBefore = Number((await prisma.stockLevel.findUniqueOrThrow({ where: { agencyId_itemId: { agencyId: AGA.id, itemId: itemA.id } } })).quantity);
  await validateSalesDocument(ctxResp, invoice.id);
  const stockAfter = Number((await prisma.stockLevel.findUniqueOrThrow({ where: { agencyId_itemId: { agencyId: AGA.id, itemId: itemA.id } } })).quantity);
  ok(stockBefore - stockAfter === 2, `Stock AGA ${itemA.sku} : ${stockBefore} → ${stockAfter} (−2)`);
  const jeInvoice = await prisma.journalEntry.findFirst({ where: { sourceType: "invoice", sourceId: invoice.id } });
  ok(!!jeInvoice, `Écriture VE générée pour ${invoice.reference}`);
  if (jeInvoice) {
    const lines = await prisma.journalEntryLine.findMany({ where: { entryId: jeInvoice.id } });
    const debit = lines.reduce((s, l) => s + Number(l.debit), 0);
    const credit = lines.reduce((s, l) => s + Number(l.credit), 0);
    ok(Math.abs(debit - credit) < 0.01, `Écriture équilibrée (${debit} = ${credit})`);
  }
  // Re-validation bloquée
  await throws(() => validateSalesDocument(ctxResp, invoice.id), "Double validation de facture bloquée");

  // 7. Caisse : le caissier ouvre sa session puis encaisse
  const registerA = registers.find((r) => r.agencyId === AGA.id)!;
  const ctxCaisse = ctx(caissier, AGA);
  const session = await openCashSession(ctxCaisse, { registerId: registerA.id, openingAmount: 50000 });
  ok(session.status === SessionStatus.OPEN, `Session caisse ouverte (${registerA.name}, fond 50 000)`);
  // Espèces → le paiement client se rattache à la session
  await registerCustomerPayment(ctxCaisse, {
    customerId: customer.id, documentId: invoice.id, method: "cash",
    amount: 6000, reference: "ESP-TEST-1",
  });
  const move = await prisma.cashMovement.findFirst({ where: { sessionId: session.id, direction: "IN" } });
  ok(!!move && Number(move.amount) === 6000, "Encaissement espèces rattaché à la session de caisse");

  // 8. Paiement partiel → statut PARTIALLY_PAID
  const invMid = await prisma.salesDocument.findUniqueOrThrow({ where: { id: invoice.id } });
  ok(invMid.status === DocStatus.PARTIALLY_PAID && Number(invMid.paidAmount) === 6000, `Facture ${invoice.reference} : PARTIALLY_PAID (${invMid.paidAmount} encaissés)`);

  // 9. Solde théorique caisse = 50 000 + 6 000
  const movs = await prisma.cashMovement.findMany({ where: { sessionId: session.id } });
  const theo = 50000 + movs.filter((m) => m.direction === "IN").reduce((s, m) => s + Number(m.amount), 0)
    - movs.filter((m) => m.direction === "OUT").reduce((s, m) => s + Number(m.amount), 0);
  ok(theo === 56000, `Solde théorique caisse = ${theo} FCFA`);

  // 10. Clôture avec écart
  await closeCashSession(ctxCaisse, { sessionId: session.id, countedAmount: 55500, note: "Écart test" });
  const closed = await prisma.cashSession.findUniqueOrThrow({ where: { id: session.id } });
  ok(closed.status === SessionStatus.CLOSED && Number(closed.variance) === -500, `Clôture : écart ${closed.variance} FCFA signalé`);
  const ecartNotif = await prisma.notification.findFirst({ where: { companyId: COMPANY, type: "alert", title: { contains: "Écart de caisse" } } });
  ok(!!ecartNotif, "Notification d'écart de caisse émise");

  // 11. Comptable : écritures visibles et équilibrées + droit accounting
  const entries = await prisma.journalEntry.findMany({ where: { companyId: COMPANY, sourceId: { in: [invoice.id] } }, include: { lines: true } });
  ok(entries.length >= 1, "Comptable : écritures de la facture accessibles");
  const payJe = await prisma.journalEntry.findFirst({ where: { sourceType: "payment", sourceId: { not: undefined } }, include: { lines: true } });
  ok(!!payJe, "Écriture d'encaissement (571/411) générée");
  const comptaPerms = await prisma.rolePermission.count({ where: { roleId: compta.roleId, module: "accounting" } });
  ok(comptaPerms >= 8, `Comptable : ${comptaPerms} permissions accounting en base`);

  // 12. DG : vision consolidée
  const allDocs = await listSalesDocuments(COMPANY, {});
  ok(allDocs.some((d) => d.reference === invoice.reference), "DG : facture visible dans la vue consolidée");
  const dgAgencyIds = [AGA.id, AGB.id, DEP.id];
  const dgDocs = await listSalesDocuments(COMPANY, { agencyIds: dgAgencyIds });
  ok(dgDocs.length === allDocs.length, "DG : toutes agences couvertes par son périmètre");
  ok(dg.role.scope === "COMPANY", "DG : profil à périmètre société (vision consolidée)");

  // 13. Admin : audit + notifications + administration complète
  const auditCount = await prisma.auditLog.count({ where: { companyId: COMPANY } });
  ok(auditCount > 10, `Admin : journal d'audit alimenté (${auditCount} traces)`);
  const notifCount = await prisma.notification.count({ where: { companyId: COMPANY } });
  ok(notifCount > 5, `Notifications centralisées émises (${notifCount})`);
  const adminPerms = await prisma.rolePermission.count({ where: { roleId: admin.roleId, module: "administration", action: "view" } });
  ok(adminPerms === 1, "Admin : permission administration:view présente");

  // 14. Isolation : le commercial de AGA ne peut pas toucher un doc d'AGB
  const otherDoc = await prisma.salesDocument.findFirst({ where: { companyId: COMPANY, agencyId: AGB.id } });
  if (otherDoc) {
    await throws(() => validateSalesDocument(ctxCom, otherDoc.id), "Commercial AGA bloqué sur document AGB");
  } else {
    console.log("  (aucun document AGB — test d'isolation sauté)");
  }

  console.log(`\n═══ SCÉNARIO 2 — ACHAT FOURNISSEUR (acheteur → réception → facture → paiement) ═══`);

  const ctxAchat = ctx(acheteur, DEP, [DEP.id]);
  const stockDepBefore = Number((await prisma.stockLevel.findUnique({ where: { agencyId_itemId: { agencyId: DEP.id, itemId: itemB.id } } }))?.quantity ?? 0);

  const po = await createPurchaseOrder(ctxAchat, {
    supplierId: supplier.id,
    lines: [{ itemId: itemB.id, quantity: 10, unitPrice: Number(itemB.purchasePrice) }],
  });
  ok(po.status === PurchaseStatus.DRAFT && !!po.reference, `Commande fournisseur ${po.reference} créée`);
  await orderPurchaseOrder(ctxAchat, po.id);
  ok((await prisma.purchaseOrder.findUniqueOrThrow({ where: { id: po.id } })).status === PurchaseStatus.ORDERED, "Commande envoyée au fournisseur (ORDERED)");

  // Réception partielle : 6 puis 4
  await receivePurchaseOrder(ctxAchat, po.id, [{ lineId: (await prisma.purchaseOrderLine.findFirstOrThrow({ where: { orderId: po.id } })).id, quantity: 6 }]);
  const poMid = await prisma.purchaseOrder.findUniqueOrThrow({ where: { id: po.id }, include: { lines: true } });
  ok(poMid.status === PurchaseStatus.PARTIALLY_RECEIVED, "Réception partielle (6/10) — statut PARTIALLY_RECEIVED");
  const stockMid = Number((await prisma.stockLevel.findUniqueOrThrow({ where: { agencyId_itemId: { agencyId: DEP.id, itemId: itemB.id } } })).quantity);
  ok(stockMid - stockDepBefore === 6, `Stock DEP +6 après réception partielle (${stockDepBefore} → ${stockMid})`);

  // Sur-réception bloquée
  const lineId = poMid.lines[0].id;
  await throws(() => receivePurchaseOrder(ctxAchat, po.id, [{ lineId, quantity: 10 }]), "Sur-réception bloquée (4 restantes max)");

  await receivePurchaseOrder(ctxAchat, po.id, [{ lineId, quantity: 4 }]);
  const poDone = await prisma.purchaseOrder.findUniqueOrThrow({ where: { id: po.id } });
  ok(poDone.status === PurchaseStatus.RECEIVED, "Réception complète — statut RECEIVED");
  const stockDone = Number((await prisma.stockLevel.findUniqueOrThrow({ where: { agencyId_itemId: { agencyId: DEP.id, itemId: itemB.id } } })).quantity);
  ok(stockDone - stockDepBefore === 10, `Stock DEP +10 total (${stockDepBefore} → ${stockDone})`);

  // Facture fournisseur + écriture 601/445/401
  const finv = await createSupplierInvoice(ctxAchat, { supplierId: supplier.id, orderId: po.id });
  const acJe = await prisma.journalEntry.findFirst({ where: { sourceType: "supplier_invoice", sourceId: finv.id }, include: { lines: { include: { account: true } } } });
  ok(!!acJe, `Facture fournisseur ${finv.reference} + écriture AC générée`);
  if (acJe) {
    const accs = acJe.lines.map((l) => l.account.code).sort();
    ok(accs.includes("601") && accs.includes("401"), `Écriture AC : comptes ${accs.join(", ")}`);
  }
  // Anti-doublon facturation
  await throws(() => createSupplierInvoice(ctxAchat, { supplierId: supplier.id, orderId: po.id }), "Double facturation fournisseur bloquée");

  // Paiement partiel fournisseur
  await paySupplierInvoice(ctxAchat, { invoiceId: finv.id, method: "bank", amount: Number(finv.total) / 2 });
  const finvMid = await prisma.supplierInvoice.findUniqueOrThrow({ where: { id: finv.id } });
  ok(finvMid.status === "PARTIAL", "Paiement fournisseur partiel — statut PARTIAL");
  const payJe2 = await prisma.journalEntry.findFirst({ where: { sourceType: "supplier_payment" }, include: { lines: true }, orderBy: { createdAt: "desc" } });
  ok(!!payJe2, "Écriture paiement fournisseur (401/521) générée");

  console.log(`\n═══ SCÉNARIO 3 — TRANSFERT INTER-AGENCES DEP → AGA (partiel puis complet) ═══`);

  const ctxStock = ctx(stock, DEP, [DEP.id]);
  const ctxRespA = ctx(respA, AGA, [AGA.id]);
  const stockAgaBefore = Number((await prisma.stockLevel.findUnique({ where: { agencyId_itemId: { agencyId: AGA.id, itemId: itemA.id } } }))?.quantity ?? 0);
  let stockDepBefore2 = Number((await prisma.stockLevel.findUniqueOrThrow({ where: { agencyId_itemId: { agencyId: DEP.id, itemId: itemA.id } } })).quantity);
  // Remise à niveau : les exécutions précédentes peuvent avoir consommé le stock DEP.
  if (stockDepBefore2 < 20) {
    await prisma.stockLevel.update({
      where: { agencyId_itemId: { agencyId: DEP.id, itemId: itemA.id } },
      data: { quantity: { increment: 20 - stockDepBefore2 } },
    });
    stockDepBefore2 = 20;
  }

  const tr = await createTransfer(ctxStock, {
    targetId: AGA.id,
    note: "Renfort rayon A",
    lines: [{ itemId: itemA.id, quantity: 10 }],
  });
  ok(tr.status === TransferStatus.REQUESTED && tr.reference.startsWith("TRF"), `Transfert ${tr.reference} demandé DEP → AGA`);

  // Le gestionnaire de stock de DEP ne voit pas la validation métier côté AGA
  // mais peut valider (stock:validate) ; le resp AGA réceptionne.
  await validateTransfer(ctxStock, tr.id);
  await shipTransfer(ctxStock, tr.id);
  ok((await prisma.stockTransfer.findUniqueOrThrow({ where: { id: tr.id } })).status === TransferStatus.SHIPPED, "Transfert expédié — stock sorti de DEP");
  const depAfterShip = Number((await prisma.stockLevel.findUniqueOrThrow({ where: { agencyId_itemId: { agencyId: DEP.id, itemId: itemA.id } } })).quantity);
  ok(stockDepBefore2 - depAfterShip === 10, `Stock DEP −10 à l'expédition (${stockDepBefore2} → ${depAfterShip})`);

  // Réception partielle : 7 sur 10
  const trLine = await prisma.stockTransferLine.findFirstOrThrow({ where: { transferId: tr.id } });
  await receiveTransfer(ctxRespA, tr.id, [{ lineId: trLine.id, quantity: 7 }]);
  const trMid = await prisma.stockTransfer.findUniqueOrThrow({ where: { id: tr.id }, include: { lines: true } });
  ok(trMid.status === TransferStatus.SHIPPED && Number(trMid.lines[0].received) === 7, "Réception partielle 7/10 — reste EN TRANSIT");
  const ecartNotif2 = await prisma.notification.findFirst({ where: { companyId: COMPANY, type: "alert", title: { contains: tr.reference } } });
  ok(!!ecartNotif2, "Alerte d'écart/réception partielle notifiée");

  // Solde du reliquat puis annulation impossible après expédition
  await throws(() => cancelTransfer(ctxRespA, tr.id), "Annulation d'un transfert expédié bloquée");

  // Réception du reliquat → COMPLET
  await receiveTransfer(ctxRespA, tr.id, [{ lineId: trLine.id, quantity: 3 }]);
  const trDone = await prisma.stockTransfer.findUniqueOrThrow({ where: { id: tr.id } });
  ok(trDone.status === TransferStatus.RECEIVED, "Réception complète — statut RECEIVED");
  const agaAfter = Number((await prisma.stockLevel.findUniqueOrThrow({ where: { agencyId_itemId: { agencyId: AGA.id, itemId: itemA.id } } })).quantity);
  ok(agaAfter - stockAgaBefore === 10, `Stock AGA +10 (${stockAgaBefore} → ${agaAfter})`);

  console.log(`\n═══ SCÉNARIO 4 — CONTROLES TRANSVERSes ═══`);

  // Tentative de réception par la mauvaise agence (AGB)
  const ctxRespB = ctx(respB, AGB, [AGB.id]);
  const tr2 = await createTransfer(ctxStock, { targetId: AGB.id, lines: [{ itemId: itemB.id, quantity: 2 }] });
  await validateTransfer(ctxStock, tr2.id);
  await shipTransfer(ctxStock, tr2.id);
  await throws(() => receiveTransfer(ctxRespA, tr2.id), "Réception par une agence non destinataire bloquée");
  await receiveTransfer(ctxRespB, tr2.id);
  ok((await prisma.stockTransfer.findUniqueOrThrow({ where: { id: tr2.id } })).status === TransferStatus.RECEIVED, "Transfert DEP → AGB réceptionné par AGB");

  // Annulation d'une demande non expédiée
  const tr3 = await createTransfer(ctxStock, { targetId: AGA.id, lines: [{ itemId: itemB.id, quantity: 1 }] });
  await cancelTransfer(ctxStock, tr3.id);
  ok((await prisma.stockTransfer.findUniqueOrThrow({ where: { id: tr3.id } })).status === TransferStatus.CANCELLED, "Demande de transfert annulée avant expédition");

  // Admin : traçabilité
  const auditTransfer = await prisma.auditLog.count({ where: { entity: "stock_transfer" } });
  ok(auditTransfer >= 6, `Audit transferts : ${auditTransfer} traces`);

  console.log(`\n═══ SCÉNARIO 5 — VENTES : avoirs / client crédit (contrôles) ═══`);

  // Client au-delà du plafond → validation refusée
  const richCustomer = await prisma.customer.upsert({
    where: { companyId_code: { companyId: COMPANY, code: "CL-TEST" } },
    update: { creditLimit: 1 },
    create: { companyId: COMPANY, code: "CL-TEST", name: "Client test limite", creditLimit: 1 },
  });
  const bigInvoice = await createSalesDocument(ctxCom, {
    type: DocType.INVOICE, customerId: richCustomer.id,
    lines: [{ itemId: itemA.id, description: itemA.name, quantity: 1, unitPrice: 100000 }],
  });
  await throws(() => validateSalesDocument(ctxResp, bigInvoice.id), "Plafond de crédit client bloqué");

  console.log(`\n═══ SCÉNARIO 6 — BANQUE : comptes, opérations, relevé, rapprochement ═══`);

  const ctxCompta = ctx(compta, AGA, agencies.map((a) => a.id));
  const ctxStockScope = ctx(stock, DEP, [DEP.id]); // périmètre restreint : ne doit pas toucher le compte AGA

  // Comptable crée deux comptes bancaires (AGA + DEP) avec apports initiaux
  const bankA = await createBankAccount(ctxCompta, {
    name: "Compte principal AGA — CI", bankName: "SG CI", accountNumber: "CI00TEST001",
    agencyId: AGA.id, openingBalance: 1_000_000,
  });
  const bankD = await createBankAccount(ctxCompta, {
    name: "Compte dépôt DEP — CI", bankName: "BOA", agencyId: DEP.id, openingBalance: 500_000,
  });
  ok(bankA.balance.toString() === "1000000" && bankD.balance.toString() === "500000", "Comptes bancaires créés avec soldes d'ouverture");

  // Apport initial comptabilisé (521/101)
  const apportEntry = await prisma.journalEntry.findFirst({
    where: { companyId: COMPANY, journal: { code: "BQ" }, sourceId: bankA.id },
    include: { lines: { include: { account: true } } },
  });
  ok(!!apportEntry && apportEntry.lines.length === 2, "Apport initial : écriture BQ 521/101 générée");

  // Apport + retrait + frais sur le compte AGA
  await bankOperation(ctxCompta, { type: "receipt", counterpart: "462", accountId: bankA.id, amount: 500_000, label: "Apport d'associé" });
  await bankOperation(ctxCompta, { type: "expense", counterpart: "638", accountId: bankA.id, amount: 200_000, label: "Frais de mission" });
  await bankOperation(ctxCompta, { type: "fee", accountId: bankA.id, amount: 5_000, label: "Commission" });
  const afterOps = await prisma.bankAccount.findUniqueOrThrow({ where: { id: bankA.id } });
  ok(Number(afterOps.balance) === 1_295_000, `Solde AGA après apport/retrait/frais : ${Number(afterOps.balance)} FCFA`);

  // Virement interne AGA → DEP
  await bankOperation(ctxCompta, { type: "transfer", accountId: bankA.id, targetAccountId: bankD.id, amount: 300_000, label: "Alimentation dépôt" });
  const [balA, balD] = await Promise.all([
    prisma.bankAccount.findUniqueOrThrow({ where: { id: bankA.id } }),
    prisma.bankAccount.findUniqueOrThrow({ where: { id: bankD.id } }),
  ]);
  ok(Number(balA.balance) === 995_000 && Number(balD.balance) === 800_000, `Virement AGA→DEP : ${Number(balA.balance)} / ${Number(balD.balance)} FCFA`);

  // Écritures BQ générées pour chaque opération (pas de doublon)
  const bqEntries = await prisma.journalEntry.count({
    where: { companyId: COMPANY, journal: { code: "BQ" }, sourceType: "manual" },
  });
  ok(bqEntries >= 5, `Écritures journal BQ : ${bqEntries} (apports×2 + entrée + retrait + frais + virement)`);

  // Transactions créées et pointage
  const txs = await prisma.bankTransaction.findMany({ where: { accountId: { in: [bankA.id, bankD.id] } } });
  ok(txs.length === 5, `Transactions bancaires enregistrées : ${txs.length} (attendu 5)`);
  await setTransactionReconciled(ctxCompta, txs[0].id, true);
  ok((await prisma.bankTransaction.findUniqueOrThrow({ where: { id: txs[0].id } })).reconciled === true, "Transaction pointée (rapprochement)");

  // Relevé : saisie du solde + écart calculé
  const gap = await setStatementBalance(ctxCompta, bankA.id, 995_000);
  ok(gap === 0, "Relevé saisi : écart nul quand le relevé = écritures");
  const gap2 = await setStatementBalance(ctxCompta, bankA.id, 990_000);
  ok(gap2 === -5_000, `Écart relevé détecté : ${gap2} FCFA`);

  // Contrôles : retrait > solde, compte hors périmètre
  await throws(() => bankOperation(ctxCompta, { type: "expense", counterpart: "638", accountId: bankA.id, amount: 9_999_999 }), "Paiement supérieur au solde bloqué");
  await throws(() => bankOperation(ctxStockScope, { type: "receipt", counterpart: "462", accountId: bankA.id, amount: 1 }), "Compte hors périmètre agence bloqué");

  const overview = await listBankOverview(ctxCompta);
  ok(overview.length >= 2 && overview.every((a) => a.transactions.length > 0), `Vue d'ensemble bancaire : ${overview.length} compte(s) avec opérations`);

  console.log(`\n═══ SCÉNARIO 7 — POS : ticket → facture payée → stock ═══`);
  const catalog = await posCatalog(COMPANY, AGA.id);
  ok(catalog.length > 0, `Catalogue POS : ${catalog.length} article(s) en stock à AGA`);
  const posItem = catalog.find((i) => i.stock >= 2) ?? catalog[0];
  const posStockBefore = await prisma.stockLevel.findUnique({
    where: { agencyId_itemId: { agencyId: AGA.id, itemId: posItem.id } },
  });
  const posQtyBefore = Number(posStockBefore?.quantity ?? 0);

  const ticket = await posCheckout(ctx(compta, AGA), {
    lines: [{ itemId: posItem.id, description: posItem.name, quantity: 1, unitPrice: posItem.price }],
    method: "cash",
    receivedAmount: Math.ceil(posItem.price * 1.18 / 1000) * 1000, // espèces rondes
  });
  ok(ticket.status === "PAID" && ticket.reference.startsWith("FAC"), `Ticket ${ticket.reference} encaissé — ${ticket.total} FCFA`);
  ok(ticket.change > 0, `Rendu monnaie calculé : ${ticket.change} FCFA`);

  const posDoc = await prisma.salesDocument.findFirstOrThrow({
    where: { companyId: COMPANY, reference: ticket.reference },
    include: { payments: true },
  });
  ok(posDoc.status === DocStatus.PAID, `Document POS soldé : ${posDoc.status}`);
  ok(posDoc.payments.length === 1, "Paiement POS enregistré (1 seule fois)");

  const posStockAfter = await prisma.stockLevel.findUnique({
    where: { agencyId_itemId: { agencyId: AGA.id, itemId: posItem.id } },
  });
  ok(Number(posStockAfter?.quantity ?? 0) === posQtyBefore - 1, `Stock AGA ${posItem.sku} : ${posQtyBefore} → ${Number(posStockAfter?.quantity)}`);

  const posEntries = await prisma.journalEntry.count({
    where: { companyId: COMPANY, sourceId: { in: [posDoc.id, posDoc.payments[0].id] } },
  });
  ok(posEntries >= 2, `Écritures comptables POS : ${posEntries} (VE + encaissement)`);

  console.log(`\n══════════════════════════════════════════`);
  console.log(`RÉSULTAT : ${passed} OK · ${failed} ÉCHEC`);
  console.log(`══════════════════════════════════════════\n`);

  await prisma.$disconnect();
  process.exit(failed ? 1 : 0);
}

main().catch(async (e) => { console.error(e); await prisma.$disconnect(); process.exit(1); });
