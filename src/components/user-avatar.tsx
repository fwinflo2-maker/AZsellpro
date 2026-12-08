// Pastille de profil : photo si disponible, sinon initiales colorées.
// Composant sans état, utilisable côté serveur et client.

const PALETTE = ["#2563eb", "#0d9488", "#7c3aed", "#db2777", "#ea580c", "#16a34a", "#0891b2", "#b45309"];

function colorFor(name: string) {
  let h = 0;
  for (const c of name) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  return PALETTE[h % PALETTE.length];
}

export function UserAvatar({ name, src, size = 36, className = "" }: { name: string; src?: string | null; size?: number; className?: string }) {
  const text = name.split(/\s+/).filter(Boolean).slice(0, 2).map((p) => p[0]).join("").toUpperCase() || "U";
  return (
    <span
      className={`user-avatar ${className}`}
      style={{ width: size, height: size, fontSize: Math.round(size * 0.38), background: src ? "#e2e8f0" : colorFor(name) }}
      aria-hidden="true"
    >
      {src ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={src} alt="" />
      ) : text}
    </span>
  );
}
