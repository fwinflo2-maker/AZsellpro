import Link from "next/link";

export function EncaissementTabs({ active }: { active: "recette" | "avance" }) {
  return (
    <nav aria-label="Type d'encaissement" style={{ display: "flex", gap: 8, marginBottom: 14, flexWrap: "wrap" }}>
      <Link className={`btn btn-sm ${active === "recette" ? "btn-primary" : "btn-secondary"}`} aria-current={active === "recette" ? "page" : undefined} href="/caisses/encaissement">Recette / apport</Link>
      <Link className={`btn btn-sm ${active === "avance" ? "btn-primary" : "btn-secondary"}`} aria-current={active === "avance" ? "page" : undefined} href="/caisses/encaissement?type=avance">Avance client (sans marchandise)</Link>
    </nav>
  );
}
