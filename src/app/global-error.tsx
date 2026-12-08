"use client";

// Dernier filet de sécurité : remplace l'écran anglais par défaut de Next.js.
export default function GlobalError({ retry }: { error: unknown; retry: () => void }) {
  return (
    <html lang="fr">
      <body style={{ margin: 0, minHeight: "100vh", display: "grid", placeItems: "center", fontFamily: "system-ui, sans-serif", background: "linear-gradient(135deg,#0b6fd6,#1e8fff)" }}>
        <div style={{ background: "#fff", borderRadius: 16, padding: "28px 32px", maxWidth: 440, textAlign: "center", boxShadow: "0 18px 48px rgba(0,0,0,.2)" }}>
          <h2 style={{ margin: "0 0 8px", color: "#0b3d75" }}>AZsellpro+ est momentanément indisponible</h2>
          <p style={{ color: "#4a5d73", lineHeight: 1.5 }}>Un incident temporaire est survenu. Vos données ne sont pas perdues. Réessayez dans un instant.</p>
          <div style={{ display: "flex", gap: 10, justifyContent: "center", marginTop: 16 }}>
            <button onClick={() => retry()} style={{ background: "#1e8fff", color: "#fff", border: 0, borderRadius: 10, padding: "10px 18px", cursor: "pointer", fontWeight: 600 }}>Réessayer</button>
            {/* eslint-disable-next-line @next/next/no-html-link-for-pages */}
            <a href="/espace" style={{ border: "1px solid #c9dbef", color: "#0b5cb3", borderRadius: 10, padding: "10px 18px", textDecoration: "none", fontWeight: 600 }}>Accueil</a>
          </div>
        </div>
      </body>
    </html>
  );
}
