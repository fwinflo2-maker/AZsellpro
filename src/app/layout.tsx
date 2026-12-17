import type { Metadata } from "next";
import "./globals.css";
import BootGate from "@/components/boot/BootGate";
import { RouteProgress } from "@/components/route-progress";
import { ButtonFeedback } from "@/components/button-feedback";
import { PdfDownloads } from "@/components/pdf-downloads";

export const metadata: Metadata = {
  title: "AZsellpro+ — ERP de gestion intégré",
  description: "Gestion commerciale, financière et comptable multi-agences, conforme au SYSCOHADA révisé.",
  icons: { apple: "/icons/apple-touch-icon.png" },
  appleWebApp: { capable: true, title: "AZsellpro+" },
};

// Exécuté avant le premier affichage : si l'application a déjà démarré dans ce
// navigateur, le splash n'est jamais peint, même avant le chargement du code.
const BOOT_CHECK = `try{if(sessionStorage.getItem("azsellpro.booted")==="1"||document.cookie.indexOf("azp_booted=1")>-1)document.documentElement.dataset.booted="1"}catch(e){}`;

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="fr" className="h-full antialiased" suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: BOOT_CHECK }} />
      </head>
      <body className="min-h-full">
        <BootGate>
          <RouteProgress />
          <ButtonFeedback />
          <PdfDownloads />
          {children}
        </BootGate>
      </body>
    </html>
  );
}
