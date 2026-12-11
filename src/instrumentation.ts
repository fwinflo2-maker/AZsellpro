// Exécuté une fois au démarrage de chaque instance serveur Next.js.
export async function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs" || !process.env.DATABASE_URL) return;
  // Non bloquant : le serveur répond pendant la mise à niveau du plan comptable.
  void (async () => {
    try {
      const { ensureChatTables, probeSchema } = await import("@/lib/schema-ensure");
      await ensureChatTables();
      const { ensureSalesRepTables } = await import("@/lib/sales-reps");
      await ensureSalesRepTables();
      const problems = await probeSchema();
      if (problems.length) for (const p of problems) console.error(`[SCHEMA] ${p}`);
      else console.log("[SCHEMA] Base conforme au code (tous les modèles lisibles).");
    } catch (e) {
      console.error("[SCHEMA] Vérification impossible :", e instanceof Error ? e.message : e);
    }
    try {
      // L'assistant n'utilise plus de modèle externe : purge de l'ancienne clé d'API.
      const { prisma } = await import("@/lib/prisma");
      const r = await prisma.platformSetting.deleteMany({ where: { key: "ai.groq_api_key" } });
      if (r.count) console.log("[ASSISTANT] Ancienne clé d'API supprimée (moteur local).");
    } catch (e) {
      console.error("[ASSISTANT] Nettoyage impossible :", e instanceof Error ? e.message : e);
    }
    try {
      const { runSuperAdminBootstrap } = await import("@/lib/superadmin-bootstrap");
      const msg = await runSuperAdminBootstrap();
      if (msg) console.log(`[SUPERADMIN] ${msg}`);
    } catch (e) {
      console.error("[SUPERADMIN] Initialisation impossible :", e instanceof Error ? e.message : e);
    }
    try {
      const { migrateJobProfiles, relaxAdminTwoFactor, grantAdminPurchasePrices } = await import("@/lib/job-profiles");
      const r = await migrateJobProfiles();
      const relaxed = await relaxAdminTwoFactor();
      const priced = await grantAdminPurchasePrices();
      if (priced) console.log(`[PRIX] Prix d'achat ouverts à ${priced} profil(s) administrateur`);
      if (relaxed) console.log(`[SECURITE] 2FA rendue facultative pour ${relaxed} profil(s) administrateur`);
      if (r.created > 0) console.log(`[PROFILS] ${r.created} profil(s) métier ajouté(s) à ${r.companies} entreprise(s)`);
    } catch (e) {
      console.error("[PROFILS] Ajout des profils métiers impossible :", e instanceof Error ? e.message : e);
    }
    try {
      const { promoteCurrentAdmins } = await import("@/lib/principal-admin");
      const n = await promoteCurrentAdmins();
      if (n) console.log(`[ADMIN] ${n} administrateur(s) actuel(s) devenu(s) administrateur principal`);
    } catch (e) {
      console.error("[ADMIN] Passage en administrateur principal impossible :", e instanceof Error ? e.message : e);
    }
    try {
      const { migrateSyscohadaPlans } = await import("@/lib/ohada-migration");
      const s = await migrateSyscohadaPlans();
      if (s.migrated > 0 || s.errors.length) {
        console.log(`[SYSCOHADA] Plan comptable mis à niveau : ${s.migrated}/${s.companies} société(s), ${s.created} compte(s) créé(s), ${s.relabeled} libellé(s) corrigé(s), ${s.warnings} avertissement(s), ${s.errors.length} erreur(s)`);
        for (const e of s.errors.slice(0, 20)) console.error(`[SYSCOHADA] ${e}`);
      }
    } catch (e) {
      console.error("[SYSCOHADA] Mise à niveau du plan comptable impossible :", e);
    }
    try {
      const { syncAllStockVariations } = await import("@/lib/stock-accounting");
      const n = await syncAllStockVariations();
      if (n) console.log(`[STOCK] ${n} écriture(s) de variation de stock passée(s)`);
    } catch (e) {
      console.error("[STOCK] Rattrapage impossible :", e instanceof Error ? e.message : e);
    }
  })();
}
