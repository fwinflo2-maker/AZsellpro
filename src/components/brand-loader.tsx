import Image from "next/image";

export function BrandLoader({ label = "Chargement…" }: { label?: string }) {
  return (
    <div className="az-loader" role="status" aria-live="polite">
      <div className="az-loader-card">
        <div className="az-loader-logo-wrap">
          <Image
            src="/logo.jpg"
            alt="AZsellpro+"
            width={76}
            height={42}
            className="az-loader-logo"
            priority
          />
        </div>
        <div className="az-loader-name">
          AZsellpro<span>+</span>
        </div>
        <div className="az-loader-bar" aria-hidden="true">
          <i />
        </div>
        <div className="az-loader-label">{label}</div>
      </div>
    </div>
  );
}
