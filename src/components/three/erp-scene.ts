/**
 * Scène 3D « cœur ERP » (Three.js / WebGL) — partagée par le splash de
 * démarrage (thème sombre) et la page de connexion (thème clair).
 *
 * Composition :
 *  - globe en points (réseau multi-agences) avec villes-agences lumineuses ;
 *  - arcs de synchronisation animés + impulsions de données entre agences ;
 *  - cartes « modules » en orbite (Ventes, Stocks, Comptabilité…) ;
 *  - anneau de barres 3D (CA en temps réel) sous le globe ;
 *  - anneaux orbitaux, champ de particules, parallaxe souris.
 *
 * Ce module est chargé dynamiquement (import()) : Three.js n'alourdit pas
 * le bundle des autres pages. Aucune ressource externe (textures générées
 * en canvas). Tout est libéré par `dispose()`.
 */
import * as THREE from "three";

export type ErpSceneTheme = "dark" | "light";

export interface ErpSceneOptions {
  theme: ErpSceneTheme;
  /** Mouvement réduit : rotation très lente, pas d'impulsions. */
  reducedMotion?: boolean;
  /** Échelle globale de la composition (1 = splash plein écran). */
  scale?: number;
  /** Décalage horizontal de la composition (unités scène). */
  offsetX?: number;
  /** Nombre de cartes modules en orbite (0 = aucune). */
  cards?: number;
}

export interface ErpSceneHandle {
  /** Progression 0..1 (splash) : les arcs/agences apparaissent au fil du démarrage. */
  setProgress(p: number): void;
  dispose(): void;
}

const PALETTE = {
  dark: {
    globe: 0x00e5ff,
    globe2: 0x2979ff,
    node: 0x00e676,
    hub: 0xffb800,
    arc: 0x00e5ff,
    pulse: 0xffffff,
    ring: 0x2979ff,
    bars: [0x2979ff, 0x00e5ff, 0xffb800],
    particles: 0x5fb8ff,
    cardBg: ["rgba(6,20,44,0.92)", "rgba(10,36,74,0.88)"],
    cardLine: "rgba(0,229,255,0.75)",
    cardText: "#eaf6ff",
    cardMuted: "#7fa6cc",
    blending: THREE.AdditiveBlending,
    glow: "rgba(0,229,255,0.55)",
  },
  light: {
    globe: 0x4f46e5,
    globe2: 0x0e9384,
    node: 0x0e9384,
    hub: 0xf59e0b,
    arc: 0x6366f1,
    pulse: 0x4f46e5,
    ring: 0x818cf8,
    bars: [0x6366f1, 0x14b8a6, 0xf59e0b],
    particles: 0x818cf8,
    cardBg: ["rgba(255,255,255,0.5)", "rgba(238,242,255,0.42)"],
    cardLine: "rgba(99,102,241,0.55)",
    cardText: "#0d1526",
    cardMuted: "#64748b",
    blending: THREE.NormalBlending,
    glow: "rgba(99,102,241,0.14)",
  },
} as const;

/** Agences (lat, lon) — Afrique de l'Ouest et Centrale (zone OHADA). */
const AGENCIES: { lat: number; lon: number; hub?: boolean }[] = [
  { lat: 4.05, lon: 9.7, hub: true }, // Douala
  { lat: 3.87, lon: 11.52 }, // Yaoundé
  { lat: 0.39, lon: 9.45 }, // Libreville
  { lat: -4.26, lon: 15.28 }, // Brazzaville
  { lat: -4.32, lon: 15.31 }, // Kinshasa
  { lat: 12.13, lon: 15.05 }, // N'Djamena
  { lat: 5.36, lon: -4.01, hub: true }, // Abidjan
  { lat: 14.72, lon: -17.47 }, // Dakar
  { lat: 6.37, lon: 2.39 }, // Cotonou
  { lat: 6.13, lon: 1.22 }, // Lomé
  { lat: 12.64, lon: -8.0 }, // Bamako
  { lat: 12.37, lon: -1.52 }, // Ouagadougou
  { lat: 13.51, lon: 2.11 }, // Niamey
  { lat: 4.36, lon: 18.56 }, // Bangui
];

