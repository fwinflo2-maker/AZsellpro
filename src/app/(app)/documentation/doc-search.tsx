"use client";

import { useState } from "react";
import { Search, X } from "lucide-react";

const norm = (s: string) => s.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");

/** Filtre instantané des chapitres de la documentation (sans rechargement). */
export function DocSearch() {
  const [q, setQ] = useState("");

  function apply(value: string) {
    setQ(value);
    const words = norm(value).split(/\s+/).filter(Boolean);
    let visible = 0;
    document.querySelectorAll<HTMLElement>("[data-doc-item]").forEach((el) => {
      const text = norm(el.dataset.docItem ?? "");
      const show = words.every((w) => text.includes(w));
      el.hidden = !show;
      if (show && el.tagName === "SECTION") visible += 1;
    });
    const empty = document.querySelector<HTMLElement>(".doc-empty");
    if (empty) empty.hidden = visible > 0;
  }

  return (
    <label className="doc-search">
      <Search size={18} />
      <input value={q} onChange={(e) => apply(e.target.value)} placeholder="Rechercher dans la documentation : facture, caisse, inventaire, TVA…" aria-label="Rechercher dans la documentation" />
      {q && <button type="button" onClick={() => apply("")} aria-label="Effacer"><X size={16} /></button>}
    </label>
  );
}
