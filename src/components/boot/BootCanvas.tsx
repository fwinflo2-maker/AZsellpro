"use client";

import { useEffect, useRef } from "react";
import { splashConfig } from "@/splash.config";

/**
 * Fond animé du splash : grille en perspective, particules de données,
 * réseau de nœuds (parallaxe souris), carte d'Afrique Centrale en points
 * avec arcs de synchronisation, et colonnes de chiffres en cascade.
 * Canvas 2D — aucun asset externe, nettoyage complet au démontage.
 */

const CYAN = "0,229,255";
const BLUE = "41,121,255";
const AMBER = "255,184,0";
const GREEN = "0,230,118";

const GLYPHS = ["0", "1", "7", "9", "%", "₣", "XAF", "FCFA", "Σ", "Δ", "π", "λ", "§", "€"];

/* Coordonnées approximatives (lon, lat) — Afrique Centrale élargie. */
const MAP_POLYGON: [number, number][] = [
  [8.8, -3.5], [9.6, 0.8], [11, 2.2], [12.6, 2.6], [14, 4.2], [16, 6.5],
  [18, 8.5], [20, 10.5], [22.5, 12], [25, 13.5], [28, 15.5], [30.5, 18],
  [30.5, 12], [28.5, 8], [26.5, 4], [24.5, 0], [22.5, -4], [20.5, -8],
  [18.5, -12], [16.5, -12.5], [14.5, -10.5], [12.5, -8], [10.5, -6], [8.8, -5],
];

const CITIES: { name: string; lon: number; lat: number; hub: boolean }[] = [
  { name: "Douala", lon: 9.7, lat: 4.05, hub: false },
  { name: "Libreville", lon: 9.45, lat: 0.39, hub: false },
  { name: "Yaoundé", lon: 11.52, lat: 3.87, hub: false },
  { name: "Brazzaville", lon: 15.28, lat: -4.26, hub: true },
  { name: "Kinshasa", lon: 15.31, lat: -4.32, hub: true },
  { name: "N'Djamena", lon: 15.05, lat: 12.13, hub: false },
];

const ARCS: [number, number][] = [
  [2, 3], [2, 4], [3, 4], [3, 5], [4, 5], [2, 0], [0, 1], [5, 2], [3, 5],
];

/* Projection equirectangulaire simplifiée sur la boîte de la carte. */
function project(lon: number, lat: number, box: { x: number; y: number; w: number; h: number }) {
  const LON_MIN = 5, LON_MAX = 32, LAT_MIN = -16, LAT_MAX = 20;
  return {
    x: box.x + ((lon - LON_MIN) / (LON_MAX - LON_MIN)) * box.w,
    y: box.y + (1 - (lat - LAT_MIN) / (LAT_MAX - LAT_MIN)) * box.h,
  };
}

function pointInPolygon(lon: number, lat: number): boolean {
  let inside = false;
  for (let i = 0, j = MAP_POLYGON.length - 1; i < MAP_POLYGON.length; j = i++) {
    const [xi, yi] = MAP_POLYGON[i];
    const [xj, yj] = MAP_POLYGON[j];
    if (yi > lat !== yj > lat && lon < ((xj - xi) * (lat - yi)) / (yj - yi) + xi) {
      inside = !inside;
    }
  }
  return inside;
}

interface Particle { x: number; y: number; vx: number; vy: number; r: number; a: number; }
interface Node { x: number; y: number; vx: number; vy: number; r: number; amber: boolean; phase: number; }
interface Column { x: number; speed: number; chars: { ch: string; y: number; a: number }[]; }

