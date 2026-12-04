import { redirect } from "next/navigation";

// La caisse (sessions, mouvements, clôtures) est gérée dans le module Caisses.
export default function Page() {
  redirect("/caisses");
}
