"use client";

import { useEffect, useState, type ReactNode } from "react";
import { usePathname } from "next/navigation";
import SplashScreen from "@/components/boot/SplashScreen";

const BOOTED_KEY = "azsellpro.booted";

function alreadyBooted(pathname: string): boolean {
  if (pathname.startsWith("/dev/splash")) return true;
  try {
    return document.documentElement.dataset.booted === "1" || window.sessionStorage.getItem(BOOTED_KEY) === "1";
  } catch {
    return false;
  }
}

export default function BootGate({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  // `decided` reste faux pendant le SSR/hydratation : le splash est rendu
  // (comme avant) puis démonté immédiatement si la session a déjà booté —
  // son entrée étant animée, aucune frame visible n'est produite.
  const [decided, setDecided] = useState(false);
  const [complete, setComplete] = useState(false);

  useEffect(() => {
    const id = requestAnimationFrame(() => {
      if (alreadyBooted(pathname)) setComplete(true);
      setDecided(true);
    });
    return () => cancelAnimationFrame(id);
  }, [pathname]);

  if (pathname.startsWith("/dev/splash")) return children;

  const showSplash = !decided || !complete;

  function handleComplete() {
    try {
      window.sessionStorage.setItem(BOOTED_KEY, "1");
      // Cookie de session : partagé avec les nouveaux onglets, effacé à la fermeture du navigateur.
      document.cookie = "azp_booted=1; path=/; SameSite=Lax";
      document.documentElement.dataset.booted = "1";
    } catch {
      // sessionStorage indisponible : le state local suffit pour la session.
    }
    setComplete(true);
  }

  return (
    <>
      <div
        className="boot-content"
        aria-hidden={!complete}
        inert={!complete}
        style={{ visibility: complete ? "visible" : "hidden" }}
      >
        {children}
      </div>
      {showSplash && (
        <div className="boot-splash-layer">
          <SplashScreen onComplete={handleComplete} />
        </div>
      )}
    </>
  );
}
