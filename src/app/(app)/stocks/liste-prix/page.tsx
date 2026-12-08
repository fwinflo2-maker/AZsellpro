import { redirect } from "next/navigation";

// Une seule liste de prix : le rapport « Liste des prix de vente ».
export default function ListePrixPage() {
  redirect("/stocks/rapports/liste-prix-vente");
}
