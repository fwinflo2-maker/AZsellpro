"use client";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useEffect, useMemo, useRef, useState } from "react";
import { Loader2, Search } from "lucide-react";

/**
 * Bandeau supérieur du tableau de bord — accueil ERP (style GePhone) :
 * marque à gauche, onglets de recherche + champ de saisie au centre.
 * Les onglets correspondent aux domaines de recherche généralisés
 * (stock / clients / fournisseurs / documents).
 */

const TABS = [
  { key: "stock", label: "Stock" },
  { key: "clients", label: "Clients" },
  { key: "fournisseurs", label: "Fournisseurs" },
  { key: "documents", label: "Documents" },
] as const;

type TabKey = (typeof TABS)[number]["key"];

interface Hit {
  kind: string;
  title: string;
  subtitle: string;
  meta?: string;
  href: string;
}

const KIND_LABEL: Record<string, string> = {
  stock: "Article",
  client: "Client",
  fournisseur: "Fournisseur",
  document: "Document",
};

export function DashboardHeader({ brand, subtitle, logoUrl, menu = [] }: {
  brand: string;
  subtitle: string;
  logoUrl?: string | null;
  /** Raccourcis de modules affichés dans la barre de menu supérieure. */
  menu?: { href: string; label: string }[];
}) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const [tab, setTab] = useState<TabKey>("stock");
  const [query, setQuery] = useState("");
  const [result, setResult] = useState<{ hits: Hit[]; token: string }>({ hits: [], token: "" });
  const [open, setOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const boxRef = useRef<HTMLDivElement | null>(null);

  // La recherche globale doit rester dans le périmètre filtré de la page.
  const agence = searchParams.get("agence") ?? "";
  // Jeton identifiant la requête courante : évite d'afficher des résultats
  // obsolètes quand la saisie change plus vite que la réponse réseau.
  const token = `${tab}|${agence}|${query.trim()}`;

  useEffect(() => {
    const q = query.trim();
    if (q.length < 2) return;
    const ctrl = new AbortController();
    const timer = setTimeout(async () => {
      setLoading(true);
      try {
        const params = new URLSearchParams({ q, scope: tab });
        if (agence) params.set("agence", agence);
        const res = await fetch(`/api/dashboard/search?${params.toString()}`, { signal: ctrl.signal });
        if (!res.ok) return;
        const data = (await res.json()) as { hits: Hit[] };
        setResult({ hits: data.hits ?? [], token });
        setOpen(true);
      } catch {
        /* requête annulée */
      } finally {
        setLoading(false);
      }
    }, 220);
    return () => {
      ctrl.abort();
      clearTimeout(timer);
    };
  }, [query, tab, agence, token]);

  useEffect(() => {
    function onClick(e: MouseEvent) {
      if (boxRef.current && !boxRef.current.contains(e.target as Node)) setOpen(false);
    }
    document.addEventListener("mousedown", onClick);
    return () => document.removeEventListener("mousedown", onClick);
  }, []);

  const hits = result.token === token ? result.hits : [];
  const tooShort = query.trim().length < 2;

  function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!hits.length) return;
    router.push(hits[0].href);
    setOpen(false);
  }

  const style = useMemo(() => ({ ["--azp-accent" as string]: "var(--accent)" }), []);

  return (
    <>
      {/* Barre de menu supérieure — raccourcis vers les modules */}
      {menu.length > 0 && (
        <nav className="home-menu" aria-label="Raccourcis modules">
          {menu.map((m) => (
            <Link key={m.href + m.label} href={m.href} className="home-menu-link">{m.label}</Link>
          ))}
        </nav>
      )}

      <header className="home-head" style={style}>
        <Link href="/espace" className="home-brand">
          {logoUrl ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={logoUrl} alt={brand} className="home-brand-logo" />
          ) : (
            <span className="home-brand-mark" aria-hidden="true">A+</span>
          )}
          <span className="home-brand-copy">
            <b>{brand}</b>
            <small>{subtitle}</small>
          </span>
        </Link>

        <div className="home-search" ref={boxRef}>
        <div className="home-search-tabs" role="tablist" aria-label="Domaines de recherche">
          {TABS.map((t) => (
            <button
              key={t.key}
              type="button"
              role="tab"
              aria-selected={tab === t.key}
              className={`home-search-tab ${tab === t.key ? "is-active" : ""}`}
              onClick={() => setTab(t.key)}
            >
              {t.label}
            </button>
          ))}
        </div>
        <form className="home-search-field" onSubmit={submit} role="search">
          <Search size={15} aria-hidden="true" />
          <input
            type="search"
            value={query}
            onChange={(e) => { setQuery(e.target.value); setOpen(true); }}
            placeholder="Rechercher un article, un client, un fournisseur, une pièce…"
            aria-label="Recherche globale"
          />
          {loading && <Loader2 size={14} className="home-search-spin" aria-hidden="true" />}
        </form>

        {open && !tooShort && (
          <div className="home-search-results" role="listbox">
            {hits.length === 0 && !loading && (
              <p className="home-search-empty">Aucun résultat pour « {query.trim()} ».</p>
            )}
            {hits.map((h, i) => (
              <Link
                key={`${h.kind}-${h.title}-${i}`}
                href={h.href}
                className="home-search-hit"
                onClick={() => setOpen(false)}
                role="option"
                aria-selected={false}
              >
                <span className={`home-search-kind kind-${h.kind}`}>{KIND_LABEL[h.kind] ?? h.kind}</span>
                <span className="home-search-hit-copy">
                  <b>{h.title}</b>
                  <small>{h.subtitle}</small>
                </span>
                {h.meta && <span className="home-search-meta">{h.meta}</span>}
              </Link>
            ))}
          </div>
        )}
        </div>
      </header>
    </>
  );
}
