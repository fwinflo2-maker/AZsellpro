"use client";

import Link from "next/link";
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { ArrowDown, ArrowUp, Eye, EyeOff, LayoutGrid, RotateCcw, Save, X } from "lucide-react";
import type { ClassicLink } from "@/lib/classic-home";
import { ClassicGlyph } from "@/components/classic/icons";
import { Spinner } from "@/components/spinner";
import { saveHomeLayoutAction } from "./actions";

interface Column { key: "ops" | "fin"; title: string; tiles: ClassicLink[] }

/**
 * Grille de tuiles de l'accueil. Les tuiles reçues sont DÉJÀ filtrées par les
 * droits du profil ; la personnalisation ne fait que les réordonner ou les
 * masquer pour cet utilisateur.
 */
export function HomeTiles({ columns, hidden: initialHidden, customized }: { columns: Column[]; hidden: string[]; customized: boolean }) {
  const router = useRouter();
  const [editing, setEditing] = useState(false);
  const [cols, setCols] = useState(columns);
  const [hidden, setHidden] = useState(new Set(initialHidden));
  const [drag, setDrag] = useState<{ col: number; idx: number } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  function move(col: number, from: number, to: number) {
    setCols((prev) => prev.map((c, ci) => {
      if (ci !== col || to < 0 || to >= c.tiles.length) return c;
      const tiles = [...c.tiles];
      const [t] = tiles.splice(from, 1);
      tiles.splice(to, 0, t);
      return { ...c, tiles };
    }));
  }

  function toggle(id: string) {
    setHidden((h) => {
      const n = new Set(h);
      if (n.has(id)) n.delete(id); else n.add(id);
      return n;
    });
  }

  function save(reset = false) {
    setError(null);
    // Tant que les tuiles restent en ordre alphabétique, aucun ordre n'est figé :
    // masquer une tuile ne doit pas empêcher les nouvelles de se classer.
    const alphabetical = cols.every((c) => c.tiles.every((t, i) => i === 0 || c.tiles[i - 1].label.localeCompare(t.label, "fr") <= 0));
    const order = alphabetical ? [] : cols.flatMap((c) => c.tiles.map((t) => t.id));
    startTransition(async () => {
      const res = await saveHomeLayoutAction(reset ? null : { order, hidden: [...hidden] });
      if (!res.ok) { setError(res.error ?? "Enregistrement impossible."); return; }
      setEditing(false);
      router.refresh();
      if (reset) window.location.reload();
    });
  }

  function cancel() {
    setCols(columns);
    setHidden(new Set(initialHidden));
    setEditing(false);
  }

  const visibleCount = cols.reduce((s, c) => s + c.tiles.filter((t) => !hidden.has(t.id)).length, 0);

  return (
    <div className="cl-tiles-wrap">
      <div className="cl-tiles-tools">
        {!editing ? (
          <button type="button" className="cl-tool-btn" onClick={() => setEditing(true)} title="Réorganiser ou masquer les tuiles de votre accueil">
            <LayoutGrid size={14} /> Personnaliser l&apos;accueil
          </button>
        ) : (
          <>
            <span className="cl-tool-hint">Glissez les tuiles ou utilisez les flèches ; l&apos;œil masque une tuile. Seules vos fonctions autorisées sont proposées.</span>
            <button type="button" className="cl-tool-btn primary" onClick={() => save()} disabled={pending}>{pending ? <Spinner size={13} /> : <Save size={14} />} Enregistrer</button>
            {customized && <button type="button" className="cl-tool-btn" onClick={() => save(true)} disabled={pending}><RotateCcw size={14} /> Disposition d&apos;origine</button>}
            <button type="button" className="cl-tool-btn" onClick={cancel} disabled={pending}><X size={14} /> Annuler</button>
          </>
        )}
        {error && <span className="form-error">{error}</span>}
      </div>

      <div className={`cl-tiles ${editing ? "is-editing" : ""}`}>
        {cols.map((c, ci) => {
          const tiles = editing ? c.tiles : c.tiles.filter((t) => !hidden.has(t.id));
          if (tiles.length === 0 && !editing) return null;
          return (
            <section key={c.key} className="cl-tile-col" aria-label={c.title}>
              <h2>{c.title}</h2>
              {tiles.map((t, ti) => editing ? (
                <div
                  key={t.id}
                  className={`cl-tile is-edit ${hidden.has(t.id) ? "is-hidden" : ""} ${drag?.col === ci && drag.idx === ti ? "is-drag" : ""}`}
                  draggable
                  onDragStart={() => setDrag({ col: ci, idx: ti })}
                  onDragOver={(e) => { if (drag?.col === ci) e.preventDefault(); }}
                  onDrop={(e) => { e.preventDefault(); if (drag && drag.col === ci) move(ci, drag.idx, ti); setDrag(null); }}
                  onDragEnd={() => setDrag(null)}
                >
                  <ClassicGlyph icon={t.icon} size={26} />
                  <span>{t.label}</span>
                  <div className="cl-tile-ctrl">
                    <button type="button" onClick={() => move(ci, ti, ti - 1)} disabled={ti === 0} aria-label="Monter"><ArrowUp size={12} /></button>
                    <button type="button" onClick={() => move(ci, ti, ti + 1)} disabled={ti === tiles.length - 1} aria-label="Descendre"><ArrowDown size={12} /></button>
                    <button type="button" onClick={() => toggle(t.id)} aria-label={hidden.has(t.id) ? "Afficher" : "Masquer"}>{hidden.has(t.id) ? <EyeOff size={12} /> : <Eye size={12} />}</button>
                  </div>
                </div>
              ) : (
                <Link key={t.id} href={t.href} className="cl-tile">
                  <ClassicGlyph icon={t.icon} size={26} />
                  <span>{t.label}</span>
                </Link>
              ))}
            </section>
          );
        })}
        {visibleCount === 0 && !editing && (
          <p className="cl-empty">
            {cols.some((c) => c.tiles.length)
              ? "Toutes vos tuiles sont masquées : cliquez sur « Personnaliser l'accueil » pour les réafficher."
              : "Aucune fonction n'est encore attribuée à votre profil. Contactez l'administrateur de votre entreprise."}
          </p>
        )}
      </div>
    </div>
  );
}
