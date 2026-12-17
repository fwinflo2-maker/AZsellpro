import type { MetadataRoute } from "next";

/** Fiche d'application : « Ajouter à l'écran d'accueil » (tablette, téléphone). */
export default function manifest(): MetadataRoute.Manifest {
  return {
    id: "/",
    name: "AZsellpro+",
    short_name: "AZsellpro+",
    description: "Gestion commerciale et comptable multi-agences.",
    lang: "fr",
    start_url: "/espace",
    scope: "/",
    display: "standalone",
    background_color: "#ffffff",
    theme_color: "#0b2f5e",
    icons: [
      { src: "/icons/icon-192.png", sizes: "192x192", type: "image/png", purpose: "any" },
      { src: "/icons/icon-512.png", sizes: "512x512", type: "image/png", purpose: "any" },
      { src: "/icons/icon-maskable.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
    ],
  };
}