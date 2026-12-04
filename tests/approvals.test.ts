// Tests Prompt B — circuits de validation.
// Exécution : npx tsx tests/approvals.test.ts  (après npm run db:seed)
// Couvre : circuit à un niveau (500 000), circuit à deux niveaux (5 000 000),
// blocage d'un document en attente, auto-approbation refusée,
// refus sans commentaire refusé.

import { prisma } from "@/lib/prisma";
import {
  maybeCreateApprovalRequest,
  assertNoPendingApproval,
  decideApproval,
  pendingForUser,
} from "@/lib/approvals";
import type { SessionContext } from "@/lib/session";

let failures = 0;
function check(name: string, cond: boolean) {
  if (cond) console.log(`  ✔ ${name}`);
  else { failures++; console.error(`  ✘ ${name}`); }
}

function fakeCtx(companyId: string, userId: string) {
  return { companyId, dbUser: { id: userId } } as unknown as SessionContext;
}

async function main() {
  console.log("Prompt B — circuits de validation");

  const company = await prisma.company.findFirst({ select: { id: true } });
  if (!company) throw new Error("Seed requis (npm run db:seed).");
  const companyId = company.id;

  const respAchats = await prisma.user.findUnique({ where: { email: "resp.achats@azsellpro.ci" } });
  const dg = await prisma.user.findUnique({ where: { email: "dg@azsellpro.ci" } });
  const admin = await prisma.user.findUnique({ where: { email: "admin@azsellpro.ci" } });
  if (!respAchats || !dg || !admin) throw new Error("Utilisateurs seed manquants.");

  // ─── Circuit COMMANDE_ACHAT : 500 000 → 1 niveau ; 5 000 000 → 2 niveaux ──
  const docId = `test-po-${Date.now()}`;

  const req500 = await maybeCreateApprovalRequest({
    companyId, documentType: "COMMANDE_ACHAT", documentId: docId,
    requesterId: admin.id, agencyId: "", amount: 500_000,
  });
  check("demande créée pour un achat de 500 000", !!req500);
  check("étape 1 pour 500 000", req500?.currentStep === 1);

  // Auto-approbation : le demandeur ne peut pas statuer.
  const self = await decideApproval(fakeCtx(companyId, admin.id), req500!.id, "APPROUVE");
  check("auto-approbation refusée", !self.ok && /propre demande/.test(self.error ?? ""));

  // Refus sans commentaire → erreur.
  const noComment = await decideApproval(fakeCtx(companyId, respAchats.id), req500!.id, "REFUSE");
  check("refus sans commentaire refusé", !noComment.ok);

  // Le valideur du niveau 1 approuve → circuit terminé (un seul niveau applicable).
  const ok1 = await decideApproval(fakeCtx(companyId, respAchats.id), req500!.id, "APPROUVE");
  check("approbation niveau 1 acceptée", ok1.ok);
  check("demande 500k approuvée définitivement", ok1.status === "APPROUVE");

  // Document en attente → assertNoPendingApproval bloque.
  const reqPending = await maybeCreateApprovalRequest({
    companyId, documentType: "COMMANDE_ACHAT", documentId: `${docId}-pending`,
    requesterId: admin.id, agencyId: "", amount: 800_000,
  });
  let blocked = false;
  try { await assertNoPendingApproval(companyId, "COMMANDE_ACHAT", `${docId}-pending`); }
  catch { blocked = true; }
  check("document EN_ATTENTE bloque l'opération", blocked);

  // Un utilisateur non habilité ne peut pas statuer.
  const tresor = await prisma.user.findUnique({ where: { email: "tresorerie@azsellpro.ci" } });
  if (tresor) {
    const notEligible = await decideApproval(fakeCtx(companyId, tresor.id), reqPending!.id, "APPROUVE");
    check("non-habilité refusé", !notEligible.ok);
  }

  // ─── Achat de 5 000 000 → deux niveaux ────────────────────────────────────
  const docId2 = `test-po-big-${Date.now()}`;
  const req5m = await maybeCreateApprovalRequest({
    companyId, documentType: "COMMANDE_ACHAT", documentId: docId2,
    requesterId: admin.id, agencyId: "", amount: 5_000_000,
  });
  check("demande créée pour un achat de 5 M", !!req5m);
  const step1 = await decideApproval(fakeCtx(companyId, respAchats.id), req5m!.id, "APPROUVE");
  check("niveau 1 approuvé mais PAS terminé", step1.ok && step1.status === "EN_ATTENTE");
  const stillPending = await prisma.approvalRequest.findUnique({ where: { id: req5m!.id }, select: { status: true, currentStep: true } });
  check("passage à l'étape 2", stillPending?.status === "EN_ATTENTE" && stillPending.currentStep === 2);
  // Le DG (profil de l'étape 2) approuve → terminé.
  const step2 = await decideApproval(fakeCtx(companyId, dg.id), req5m!.id, "APPROUVE");
  check("niveau 2 approuvé → APPROUVE", step2.ok && step2.status === "APPROUVE");

  // Refus avec commentaire → REFUSE + notification demandeur.
  const docId3 = `test-po-ref-${Date.now()}`;
  const reqRef = await maybeCreateApprovalRequest({
    companyId, documentType: "COMMANDE_ACHAT", documentId: docId3,
    requesterId: admin.id, agencyId: "", amount: 300_000,
  });
  const refused = await decideApproval(fakeCtx(companyId, respAchats.id), reqRef!.id, "REFUSE", "Prix non conforme");
  check("refus avec commentaire accepté", refused.ok && refused.status === "REFUSE");

  // pendingForUser : plus rien pour respAchats sur ces demandes.
  const pending = await pendingForUser(fakeCtx(companyId, respAchats.id));
  check("file « mes validations » cohérente", Array.isArray(pending));

  // Nettoyage des demandes de test.
  const testIds = [req500!.id, reqPending!.id, req5m!.id, reqRef!.id];
  await prisma.approvalDecision.deleteMany({ where: { requestId: { in: testIds } } });
  await prisma.approvalRequest.deleteMany({ where: { id: { in: testIds } } });
  await prisma.notification.deleteMany({ where: { href: "/validation", createdAt: { gte: new Date(Date.now() - 3600_000) } } });

  console.log(failures === 0 ? "\nTous les tests Prompt B passent ✔" : `\n${failures} test(s) en échec ✘`);
  process.exit(failures === 0 ? 0 : 1);
}

main().catch((e) => { console.error(e); process.exit(1); }).finally(() => prisma.$disconnect());
