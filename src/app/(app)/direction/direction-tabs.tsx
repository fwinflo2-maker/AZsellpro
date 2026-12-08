"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { LayoutDashboard, Building2, ClipboardCheck, Wallet, Scale, Boxes, BellRing, FileBarChart, Users, Trophy } from "lucide-react";

const TABS = [
  { href: "/direction/synthese", label: "Synthèse", icon: LayoutDashboard },
  { href: "/direction/agences", label: "Agences", icon: Building2 },
  { href: "/direction/performance", label: "Performance équipes", icon: Trophy },
  { href: "/direction/validations", label: "Validations", icon: ClipboardCheck },
  { href: "/direction/tresorerie", label: "Trésorerie", icon: Wallet },
  { href: "/direction/creances-dettes", label: "Créances & dettes", icon: Scale },
  { href: "/direction/stocks", label: "Stocks", icon: Boxes },
  { href: "/direction/alertes", label: "Alertes", icon: BellRing },
  { href: "/direction/rapports", label: "Rapports", icon: FileBarChart },
];

export function DirectionTabs({ showTeam = false }: { showTeam?: boolean }) {
  const pathname = usePathname();
  const tabs = showTeam ? [...TABS.slice(0, 3), { href: "/direction/equipe", label: "Équipe", icon: Users }, ...TABS.slice(3)] : TABS;
  return (
    <nav className="admin-tabs" aria-label="Direction générale">
      {tabs.map((t) => {
        const active = pathname.startsWith(t.href);
        const Icon = t.icon;
        return (
          <Link key={t.href} href={t.href} className={`admin-tab ${active ? "is-active" : ""}`}>
            <Icon size={14} /> {t.label}
          </Link>
        );
      })}
    </nav>
  );
}
