"use client";

// Écran d'erreur convivial pour les fenêtres de l'ERP (remplace « This page couldn't load »).
import Link from "next/link";
import { useEffect } from "react";
import { AlertTriangle, Home, RotateCcw } from "lucide-react";

export default function AppError({ error, retry }: { error: unknown; retry: () => void }) {
  useEffect(() => { console.error(error); }, [error]);
  const digest = (error as { digest?: string } | null)?.digest;
  return (
    <div className="app-error card">
      <span className="app-error-icon"><AlertTriangle size={26} /></span>
      <h2>Cette fenêtre n&apos;a pas pu s&apos;afficher</h2>
      <p>Un incident temporaire a empêché le chargement des données. Vos informations ne sont pas perdues.
        Réessayez ; si le problème persiste, signalez-le à votre administrateur{digest ? ` (référence ${digest})` : ""}.</p>
      <div className="app-error-actions">
        <button className="btn btn-primary" onClick={() => retry()}><RotateCcw size={14} /> Réessayer</button>
        <Link className="btn btn-secondary" href="/espace"><Home size={14} /> Retour à l&apos;accueil</Link>
      </div>
    </div>
  );
}
