import { notFound } from "next/navigation";
import SplashDemo from "./splash-demo";

export const metadata = { title: "Splash — aperçu dev" };

/** Prévisualisation du splash screen — disponible uniquement en développement. */
export default function SplashDevPage() {
  if (process.env.NODE_ENV === "production") notFound();
  return <SplashDemo />;
}
