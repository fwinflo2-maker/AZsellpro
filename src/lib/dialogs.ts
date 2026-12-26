// Messages, confirmations et questions affichés DANS la page.
// Ne jamais utiliser window.alert / confirm / prompt : dans l'application de
// bureau (Electron, Windows), la fenêtre perd le clavier après une boîte
// système — plus aucun champ n'accepte la saisie — et prompt n'y existe pas.

type Kind = "message" | "confirm" | "text";

function open(kind: Kind, message: string, initial = "", danger = false): Promise<string | null> {
  return new Promise((resolve) => {
    const previous = document.activeElement;
    const dialog = document.createElement("dialog");
    dialog.className = danger ? "app-dialog is-danger" : "app-dialog";
    dialog.setAttribute("data-no-busy", "");

    const form = document.createElement("form");
    const text = document.createElement("p");
    text.id = `app-dialog-${Date.now()}`;
    text.textContent = message;
    dialog.setAttribute("aria-labelledby", text.id);
    form.append(text);

    const input = kind === "text" ? document.createElement("input") : null;
    if (input) {
      input.value = initial;
      input.setAttribute("aria-labelledby", text.id);
      form.append(input);
    }

    const footer = document.createElement("footer");
    if (kind !== "message") {
      const cancel = document.createElement("button");
      cancel.type = "button";
      cancel.className = "btn btn-secondary";
      cancel.textContent = "Annuler";
      cancel.onclick = () => finish(null);
      footer.append(cancel);
    }
    const ok = document.createElement("button");
    ok.type = "submit";
    ok.className = "btn btn-primary";
    ok.textContent = kind === "message" ? "Fermer" : kind === "text" ? "Valider" : "Confirmer";
    footer.append(ok);
    form.append(footer);
    dialog.append(form);

    // Réponse immédiate : l'événement « close » est différé quand la page est masquée.
    function finish(answer: string | null) {
      if (!dialog.isConnected) return;
      dialog.close();
      dialog.remove();
      if (previous instanceof HTMLElement && previous.isConnected) previous.focus();
      resolve(answer);
    }
    form.onsubmit = (e) => { e.preventDefault(); finish(input ? input.value : ""); };
    dialog.oncancel = (e) => { e.preventDefault(); finish(null); };
    // Échap ferme ce dialogue, pas la pop-up qui se trouve dessous.
    dialog.onkeydown = (e) => {
      e.stopPropagation();
      if (e.key === "Escape") { e.preventDefault(); finish(null); }
    };
    document.body.append(dialog);
    dialog.showModal();
    if (input) input.select(); else ok.focus();
  });
}

/** Message à lire (remplace window.alert). */
export function tell(message: string): void {
  void open("message", message);
}

/** Demande de confirmation (remplace window.confirm). */
export async function askConfirm(message: string, options: { danger?: boolean } = {}): Promise<boolean> {
  return (await open("confirm", message, "", options.danger)) !== null;
}

/** Question à réponse libre (remplace window.prompt) ; null si annulé. */
export function askText(message: string, initial = ""): Promise<string | null> {
  return open("text", message, initial);
}
