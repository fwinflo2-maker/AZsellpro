"use client";

import { useState, type InputHTMLAttributes } from "react";
import { Eye, EyeOff } from "lucide-react";

/**
 * Champ mot de passe avec bouton « œil » (afficher / masquer la saisie).
 * Remplace `<input type="password">` : mêmes props, même style.
 */
export function PasswordInput({ style, className, ...props }: Omit<InputHTMLAttributes<HTMLInputElement>, "type">) {
  const [visible, setVisible] = useState(false);
  return (
    <span className="pwd-field">
      <input {...props} className={className} type={visible ? "text" : "password"} style={{ ...style, paddingRight: 40, width: style?.width ?? "100%" }} />
      <button
        type="button"
        className="pwd-eye"
        tabIndex={-1}
        onClick={() => setVisible((v) => !v)}
        aria-label={visible ? "Masquer le mot de passe" : "Afficher le mot de passe"}
        title={visible ? "Masquer le mot de passe" : "Afficher le mot de passe"}
      >
        {visible ? <EyeOff size={15} /> : <Eye size={15} />}
      </button>
    </span>
  );
}
