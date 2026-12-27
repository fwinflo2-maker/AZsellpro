"use client";

// Carillon doux d'une alerte, répété tant qu'elle n'est pas traitée.
// Le navigateur refuse tout son avant un premier geste : dans ce cas il
// commence au premier clic ou à la première touche.

const EVERY_MS = 8000;

export function playAlertSound({ repeat = true }: { repeat?: boolean } = {}): () => void {
  const Ctor = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!Ctor) return () => {};
  const ctx = new Ctor();
  let timer: ReturnType<typeof setInterval> | undefined;
  let started = false;
  let stopped = false;
  const events = ["pointerdown", "keydown"] as const;
  const unlisten = () => events.forEach((e) => window.removeEventListener(e, start));

  // Deux notes rondes (do, mi), montée et extinction progressives, volume bas.
  const chime = () => {
    if (stopped || ctx.state !== "running") return;
    [523.25, 659.25].forEach((frequency, i) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      const at = ctx.currentTime + i * 0.18;
      osc.type = "sine";
      osc.frequency.value = frequency;
      gain.gain.setValueAtTime(0.0001, at);
      gain.gain.exponentialRampToValueAtTime(0.06, at + 0.05);
      gain.gain.exponentialRampToValueAtTime(0.0001, at + 0.9);
      osc.connect(gain).connect(ctx.destination);
      osc.start(at);
      osc.stop(at + 0.95);
    });
  };
  const begin = () => {
    if (started || stopped || ctx.state !== "running") return;
    started = true;
    unlisten();
    chime();
    if (repeat) timer = setInterval(chime, EVERY_MS);
  };
  function start() {
    void ctx.resume().then(begin).catch(() => {});
  }
  events.forEach((e) => window.addEventListener(e, start));
  start();
  return () => {
    stopped = true;
    clearInterval(timer);
    unlisten();
    void ctx.close();
  };
}