export default function BootCanvas({ reducedMotion }: { reducedMotion: boolean }) {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    // Alias typés non-null : le narrowing ne se propage pas dans les
    // fonctions imbriquées (déclarations hoistées).
    const cvs: HTMLCanvasElement = canvas;
    const g: CanvasRenderingContext2D = ctx;

    const area = window.innerWidth * window.innerHeight;
    const density = splashConfig.particleDensity;
    const scale = area > 2_400_000 ? 0.7 : area > 1_400_000 ? 0.85 : 1;

    let w = 0, h = 0, raf = 0, running = true;
    const mouse = { x: 0, y: 0, tx: 0, ty: 0 };
    const particles: Particle[] = [];
    const nodes: Node[] = [];
    const columns: Column[] = [];
    let mapDots: { x: number; y: number }[] = [];
    let lastTime = 0;

    const rand = (a: number, b: number) => a + Math.random() * (b - a);

    function resize() {
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      w = window.innerWidth;
      h = window.innerHeight;
      cvs.width = Math.round(w * dpr);
      cvs.height = Math.round(h * dpr);
      cvs.style.width = `${w}px`;
      cvs.style.height = `${h}px`;
      g.setTransform(dpr, 0, 0, dpr, 0, 0);
      seed();
    }

    function seed() {
      particles.length = 0;
      nodes.length = 0;
      columns.length = 0;
      mapDots = [];

      const pCount = Math.round(70 * density * scale);
      for (let i = 0; i < pCount; i++) {
        particles.push({
          x: rand(0, w), y: rand(0, h),
          vx: rand(-0.08, 0.08), vy: rand(-0.22, -0.05),
          r: rand(0.6, 1.8), a: rand(0.15, 0.6),
        });
      }

      const nCount = Math.round(42 * density * scale);
      for (let i = 0; i < nCount; i++) {
        nodes.push({
          x: rand(w * 0.05, w * 0.95), y: rand(h * 0.08, h * 0.6),
          vx: rand(-0.12, 0.12), vy: rand(-0.08, 0.08),
          r: rand(1, 2.4), amber: Math.random() < 0.22, phase: rand(0, Math.PI * 2),
        });
      }

      const cCount = splashConfig.dataColumns;
      for (let i = 0; i < cCount; i++) {
        const len = Math.floor(rand(8, 22));
        columns.push({
          x: rand(0, w),
          speed: rand(0.4, 1.4),
          chars: Array.from({ length: len }, () => ({
            ch: GLYPHS[Math.floor(Math.random() * GLYPHS.length)],
            y: rand(-h, 0),
            a: rand(0.04, 0.14),
          })),
        });
      }

      if (splashConfig.showMap) {
        // Nuage de points "terre" : échantillonnage du polygone.
        const box = mapBox();
        const stepX = Math.max(7, box.w / 90);
        const stepY = Math.max(7, box.h / 60);
        for (let px = box.x; px < box.x + box.w; px += stepX) {
          for (let py = box.y; py < box.y + box.h; py += stepY) {
            // conversion inverse approximative pixel → lon/lat
            const lon = 5 + ((px - box.x) / box.w) * 27;
            const lat = 20 - ((py - box.y) / box.h) * 36;
            if (pointInPolygon(lon, lat) && Math.random() < 0.82) {
              mapDots.push({ x: px + rand(-1.5, 1.5), y: py + rand(-1.5, 1.5) });
            }
          }
        }
      }
    }

    function mapBox() {
      const mw = Math.min(w * 0.34, 520);
      return { x: w * 0.07, y: h * 0.3, w: mw, h: mw * 0.78 };
    }

    /* ── Calques ─────────────────────────────────────────────────────── */

    function drawGrid(time: number) {
      const horizon = h * 0.64;
      const cx = w / 2;
      g.save();
      g.strokeStyle = `rgba(${CYAN},0.07)`;
      g.lineWidth = 1;
      // Rayons vers le point de fuite
      const rays = 18;
      for (let i = 0; i < rays; i++) {
        const spread = (i / (rays - 1) - 0.5) * w * 1.4;
        g.beginPath();
        g.moveTo(cx + spread * 0.06, horizon);
        g.lineTo(cx + spread, h + 40);
        g.stroke();
      }
      // Lignes horizontales défilantes (accélération perspective)
      const rows = 12;
      const speed = (time / 1000) * 0.12;
      for (let i = 0; i < rows; i++) {
        const p = ((i / rows + speed) % 1);
        const y = horizon + Math.pow(p, 2.4) * (h - horizon + 40);
        const alpha = 0.03 + p * 0.09;
        g.strokeStyle = `rgba(${CYAN},${alpha})`;
        g.beginPath();
        g.moveTo(0, y);
        g.lineTo(w, y);
        g.stroke();
      }
      g.restore();
    }

    function drawDataColumns() {
      g.save();
      g.font = "11px 'JetBrains Mono', monospace";
      g.textAlign = "center";
      for (const col of columns) {
        for (const c of col.chars) {
          const speed = col.speed * (0.5 + (c.y % 7) * 0.14);
          c.y += speed;
          if (c.y > h + 20) {
            c.y = rand(-80, -10);
            c.ch = GLYPHS[Math.floor(Math.random() * GLYPHS.length)];
            c.a = rand(0.04, 0.14);
          }
          const fade = Math.min(1, (h - c.y) / (h * 0.4));
          g.fillStyle = `rgba(${CYAN},${(c.a * fade).toFixed(3)})`;
          g.fillText(c.ch, col.x, c.y);
        }
      }
      g.restore();
    }

    function drawParticles(dt: number) {
      g.save();
      for (const p of particles) {
        p.x += p.vx * dt * 0.06;
        p.y += p.vy * dt * 0.06;
        if (p.y < -4) { p.y = h + 4; p.x = rand(0, w); }
        if (p.x < -4) p.x = w + 4;
        if (p.x > w + 4) p.x = -4;
        g.fillStyle = `rgba(${CYAN},${p.a})`;
        g.beginPath();
        g.arc(p.x, p.y, p.r, 0, Math.PI * 2);
        g.fill();
      }
      g.restore();
    }

    function drawNetwork(dt: number, time: number) {
      const px = mouse.x * 14, py = mouse.y * 10;
      const linkDist = Math.min(w, h) * 0.14;
      g.save();
      for (const n of nodes) {
        n.x += n.vx * dt * 0.05;
        n.y += n.vy * dt * 0.05;
        if (n.x < -20) n.x = w + 20;
        if (n.x > w + 20) n.x = -20;
        if (n.y < -20) n.y = h * 0.6;
        if (n.y > h * 0.62) n.y = -20;
      }
      // Liaisons
      g.lineWidth = 1;
      for (let i = 0; i < nodes.length; i++) {
        for (let j = i + 1; j < nodes.length; j++) {
          const a = nodes[i], b = nodes[j];
          const dx = a.x - b.x, dy = a.y - b.y;
          const d = Math.hypot(dx, dy);
          if (d < linkDist) {
            const alpha = (1 - d / linkDist) * 0.16;
            g.strokeStyle = `rgba(${BLUE},${alpha})`;
            g.beginPath();
            g.moveTo(a.x + px * 0.4, a.y + py * 0.4);
            g.lineTo(b.x + px * 0.4, b.y + py * 0.4);
            g.stroke();
          }
        }
      }
      // Nœuds
      for (const n of nodes) {
        const pulse = n.amber ? 0.55 + 0.45 * Math.sin(time / 500 + n.phase) : 1;
        const color = n.amber ? AMBER : CYAN;
        const x = n.x + px * (n.amber ? 0.7 : 0.4);
        const y = n.y + py * (n.amber ? 0.7 : 0.4);
        g.fillStyle = `rgba(${color},${(0.75 * pulse).toFixed(3)})`;
        g.beginPath();
        g.arc(x, y, n.r * pulse, 0, Math.PI * 2);
        g.fill();
        if (n.amber) {
          g.strokeStyle = `rgba(${AMBER},${(0.3 * pulse).toFixed(3)})`;
          g.beginPath();
          g.arc(x, y, n.r * 3.2 * pulse, 0, Math.PI * 2);
          g.stroke();
        }
      }
      g.restore();
    }

    function drawMap(time: number) {
      if (!splashConfig.showMap || mapDots.length === 0) return;
      const box = mapBox();
      const px = mouse.x * -8, py = mouse.y * -6;
      g.save();
      g.translate(px, py);

      // Points "terre"
      g.fillStyle = `rgba(${BLUE},0.34)`;
      for (const d of mapDots) {
        g.fillRect(d.x - 0.8, d.y - 0.8, 1.7, 1.7);
      }

      // Cadre + grille de la carte
      g.strokeStyle = `rgba(${CYAN},0.14)`;
      g.strokeRect(box.x - 8, box.y - 8, box.w + 16, box.h + 16);
      g.strokeStyle = `rgba(${CYAN},0.05)`;
      for (let gx = box.x; gx <= box.x + box.w; gx += box.w / 6) {
        g.beginPath(); g.moveTo(gx, box.y - 8); g.lineTo(gx, box.y + box.h + 8); g.stroke();
      }
      for (let gy = box.y; gy <= box.y + box.h; gy += box.h / 4) {
        g.beginPath(); g.moveTo(box.x - 8, gy); g.lineTo(box.x + box.w + 8, gy); g.stroke();
      }

      const cityPos = CITIES.map((c) => ({ ...c, ...project(c.lon, c.lat, box) }));

      // Arcs animés entre agences
      g.save();
      g.setLineDash([5, 7]);
      for (const [ai, bi] of ARCS) {
        const A = cityPos[ai], B = cityPos[bi];
        const mx = (A.x + B.x) / 2;
        const my = Math.min(A.y, B.y) - Math.abs(A.x - B.x) * 0.18 - 20;
        const phase = ((time / 2600) + ai * 0.37 + bi * 0.11) % 1;
        const alpha = 0.28 + 0.2 * Math.sin(time / 700 + ai + bi);
        g.strokeStyle = `rgba(${CYAN},${Math.max(0.08, alpha).toFixed(3)})`;
        g.lineDashOffset = -time / 40;
        g.beginPath();
        g.moveTo(A.x, A.y);
        g.quadraticCurveTo(mx, my, B.x, B.y);
        g.stroke();

        // Point lumineux voyageant le long de l'arc
        const t = phase;
        const ix = (1 - t) * (1 - t) * A.x + 2 * (1 - t) * t * mx + t * t * B.x;
        const iy = (1 - t) * (1 - t) * A.y + 2 * (1 - t) * t * my + t * t * B.y;
        g.setLineDash([]);
        g.fillStyle = `rgba(${GREEN},0.95)`;
        g.shadowColor = `rgba(${GREEN},0.9)`;
        g.shadowBlur = 10;
        g.beginPath();
        g.arc(ix, iy, 2, 0, Math.PI * 2);
        g.fill();
        g.shadowBlur = 0;
        g.setLineDash([5, 7]);
      }
      g.restore();

      // Villes
      for (const c of cityPos) {
        const pulse = 0.6 + 0.4 * Math.sin(time / 600 + c.lon);
        const color = c.hub ? AMBER : CYAN;
        g.fillStyle = `rgba(${color},${(0.9).toFixed(2)})`;
        g.shadowColor = `rgba(${color},0.9)`;
        g.shadowBlur = c.hub ? 14 * pulse : 8;
        g.beginPath();
        g.arc(c.x, c.y, c.hub ? 3.4 : 2.4, 0, Math.PI * 2);
        g.fill();
        g.shadowBlur = 0;
        g.strokeStyle = `rgba(${color},${(0.5 * pulse).toFixed(2)})`;
        g.beginPath();
        g.arc(c.x, c.y, (c.hub ? 8 : 6) * pulse, 0, Math.PI * 2);
        g.stroke();
        g.fillStyle = `rgba(215,230,245,0.5)`;
        g.font = "9px 'JetBrains Mono', monospace";
        g.textAlign = "left";
        g.fillText(c.name.toUpperCase(), c.x + 8, c.y + 3);
      }
      g.restore();
    }

    function draw(time: number) {
      g.clearRect(0, 0, w, h);
      const dt = Math.min(50, time - lastTime);
      lastTime = time;
      mouse.x += (mouse.tx - mouse.x) * 0.05;
      mouse.y += (mouse.ty - mouse.y) * 0.05;

      drawGrid(time);
      drawDataColumns();
      drawMap(time);
      drawParticles(dt);
      drawNetwork(dt, time);
    }

    function frame(now: number) {
      if (!running) return;
      draw(now);
      raf = requestAnimationFrame(frame);
    }

    function onMouse(e: MouseEvent) {
      mouse.tx = (e.clientX / w) * 2 - 1;
      mouse.ty = (e.clientY / h) * 2 - 1;
    }

    resize();
    window.addEventListener("resize", resize);
    window.addEventListener("mousemove", onMouse, { passive: true });

    if (reducedMotion) {
      draw(3000); // image statique
    } else {
      raf = requestAnimationFrame(frame);
    }

    return () => {
      running = false;
      cancelAnimationFrame(raf);
      window.removeEventListener("resize", resize);
      window.removeEventListener("mousemove", onMouse);
    };
  }, [reducedMotion]);

  return <canvas ref={canvasRef} className="sp-canvas" aria-hidden="true" />;
}