const LINKS: [number, number][] = [
  [0, 1], [0, 2], [0, 3], [3, 4], [0, 5], [0, 6], [6, 7], [6, 8], [8, 9],
  [6, 10], [6, 11], [11, 12], [0, 13], [1, 13], [6, 0],
];

const MODULE_CARDS: { title: string; value: string; sub: string; glyph: string }[] = [
  { title: "VENTES", value: "+12,4 %", sub: "CA HT du mois", glyph: "▲" },
  { title: "STOCKS", value: "2 418", sub: "références suivies", glyph: "▦" },
  { title: "TRÉSORERIE", value: "48,2 M", sub: "FCFA disponibles", glyph: "◆" },
  { title: "COMPTABILITÉ", value: "SYSCOHADA", sub: "écritures auto", glyph: "Σ" },
  { title: "ACHATS", value: "37", sub: "commandes en cours", glyph: "⇄" },
  { title: "CAISSE POS", value: "Temps réel", sub: "multi-agences", glyph: "◉" },
  { title: "CLIENTS", value: "Portail", sub: "factures en ligne", glyph: "☰" },
  { title: "PILOTAGE", value: "KPI", sub: "tableaux de bord", glyph: "◔" },
];

const GLOBE_R = 1.6;

function latLonToVec(lat: number, lon: number, r: number) {
  const phi = ((90 - lat) * Math.PI) / 180;
  const theta = ((lon + 180) * Math.PI) / 180;
  return new THREE.Vector3(
    -r * Math.sin(phi) * Math.cos(theta),
    r * Math.cos(phi),
    r * Math.sin(phi) * Math.sin(theta),
  );
}

function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

