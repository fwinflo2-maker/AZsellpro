"use client";

// Signal sonore d'une alerte. Le navigateur refuse tout son avant un premier
// geste : dans ce cas il est joué au premier clic ou à la première touche.

export function playAlertSound(): () => void {
  const Ctor = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!Ctor) return () => {};
  const ctx = new Ctor();
  let played = false;
  let cancelled = false;
  const events = ["pointerdown", "keydown"] as const;
  const stop = () => events.forEach((e) => window.removeEventListener(e, start));
  const beep = () => {
    if (played || cancelled || ctx.state !== "running") return;
    played = true;
    stop();
    [0, 0.28, 0.56].forEach((delay, i) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      const at = ctx.currentTime + delay;
      osc.type = "square";
      osc.frequency.value = i === 1 ? 660 : 880;
      gain.gain.setValueAtTime(0.0001, at);
      gain.gain.exponentialRampToValueAtTime(0.12, at + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, at + 0.22);
      osc.connect(gain).connect(ctx.destination);
      osc.start(at);
      osc.stop(at + 0.24);
    });
    setTimeout(() => void ctx.close(), 1200);
  };
  function start() {
    void ctx.resume().then(beep).catch(() => {});
  }
  events.forEach((e) => window.addEventListener(e, start));
  start();
  return () => {
    cancelled = true;
    stop();
    if (!played) void ctx.close();
  };
}
