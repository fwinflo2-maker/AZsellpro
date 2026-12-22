"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { saveInvoiceDraftAction } from "@/app/(app)/ventes/actions";
import { getOfflineCatalogAction, getWipAction, removeWipAction, saveWipAction } from "@/app/(app)/ventes/wip-actions";
import { DRAFTS_EVENT, mergeServerDrafts, loadInvoiceDrafts, removeInvoiceDraft } from "@/lib/invoice-draft-store";
import { OFFLINE_CATALOG_KEY, type OfflineCatalog } from "@/lib/offline-catalog";

const CATALOG_AGE_MS = 15 * 60_000;

/** Prépare le poste à travailler sans connexion (page de secours + catalogue). */
async function prepareOffline(userId: string) {
  if ("serviceWorker" in navigator) await navigator.serviceWorker.register("/sw.js");
  const stored = JSON.parse(window.localStorage.getItem(OFFLINE_CATALOG_KEY) ?? "null") as OfflineCatalog | null;
  if (stored?.userId === userId && Date.now() - stored.at < CATALOG_AGE_MS) return;
  const catalog = await getOfflineCatalogAction();
  if (catalog) window.localStorage.setItem(OFFLINE_CATALOG_KEY, JSON.stringify(catalog));
}

/**
 * Au retour de la connexion, les factures interrompues sont enregistrées en
 * brouillon dans Documents de vente ; les saisies incomplètes y sont listées.
 * Tant que la saisie est ouverte, rien n'est converti : elle se termine sur place.
 */
export function InvoiceDraftSync({ userId }: { userId: string }) {
  const router = useRouter();
  const path = usePathname();
  const busy = useRef(false);
  const [saved, setSaved] = useState<string[]>([]);

  useEffect(() => {
    async function sync() {
      if (busy.current || !navigator.onLine || path === "/ventes/factures/nouvelle") return;
      busy.current = true;
      try {
        await prepareOffline(userId).catch(() => {});
        if (!loadInvoiceDrafts(userId).length) return;
        const server = await getWipAction();
        if (!server) return;
        mergeServerDrafts(userId, server);
        for (const d of loadInvoiceDrafts(userId).filter((x) => x.interrupted)) {
          const res = await saveInvoiceDraftAction({ ...d.payload, retryAgeMs: d.submittedAt ? Date.now() - d.submittedAt : undefined });
          if (!res.ok) {
            // Saisie incomplète : visible dans Documents de vente, à reprendre.
            await saveWipAction(d);
            continue;
          }
          removeInvoiceDraft(userId, d.id);
          await removeWipAction(d.id, true);
          setSaved((s) => [...s, res.reference ?? ""]);
          router.refresh();
        }
        window.dispatchEvent(new Event(DRAFTS_EVENT));
      } catch {
        // Toujours hors ligne : nouvel essai au prochain retour du réseau.
      } finally {
        busy.current = false;
      }
    }
    void sync();
    window.addEventListener("online", sync);
    return () => window.removeEventListener("online", sync);
  }, [userId, path, router]);

  if (!saved.length) return null;
  return (
    <p className="platform-banner no-print" role="status">
      Facture interrompue retrouvée ({saved.join(", ")}) : voir <Link href="/ventes?tab=INVOICE">Documents de vente</Link>.{" "}
      <button type="button" className="btn btn-secondary btn-sm" onClick={() => setSaved([])}>Fermer</button>
    </p>
  );
}
