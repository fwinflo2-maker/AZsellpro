import Link from "next/link";

const ITEMS = [
  { href: "/comptabilite/journal", label: "Écritures", key: "ecritures" },
  { href: "/comptabilite/saisie", label: "Saisie", key: "saisie" },
  { href: "/comptabilite/dsf", label: "États DSF", key: "dsf" },
  { href: "/comptabilite/revision", label: "Révision", key: "revision" },
] as const;

/** Navigation unifiée des 3 espaces comptables : écritures, liasse DSF, révision. */
export function ComptaNav({ current }: { current: (typeof ITEMS)[number]["key"] }) {
  return (
    <nav className="seg" aria-label="Sections comptabilité">
      {ITEMS.map((i) => (
        <Link
          key={i.key}
          href={i.href}
          className={current === i.key ? "is-active" : undefined}
          aria-current={current === i.key ? "page" : undefined}
        >
          {i.label}
        </Link>
      ))}
    </nav>
  );
}
