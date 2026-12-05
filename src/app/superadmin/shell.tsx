"use client";

import Link from "next/link";
import Image from "next/image";
import { usePathname } from "next/navigation";
import { useState } from "react";
import { logoutAndRedirect } from "@/lib/logout-client";
import { Activity, LayoutDashboard, LogOut, Settings, ShieldCheck } from "lucide-react";

export function SuperadminShell({ admin, children }: {
  admin: { name: string; email: string };
  children: React.ReactNode;
}) {
  const pathname = usePathname();
  const [loggingOut, setLoggingOut] = useState(false);
  const [logoutError, setLogoutError] = useState(false);

  async function logout() {
    setLoggingOut(true);
    setLogoutError(false);
    try {
      await logoutAndRedirect("/api/auth/superadmin/logout");
    } catch {
      setLogoutError(true);
      setLoggingOut(false);
    }
  }

  const avatarText = admin.name.split(/\s+/).filter(Boolean).slice(0, 2).map((p) => p[0]).join("").toUpperCase() || "S";

  const NAV = [
    { href: "/superadmin", label: "Vue d'ensemble", icon: LayoutDashboard, exact: true },
    { href: "/superadmin/activite", label: "Activité", icon: Activity, exact: false },
    { href: "/superadmin/parametres", label: "Paramètres", icon: Settings, exact: false },
  ];

  return (
    <div className="shell">
      <aside className="sidebar">
        <Link className="sidebar-brand" href="/superadmin">
          <Image src="/logo.jpg" alt="AZsellpro+" width={46} height={32}
            style={{ width: 46, height: 32, borderRadius: 9, objectFit: "contain", background: "#fff", padding: "3px 6px", boxShadow: "0 4px 14px rgb(0 0 0 / 35%)" }} />
          <span>
            <span className="brand-name">AZsellpro<span>+</span></span>
            <span className="brand-tag" style={{ display: "block" }}>Supervision</span>
          </span>
        </Link>

        <nav aria-label="Navigation superadmin" style={{ overflowY: "auto", flex: 1 }}>
          <div className="nav-group">
            <div className="nav-caption">Plateforme</div>
            <div className="nav">
              {NAV.map((item) => {
                const Icon = item.icon;
                const active = item.exact ? pathname === item.href : pathname.startsWith(item.href);
                return (
                  <Link key={item.href} href={item.href} className={`nav-link ${active ? "is-active" : ""}`} aria-current={active ? "page" : undefined}>
                    <Icon size={17} strokeWidth={1.8} />
                    <span>{item.label}</span>
                  </Link>
                );
              })}
            </div>
          </div>
        </nav>

        <div className="sidebar-bottom">
          <div className="agency-chip">
            <span className="agency-dot" />
            <span><b>Vue consolidée</b><small>Toutes les entreprises</small></span>
          </div>
          <div className="sidebar-user">
            <span className="avatar">{avatarText}</span>
            <span className="sidebar-user-copy"><b>{admin.name}</b><small>{admin.email}</small></span>
            <button onClick={logout} disabled={loggingOut} aria-label="Se déconnecter"
              style={{ display: "grid", width: 30, height: 30, placeItems: "center", border: 0, borderRadius: 8, color: "#8b98b4", background: "transparent", cursor: "pointer" }}>
              <LogOut size={15} />
            </button>
          </div>
        </div>
      </aside>

      <div className="main">
        <header className="topbar">
          <div className="topbar-title">
            <span className="eyebrow">Espace superadmin</span>
            <b>Supervision des entreprises</b>
          </div>
          <div className="topbar-actions">
            <span className="scope-select" style={{ cursor: "default" }}>
              <ShieldCheck size={14} /> {admin.email}
            </span>
            <button className="icon-btn" onClick={logout} disabled={loggingOut} aria-label="Se déconnecter" title="Se déconnecter">
              <LogOut size={17} />
            </button>
          </div>
        </header>
        {logoutError && <p role="alert" className="form-error" style={{ margin: "12px 36px 0" }}>Déconnexion impossible. Vérifiez votre connexion et réessayez.</p>}
        <main className="content">{children}</main>
        <footer className="footer">
          <span>AZsellpro+ · Supervision plateforme</span>
          <span><ShieldCheck size={13} /> Accès superadmin · © 2026 AZsellpro+</span>
        </footer>
      </div>
    </div>
  );
}
