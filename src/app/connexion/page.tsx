import Image from "next/image";
import { connection } from "next/server";
import { Megaphone, ShieldCheck } from "lucide-react";
import { LoginTabs } from "@/components/login-tabs";
import { getPlatformSettings, PLATFORM_SETTING_DEFAULTS } from "@/lib/platform-settings";

export const instant = false;

export default async function ConnexionPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  await connection();
  await searchParams;
  let settings = { ...PLATFORM_SETTING_DEFAULTS };
  let settingsUnavailable = false;
  try {
    settings = await getPlatformSettings();
  } catch (error) {
    console.warn("[AZsellpro+] Paramètres de connexion indisponibles.", error);
    settings = { ...PLATFORM_SETTING_DEFAULTS, onboardingEnabled: false };
    settingsUnavailable = true;
  }
  const loginBanner = /\bsuper\s*admin\b/i.test(settings.loginBanner)
    ? "Bienvenue sur AZsellpro+ — connectez-vous à l’espace de votre entreprise."
    : settings.loginBanner;

  return (
    <div className="login-scene login-wallpaper">
      {/* Le logo sert de fond d'écran ; le formulaire se pose à côté. */}
      <h1 className="login-wall">
        <Image src="/logo.jpg" alt="AZsellpro+ — Gestion commerciale et comptable" width={1024} height={558} priority unoptimized />
      </h1>
      <div className="login-layout">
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
          <div className="login-welcome">
            <h2>Bon retour parmi nous</h2>
            <p>Employés et clients : une seule porte d’entrée, votre espace s’ouvre automatiquement selon votre compte.</p>
          </div>

          <LoginTabs />
        </main>
      </div>

      <footer className="login-foot">
        <ShieldCheck size={13} />
        <span>Session chiffrée · Sauvegardes planifiées · © 2026 AZsellpro+</span>
      </footer>
    </div>
  );
}
