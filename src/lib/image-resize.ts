// Redimensionnement d'images côté navigateur avant envoi au serveur
// (logo, bannière d'en-tête, photo de profil) : on stocke une data-URI
// compacte plutôt que le fichier d'origine.

export interface ResizeOptions {
  maxW: number;
  maxH: number;
  /** "image/png" conserve la transparence (logos) ; "image/jpeg" compresse mieux (photos). */
  type?: "image/png" | "image/jpeg";
  quality?: number;
  /** Recadrage carré centré (photos de profil). */
  square?: boolean;
}

export function fileToResizedDataUri(file: File, opts: ResizeOptions): Promise<string> {
  return new Promise((resolve, reject) => {
    if (!file.type.startsWith("image/")) return reject(new Error("Choisissez une image (PNG, JPEG ou WebP)."));
    if (file.size > 8 * 1024 * 1024) return reject(new Error("L'image ne doit pas dépasser 8 Mo."));
    const reader = new FileReader();
    reader.onerror = () => reject(new Error("Impossible de lire le fichier."));
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error("Format d'image non pris en charge."));
      img.onload = () => {
        let sx = 0, sy = 0, sw = img.width, sh = img.height;
        if (opts.square) {
          const side = Math.min(img.width, img.height);
          sx = (img.width - side) / 2;
          sy = (img.height - side) / 2;
          sw = sh = side;
        }
        const scale = Math.min(1, opts.maxW / sw, opts.maxH / sh);
        const w = Math.max(1, Math.round(sw * scale));
        const h = Math.max(1, Math.round(sh * scale));
        const canvas = document.createElement("canvas");
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext("2d");
        if (!ctx) return reject(new Error("Canvas indisponible."));
        const type = opts.type ?? "image/png";
        if (type === "image/jpeg") {
          ctx.fillStyle = "#fff";
          ctx.fillRect(0, 0, w, h);
        }
        ctx.drawImage(img, sx, sy, sw, sh, 0, 0, w, h);
        resolve(canvas.toDataURL(type, opts.quality ?? 0.85));
      };
      img.src = String(reader.result ?? "");
    };
    reader.readAsDataURL(file);
  });
}
