import Image from "next/image";
import { connection } from "next/server";
import { Check, Layers, Megaphone, ShieldCheck } from "lucide-react";
import { LoginTabs } from "@/components/login-tabs";
import { getPlatformSettings, PLATFORM_SETTING_DEFAULTS } from "@/lib/platform-settings";

export const instant = false;

type ConnexionView = "login" | "register";

const POINTS = [
  "Ventes, achats, stocks, trésorerie et comptabilité centralisés",
  "Plan comptable SYSCOHADA révisé, journaux et états financiers intégrés",
  "Données cloisonnées par entreprise, accès cloisonnés par profil",
];

const STATS = [
  { value: "12", label: "modules métier" },
  { value: "SYSCOHADA", label: "référentiel révisé" },
  { value: "Multi-sites", label: "agences & points de vente" },
];

export default async function ConnexionPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  await connection();
  const params = await searchParams;
  const viewParam = Array.isArray(params.view) ? params.view[0] : params.view;
  let settings = { ...PLATFORM_SETTING_DEFAULTS };
  let settingsUnavailable = false;
  try {
    settings = await getPlatformSettings();
  } catch (error) {
    console.warn("[AZsellpro+] Paramètres de connexion indisponibles.", error);
    settings = { ...PLATFORM_SETTING_DEFAULTS, onboardingEnabled: false };
    settingsUnavailable = true;
  }
  const initialView: ConnexionView = viewParam === "register" && settings.onboardingEnabled ? "register" : "login";
  const loginBanner = /\bsuper\s*admin\b/i.test(settings.loginBanner)
    ? "Bienvenue sur AZsellpro+ — connectez-vous ou créez l’espace de votre entreprise."
    : settings.loginBanner;

  return (
    <div className="login-scene">
      <div className="login-layout">
        <section className="login-hero" aria-label="Présentation AZsellpro+">
          <div className="login-hero-brand">
            <Image
              src="/logo.jpg"
              alt="AZsellpro+"
              width={64}
              height={64}
              className="login-hero-logo"
              priority
            />
            <div>
              <span className="login-hero-name">AZsellpro+</span>
              <span className="login-hero-tag">ERP Multi-agences</span>
            </div>
          </div>

          <span className="login-hero-badge">
            <Layers size={12} />
            Gestion commerciale · financière · comptable
          </span>

          <h1>Pilotez tout votre réseau depuis une seule plateforme.</h1>
          <p>
            Ventes, achats, stocks, trésorerie et comptabilité SYSCOHADA,
            centralisés par entreprise et déclinés par agence ou point de vente.
          </p>

          <ul className="login-hero-points">
            {POINTS.map((point) => (
              <li key={point}>
                <Check size={16} strokeWidth={2.5} />
                <span>{point}</span>
              </li>
            ))}
          </ul>

          <div className="login-hero-stats">
            {STATS.map((stat) => (
              <div key={stat.label} className="login-hero-stat">
                <b>{stat.value}</b>
                <span>{stat.label}</span>
              </div>
            ))}
          </div>
        </section>

        <main className="login-panel">
          {settingsUnavailable ? (
            <div className="login-banner" role="alert">
              <Megaphone size={14} />
              <span>Les paramètres centraux sont indisponibles. La connexion à la base de données sera nécessaire pour vous authentifier.</span>
            </div>
          ) : loginBanner ? (
            <div className="login-banner" role="status">
              <Megaphone size={14} />
              <span>{loginBanner}</span>
            </div>
          ) : null}
          <div className="login-panel-brand">
            <Image src="/logo.jpg" alt="AZsellpro+" width={38} height={38} className="login-panel-logo" />
            <span>AZsellpro+</span>
          </div>

          <LoginTabs initialView={initialView} onboardingEnabled={settings.onboardingEnabled} />
        </main>
      </div>

      <footer className="login-foot">
        <ShieldCheck size={13} />
        <span>Session chiffrée · Sauvegardes planifiées · © 2026 AZsellpro+</span>
      </footer>
    </div>
  );
}
