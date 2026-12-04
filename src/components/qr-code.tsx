"use client";

import { useEffect, useState } from "react";
import QRCode from "qrcode";

/** QR code PNG (data URL) généré côté client — pour otpauth:// et autres liens. */
export function QrCode({ value, size = 168, dark = "#0f172a", light = "#ffffff" }: {
  value: string;
  size?: number;
  dark?: string;
  light?: string;
}) {
  const [src, setSrc] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    QRCode.toDataURL(value, { width: size * 2, margin: 1, color: { dark, light } })
      .then((url) => { if (alive) setSrc(url); })
      .catch(() => { if (alive) setSrc(null); });
    return () => { alive = false; };
  }, [value, size, dark, light]);

  if (!src) {
    return <div style={{ width: size, height: size, borderRadius: 10, background: "var(--line)", opacity: 0.4 }} />;
  }
  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      src={src}
      width={size}
      height={size}
      alt="Code QR de configuration"
      style={{ display: "block", borderRadius: 10, border: "1px solid var(--line)", background: light }}
    />
  );
}
