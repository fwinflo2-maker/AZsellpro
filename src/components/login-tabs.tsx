"use client";

import { useState } from "react";
import { Building2, KeyRound } from "lucide-react";
import { LoginForm } from "@/components/login-form";
import { OnboardingForm } from "@/components/onboarding-form";

type View = "login" | "register";

const TABS: { id: View; label: string; icon: typeof KeyRound }[] = [
  { id: "login", label: "Connexion", icon: KeyRound },
  { id: "register", label: "Créer une entreprise", icon: Building2 },
];

export function LoginTabs({
  initialView = "login",
  onboardingEnabled = true,
}: {
  initialView?: View;
  onboardingEnabled?: boolean;
}) {
  const [view, setView] = useState<View>(initialView);
  const tabs = onboardingEnabled ? TABS : TABS.filter((t) => t.id === "login");

  return (
    <>
      {tabs.length > 1 && (
        <div className="login-tabs" role="tablist" aria-label="Accès à la plateforme">
          {tabs.map((tab) => {
            const Icon = tab.icon;
            const active = view === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={active}
                className={`login-tab ${active ? "is-active" : ""}`}
                onClick={() => setView(tab.id)}
              >
                <Icon size={14} />
                <span>{tab.label}</span>
              </button>
            );
          })}
        </div>
      )}

      {view === "login" && <LoginForm />}
      {view === "register" && onboardingEnabled && <OnboardingForm onGoLogin={() => setView("login")} />}
    </>
  );
}
