import { redirect } from "next/navigation";

// Les transferts de stock sont gérés dans le module Stocks (liste + workflow complet).
export default function Page() {
  redirect("/stocks");
}
