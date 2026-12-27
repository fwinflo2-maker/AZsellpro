"use client";

// Retour à l'écran d'où l'on vient. Invisible dans un aperçu intégré (cadre).

import { useSyncExternalStore } from "react";
import { useRouter } from "next/navigation";
import { ArrowLeft } from "lucide-react";

const noSubscribe = () => () => {};

export function BackButton({ fallback = "/espace" }: { fallback?: string }) {
  const router = useRouter();
  const embedded = useSyncExternalStore(noSubscribe, () => window.self !== window.top, () => true);
  if (embedded) return null;
  return (
    <button type="button" className="btn btn-secondary btn-sm no-print" onClick={() => (window.history.length > 1 ? router.back() : router.push(fallback))}>
      <ArrowLeft size={14} /> Retour
    </button>
  );
}
