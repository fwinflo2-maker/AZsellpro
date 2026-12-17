// Messages audio de connexion (public/audio). « echec » se joue à la connexion
// refusée ; « bienvenue » à l'affichage du tableau de bord.

type Sound = "bienvenue" | "echec";
const PENDING = "azp_welcome";
const sounds = new Map<Sound, { audio: HTMLAudioElement; ready: Promise<void> }>();

/**
 * À appeler pendant le clic : certains navigateurs (Safari, mobiles) refusent
 * un son lancé plus tard s'il n'a pas été amorcé au clic.
 */
export function unlockSounds() {
  for (const name of ["bienvenue", "echec"] as const) {
    const audio = sounds.get(name)?.audio ?? new Audio(`/audio/${name}.mp3`);
    audio.muted = true;
    const ready = audio.play().then(() => { audio.pause(); }).catch(() => {});
    sounds.set(name, { audio, ready });
  }
}

/** Rend la promesse de lecture : elle échoue si le navigateur bloque le son. */
export function playSound(name: Sound): Promise<void> {
  const sound = sounds.get(name) ?? { audio: new Audio(`/audio/${name}.mp3`), ready: Promise.resolve() };
  sounds.set(name, sound);
  return sound.ready.then(() => {
    sound.audio.muted = false;
    sound.audio.currentTime = 0;
    return sound.audio.play();
  });
}

/** Connexion réussie : la bienvenue attend l'affichage du tableau de bord. */
export function queueWelcome() {
  sessionStorage.setItem(PENDING, "1");
}

/**
 * Chrome bloque le son si la page a été rechargée depuis le clic de connexion :
 * la bienvenue reste alors en attente et part au premier clic ou à la première
 * touche.
 */
export function playPendingWelcome() {
  if (!sessionStorage.getItem(PENDING)) return;
  sessionStorage.removeItem(PENDING);
  playSound("bienvenue").catch(() => {
    sessionStorage.setItem(PENDING, "1");
    const retry = () => {
      window.removeEventListener("pointerdown", retry, true);
      window.removeEventListener("keydown", retry, true);
      playPendingWelcome();
    };
    window.addEventListener("pointerdown", retry, true);
    window.addEventListener("keydown", retry, true);
  });
}
