"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { CloudOff, RefreshCw, Wifi } from "lucide-react";

/** Pont exposé par le preload Electron (`window.azElectron`) — absent dans un navigateur. */
interface AzBridge {
  getOfflineStats: () => Promise<{ online: boolean; authenticated: boolean; pending: number; conflicts: number; lastSyncAt: string | null }>;
  syncNow: () => Promise<{ ok: boolean; error?: string; revoked?: boolean }>;
  onSyncChanged: (cb: () => void) => () => void;
}

function bridge(): AzBridge | null {
  if (typeof window === "undefined") return null;
  return (window as unknown as { azElectron?: AzBridge }).azElectron ?? null;
}

type Stats = { online: boolean; authenticated: boolean; pending: number; conflicts: number; lastSyncAt: string | null };

/**
 * Indicateur de connexion / synchronisation (barre d'état).
 * - Desktop (Electron) : état réel du serveur, opérations en attente dans la
 *   base SQLite locale, synchronisation automatique dès le retour du réseau.
 * - Navigateur : simple état réseau (pas de file locale).
 */
export function OfflineIndicator() {
  const [stats, setStats] = useState<Stats | null>(null);
  const [desktop, setDesktop] = useState(false);
  const [browserOnline, setBrowserOnline] = useState(true);
  const [busy, setBusy] = useState(false);
  const wasOnline = useRef(true);

  const refresh = useCallback(async () => {
    const b = bridge();
    if (!b) return;
    try { setStats(await b.getOfflineStats()); } catch { /* base locale indisponible */ }
  }, []);

  const sync = useCallback(async () => {
    const b = bridge();
    if (!b || busy) return;
    setBusy(true);
    try { await b.syncNow(); } finally { setBusy(false); void refresh(); }
  }, [busy, refresh]);

  useEffect(() => {
    const b = bridge();
    setDesktop(!!b);
    setBrowserOnline(navigator.onLine);
    const on = () => { setBrowserOnline(true); void sync(); };
    const off = () => setBrowserOnline(false);
    window.addEventListener("online", on);
    window.addEventListener("offline", off);
    if (!b) return () => { window.removeEventListener("online", on); window.removeEventListener("offline", off); };
    void refresh();
    const t = setInterval(() => void refresh(), 15_000);
    const unsub = b.onSyncChanged(() => void refresh());
    return () => { clearInterval(t); unsub(); window.removeEventListener("online", on); window.removeEventListener("offline", off); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Retour du réseau détecté côté poste : synchronisation immédiate.
  useEffect(() => {
    if (!stats) return;
    if (stats.online && !wasOnline.current && stats.authenticated) void sync();
    wasOnline.current = stats.online;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [stats?.online]);

  const online = desktop ? (stats?.online ?? true) : browserOnline;
  const pending = stats?.pending ?? 0;
  const conflicts = stats?.conflicts ?? 0;

  return (
    <span
      style={{ display: "inline-flex", alignItems: "center", gap: 6, color: online ? "var(--green)" : "var(--amber, #b45309)", fontWeight: 650 }}
      title={stats?.lastSyncAt ? `Dernière synchro : ${stats.lastSyncAt}` : undefined}
    >
      {online ? <Wifi size={12} /> : <CloudOff size={12} />}
      {online ? "En ligne" : "Hors ligne"}
      {desktop && pending > 0 && <span>· {pending} en attente</span>}
      {desktop && conflicts > 0 && <span style={{ color: "var(--red)" }}>· {conflicts} conflit(s)</span>}
      {desktop && online && stats?.authenticated && (
        <button type="button" onClick={() => void sync()} disabled={busy} aria-label="Synchroniser maintenant"
          style={{ border: 0, background: "transparent", cursor: "pointer", color: "inherit", display: "inline-flex", padding: 0 }}>
          <RefreshCw size={12} className={busy ? "spin" : undefined} />
        </button>
      )}
    </span>
  );
}