function glowTexture(color: string) {
  const c = document.createElement("canvas");
  c.width = c.height = 128;
  const g = c.getContext("2d")!;
  const grd = g.createRadialGradient(64, 64, 0, 64, 64, 64);
  grd.addColorStop(0, color);
  grd.addColorStop(1, "rgba(0,0,0,0)");
  g.fillStyle = grd;
  g.fillRect(0, 0, 128, 128);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function cardTexture(theme: ErpSceneTheme, card: (typeof MODULE_CARDS)[number], index: number) {
  const pal = PALETTE[theme];
  const W = 512;
  const H = 288;
  const c = document.createElement("canvas");
  c.width = W;
  c.height = H;
  const g = c.getContext("2d")!;
  const bg = g.createLinearGradient(0, 0, W, H);
  bg.addColorStop(0, pal.cardBg[0]);
  bg.addColorStop(1, pal.cardBg[1]);
  roundRect(g, 6, 6, W - 12, H - 12, 34);
  g.fillStyle = bg;
  g.fill();
  g.lineWidth = 4;
  g.strokeStyle = pal.cardLine;
  g.stroke();

  const accent = ["#00e5ff", "#ffb800", "#00e676", "#2979ff"][index % 4];
  const accentLight = ["#4f46e5", "#0e9384", "#f59e0b", "#6366f1"][index % 4];
  const acc = theme === "dark" ? accent : accentLight;

  // pastille icône
  g.fillStyle = acc;
  g.globalAlpha = theme === "dark" ? 0.18 : 0.12;
  roundRect(g, 34, 34, 78, 78, 20);
  g.fill();
  g.globalAlpha = 1;
  g.fillStyle = acc;
  g.font = "700 46px system-ui, 'Segoe UI', sans-serif";
  g.textAlign = "center";
  g.textBaseline = "middle";
  g.fillText(card.glyph, 73, 75);

  g.textAlign = "left";
  g.textBaseline = "alphabetic";
  g.fillStyle = pal.cardMuted;
  g.font = "700 30px system-ui, 'Segoe UI', sans-serif";
  g.fillText(card.title, 134, 84);

  g.fillStyle = pal.cardText;
  g.font = "800 62px system-ui, 'Segoe UI', sans-serif";
  g.fillText(card.value, 34, 196);

  g.fillStyle = pal.cardMuted;
  g.font = "500 28px system-ui, 'Segoe UI', sans-serif";
  g.fillText(card.sub, 34, 244);

  // mini sparkline
  g.strokeStyle = acc;
  g.lineWidth = 5;
  g.lineCap = "round";
  g.beginPath();
  for (let i = 0; i <= 8; i++) {
    const x = 330 + i * 18;
    const y = 250 - (Math.sin(i * 0.9 + index) * 14 + i * 5);
    if (i === 0) g.moveTo(x, y);
    else g.lineTo(x, y);
  }
  g.stroke();

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

/** Vrai si le navigateur peut créer un contexte WebGL. */
export function webglAvailable(): boolean {
  try {
    const c = document.createElement("canvas");
    return Boolean(c.getContext("webgl2") || c.getContext("webgl"));
  } catch {
    return false;
  }
}

export function createErpScene(container: HTMLElement, opts: ErpSceneOptions): ErpSceneHandle {
  const pal = PALETTE[opts.theme];
  const reduced = Boolean(opts.reducedMotion);
  const scale = opts.scale ?? 1;
  const cardCount = Math.min(opts.cards ?? MODULE_CARDS.length, MODULE_CARDS.length);

  const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, powerPreference: "high-performance" });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.75));
  renderer.setClearColor(0x000000, 0);
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  const canvas = renderer.domElement;
  canvas.style.width = "100%";
  canvas.style.height = "100%";
  canvas.style.display = "block";
  canvas.setAttribute("aria-hidden", "true");
  container.appendChild(canvas);

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(38, 1, 0.1, 100);
  camera.position.set(0, 0.7, 9.2);

  const root = new THREE.Group();
  root.scale.setScalar(scale);
  root.position.x = opts.offsetX ?? 0;
  scene.add(root);

  const disposables: { dispose(): void }[] = [];
  const track = <T extends { dispose(): void }>(o: T) => {
    disposables.push(o);
    return o;
  };

  // ── Lumières (cartes et barres en MeshStandard) ─────────────────────────
  scene.add(new THREE.AmbientLight(0xffffff, opts.theme === "dark" ? 0.55 : 1.1));
  const key = new THREE.DirectionalLight(0xffffff, opts.theme === "dark" ? 1.2 : 1.4);
  key.position.set(4, 6, 6);
  scene.add(key);
  const rim = new THREE.PointLight(pal.globe, opts.theme === "dark" ? 18 : 6, 20);
  rim.position.set(-4, 2, -3);
  scene.add(rim);

  // ── Globe en points (répartition de Fibonacci) ───────────────────────────
  const globe = new THREE.Group();
  globe.rotation.z = 0.18;
  root.add(globe);

  const N = 1600;
  const gPos = new Float32Array(N * 3);
  const gCol = new Float32Array(N * 3);
  const c1 = new THREE.Color(pal.globe);
  const c2 = new THREE.Color(pal.globe2);
  const tmp = new THREE.Color();
  for (let i = 0; i < N; i++) {
    const y = 1 - (i / (N - 1)) * 2;
    const rr = Math.sqrt(1 - y * y);
    const th = Math.PI * (3 - Math.sqrt(5)) * i;
    gPos[i * 3] = Math.cos(th) * rr * GLOBE_R;
    gPos[i * 3 + 1] = y * GLOBE_R;
    gPos[i * 3 + 2] = Math.sin(th) * rr * GLOBE_R;
    tmp.copy(c1).lerp(c2, (y + 1) / 2);
    gCol[i * 3] = tmp.r;
    gCol[i * 3 + 1] = tmp.g;
    gCol[i * 3 + 2] = tmp.b;
  }
  const gGeo = track(new THREE.BufferGeometry());
  gGeo.setAttribute("position", new THREE.BufferAttribute(gPos, 3));
  gGeo.setAttribute("color", new THREE.BufferAttribute(gCol, 3));
  const gMat = track(new THREE.PointsMaterial({
    size: opts.theme === "dark" ? 0.035 : 0.04,
    vertexColors: true,
    transparent: true,
    opacity: opts.theme === "dark" ? 0.85 : 0.7,
    depthWrite: false,
    blending: pal.blending,
  }));
  globe.add(new THREE.Points(gGeo, gMat));

  // sphère intérieure (occlusion douce de la face arrière)
  const coreMat = track(new THREE.MeshBasicMaterial({
    color: opts.theme === "dark" ? 0x050b18 : 0xe8ebfb,
    transparent: true,
    opacity: opts.theme === "dark" ? 0.72 : 0.12,
  }));
  globe.add(new THREE.Mesh(track(new THREE.SphereGeometry(GLOBE_R * 0.985, 48, 32)), coreMat));

  // méridiens / parallèles fins
  const wireMat = track(new THREE.LineBasicMaterial({ color: pal.globe, transparent: true, opacity: opts.theme === "dark" ? 0.12 : 0.1 }));
  for (let k = 0; k < 6; k++) {
    const curve = new THREE.EllipseCurve(0, 0, GLOBE_R * 1.002, GLOBE_R * 1.002, 0, Math.PI * 2, false, 0);
    const geo = track(new THREE.BufferGeometry().setFromPoints(curve.getPoints(96)));
    const line = new THREE.LineLoop(geo, wireMat);
    line.rotation.y = (k / 6) * Math.PI;
    globe.add(line);
  }

  // halo atmosphérique
  const haloTex = track(glowTexture(pal.glow));
  const halo = new THREE.Sprite(track(new THREE.SpriteMaterial({ map: haloTex, transparent: true, depthWrite: false, blending: pal.blending })));
  halo.scale.setScalar(GLOBE_R * 4.2);
  root.add(halo);

  // ── Agences + arcs de synchronisation ───────────────────────────────────
  const nodeGeo = track(new THREE.SphereGeometry(0.045, 16, 12));
  const nodeMat = track(new THREE.MeshBasicMaterial({ color: pal.node }));
  const hubMat = track(new THREE.MeshBasicMaterial({ color: pal.hub }));
  const ringGeo = track(new THREE.RingGeometry(0.06, 0.085, 32));
  const nodeTex = track(glowTexture(opts.theme === "dark" ? "rgba(0,230,118,0.9)" : "rgba(14,147,132,0.55)"));
  const nodes: { mesh: THREE.Object3D; ring: THREE.Mesh; ringMat: THREE.MeshBasicMaterial; order: number }[] = [];
  AGENCIES.forEach((a, i) => {
    const p = latLonToVec(a.lat, a.lon, GLOBE_R * 1.01);
    const g = new THREE.Group();
    g.position.copy(p);
    const m = new THREE.Mesh(nodeGeo, a.hub ? hubMat : nodeMat);
    if (a.hub) m.scale.setScalar(1.5);
    g.add(m);
    const sp = new THREE.Sprite(track(new THREE.SpriteMaterial({ map: nodeTex, transparent: true, depthWrite: false, blending: pal.blending })));
    sp.scale.setScalar(a.hub ? 0.42 : 0.28);
    g.add(sp);
    const ringMat = track(new THREE.MeshBasicMaterial({ color: a.hub ? pal.hub : pal.node, transparent: true, opacity: 0.8, side: THREE.DoubleSide, depthWrite: false }));
    const ring = new THREE.Mesh(ringGeo, ringMat);
    ring.lookAt(p.clone().multiplyScalar(2));
    g.add(ring);
    globe.add(g);
    nodes.push({ mesh: g, ring, ringMat, order: i / AGENCIES.length });
  });

  const arcs: { line: THREE.Line; curve: THREE.CubicBezierCurve3; pulse: THREE.Mesh; speed: number; offset: number; order: number; count: number }[] = [];
  const pulseGeo = track(new THREE.SphereGeometry(0.03, 10, 8));
  const pulseMat = track(new THREE.MeshBasicMaterial({ color: pal.pulse }));
  LINKS.forEach(([a, b], i) => {
    const A = latLonToVec(AGENCIES[a].lat, AGENCIES[a].lon, GLOBE_R * 1.01);
    const B = latLonToVec(AGENCIES[b].lat, AGENCIES[b].lon, GLOBE_R * 1.01);
    const dist = A.distanceTo(B);
    const lift = GLOBE_R * 1.01 + 0.25 + dist * 0.55;
    const mid1 = A.clone().lerp(B, 0.25).normalize().multiplyScalar(lift);
    const mid2 = A.clone().lerp(B, 0.75).normalize().multiplyScalar(lift);
    const curve = new THREE.CubicBezierCurve3(A, mid1, mid2, B);
    const pts = curve.getPoints(64);
    const geo = track(new THREE.BufferGeometry().setFromPoints(pts));
    const mat = track(new THREE.LineBasicMaterial({ color: pal.arc, transparent: true, opacity: opts.theme === "dark" ? 0.75 : 0.6, blending: pal.blending, depthWrite: false }));
    const line = new THREE.Line(geo, mat);
    globe.add(line);
    const pulse = new THREE.Mesh(pulseGeo, pulseMat);
    globe.add(pulse);
    arcs.push({ line, curve, pulse, speed: 0.22 + (i % 5) * 0.05, offset: (i * 0.37) % 1, order: i / LINKS.length, count: pts.length });
  });

  // ── Anneaux orbitaux ───────────────────────────────────────────────────
  const orbitRings: THREE.Mesh[] = [];
  [
    { r: 2.25, tube: 0.006, rx: 1.25, ry: 0.2, op: 0.55 },
    { r: 2.55, tube: 0.004, rx: 1.05, ry: -0.5, op: 0.35 },
    { r: 2.05, tube: 0.003, rx: 1.9, ry: 0.9, op: 0.3 },
  ].forEach((o) => {
    const m = new THREE.Mesh(
      track(new THREE.TorusGeometry(o.r, o.tube, 6, 160)),
      track(new THREE.MeshBasicMaterial({ color: pal.ring, transparent: true, opacity: o.op, blending: pal.blending, depthWrite: false })),
    );
    m.rotation.x = o.rx;
    m.rotation.y = o.ry;
    root.add(m);
    orbitRings.push(m);
  });

  // satellites sur l'anneau principal
  const satGeo = track(new THREE.OctahedronGeometry(0.05));
  const satMat = track(new THREE.MeshBasicMaterial({ color: pal.hub }));
  const sats = [0, 1, 2].map(() => {
    const s = new THREE.Mesh(satGeo, satMat);
    orbitRings[0].add(s);
    return s;
  });

  // ── Anneau de barres 3D (CA par jour) ──────────────────────────────────
  const BARS = 56;
  const barGroup = new THREE.Group();
  barGroup.position.y = -2.15;
  root.add(barGroup);
  const barGeo = track(new THREE.BoxGeometry(0.07, 1, 0.07));
  barGeo.translate(0, 0.5, 0);
  // Couleur portée par instance (setColorAt) : matériau de base blanc.
  const barMat = track(new THREE.MeshStandardMaterial({
    color: 0xffffff,
    emissive: opts.theme === "dark" ? 0x1a3a66 : 0x000000,
    roughness: 0.35,
    metalness: 0.15,
    transparent: true,
    opacity: 0.92,
  }));
  const barMesh = new THREE.InstancedMesh(barGeo, barMat, BARS);
  for (let i = 0; i < BARS; i++) {
    barMesh.setColorAt(i, new THREE.Color(pal.bars[i % 7 === 0 ? 2 : i % 2]));
  }
  barGroup.add(barMesh);
  const baseDisc = new THREE.Mesh(
    track(new THREE.RingGeometry(1.55, 2.6, 96)),
    track(new THREE.MeshBasicMaterial({ color: pal.ring, transparent: true, opacity: opts.theme === "dark" ? 0.12 : 0.1, side: THREE.DoubleSide, depthWrite: false })),
  );
  baseDisc.rotation.x = -Math.PI / 2;
  barGroup.add(baseDisc);
  const dummy = new THREE.Object3D();

  // ── Cartes modules en orbite ───────────────────────────────────────────
  const cards: { mesh: THREE.Mesh; angle: number; y: number; mat: THREE.MeshBasicMaterial }[] = [];
  const cardGeo = track(new THREE.PlaneGeometry(1.15, 0.65));
  for (let i = 0; i < cardCount; i++) {
    const tex = track(cardTexture(opts.theme, MODULE_CARDS[i], i));
    const mat = track(new THREE.MeshBasicMaterial({ map: tex, transparent: true, side: THREE.DoubleSide, depthWrite: false }));
    const mesh = new THREE.Mesh(cardGeo, mat);
    root.add(mesh);
    cards.push({ mesh, mat, angle: (i / cardCount) * Math.PI * 2, y: (i % 2 === 0 ? 0.55 : -0.45) + (i % 3) * 0.12 });
  }

  // ── Champ de particules ────────────────────────────────────────────────
  const P = 700;
  const pPos = new Float32Array(P * 3);
  for (let i = 0; i < P; i++) {
    pPos[i * 3] = (Math.random() - 0.5) * 22;
    pPos[i * 3 + 1] = (Math.random() - 0.5) * 12;
    pPos[i * 3 + 2] = (Math.random() - 0.5) * 14 - 3;
  }
  const pGeo = track(new THREE.BufferGeometry());
  pGeo.setAttribute("position", new THREE.BufferAttribute(pPos, 3));
  const particles = new THREE.Points(pGeo, track(new THREE.PointsMaterial({
    color: pal.particles,
    size: 0.03,
    transparent: true,
    opacity: opts.theme === "dark" ? 0.55 : 0.35,
    depthWrite: false,
    blending: pal.blending,
  })));
  scene.add(particles);

  // ── Taille, souris, visibilité ─────────────────────────────────────────
  const resize = () => {
    const w = Math.max(1, container.clientWidth);
    const h = Math.max(1, container.clientHeight);
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    // garde la composition entière dans les cadres étroits
    camera.position.z = camera.aspect < 1 ? 9.2 / Math.max(0.55, camera.aspect) : 9.2;
    camera.updateProjectionMatrix();
  };
  resize();
  const ro = new ResizeObserver(resize);
  ro.observe(container);

  const mouse = { x: 0, y: 0, tx: 0, ty: 0 };
  const onMove = (e: PointerEvent) => {
    mouse.tx = (e.clientX / window.innerWidth) * 2 - 1;
    mouse.ty = (e.clientY / window.innerHeight) * 2 - 1;
  };
  if (!reduced) window.addEventListener("pointermove", onMove, { passive: true });

  let progress = 1;
  let shownProgress = 0;
  let raf = 0;
  let running = true;
  const clock = new THREE.Clock();

  const frame = () => {
    if (!running) return;
    raf = requestAnimationFrame(frame);
    if (document.hidden) return;
    const t = clock.getElapsedTime();
    const speed = reduced ? 0.15 : 1;

    shownProgress += (progress - shownProgress) * 0.06;
    // intro : la composition « s'assemble »
    const intro = Math.min(1, t / 1.6);
    const ease = 1 - Math.pow(1 - intro, 3);
    root.scale.setScalar(scale * (0.82 + 0.18 * ease));
    gMat.opacity = (opts.theme === "dark" ? 0.85 : 0.7) * ease;

    // Afrique (zone OHADA) face caméra, avec un balancement lent
    globe.rotation.y = -Math.PI / 2 + 0.12 + Math.sin(t * 0.16 * speed) * (reduced ? 0.12 : 0.6);
    orbitRings[0].rotation.z = t * 0.25 * speed;
    orbitRings[1].rotation.z = -t * 0.18 * speed;
    orbitRings[2].rotation.z = t * 0.12 * speed;
    sats.forEach((s, i) => {
      const a = t * 0.6 * speed + (i * Math.PI * 2) / 3;
      s.position.set(Math.cos(a) * 2.25, Math.sin(a) * 2.25, 0);
      s.rotation.set(t, t * 1.3, 0);
    });

    // agences et arcs révélés avec la progression
    nodes.forEach((n) => {
      const on = shownProgress >= n.order * 0.9;
      n.mesh.visible = on;
      const k = ((t * 0.8 + n.order * 3) % 1);
      n.ring.scale.setScalar(1 + k * 2.2);
      n.ringMat.opacity = 0.8 * (1 - k);
    });
    arcs.forEach((a) => {
      const local = Math.max(0, Math.min(1, (shownProgress - a.order * 0.85) / 0.15));
      a.line.geometry.setDrawRange(0, Math.floor(a.count * local));
      a.pulse.visible = local >= 1 && !reduced;
      if (a.pulse.visible) {
        const u = (t * a.speed + a.offset) % 1;
        a.pulse.position.copy(a.curve.getPointAt(u));
      }
    });

    // barres : courbe de CA « vivante »
    for (let i = 0; i < BARS; i++) {
      const ang = (i / BARS) * Math.PI * 2;
      const h = 0.18 + 0.5 * (0.5 + 0.5 * Math.sin(ang * 3 + t * 1.4 * speed)) * (0.6 + 0.4 * Math.sin(ang * 7 - t * speed)) + (i % 7 === 0 ? 0.25 : 0);
      dummy.position.set(Math.cos(ang) * 2.1, 0, Math.sin(ang) * 2.1);
      dummy.rotation.set(0, -ang, 0);
      dummy.scale.set(1, h * ease, 1);
      dummy.updateMatrix();
      barMesh.setMatrixAt(i, dummy.matrix);
    }
    barMesh.instanceMatrix.needsUpdate = true;
    barGroup.rotation.y = t * 0.08 * speed;

    // cartes en orbite, toujours face caméra
    cards.forEach((c, i) => {
      const a = c.angle + t * 0.16 * speed;
      const R = 3.25;
      c.mesh.position.set(Math.cos(a) * R, c.y + Math.sin(t * 0.9 + i) * 0.08, Math.sin(a) * R * 0.75);
      c.mesh.quaternion.copy(camera.quaternion);
      // plus discrètes quand elles passent derrière le globe
      const front = (Math.sin(a) + 1) / 2;
      c.mat.opacity = (0.35 + 0.65 * front) * ease;
      c.mesh.scale.setScalar(0.85 + 0.25 * front);
      c.mesh.renderOrder = front > 0.5 ? 10 : 0;
    });

    particles.rotation.y = t * 0.015 * speed;

    mouse.x += (mouse.tx - mouse.x) * 0.04;
    mouse.y += (mouse.ty - mouse.y) * 0.04;
    camera.position.x = mouse.x * 0.6;
    camera.position.y = 0.7 - mouse.y * 0.4;
    camera.lookAt(root.position.x * 0.3, -0.1, 0);

    renderer.render(scene, camera);
  };
  frame();

  return {
    setProgress(p: number) {
      progress = Math.max(0, Math.min(1, p));
    },
    dispose() {
      running = false;
      cancelAnimationFrame(raf);
      ro.disconnect();
      window.removeEventListener("pointermove", onMove);
      barMesh.dispose();
      disposables.forEach((d) => d.dispose());
      renderer.dispose();
      renderer.forceContextLoss();
      canvas.remove();
    },
  };
}
