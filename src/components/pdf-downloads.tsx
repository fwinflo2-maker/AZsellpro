"use client";

import { useEffect, useRef, useState } from "react";
import { Printer, X } from "lucide-react";

// Tous les liens vers un PDF de l'application passent par ici : le fichier est
// reçu en entier, contrôlé, puis enregistré sur la machine. Un fichier
// incomplet ou une page d'erreur n'est jamais enregistré sous le nom « .pdf ».

const PDF_URL = /^\/api\/(?:.*\/pdf(?:\?|$)|dsf\/pdf|rapports\/(?:direction|comptable)|[^#]*[?&]format=pdf)/;

type Bridge = { saveFile?: (i: { filename: string; dataBase64: string }) => Promise<{ ok: boolean; canceled?: boolean }> };

interface Notice { text: string; error?: boolean; printUrl?: string }

function toBase64(bytes: Uint8Array): string {
  let s = "";
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

async function fetchPdf(href: string): Promise<{ bytes: Uint8Array<ArrayBuffer>; filename: string }> {
  const res = await fetch(href, { credentials: "same-origin", cache: "no-store" });
  if (!res.ok) {
    const body = (await res.json().catch(() => null)) as { error?: string } | null;
    throw new Error(body?.error ?? `Le serveur a répondu ${res.status}.`);
  }
  const bytes = new Uint8Array(await res.arrayBuffer());
  const text = (from: number, to?: number) => String.fromCharCode(...bytes.subarray(from, to));
  if (text(0, 5) !== "%PDF-") throw new Error("Le serveur n'a pas renvoyé un PDF (session expirée ?). Reconnectez-vous puis réessayez.");
  if (!text(Math.max(0, bytes.length - 1024)).includes("%%EOF")) throw new Error("PDF reçu incomplet : vérifiez la connexion puis réessayez.");
  const filename = /filename="([^"]+)"/.exec(res.headers.get("content-disposition") ?? "")?.[1] ?? "document.pdf";
  return { bytes, filename };
}

export function PdfDownloads() {
  const [notice, setNotice] = useState<Notice | null>(null);
  const busy = useRef(false);

  useEffect(() => {
    let lastUrl: string | null = null;

    async function save(href: string) {
      busy.current = true;
      setNotice({ text: "Préparation du PDF…" });
      try {
        const { bytes, filename } = await fetchPdf(href);
        const bridge = (window as unknown as { azElectron?: Bridge }).azElectron;
        if (bridge?.saveFile) {
          const r = await bridge.saveFile({ filename, dataBase64: toBase64(bytes) });
          setNotice(r.ok ? { text: `${filename} enregistré. Ouvrez-le pour l'imprimer.` } : null);
          return;
        }
        if (lastUrl) URL.revokeObjectURL(lastUrl);
        lastUrl = URL.createObjectURL(new Blob([bytes], { type: "application/pdf" }));
        const a = document.createElement("a");
        a.href = lastUrl;
        a.download = filename;
        document.body.appendChild(a);
        a.click();
        a.remove();
        setNotice({ text: `${filename} enregistré dans vos téléchargements.`, printUrl: lastUrl });
      } catch (e) {
        setNotice({ text: e instanceof Error ? e.message : "Le PDF n'a pas pu être généré.", error: true });
      } finally {
        busy.current = false;
      }
    }

    function onClick(event: MouseEvent) {
      if (event.defaultPrevented || event.button !== 0) return;
      const link = (event.target as Element | null)?.closest?.("a[href]");
      const href = link?.getAttribute("href");
      if (!href || !PDF_URL.test(href)) return;
      event.preventDefault();
      event.stopPropagation();
      if (!busy.current) void save(href);
    }

    window.addEventListener("click", onClick, true);
    return () => window.removeEventListener("click", onClick, true);
  }, []);

  function print(url: string) {
    document.getElementById("pdf-print-frame")?.remove();
    const frame = document.createElement("iframe");
    frame.id = "pdf-print-frame";
    frame.style.cssText = "position:fixed;width:1px;height:1px;opacity:0;border:0;right:0;bottom:0";
    frame.src = url;
    frame.onload = () => {
      try {
        frame.contentWindow?.focus();
        frame.contentWindow?.print();
      } catch {
        setNotice({ text: "Impression directe impossible : ouvrez le fichier enregistré puis imprimez-le." });
      }
    };
    document.body.appendChild(frame);
  }

  if (!notice) return null;
  return (
    <div
      className="no-print card" role={notice.error ? "alert" : "status"}
      style={{ position: "fixed", right: 16, bottom: 48, zIndex: 1000, display: "flex", gap: 10, alignItems: "center", padding: "10px 12px", maxWidth: 420, borderLeft: `3px solid ${notice.error ? "var(--red)" : "var(--green)"}` }}
    >
      <span>{notice.text}</span>
      {notice.printUrl && <button type="button" className="btn btn-primary btn-sm" onClick={() => print(notice.printUrl!)}><Printer size={14} /> Imprimer</button>}
      <button type="button" className="btn btn-secondary btn-sm" aria-label="Fermer" onClick={() => setNotice(null)}><X size={14} /></button>
    </div>
  );
}
