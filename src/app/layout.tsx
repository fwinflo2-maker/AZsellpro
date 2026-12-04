import type { Metadata } from "next";
import "./globals.css";
import BootGate from "@/components/boot/BootGate";
import { RouteProgress } from "@/components/route-progress";

export const metadata: Metadata = {
  title: "AZsellpro+ — ERP de gestion intégré",
  description: "Gestion commerciale, financière et comptable multi-agences, conforme au SYSCOHADA révisé.",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="fr" className="h-full antialiased">
      <body className="min-h-full">
        <BootGate>
          <RouteProgress />
          {children}
        </BootGate>
      </body>
    </html>
  );
}
