import { MODULES, type ModuleKey } from "@/lib/nav";
import { MODULE_FEATURES } from "@/lib/module-content";

export function ModulePage({ moduleKey, children }: { moduleKey: ModuleKey; children?: React.ReactNode }) {
  const mod = MODULES.find((m) => m.key === moduleKey)!;
  const features = MODULE_FEATURES[moduleKey];

  const ModIcon = mod.icon;

  return (
    <div className="page-stack" data-mod={moduleKey} style={{ display: "flex", flexDirection: "column", gap: 20 }}>
      <section className="module-hero">
        <span className="mh-icon"><ModIcon size={21} strokeWidth={1.8} /></span>
        <span className="eyebrow">{mod.caption}</span>
        <h2>{mod.label}</h2>
        <p>{mod.description}</p>
      </section>

      {children}

      <section className="grid" style={{ gridTemplateColumns: "repeat(auto-fit, minmax(280px, 1fr))" }}>
        {features.map((f) => {
          const FIcon = f.icon;
          return (
            <article className="feature-tile" key={f.title}>
              <span className="ft-icon"><FIcon size={17} strokeWidth={1.9} /></span>
              <div>
                <b>{f.title}</b>
                <small>{f.text}</small>
              </div>
            </article>
          );
        })}
      </section>

    </div>
  );
}
