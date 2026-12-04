/**
 * Déclarations minimales pour les APIs Tauri, installées uniquement lors de
 * la phase desktop. Le paquet npm n'est pas une dépendance du projet web.
 */
declare module "@tauri-apps/api/event" {
  export interface Event<T> {
    event: string;
    payload: T;
  }
  export function listen<T>(
    event: string,
    handler: (event: Event<T>) => void,
  ): Promise<() => void>;
}
