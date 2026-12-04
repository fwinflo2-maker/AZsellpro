"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { Building2, GitBranch, KeyRound, ScrollText, Settings2, ShieldCheck, SlidersHorizontal, Users } from "lucide-react";

const TABS = [
  { href: "/administration", label: "Vue d'ensemble", icon: LayoutIcon },
  { href: "/administration/agences", label: "Agences & sites", icon: Building2 },
  { href: "/administration/utilisateurs", label: "Utilisateurs", icon: Users },
  { href: "/administration/permissions", label: "Permissions", icon: ShieldCheck },
  { href: "/administration/circuits", label: "Circuits de validation", icon: GitBranch },
  { href: "/administration/parametrage", label: "Paramétrage", icon: SlidersHorizontal },
  { href: "/administration/securite", label: "Sécurité", icon: KeyRound },
  { href: "/administration/journal", label: "Journal d'audit", icon: ScrollText },
];

function LayoutIcon(props: React.SVGProps<SVGSVGElement>) {
  return <Settings2 {...props} />;
}

export function AdminTabs() {
  const pathname = usePathname();
  return (
    <nav className="admin-tabs" aria-label="Administration">
      {TABS.map((t) => {
        const isActive = t.href === "/administration" ? pathname === "/administration" : pathname.startsWith(t.href);
        const Icon = t.icon;
        return (
          <Link key={t.href} href={t.href} className={`admin-tab ${isActive ? "is-active" : ""}`}>
            <Icon size={14} /> {t.label}
          </Link>
        );
      })}
    </nav>
  );
}
