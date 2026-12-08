import { redirect } from "next/navigation";

// Le versement se fait dans la fenêtre « Décaissement espèces ».
export default function VersementPage() {
  redirect("/caisses/decaissement?type=versement");
}
