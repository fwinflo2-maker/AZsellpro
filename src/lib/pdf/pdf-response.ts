import { NextResponse } from "next/server";

/**
 * Réponse PDF commune : longueur annoncée (un fichier tronqué est détecté) et
 * `no-transform` pour qu'aucun intermédiaire ne recompresse le fichier.
 */
export function pdfResponse(buffer: Buffer | Uint8Array, disposition: string) {
  return new NextResponse(new Uint8Array(buffer), {
    headers: {
      "Content-Type": "application/pdf",
      "Content-Length": String(buffer.byteLength),
      "Content-Disposition": disposition,
      "Cache-Control": "private, max-age=0, must-revalidate, no-transform",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
