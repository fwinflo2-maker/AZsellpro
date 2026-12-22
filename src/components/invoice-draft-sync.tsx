"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { saveInvoiceDraftAction } from "@/app/(app)/ventes/actions";
import { loadInvoiceDrafts, removeInvoiceDraft } from "@/lib/invoice-draft-store";

/**
 * Au retour de la connexion, les factures interrompues sont enregistrées en
 * brouillon dans Documents de vente. Tant que la saisie est ouverte, rien n'est
 * envoyé : elle se termine sur place.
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
        for (const d of loadInvoiceDrafts(userId).filter((x) => x.interrupted)) {
          const res = await saveInvoiceDraftAction({ ...d.payload, retryAgeMs: d.submittedAt ? Date.now() - d.submittedAt : undefined });
          // Saisie incomplète : elle reste sur le poste et se reprend dans « Nouvelle facture ».
          if (!res.ok) continue;
          removeInvoiceDraft(userId, d.id);
          setSaved((s) => [...s, res.reference ?? ""]);
          router.refresh();
        }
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
    <p className="platform-banner info no-print" role="status">
      Facture interrompue retrouvée ({saved.join(", ")}) : voir <Link href="/ventes?tab=INVOICE">Documents de vente</Link>.{" "}
      <button type="button" className="btn btn-secondary btn-sm" onClick={() => setSaved([])}>Fermer</button>
    </p>
  );
}
