"use client";

/**
 * Hologramme central : anneaux rotatifs (CSS), radar à balayage,
 * et mini-instruments SVG — courbe de tendance, histogramme, jauge circulaire.
 * Les tracés "se dessinent" en continu via des animations CSS sur
 * stroke-dashoffset / transform.
 */
export default function HoloCore() {
  return (
    <div className="sp-holo" aria-hidden="true">
      <div className="sp-ring sp-ring--1" />
      <div className="sp-ring sp-ring--2" />
      <div className="sp-ring sp-ring--3" />
      <div className="sp-ring sp-ring--4" />
      <div className="sp-radar" />
      <div className="sp-holo-core" />

      <svg className="sp-holo-svg" viewBox="0 0 200 200">
        {/* Courbe de tendance (tracé progressif infini) */}
        <path
          className="sp-spark"
          d="M 18 150 C 40 140, 52 120, 70 118 S 105 96, 122 92 S 160 60, 182 44"
          fill="none"
          stroke="var(--sp-cyan)"
          strokeWidth="1.6"
          strokeLinecap="round"
          pathLength={1}
        />
        <path
          className="sp-spark sp-spark--2"
          d="M 18 160 C 44 158, 60 138, 82 134 S 120 116, 140 108 S 168 88, 184 78"
          fill="none"
          stroke="var(--sp-blue)"
          strokeWidth="1.2"
          strokeLinecap="round"
          pathLength={1}
          opacity="0.55"
        />

        {/* Histogramme */}
        <g className="sp-histo" stroke="none">
          {[0, 1, 2, 3, 4, 5, 6].map((i) => (
            <rect
              key={i}
              className="sp-histo-bar"
              x={30 + i * 12}
              y={168}
              width="7"
              height={10 + ((i * 37) % 46)}
              rx="1"
              fill={i % 3 === 0 ? "var(--sp-amber)" : "var(--sp-blue)"}
              opacity="0.7"
              style={{ animationDelay: `${i * 0.18}s` }}
            />
          ))}
        </g>

        {/* Jauge circulaire */}
        <g transform="translate(158,158)">
          <circle r="15" fill="none" stroke="rgb(0 229 255 / 15%)" strokeWidth="3" />
          <circle
            className="sp-gauge"
            r="15"
            fill="none"
            stroke="var(--sp-green)"
            strokeWidth="3"
            strokeLinecap="round"
            pathLength={1}
            transform="rotate(-90)"
          />
        </g>
      </svg>
    </div>
  );
}
