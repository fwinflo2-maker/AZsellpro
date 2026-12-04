interface SpinnerProps {
  size?: number;
  className?: string;
}

/**
 * Indicateur de chargement inline pour les boutons d'action.
 * Anneau SVG à arc rotatif + léger pulse — adapté aux waits courts
 * (200 ms – 5 s, recommandation Material pour les actions indéterminées).
 */
export function Spinner({ size = 14, className }: SpinnerProps) {
  return (
    <svg
      className={`btn-spinner${className ? ` ${className}` : ""}`}
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      aria-hidden="true"
      focusable="false"
    >
      <circle cx="12" cy="12" r="9" stroke="currentColor" strokeOpacity="0.22" strokeWidth="2.6" />
      <circle
        cx="12" cy="12" r="9" stroke="currentColor" strokeWidth="2.6"
        strokeLinecap="round" strokeDasharray="42 15" className="btn-spinner-arc"
      />
    </svg>
  );
}
