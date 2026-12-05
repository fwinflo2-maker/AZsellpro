"use client";

import Link from "next/link";
import Image from "next/image";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { Bell, Building2, ChevronDown, ClipboardCheck, KeyRound, LogOut, Menu, ShieldCheck, X } from "lucide-react";
import { logoutAndRedirect } from "@/lib/logout-client";
import { EXTRA_NAV, MODULES, NAV_GROUPS } from "@/lib/nav";

interface AgencyOption {
  id: string;
  code: string;
  name: string;
}

interface SessionProfile {
  name: string;
  roleLabel: string;
  agencyName?: string;
  scope: "all" | "agency";
  permissions?: Record<string, { view?: boolean } | undefined>;
}

function readProfileCookie(): SessionProfile | null {
  const raw = document.cookie.match(/(?:^|;\s*)azp_profile=([^;]+)/)?.[1];
  if (!raw) return null;
  try {
    return JSON.parse(decodeURIComponent(raw));
  } catch {
    return null;
  }
}

interface CompanyBadge {
  name: string;
  legalForm: string | null;
  logoUrl: string | null;
}

export function AppShell({ children, profile: serverProfile, agencies = [], access, company }: {
  children: React.ReactNode;
  profile?: SessionProfile | null;
  /** Agences autorisées pour l'utilisateur connecté (vide = sélecteur minimal). */
  agencies?: AgencyOption[];
  /** Écrans visibles calculés côté serveur (miroir des gardes de pages).
   *  Prioritaire sur le filtrage par permissions du cookie ; absent = repli
   *  sur les permissions du profil. */
  access?: string[];
  company?: CompanyBadge | null;
}) {
  const pathname = usePathname();
  const router = useRouter();
  const [mobileOpen, setMobileOpen] = useState(false);
  const [profile, setProfile] = useState<SessionProfile | null>(serverProfile ?? null);
  const [loggingOut, setLoggingOut] = useState(false);
  const [logoutError, setLogoutError] = useState(false);
  const [unread, setUnread] = useState(0);
  const [pendingApprovals, setPendingApprovals] = useState(0);

  useEffect(() => {
    const id = requestAnimationFrame(() => setProfile(serverProfile ?? readProfileCookie()));
    return () => cancelAnimationFrame(id);
  }, [serverProfile]);

  // Badge notifications — poll léger toutes les 60 s.
  useEffect(() => {
    let alive = true;
    async function poll() {
      try {
        const [res, res2] = await Promise.all([
          fetch("/api/notifications/count", { cache: "no-store" }),
          fetch("/api/approvals/count", { cache: "no-store" }),
        ]);
        if (alive && res.ok) {
          const data = (await res.json()) as { count: number };
          setUnread(data.count);
        }
        if (alive && res2.ok) {
          const data2 = (await res2.json()) as { count: number };
          setPendingApprovals(data2.count);
        }
      } catch { /* silencieux */ }
    }
    poll();
    const timer = setInterval(poll, 60_000);
    return () => { alive = false; clearInterval(timer); };
  }, [pathname]);

  const isCentral = !profile || profile.scope === "all";
  const [agencyCode, setAgencyCode] = useState("ALL");
  useEffect(() => {
    const id = requestAnimationFrame(() => {
      const m = document.cookie.match(/(?:^|;\s*)azp_agency=([^;]+)/);
      if (m) setAgencyCode(decodeURIComponent(m[1]));
    });
    return () => cancelAnimationFrame(id);
  }, []);
  const selectAgency = (code: string) => {
    setAgencyCode(code);
    document.cookie = `azp_agency=${encodeURIComponent(code)}; path=/; max-age=43200; samesite=lax`;
    router.refresh();
  };
  const agencyOptions = [
    { code: "ALL", label: "Toutes agences" },
    ...agencies.map((a) => ({ code: a.code, label: `${a.code} — ${a.name}` })),
  ];
  const agencyLabel = agencyOptions.find((a) => a.code === agencyCode)?.label ?? "Toutes agences";
  const displayAgency = isCentral ? agencyLabel : (profile?.agencyName ?? agencyLabel);

  // Module courant = préfixe de route le plus long (sous-routes incluses :
  // /direction/agences → direction, /caisse → caisses, etc.).
  const EXTRA_ROUTES: [string, string][] = [
    ["/direction", "direction"],
    ["/caisse", "caisses"],
    ["/transferts", "stocks"],
    ["/inventaires", "stocks"],
    ["/documents", "ventes"],
    ["/tableau-de-bord", "dashboard"],
    ["/notifications", "espace"],
    ["/securite", "administration"],
  ];
  const ROUTE_MODULE: [string, string][] = [
    ...MODULES.map((m): [string, string] => [m.href, m.key]),
    ...EXTRA_ROUTES,
  ].sort((a, b) => b[0].length - a[0].length);
  const currentKey =
    ROUTE_MODULE.find(([prefix]) => pathname === prefix || pathname.startsWith(`${prefix}/`))?.[1] ??
    ROUTE_MODULE.find(([prefix]) => pathname.startsWith(prefix))?.[1] ??
    "espace";
  const current = MODULES.find((m) => m.key === currentKey) ?? MODULES[0];

  // Filtrage des écrans — prompt maitre §5.
  // Priorité : `access` calculé côté serveur (visibleModules = miroir exact
  // des gardes de pages, ex. rôle requis pour /direction). Repli : permissions
  // du profil (cookie `azp_profile` ou profil serveur). Profil non chargé :
  // on affiche le périmètre le plus large.
  const accessSet = access ? new Set(access) : null;
  const canSee = (m: (typeof MODULES)[number]) => {
    if (accessSet) return m.key === "espace" || accessSet.has(m.key);
    if (!m.perm || !profile) return true;
    return m.perm.some((p) => profile.permissions?.[p]?.view === true);
  };
  const displayName = profile?.name ?? "Utilisateur";
  const displayRole = profile?.roleLabel ?? "Session en cours";
  const avatarText = displayName.split(/\s+/).filter(Boolean).slice(0, 2).map((p) => p[0]).join("").toUpperCase() || "U";

  async function logout() {
    setLoggingOut(true);
    setLogoutError(false);
    try {
      await logoutAndRedirect("/api/auth/logout");
    } catch {
      setLogoutError(true);
      setLoggingOut(false);
    }
  }

  const nav = (
    <>
      <Link className="sidebar-brand" href="/espace" onClick={() => setMobileOpen(false)}>
        {company?.logoUrl ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={company.logoUrl}
            alt={company.name}
            style={{ width: 46, height: 32, borderRadius: 9, objectFit: "contain", background: "#fff", padding: "3px 6px", boxShadow: "0 2px 8px rgb(13 21 38 / 8%)" }}
          />
        ) : (
          <Image src="/logo.jpg" alt="AZsellpro+" width={46} height={32}
            style={{ width: 46, height: 32, borderRadius: 9, objectFit: "contain", background: "#fff", padding: "3px 6px", boxShadow: "0 2px 8px rgb(13 21 38 / 8%)" }} />
        )}
        <span style={{ minWidth: 0 }}>
          <span className="brand-name">AZsellpro<span>+</span></span>
          <span className="brand-tag" style={{ display: "block", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
            {company ? `${company.name}${company.legalForm ? ` · ${company.legalForm}` : ""}` : "ERP Multi-agences"}
          </span>
        </span>
      </Link>

      <nav aria-label="Navigation principale" style={{ overflowY: "auto", flex: 1 }}>
        {NAV_GROUPS.map((group) => {
          const items = MODULES.filter((m) => m.group === group.key && canSee(m));
          if (!items.length) return null;
          return (
            <div className="nav-group" key={group.key}>
              <div className="nav-caption">{group.label}</div>
              <div className="nav">
                {items.map(({ href, label, icon: Icon }) => {
                  const active = pathname === href || (href !== "/espace" && pathname.startsWith(href));
                  return (
                    <Link key={href} href={href} onClick={() => setMobileOpen(false)}
                      className={`nav-link ${active ? "is-active" : ""}`} aria-current={active ? "page" : undefined}>
                      <Icon size={17} strokeWidth={1.8} />
                      <span>{label}</span>
                    </Link>
                  );
                })}
              </div>
            </div>
          );
        })}

        {(() => {
          const quickLinks = EXTRA_NAV.filter((l) =>
            accessSet ? accessSet.has(l.href) : !profile || l.perm.some((p) => profile.permissions?.[p]?.view === true));
          if (!quickLinks.length) return null;
          return (
            <div className="nav-group">
              <div className="nav-caption">Accès rapide</div>
              <div className="nav">
                {quickLinks.map(({ href, label, icon: Icon }) => {
                  const active = pathname === href || pathname.startsWith(`${href}/`);
                  return (
                    <Link key={href} href={href} onClick={() => setMobileOpen(false)}
                      className={`nav-link ${active ? "is-active" : ""}`} aria-current={active ? "page" : undefined}>
                      <Icon size={17} strokeWidth={1.8} />
                      <span>{label}</span>
                    </Link>
                  );
                })}
              </div>
            </div>
          );
        })()}
      </nav>

      <div className="sidebar-bottom">
        <div className="agency-chip">
          <span className="agency-dot" />
          <span><b>{displayAgency}</b><small>{isCentral ? "Périmètre consolidé" : "Votre agence"}</small></span>
          {isCentral && <ChevronDown size={15} />}
        </div>
        <div className="sidebar-user">
          <span className="avatar">{avatarText}</span>
          <span className="sidebar-user-copy"><b>{displayName}</b><small>{displayRole}</small></span>
          <button onClick={logout} disabled={loggingOut} aria-label="Se déconnecter"
            style={{ display: "grid", width: 30, height: 30, placeItems: "center", border: 0, borderRadius: 8, color: "#8b98b4", background: "transparent", cursor: "pointer" }}>
            <LogOut size={15} />
          </button>
        </div>
      </div>
    </>
  );

  return (
    <div className="shell" data-mod={currentKey}>
      {mobileOpen && (
        <button className="sidebar-backdrop" aria-label="Fermer la navigation"
          onClick={() => setMobileOpen(false)}
          style={{ position: "fixed", inset: 0, zIndex: 40, border: 0, background: "rgb(4 8 18 / 55%)", backdropFilter: "blur(2px)" }} />
      )}
      <aside className={`sidebar ${mobileOpen ? "is-open" : ""}`}>
        <button className="sidebar-close" aria-label="Fermer" onClick={() => setMobileOpen(false)}>
          <X size={17} />
        </button>
        {nav}
      </aside>

      <div className="main">
        <header className="topbar">
          <div style={{ display: "flex", alignItems: "center", gap: 12, minWidth: 0 }}>
            <button className="icon-btn mobile-menu-btn" aria-label="Ouvrir la navigation" onClick={() => setMobileOpen(true)}>
              <Menu size={18} />
            </button>
            <div className="topbar-title">
              <span className="eyebrow">
                {company ? `${company.name} · ` : ""}
                {isCentral ? current.caption : `${displayAgency} · ${current.caption}`}
              </span>
              <b>{current.label}</b>
            </div>
          </div>
          <div className="topbar-actions">
            {isCentral ? (
              <label className="scope-select" title="Agence">
                <Building2 size={14} />
                <select value={agencyCode} onChange={(e) => selectAgency(e.target.value)}
                  style={{ border: 0, outline: 0, background: "transparent", color: "inherit", font: "inherit", fontWeight: 600, cursor: "pointer", padding: 0 }}>
                  {agencyOptions.map((a) => <option key={a.code} value={a.code}>{a.label}</option>)}
                </select>
                <ChevronDown size={13} />
              </label>
            ) : (
              <span className="scope-select" style={{ cursor: "default" }}>
                <Building2 size={14} /> {displayAgency}
              </span>
            )}
            <span className="period-chip">Ce mois</span>
            <Link className="icon-btn" href="/validation" aria-label={`Validations${pendingApprovals ? ` — ${pendingApprovals} en attente` : ""}`} style={{ position: "relative" }}>
              <ClipboardCheck size={17} />
              {pendingApprovals > 0 && (
                <span style={{ position: "absolute", top: 2, right: 2, minWidth: 15, height: 15, padding: "0 3px", borderRadius: 999, background: "var(--accent, #2563eb)", color: "#fff", fontSize: 9, fontWeight: 700, display: "grid", placeItems: "center" }}>
                  {pendingApprovals > 99 ? "99+" : pendingApprovals}
                </span>
              )}
            </Link>
            <Link className="icon-btn" href="/securite" aria-label="Sécurité du compte" title="Sécurité du compte (2FA, sessions)">
              <KeyRound size={17} />
            </Link>
            <Link className="icon-btn" href="/notifications" aria-label={`Notifications${unread ? ` — ${unread} non lue(s)` : ""}`} style={{ position: "relative" }}>
              <Bell size={17} />
              {unread > 0 && (
                <span style={{ position: "absolute", top: 2, right: 2, minWidth: 15, height: 15, padding: "0 3px", borderRadius: 999, background: "var(--red, #dc2626)", color: "#fff", fontSize: 9, fontWeight: 700, display: "grid", placeItems: "center" }}>
                  {unread > 99 ? "99+" : unread}
                </span>
              )}
            </Link>
            <button className="avatar-btn" onClick={logout} disabled={loggingOut} title="Se déconnecter">
              <span className="avatar" style={{ width: 30, height: 30, flexBasis: 30, fontSize: 10 }}>{avatarText}</span>
              <span className="who"><b>{displayName}</b><small>{displayRole}</small></span>
              <LogOut size={14} />
            </button>
          </div>
        </header>
        {logoutError && <p role="alert" className="form-error" style={{ margin: "12px 36px 0" }}>Déconnexion impossible. Vérifiez votre connexion et réessayez.</p>}
        <main className="content">{children}</main>
        <footer className="footer">
          <span>AZsellpro+ · ERP de gestion intégré multi-agences</span>
          <span><ShieldCheck size={13} /> Environnement sécurisé · SYSCOHADA révisé</span>
        </footer>
      </div>
    </div>
  );
}
