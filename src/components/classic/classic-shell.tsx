"use client";

// Shell « classique » (bureau Windows) : barre de menus, bandeau bleu avec
// recherche Stock / Prix / Historique, raccourcis latéraux repliables, zone
// de travail et barre d'état. Menus et raccourcis arrivent DÉJÀ filtrés par
// le serveur (src/lib/classic-home.ts) — ce composant ne fait qu'afficher.

import Link from "next/link";
import { clearOfflineCatalog } from "@/lib/offline-catalog";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { Bell, Building2, ChevronLeft, ChevronRight, ClipboardCheck, LogOut, Menu, MessagesSquare, Search } from "lucide-react";
import { AssistantRobot } from "@/components/assistant-robot";
import { BackButton } from "@/components/back-button";
import { OfflineIndicator } from "@/components/offline-indicator";
import type { ClassicLink, ClassicMenu, SearchMode } from "@/lib/classic-home";
import { ClassicGlyph } from "./icons";
import "./classic.css";

interface ShellProfile {
  name: string;
  roleLabel: string;
  agencyName?: string;
  scope: "all" | "agency";
}

const SEARCH_LABELS: Record<SearchMode, string> = { stock: "Stock", prix: "Prix", historique: "Historique" };

export function ClassicShell({ children, avatar = null, canValidate = false, minimal = false, profile, agencies, company, menus, sidebar, searchModes }: {
  children: React.ReactNode;
  avatar?: string | null;
  /** Le profil valide des documents (sinon l'icône n'apparaît que si une demande lui est assignée). */
  canValidate?: boolean;
  /** Profil réduit (caissière) : ni validations, ni messagerie, ni notifications, ni assistant. */
  minimal?: boolean;
  profile: ShellProfile | null;
  agencies: { id: string; code: string; name: string }[];
  company: { name: string; legalForm: string | null; logoUrl: string | null } | null;
  menus: ClassicMenu[];
  sidebar: ClassicLink[];
  searchModes: SearchMode[];
}) {
  const pathname = usePathname();
  const router = useRouter();
  const [openMenu, setOpenMenu] = useState<number | null>(null);
  const [collapsed, setCollapsed] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);
  const [mode, setMode] = useState<SearchMode | null>(searchModes[0] ?? null);
  const [query, setQuery] = useState("");
  const [locks, setLocks] = useState({ caps: false, num: false });
  const [now, setNow] = useState<string>("");
  const [unread, setUnread] = useState(0);
  const [pendingApprovals, setPendingApprovals] = useState(0);
  const [chat, setChat] = useState(0);
  const [agencyCode, setAgencyCode] = useState("ALL");
  const [loggingOut, setLoggingOut] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);

  // Fermeture des menus : clic extérieur, Échap, changement de page.
  useEffect(() => {
    const onDown = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) setOpenMenu(null);
    };
    const onKey = (e: KeyboardEvent) => {
      setLocks({ caps: e.getModifierState?.("CapsLock") ?? false, num: e.getModifierState?.("NumLock") ?? false });
      if (e.key === "Escape") setOpenMenu(null);
      if (e.key === "F3") { e.preventDefault(); searchRef.current?.focus(); }
    };
    document.addEventListener("mousedown", onDown);
    window.addEventListener("keydown", onKey);
    window.addEventListener("keyup", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("keyup", onKey);
    };
  }, []);
  useEffect(() => {
    const id = requestAnimationFrame(() => { setOpenMenu(null); setMobileOpen(false); });
    return () => cancelAnimationFrame(id);
  }, [pathname]);

  // Horloge de la barre d'état + préférences locales (repli de la barre latérale).
  useEffect(() => {
    const tick = () => setNow(new Date().toLocaleDateString("fr-FR") + "  " + new Date().toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit" }));
    const id = requestAnimationFrame(() => {
      tick();
      setCollapsed(localStorage.getItem("azp_classic_collapsed") === "1");
      const m = document.cookie.match(/(?:^|;\s*)azp_agency=([^;]+)/);
      if (m) setAgencyCode(decodeURIComponent(m[1]));
    });
    const timer = setInterval(tick, 30_000);
    return () => { cancelAnimationFrame(id); clearInterval(timer); };
  }, []);

  // Badges notifications / validations — poll léger toutes les 60 s.
  useEffect(() => {
    let alive = true;
    async function poll() {
      try {
        const [r1, r2, r3] = await Promise.all([
          fetch("/api/notifications/count", { cache: "no-store" }),
          fetch("/api/approvals/count", { cache: "no-store" }),
          fetch("/api/chat/count", { cache: "no-store" }),
        ]);
        if (alive && r1.ok) setUnread(((await r1.json()) as { count: number }).count);
        if (alive && r2.ok) setPendingApprovals(((await r2.json()) as { count: number }).count);
        if (alive && r3.ok) { const c = (await r3.json()) as { messages: number; invites: number }; setChat(c.messages + c.invites); }
      } catch { /* silencieux */ }
    }
    poll();
    const timer = setInterval(poll, 30_000);
    return () => { alive = false; clearInterval(timer); };
  }, [pathname]);

  const toggleCollapsed = () => {
    setCollapsed((c) => {
      localStorage.setItem("azp_classic_collapsed", c ? "0" : "1");
      return !c;
    });
  };

  const isCentral = !profile || profile.scope === "all";
  const selectAgency = (code: string) => {
    setAgencyCode(code);
    document.cookie = `azp_agency=${encodeURIComponent(code)}; path=/; max-age=43200; samesite=lax`;
    router.refresh();
  };

  async function logout() {
    setLoggingOut(true);
    clearOfflineCatalog();
    try { await fetch("/api/auth/logout", { method: "POST" }); } catch { /* on redirige quand même */ }
    window.location.assign("/connexion");
  }

  function submitSearch(e: React.FormEvent) {
    e.preventDefault();
    if (!mode) return;
    const q = query.trim();
    router.push(`/recherche?mode=${mode}${q ? `&q=${encodeURIComponent(q)}` : ""}`);
  }

  const isActive = (href: string) => {
    const base = href.split("?")[0];
    return base === "/espace" ? pathname === "/espace" : pathname === base || pathname.startsWith(`${base}/`);
  };

  const brand = company?.name ?? "AZsellpro+";

  // Options du même domaine que l'écran ouvert : on passe de l'une à l'autre
  // sans revenir au tableau de bord ni aux menus du haut.
  const path = pathname.startsWith("/documents/") ? "/ventes" : pathname;
  let related: ClassicLink[] = [];
  let current = "";
  for (const m of menus) {
    const links = m.items.filter((it): it is ClassicLink => it !== "sep");
    for (const it of links) {
      const base = it.href.split("?")[0];
      if (base !== "/espace" && (path === base || path.startsWith(`${base}/`)) && base.length > current.length) {
        current = base;
        related = links;
      }
    }
  }

  return (
    <div className={`cl-app ${collapsed ? "is-collapsed" : ""}`}>
      {/* ── Barre de menus ─────────────────────────────────────────────── */}
      <div className="cl-menubar" ref={menuRef} role="menubar">
        <button className="cl-burger" aria-label="Raccourcis" onClick={() => setMobileOpen((o) => !o)}><Menu size={16} /></button>
        {menus.map((m, i) => (
          <div className="cl-menu" key={m.label}>
            <button
              role="menuitem"
              className={`cl-menu-btn ${openMenu === i ? "is-open" : ""}`}
              onClick={() => setOpenMenu(openMenu === i ? null : i)}
              onMouseEnter={() => openMenu !== null && setOpenMenu(i)}
              aria-haspopup="true"
              aria-expanded={openMenu === i}
            >
              {m.label}
            </button>
            {openMenu === i && (
              <div
                className="cl-dropdown"
                role="menu"
                ref={(el) => {
                  // Les menus de droite restent dans l'écran.
                  const over = el ? el.getBoundingClientRect().right - window.innerWidth + 8 : 0;
                  if (el && over > 0) el.style.marginLeft = `-${over}px`;
                }}
              >
                {m.items.map((it, k) =>
                  it === "sep" ? <hr key={`s${k}`} /> : (
                    <Link key={it.id} href={it.href} role="menuitem" onClick={() => setOpenMenu(null)}>
                      <ClassicGlyph icon={it.icon} size={14} />
                      <span>{it.label}</span>
                    </Link>
                  ),
                )}
              </div>
            )}
          </div>
        ))}
      </div>

      {/* ── Bandeau bleu ───────────────────────────────────────────────── */}
      <header className="cl-banner">
        <Link href="/espace" className="cl-brand">
          {company?.logoUrl && (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={company.logoUrl} alt="" />
          )}
          <span>
            <small>AZsellpro+</small>
            <b>{brand}</b>
          </span>
        </Link>

        {mode && (
          <form className="cl-search" onSubmit={submitSearch} role="search">
            {searchModes.map((m) => (
              <button type="button" key={m} className={mode === m ? "is-on" : ""} onClick={() => { setMode(m); searchRef.current?.focus(); }}>
                {SEARCH_LABELS[m]}
              </button>
            ))}
            <input
              ref={searchRef}
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={mode === "historique" ? "Référence, code-barres ou n° de série…" : "Article, référence ou code-barres… (F3)"}
              aria-label={`Recherche ${SEARCH_LABELS[mode]}`}
            />
            <button type="submit" className="cl-search-go" aria-label="Rechercher"><Search size={15} /></button>
          </form>
        )}

        <div className="cl-banner-tools">
          {isCentral && agencies.length > 0 ? (
            <label className="cl-agency" title="Agence">
              <Building2 size={14} />
              <select value={agencyCode} onChange={(e) => selectAgency(e.target.value)}>
                <option value="ALL">Toutes agences</option>
                {agencies.map((a) => <option key={a.code} value={a.code}>{a.code} — {a.name}</option>)}
              </select>
            </label>
          ) : (
            <span className="cl-agency"><Building2 size={14} /> {profile?.agencyName ?? "Agence"}</span>
          )}
          {!minimal && (canValidate || pendingApprovals > 0) && (
            <Link href="/validation" className="cl-badge-btn" aria-label="Validations en attente">
              <ClipboardCheck size={17} />
              {pendingApprovals > 0 && <i>{pendingApprovals > 99 ? "99+" : pendingApprovals}</i>}
            </Link>
          )}
          {!minimal && <Link href="/messagerie" className="cl-badge-btn" aria-label="Messagerie" title="Messagerie">
            <MessagesSquare size={17} />
            {chat > 0 && <i className="red">{chat > 99 ? "99+" : chat}</i>}
          </Link>}
          {!minimal && <Link href="/notifications" className="cl-badge-btn" aria-label="Notifications">
            <Bell size={17} />
            {unread > 0 && <i className="red">{unread > 99 ? "99+" : unread}</i>}
          </Link>}
        </div>
      </header>

      {/* ── Corps ──────────────────────────────────────────────────────── */}
      <div className="cl-body">
        <aside className={`cl-side ${mobileOpen ? "is-open" : ""}`}>
          <Link href="/mon-compte" className="cl-user" title="Mon compte — photo, mot de passe">
            <span className="cl-avatar">
              {avatar
                ? /* eslint-disable-next-line @next/next/no-img-element */ <img src={avatar} alt="" />
                : (profile?.name ?? "U").split(/\s+/).slice(0, 2).map((p) => p[0]).join("").toUpperCase()}
            </span>
            <span className="cl-user-copy"><b>{profile?.name ?? "Utilisateur"}</b><small>{profile?.roleLabel ?? ""}</small></span>
          </Link>
          <nav aria-label="Raccourcis">
            {sidebar.map((s) => (
              <Link key={s.id} href={s.href} className={`cl-side-link ${isActive(s.href) ? "is-active" : ""}`} title={s.label}>
                <ClassicGlyph icon={s.icon} size={18} />
                <span>{s.label}</span>
              </Link>
            ))}
            <button className="cl-side-link" onClick={() => router.refresh()} title="Actualiser les données">
              <ClassicGlyph icon="refresh" size={18} />
              <span>Actualiser</span>
            </button>
          </nav>
          <button className="cl-side-logout" onClick={logout} disabled={loggingOut}>
            <LogOut size={14} /> <span>Se déconnecter</span>
          </button>
        </aside>
        <button className="cl-collapse" onClick={toggleCollapsed} aria-label={collapsed ? "Déplier les raccourcis" : "Replier les raccourcis"}>
          {collapsed ? <ChevronRight size={14} /> : <ChevronLeft size={14} />}
        </button>
        <main className="cl-work">
          {pathname !== "/espace" && (
            <nav className="cl-context no-print" aria-label="Retour et options voisines">
              <BackButton />
              {related.map((it) => (
                <Link key={it.id} href={it.href} className={`cl-context-link ${it.href.split("?")[0] === current ? "is-active" : ""}`}>
                  <ClassicGlyph icon={it.icon} size={13} />
                  <span>{it.label}</span>
                </Link>
              ))}
            </nav>
          )}
          {children}
        </main>
      </div>

      {/* ── Barre d'état ───────────────────────────────────────────────── */}
      <footer className="cl-status">
        <span className="cl-status-main">{profile ? `${profile.name} · ${profile.roleLabel}` : "AZsellpro+"}</span>
        <OfflineIndicator />
        <span className={locks.caps ? "on" : ""}>MAJ</span>
        <span className={locks.num ? "on" : ""}>NUM</span>
        <span>{now}</span>
      </footer>
      {profile && !minimal && <AssistantRobot firstName={profile.name.split(/\s+/)[0]} />}
    </div>
  );
}
