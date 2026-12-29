"use client";

// Écran d'erreur convivial pour les fenêtres de l'ERP (remplace « This page couldn't load »).
import Link from "next/link";
import { useEffect } from "react";
import { AlertTriangle, Home, RotateCcw } from "lucide-react";

export default function AppError({ error, retry }: { error: unknown; retry: () => void }) {
  useEffect(() => { console.error(error); }, [error]);
  const digest = (error as { digest?: string } | null)?.digest;
  if (digest === "AZP_LECTURE_SEULE") {
    return (
      <div className="app-error card">
        <span className="app-error-icon"><AlertTriangle size={26} /></span>
        <h2>Mode diagnostic : lecture seule</h2>
        <p>Aucune donnée n&apos;a été modifiée. Pour modifier, quittez le mode God puis rouvrez-le en activant la modification.</p>
        <div className="app-error-actions">
          <button className="btn btn-primary" onClick={() => retry()}><RotateCcw size={14} /> Revenir à la fenêtre</button>
          <Link className="btn btn-secondary" href="/espace"><Home size={14} /> Retour à l&apos;accueil</Link>
        </div>
      </div>
    );
  }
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
