"use client";

import { confirmBelowCost } from "@/lib/below-cost-confirm";
import { EntryHint, moneyAccountName } from "@/components/entry-hint";
import Link from "next/link";
import { centimesOn } from "@/lib/vat-congo";
import { useEffect, useMemo, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import {
  Banknote,
  CheckCircle2,
  Clock,
  Eye,
  FileDown,
  FileText,
  Lock,
  Minus,
  PauseCircle,
  Play,
  Plus,
  Printer,
  ScanBarcode,
  Smartphone,
  Trash2,
  Undo2,
  Landmark,
  Split,
} from "lucide-react";
import { posAdvanceAction, posCheckoutAction } from "../../pos/actions";
import { closeSessionAction } from "../../caisses/actions";
import { Spinner } from "@/components/spinner";
import { amount, fcfa } from "@/lib/format";

type PayMethod = "cash" | "bank" | "mobile_money" | "check";

const METHODS: { key: PayMethod; label: string; icon: typeof Banknote }[] = [
  { key: "cash", label: "Espèces", icon: Banknote },
  { key: "mobile_money", label: "Mobile Money", icon: Smartphone },
  { key: "check", label: "Chèque", icon: FileText },
  { key: "bank", label: "Banque", icon: Landmark },
];

const QUICK_CASH = [5000, 10000, 20000, 50000];

interface CatalogItem {
  id: string;
  sku: string;
  name: string;
  barcode: string | null;
  category: string;
  price: number;
  stock: number;
  /** Prestation de service : vendue sans limite de quantité. */
  service?: boolean;
  /** TVA propre à l'article (null = taux par défaut). */
  taxRate?: number | null;
}

interface CartLine {
  item: CatalogItem;
  qty: number;
}

interface ParkedTicket {
  id: number;
  label: string;
  lines: CartLine[];
  remisePct: string;
}

interface TicketResult {
  documentId?: string;
  reference: string;
  lines: { name: string; qty: number; unitPrice: number; total: number }[];
  subtotal: number;
  discount: number;
  taxTotal: number;
  centimes: number;
  total: number;
  change: number;
  methodLabel: string;
  paidAt: string;
  buyerName?: string;
  advance: number;
}

function tileColor(seed: string): string {
  let h = 0;
  for (const ch of seed) h = (h * 31 + ch.charCodeAt(0)) % 360;
  return `linear-gradient(135deg, hsl(${h} 55% 92%), hsl(${(h + 30) % 360} 60% 82%))`;
}

function initials(name: string): string {
  return name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0])
    .join("")
    .toUpperCase();
}

export function PosScreen(props: {
  catalog: CatalogItem[];
  company: {
    name: string;
    address: string | null;
    phone: string | null;
    taxId: string | null;
    logoUrl?: string | null;
    documentHeader?: string | null;
    documentFooter?: string | null;
  };
  agencyLabel: string;
  registerLabel: string;
  cashierName: string;
  sessionOpenedAt: string | null;
  sessionId: string | null;
  canSell: boolean;
  canClose: boolean;
  /** Taux de TVA par défaut (paramétrage société) — affichage cohérent avec le calcul serveur. */
  vatRate: number;
  /** Centimes additionnels en % de la TVA (0 = non appliqués). */
  centimesRate?: number;
  /** Vendeuses de l'agence : celle qui a amené le client comptoir est obligatoire. */
  salesReps?: { id: string; name: string }[];
  /** Acheteurs comptoir déjà connus (autocomplétion). */
  counterBuyers?: { id: string; name: string; phone: string | null }[];
}) {
  const router = useRouter();
  const [salesRepId, setSalesRepId] = useState("");
  const [buyerName, setBuyerName] = useState("");
  const [buyerPhone, setBuyerPhone] = useState("");
  const searchRef = useRef<HTMLInputElement>(null);

  const [query, setQuery] = useState("");
  const [category, setCategory] = useState("Tous");
  const [cart, setCart] = useState<CartLine[]>([]);
  const [remisePct, setRemisePct] = useState("0");
  const [method, setMethod] = useState<PayMethod>("cash");
  const [splitMode, setSplitMode] = useState(false);
  const [splits, setSplits] = useState<{ method: PayMethod; amount: string }[]>([]);
  const [received, setReceived] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [ticket, setTicket] = useState<TicketResult | null>(null);
  const [parked, setParked] = useState<ParkedTicket[]>([]);
  const [showParked, setShowParked] = useState(false);
  const [showClose, setShowClose] = useState(false);
  const [counted, setCounted] = useState("");
  const [closeNote, setCloseNote] = useState("");
  const [closed, setClosed] = useState(false);
  const [pending, setPending] = useState<string | null>(null);
  // Verrou immédiat : un double clic ou F4 maintenu n'envoie qu'une seule vente.
  const checkoutLock = useRef(false);
  const [, startTransition] = useTransition();

  const categories = useMemo(
    () => ["Tous", ...new Set(props.catalog.map((i) => i.category))],
    [props.catalog],
  );

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return props.catalog.filter(
      (i) =>
        (category === "Tous" || i.category === category) &&
        (!q ||
          i.name.toLowerCase().includes(q) ||
          i.sku.toLowerCase().includes(q) ||
          (i.barcode ?? "").toLowerCase().includes(q)),
    );
  }, [props.catalog, query, category]);

  const visibleItems = filtered.slice(0, 12);
  const hiddenCount = filtered.length - visibleItems.length;

  // Totaux : HT = Σ prix×qté ; remise globale % ; TVA paramétrée sur le net.
  const VAT = props.vatRate;
  const totals = useMemo(() => {
    const ht = cart.reduce((s, l) => s + l.item.price * l.qty, 0);
    const pct = Math.min(100, Math.max(0, Number(remisePct) || 0));
    const remiseAmt = (ht * pct) / 100;
    const netHt = ht - remiseAmt;
    // TVA ligne par ligne (taxe de l'article), remise globale répartie au prorata.
    const tva = cart.reduce((s, l) => s + (l.item.price * l.qty * (1 - pct / 100) * (l.item.taxRate ?? VAT)) / 100, 0);
    const centimes = centimesOn(tva, props.centimesRate ?? 0);
    return { ht, remiseAmt, netHt, tva, centimes, ttc: netHt + tva + centimes, pct };
  }, [cart, remisePct, VAT, props.centimesRate]);

  // Avance non servie de l'acheteur saisi : déduite du net à payer.
  const buyerKey = buyerName.trim() ? `${buyerName.trim()}|${buyerPhone.trim()}` : "";
  const [advanceInfo, setAdvanceInfo] = useState({ key: "", amount: 0 });
  const [advanceRefresh, setAdvanceRefresh] = useState(0);
  useEffect(() => {
    if (!buyerKey) return;
    let cancelled = false;
    const timer = setTimeout(async () => {
      const [name, phone] = [buyerName.trim(), buyerPhone.trim()];
      const res = await posAdvanceAction({ buyerName: name, buyerPhone: phone || undefined });
      if (!cancelled) setAdvanceInfo({ key: buyerKey, amount: res.advance });
    }, 350);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [buyerKey, advanceRefresh]);
  const advanceReady = !buyerKey || advanceInfo.key === buyerKey;
  const ttcRounded = Math.round(totals.ttc * 100) / 100;
  const advance = buyerKey && advanceInfo.key === buyerKey ? Math.min(advanceInfo.amount, ttcRounded) : 0;
  const due = Math.max(0, Math.round((totals.ttc - advance) * 100) / 100);

  const receivedNum = Number(received) || 0;
  const splitSum = splits.reduce((s, x) => s + (Number(x.amount) || 0), 0);
  const cashDue = due <= 0.005
    ? 0
    : splitMode
      ? splits.filter((s) => s.method === "cash").reduce((s, x) => s + (Number(x.amount) || 0), 0)
      : method === "cash" ? due : 0;
  const change = cashDue > 0 ? Math.max(0, Math.round((receivedNum - cashDue) * 100) / 100) : 0;
  const splitValid =
    !splitMode ||
    due <= 0.005 ||
    (splits.length > 0 &&
      splits.every((s) => Number(s.amount) > 0) &&
      Math.abs(splitSum - due) <= 0.5);
  const canCheckout =
    props.canSell &&
    cart.length > 0 &&
    advanceReady &&
    splitValid &&
    !(cashDue > 0 && receivedNum > 0 && receivedNum < cashDue - 0.005);

  /** Douchette : le code saisi puis Entrée ajoute l'article au ticket. */
  function scanEnter() {
    const q = query.trim().toLowerCase();
    if (!q) return;
    const exact = props.catalog.find((i) => (i.barcode ?? "").toLowerCase() === q || i.sku.toLowerCase() === q);
    const item = exact ?? (filtered.length === 1 ? filtered[0] : undefined);
    if (!item) return;
    add(item);
    const inCart = cart.find((l) => l.item.id === item.id)?.qty ?? 0;
    if (inCart >= item.stock) setError(`Stock insuffisant : ${item.name} (${item.stock} disponible).`);
    setQuery("");
  }

  function add(item: CatalogItem) {
    setTicket(null);
    setError(null);
    setCart((prev) => {
      const found = prev.find((l) => l.item.id === item.id);
      if (found) {
        if (found.qty >= item.stock) return prev;
        return prev.map((l) => (l.item.id === item.id ? { ...l, qty: l.qty + 1 } : l));
      }
      if (item.stock <= 0) return prev;
      return [...prev, { item, qty: 1 }];
    });
  }

  function setQty(id: string, qty: number) {
    setCart((prev) => {
      const line = prev.find((l) => l.item.id === id);
      const max = line ? line.item.stock : Infinity;
      if (qty <= 0) return prev.filter((l) => l.item.id !== id);
      return prev.map((l) => (l.item.id === id ? { ...l, qty: Math.min(qty, max) } : l));
    });
  }

  function parkTicket() {
    if (cart.length === 0) return;
    setParked((p) => [
      ...p,
      {
        id: Date.now(),
        label: `${new Date().toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit" })} — ${cart.length} ligne(s)`,
        lines: cart,
        remisePct,
      },
    ]);
    setCart([]);
    setRemisePct("0");
    setReceived("");
    setShowParked(false);
  }

  function resumeTicket(t: ParkedTicket) {
    setCart(t.lines);
    setRemisePct(t.remisePct);
    setParked((p) => p.filter((x) => x.id !== t.id));
    setShowParked(false);
    setTicket(null);
  }

  function toggleSplitMode() {
    setSplitMode((v) => {
      const next = !v;
      if (next && splits.length === 0) {
        setSplits([{ method: "cash", amount: String(Math.ceil(due)) }]);
      }
      return next;
    });
  }

  function updateSplit(i: number, patch: Partial<{ method: PayMethod; amount: string }>) {
    setSplits((p) => p.map((s, idx) => (idx === i ? { ...s, ...patch } : s)));
  }

  function addSplit() {
    const remaining = Math.max(0, Math.round((due - splitSum) * 100) / 100);
    setSplits((p) => [...p, { method: "cash", amount: remaining > 0 ? String(remaining) : "" }]);
  }

  function checkout() {
    if (!canCheckout || checkoutLock.current) return;
    if (!buyerName.trim()) {
      setError("Indiquez le nom de l'acheteur.");
      return;
    }
    if ((props.salesReps?.length ?? 0) > 0 && !salesRepId) {
      setError("Choisissez la vendeuse qui a amené ce client.");
      return;
    }
    setError(null);
    checkoutLock.current = true;
    setPending("checkout");
    const snapshotLines = cart.map((l) => ({
      name: l.item.name,
      qty: l.qty,
      unitPrice: l.item.price,
      total: l.item.price * l.qty,
    }));
    const snapshotTotals = { ...totals };
    const snapshotMethodLabel = due <= 0.005
      ? "Avance client"
      : splitMode
      ? splits
          .map((s) => `${METHODS.find((m) => m.key === s.method)?.label ?? s.method} (${amount(Number(s.amount) || 0)})`)
          .join(" + ")
      : (METHODS.find((m) => m.key === method)?.label ?? method);

    startTransition(async () => {
      const accepted = await confirmBelowCost({
        lines: cart.map((l) => ({ itemId: l.item.id, quantity: l.qty, unitPrice: l.item.price })),
        discount: totals.remiseAmt,
      });
      if (!accepted) {
        checkoutLock.current = false;
        setPending(null);
        return;
      }
      const res = await posCheckoutAction({
        lines: cart.map((l) => ({
          itemId: l.item.id,
          description: l.item.name,
          quantity: l.qty,
          unitPrice: l.item.price,
        })),
        ...(splitMode && due > 0.005
          ? {
              payments: splits.map((s) => ({
                method: s.method,
                amount: Math.round((Number(s.amount) || 0) * 100) / 100,
              })),
            }
          : { method }),
        receivedAmount: cashDue > 0 && received ? receivedNum : undefined,
        discount: Math.round(totals.remiseAmt * 100) / 100,
        salesRepId: salesRepId || undefined,
        buyerName: buyerName.trim(),
        buyerPhone: buyerPhone.trim() || undefined,
        expectedAdvance: advance,
      }).catch((): Awaited<ReturnType<typeof posCheckoutAction>> => ({
        ok: false,
        error: "Connexion interrompue : vérifiez la liste des ventes avant de réessayer.",
      }));
      checkoutLock.current = false;
      setPending(null);
      // L'avance restante a pu changer : elle sera relue.
      setAdvanceInfo({ key: "", amount: 0 });
      setAdvanceRefresh((n) => n + 1);
      if (res.ok) {
        setTicket({
          documentId: res.documentId,
          reference: res.reference!,
          lines: snapshotLines,
          subtotal: Math.round(snapshotTotals.netHt),
          discount: Math.round(snapshotTotals.remiseAmt),
          taxTotal: Math.round(snapshotTotals.tva),
          centimes: Math.round(snapshotTotals.centimes),
          total: res.total!,
          change: res.change!,
          methodLabel: snapshotMethodLabel,
          paidAt: new Date().toLocaleString("fr-FR"),
          buyerName: buyerName.trim(),
          advance: res.advance ?? 0,
        });
        setBuyerName("");
        setBuyerPhone("");
        setCart([]);
        setRemisePct("0");
        setReceived("");
        setQuery("");
        setSplitMode(false);
        setSplits([]);
      } else {
        setError(res.error ?? "Erreur lors de l'encaissement.");
      }
    });
  }

  function closeRegister() {
    if (!props.sessionId) return;
    setError(null);
    setPending("close");
    startTransition(async () => {
      const res = await closeSessionAction({
        sessionId: props.sessionId!,
        countedAmount: Number(counted) || 0,
        note: closeNote || undefined,
      });
      setPending(null);
      if (res.ok) {
        setClosed(true);
        setShowClose(false);
        router.refresh();
      } else {
        setError(res.error ?? "Erreur lors de la clôture.");
      }
    });
  }

  // ─── Raccourcis clavier : F2 recherche, F4 encaisser, F8 en attente ──────
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      // Scan alors qu'aucun champ n'est actif : la saisie va dans la recherche.
      const field = (e.target as HTMLElement | null)?.closest?.("input, textarea, select, [contenteditable=true], [role=dialog]");
      if (!field && e.key.length === 1 && e.key !== " " && !e.ctrlKey && !e.metaKey && !e.altKey) searchRef.current?.focus();
      if (e.key === "F2") {
        e.preventDefault();
        searchRef.current?.focus();
      } else if (e.key === "F4") {
        e.preventDefault();
        if (canCheckout && pending !== "checkout") checkout();
      } else if (e.key === "F8") {
        e.preventDefault();
        if (cart.length > 0) parkTicket();
      }
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [canCheckout, pending, cart, method, received, totals, remisePct, advance, buyerName, buyerPhone, salesRepId, splits]);

  const openedAtLabel = props.sessionOpenedAt
    ? new Date(props.sessionOpenedAt).toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit" })
    : "—";

  return (
    <>
    <div className="no-print" style={{ display: "flex", flexDirection: "column", gap: 14, minHeight: "calc(100vh - 140px)" }}>
      {/* ─── En-tête POS ─────────────────────────────────────── */}
      <header
        className="card"
        style={{
          display: "flex",
          flexWrap: "wrap",
          alignItems: "center",
          gap: 14,
          padding: "12px 18px",
        }}
      >
        <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
          <span
            style={{
              display: "grid",
              width: 38,
              height: 38,
              placeItems: "center",
              borderRadius: 10,
              background: "linear-gradient(135deg, #4f46e5, #4338ca)",
              color: "#fff",
              fontWeight: 800,
              fontSize: 13,
            }}
          >
            {initials(props.agencyLabel)}
          </span>
          <div>
            <b style={{ fontSize: 14, display: "block" }}>{props.agencyLabel}</b>
            <small style={{ color: "var(--muted)", fontSize: 11 }}>
              {props.registerLabel} · {props.cashierName}
            </small>
          </div>
        </div>
        <span
          className="pill teal"
          style={{ marginLeft: "auto" }}
          title="Heure d'ouverture de la session de caisse"
        >
          <Clock size={11} /> Ouverte à <span suppressHydrationWarning>{openedAtLabel}</span>
        </span>
        <div style={{ display: "flex", gap: 8 }}>
          <button className="btn btn-secondary btn-sm" onClick={() => setShowParked(true)}>
            <PauseCircle size={14} /> Ticket en attente
            {parked.length > 0 && (
              <span className="pill blue" style={{ marginLeft: 4 }}><i />{parked.length}</span>
            )}
          </button>
          <button className="btn btn-secondary btn-sm" onClick={() => router.push("/caisses/encaissement?type=avance")}>
            <Banknote size={14} /> Avance client
          </button>
          <button className="btn btn-secondary btn-sm" onClick={() => router.push("/ventes")}>
            <Undo2 size={14} /> Retour / échange
          </button>
          <button
            className="btn btn-secondary btn-sm"
            disabled={!props.sessionId || !props.canClose || closed}
            title={!props.sessionId ? "Aucune session de caisse ouverte" : undefined}
            onClick={() => setShowClose(true)}
          >
            <Lock size={14} /> Clôturer la caisse
          </button>
        </div>
      </header>

      {!props.sessionId && (
        <p className="form-error" style={{ margin: 0 }}>
          Aucune caisse ouverte : aucune vente ni encaissement n'est possible tant qu'une session n'est pas ouverte (Caisses → Sessions).
        </p>
      )}
      {closed && <p style={{ margin: 0, color: "var(--green)", fontSize: 12.5 }}>Session de caisse clôturée.</p>}
      {error && <p className="form-error" style={{ margin: 0 }}>{error}</p>}

      <div
        style={{
          display: "grid",
          gridTemplateColumns: "minmax(0, 1fr) 400px",
          gap: 16,
          alignItems: "start",
          flex: 1,
        }}
      >
        {/* ─── Catalogue ─────────────────────────────────────── */}
        <section className="card" style={{ display: "flex", flexDirection: "column" }}>
          <div style={{ padding: "14px 16px 0", display: "flex", gap: 10, alignItems: "center" }}>
            <div style={{ position: "relative", flex: 1, maxWidth: 420 }}>
              <ScanBarcode
                size={15}
                style={{ position: "absolute", left: 12, top: "50%", transform: "translateY(-50%)", color: "var(--faint)", pointerEvents: "none" }}
              />
              <input
                ref={searchRef}
                autoFocus
                onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); scanEnter(); } }}
                style={{
                  width: "100%",
                  padding: "11px 12px 11px 36px",
                  borderRadius: 10,
                  border: "1px solid var(--line)",
                  background: "var(--surface)",
                  font: "inherit",
                  fontSize: 14,
                }}
                placeholder="Scanner ou rechercher un article… (F2)"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
              />
            </div>
            <span className="cell-muted" style={{ fontSize: 11 }}>
              {filtered.length} article(s) — F4 encaisser · F8 en attente
            </span>
          </div>

          <div
            style={{
              display: "flex",
              gap: 6,
              flexWrap: "wrap",
              padding: "12px 16px 0",
            }}
          >
            {categories.map((c) => (
              <button
                key={c}
                className={`btn btn-sm ${category === c ? "btn-primary" : "btn-secondary"}`}
                onClick={() => setCategory(c)}
              >
                {c}
              </button>
            ))}
          </div>

          <div
            style={{
              display: "grid",
              gridTemplateColumns: "repeat(auto-fill, minmax(160px, 1fr))",
              gap: 10,
              padding: 16,
              overflowY: "auto",
            }}
          >
            {visibleItems.map((item) => {
              const inCart = cart.find((l) => l.item.id === item.id);
              const out = item.stock <= 0 || (inCart ? inCart.qty >= item.stock : false);
              return (
                <button
                  key={item.id}
                  onClick={() => add(item)}
                  disabled={!props.canSell || out}
                  style={{
                    textAlign: "left",
                    padding: 0,
                    borderRadius: 12,
                    cursor: out ? "not-allowed" : "pointer",
                    border: inCart ? "2px solid var(--accent, #4f46e5)" : "1px solid var(--line)",
                    background: "var(--surface)",
                    font: "inherit",
                    overflow: "hidden",
                    opacity: out && !inCart ? 0.55 : 1,
                    display: "flex",
                    flexDirection: "column",
                  }}
                >
                  <div
                    style={{
                      height: 74,
                      background: tileColor(item.sku || item.id),
                      display: "grid",
                      placeItems: "center",
                      color: "var(--ink-3, #475569)",
                      fontWeight: 800,
                      fontSize: 20,
                    }}
                  >
                    {initials(item.name)}
                  </div>
                  <div style={{ padding: "9px 11px 11px", display: "flex", flexDirection: "column", gap: 3 }}>
                    <b style={{ fontSize: 12.5, lineHeight: 1.3, minHeight: 32, display: "-webkit-box", WebkitLineClamp: 2, WebkitBoxOrient: "vertical", overflow: "hidden" }}>
                      {item.name}
                    </b>
                    <small style={{ color: "var(--muted)", fontSize: 10.5 }}>{item.sku}</small>
                    <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginTop: 2 }}>
                      <span className="num" style={{ fontWeight: 750, color: "var(--accent, #4f46e5)", fontSize: 13 }}>
                        {fcfa(item.price)}
                      </span>
                      <span className={`pill ${!item.service && item.stock <= 3 ? "amber" : "green"}`} style={{ fontSize: 10 }}>
                        <i />{item.service ? "Service" : item.stock}
                      </span>
                    </div>
                  </div>
                </button>
              );
            })}
            {filtered.length === 0 && (
              <p style={{ color: "var(--muted)", fontSize: 13, padding: 20 }}>
                Aucun article ne correspond — scannez un code-barres ou changez de catégorie.
              </p>
            )}
          </div>
          {hiddenCount > 0 && (
            <p style={{ margin: 0, padding: "0 16px 14px", fontSize: 11.5, color: "var(--faint)" }}>
              + {hiddenCount} article(s) — utilisez la recherche pour les afficher.
            </p>
          )}
        </section>

        {/* ─── Ticket en cours ───────────────────────────────── */}
        <aside className="card" style={{ position: "sticky", top: 16, display: "flex", flexDirection: "column" }}>
          <header className="card-head">
            <div>
              <h2>Ticket en cours</h2>
              <p>{cart.length} ligne(s) · {props.cashierName}</p>
            </div>
            {cart.length > 0 && (
              <button className="icon-btn" onClick={() => setCart([])} aria-label="Vider le ticket">
                <Trash2 size={15} />
              </button>
            )}
          </header>

          <div className="counter-buyer-box pos-buyer-box" style={{ margin: "0 16px 10px" }}>
            <label className="field">
              <span>Nom de l&apos;acheteur *</span>
              <input
                className="pos-rep-select"
                list="pos-counter-buyers"
                value={buyerName}
                maxLength={120}
                autoComplete="off"
                placeholder="Client comptoir"
                onChange={(e) => {
                  const v = e.target.value;
                  setBuyerName(v);
                  const known = (props.counterBuyers ?? []).find((b) => b.name.toLowerCase() === v.trim().toLowerCase());
                  if (known?.phone && !buyerPhone) setBuyerPhone(known.phone);
                }}
              />
              <datalist id="pos-counter-buyers">
                {(props.counterBuyers ?? []).map((b) => <option key={b.id} value={b.name}>{b.phone ?? ""}</option>)}
              </datalist>
            </label>
            <label className="field">
              <span>Téléphone</span>
              <input className="pos-rep-select" type="tel" value={buyerPhone} maxLength={30} onChange={(e) => setBuyerPhone(e.target.value)} placeholder="Facultatif" />
            </label>
          </div>

          <div className="field rep-counter-box" style={{ margin: "0 16px 10px" }}>
            <span>Vendeuse (commerciale) du client comptoir *</span>
            {(props.salesReps?.length ?? 0) > 0 ? (
              <select className="pos-rep-select" value={salesRepId} onChange={(e) => setSalesRepId(e.target.value)} aria-label="Vendeuse">
                <option value="">— Qui a amené le client ? —</option>
                {props.salesReps!.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
              </select>
            ) : (
              <small className="rep-counter-empty">
                Aucune vendeuse déclarée pour cette agence. <Link href="/vendeuses">Ajouter une vendeuse</Link>
              </small>
            )}
          </div>

          <div style={{ maxHeight: 300, overflowY: "auto", padding: "0 16px" }}>
            {cart.map((l) => (
              <div
                key={l.item.id}
                style={{
                  display: "flex",
                  alignItems: "center",
                  gap: 8,
                  padding: "9px 0",
                  borderBottom: "1px solid var(--line-2)",
                }}
              >
                <div style={{ flex: 1, minWidth: 0 }}>
                  <b style={{ fontSize: 12.5, display: "block", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                    {l.item.name}
                  </b>
                  <small style={{ color: "var(--muted)", fontSize: 11 }}>{fcfa(l.item.price)} / u.</small>
                </div>
                <div style={{ display: "flex", alignItems: "center", gap: 4 }}>
                  <button className="icon-btn" onClick={() => setQty(l.item.id, l.qty - 1)} aria-label="Diminuer">
                    <Minus size={13} />
                  </button>
                  <input
                    className="num"
                    style={{
                      width: 44,
                      padding: "4px 2px",
                      borderRadius: 7,
                      border: "1px solid var(--line)",
                      textAlign: "center",
                      font: "inherit",
                      fontSize: 13,
                    }}
                    value={l.qty}
                    onChange={(e) => setQty(l.item.id, Number(e.target.value) || 0)}
                  />
                  <button
                    className="icon-btn"
                    onClick={() => setQty(l.item.id, l.qty + 1)}
                    disabled={l.qty >= l.item.stock}
                    aria-label="Augmenter"
                  >
                    <Plus size={13} />
                  </button>
                </div>
                <span className="num" style={{ minWidth: 76, textAlign: "right", fontSize: 13, fontWeight: 600 }}>
                  {fcfa(l.item.price * l.qty)}
                </span>
                <button className="icon-btn" onClick={() => setQty(l.item.id, 0)} aria-label="Retirer">
                  <Trash2 size={13} />
                </button>
              </div>
            ))}
            {cart.length === 0 && (
              <p style={{ color: "var(--muted)", fontSize: 13, padding: "18px 0" }}>
                Touchez un article ou scannez un code-barres pour commencer le ticket.
              </p>
            )}
          </div>

          <div style={{ padding: "14px 16px", borderTop: "1px solid var(--line-2)", display: "flex", flexDirection: "column", gap: 10 }}>
            <label style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 12 }}>
              <span style={{ color: "var(--muted)", whiteSpace: "nowrap" }}>Remise autorisée</span>
              <input
                type="number"
                min={0}
                max={100}
                step="any"
                value={remisePct}
                onChange={(e) => setRemisePct(e.target.value)}
                style={{
                  flex: 1,
                  padding: "7px 10px",
                  borderRadius: 8,
                  border: "1px solid var(--line)",
                  font: "inherit",
                  fontSize: 13,
                }}
              />
              <span style={{ color: "var(--muted)" }}>%</span>
            </label>

            <div style={{ display: "flex", flexDirection: "column", gap: 4, fontSize: 12.5 }}>
              <div style={{ display: "flex", justifyContent: "space-between" }}>
                <span>Total HT</span><span className="num">{amount(Math.round(totals.ht))}</span>
              </div>
              {totals.remiseAmt > 0 && (
                <div style={{ display: "flex", justifyContent: "space-between", color: "var(--green)" }}>
                  <span>Remise {totals.pct} %</span><span className="num">− {amount(Math.round(totals.remiseAmt))}</span>
                </div>
              )}
              <div style={{ display: "flex", justifyContent: "space-between" }}>
                <span>{cart.some((l) => (l.item.taxRate ?? VAT) !== VAT) ? "TVA" : `TVA ${VAT} %`}</span><span className="num">{amount(Math.round(totals.tva))}</span>
              </div>
              {totals.centimes > 0 && (
                <div style={{ display: "flex", justifyContent: "space-between" }}>
                  <span>Centimes additionnels</span><span className="num">{amount(Math.round(totals.centimes))}</span>
                </div>
              )}
              <div style={{ display: "flex", justifyContent: "space-between", fontWeight: 750, fontSize: 19, borderTop: "1px solid var(--line)", paddingTop: 8 }}>
                <span>Total TTC</span><span className="num">{fcfa(Math.round(totals.ttc))}</span>
              </div>
              {advance > 0 && (
                <>
                  <div style={{ display: "flex", justifyContent: "space-between", color: "var(--green)" }}>
                    <span>Avance du client (+ {amount(Math.round(advanceInfo.amount))})</span><span className="num">− {amount(Math.round(advance))}</span>
                  </div>
                  <div style={{ display: "flex", justifyContent: "space-between", fontWeight: 750, fontSize: 16 }}>
                    <span>Net à payer</span><span className="num">{fcfa(Math.round(due))}</span>
                  </div>
                </>
              )}
            </div>

            <div style={{ display: "flex", gap: 6 }}>
              {!splitMode &&
                METHODS.map((m) => (
                  <button
                    key={m.key}
                    className={`btn btn-sm ${method === m.key ? "btn-primary" : "btn-secondary"}`}
                    style={{ flex: 1, justifyContent: "center" }}
                    onClick={() => setMethod(m.key)}
                  >
                    <m.icon size={14} /> {m.label}
                  </button>
                ))}
              <button
                className={`btn btn-sm ${splitMode ? "btn-primary" : "btn-secondary"}`}
                style={{ flex: splitMode ? 1 : undefined, justifyContent: "center" }}
                onClick={toggleSplitMode}
                title="Répartir le règlement sur plusieurs moyens de paiement"
              >
                <Split size={14} /> {splitMode ? "Paiement unique" : "Paiement mixte"}
              </button>
            </div>

            {splitMode && cart.length > 0 && (
              <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                {splits.map((s, i) => (
                  <div key={i} style={{ display: "flex", gap: 6, alignItems: "center" }}>
                    <select
                      value={s.method}
                      onChange={(e) => updateSplit(i, { method: e.target.value as PayMethod })}
                      style={{ padding: "7px 6px", borderRadius: 8, border: "1px solid var(--line)", font: "inherit", fontSize: 12, flex: 1 }}
                    >
                      {METHODS.map((m) => (
                        <option key={m.key} value={m.key}>{m.label}</option>
                      ))}
                    </select>
                    <input
                      type="number"
                      min={0}
                      value={s.amount}
                      onChange={(e) => updateSplit(i, { amount: e.target.value })}
                      style={{ width: 110, padding: "7px 8px", borderRadius: 8, border: "1px solid var(--line)", font: "inherit", fontSize: 13, textAlign: "right" }}
                      placeholder="0"
                    />
                    <button className="icon-btn" onClick={() => setSplits((p) => p.filter((_, idx) => idx !== i))} aria-label="Retirer ce paiement">
                      <Trash2 size={13} />
                    </button>
                  </div>
                ))}
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                  <button className="btn btn-secondary btn-sm" onClick={addSplit}>
                    <Plus size={13} /> Ajouter un moyen
                  </button>
                  <span
                    className="num"
                    style={{ fontSize: 12.5, fontWeight: 650, color: Math.abs(splitSum - due) <= 0.5 ? "var(--green)" : "var(--red, #e5484d)" }}
                  >
                    Réglé {fcfa(Math.round(splitSum))} / {fcfa(Math.round(due))}
                  </span>
                </div>
              </div>
            )}

            {cashDue > 0 && cart.length > 0 && (
              <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                  <button
                    className="btn btn-secondary btn-sm"
                    onClick={() => setReceived(String(Math.ceil(cashDue)))}
                  >
                    Montant exact
                  </button>
                  {QUICK_CASH.map((v) => (
                    <button key={v} className="btn btn-secondary btn-sm" onClick={() => setReceived(String(v))}>
                      {amount(v)}
                    </button>
                  ))}
                </div>
                <label style={{ display: "flex", flexDirection: "column", gap: 4, fontSize: 12 }}>
                  <span style={{ color: "var(--muted)" }}>Espèces reçues</span>
                  <input
                    type="number"
                    min={0}
                    value={received}
                    onChange={(e) => setReceived(e.target.value)}
                    style={{ padding: "9px 10px", borderRadius: 8, border: "1px solid var(--line)", font: "inherit", fontSize: 14 }}
                    placeholder={String(Math.ceil(cashDue))}
                  />
                </label>
                {receivedNum > 0 && (
                  <div
                    style={{
                      display: "flex",
                      justifyContent: "space-between",
                      padding: "9px 12px",
                      borderRadius: 10,
                      background: receivedNum < cashDue ? "var(--red-soft, #fdecec)" : "var(--green-soft, #e6f7f2)",
                      fontWeight: 650,
                      fontSize: 14,
                    }}
                  >
                    <span>Monnaie à rendre</span>
                    <span className="num" style={{ color: receivedNum < cashDue ? "var(--red, #e5484d)" : "var(--green, #12b886)" }}>
                      {fcfa(change)}
                    </span>
                  </div>
                )}
              </div>
            )}

            {ticket ? (
              <div
                style={{
                  padding: "14px",
                  borderRadius: 10,
                  background: "var(--accent-soft, #eef2ff)",
                  border: "1px solid var(--accent-line, #c7d2fe)",
                  textAlign: "center",
                }}
              >
                <b>Ticket {ticket.reference} encaissé</b>
                <div className="num" style={{ fontSize: 18, fontWeight: 750, margin: "6px 0" }}>
                  {fcfa(ticket.total)}
                </div>
                {ticket.change > 0 && (
                  <small>Rendu monnaie : <b className="num">{fcfa(ticket.change)}</b></small>
                )}
                <button className="btn btn-primary btn-sm" style={{ marginTop: 10, width: "100%" }} onClick={() => setTicket(null)}>
                  Nouvelle vente
                </button>
              </div>
            ) : (
              <>
              <EntryHint debit={splits.length ? "571 / 521 selon les modes (411 pour le reste dû)" : `${moneyAccountName(method, true)} (411 pour le reste dû)`} credit="701 Ventes · 443 TVA facturée" />
              <button
                className="btn btn-primary"
                style={{ width: "100%", padding: "14px", fontSize: 15 }}
                disabled={!canCheckout || !props.sessionId || pending === "checkout"}
                onClick={checkout}
              >
                {pending === "checkout" ? <Spinner size={17} /> : <CheckCircle2 size={17} />}
                {pending === "checkout" ? "Encaissement…" : `Encaisser ${fcfa(Math.round(due))} — F4`}
              </button>
              </>
            )}
          </div>
        </aside>
      </div>

      {/* ─── Tickets en attente ──────────────────────────────── */}
      {showParked && (
        <div
          style={{
            position: "fixed",
            inset: 0,
            zIndex: 60,
            background: "rgb(10 18 40 / 45%)",
            display: "grid",
            placeItems: "center",
          }}
          onClick={() => setShowParked(false)}
        >
          <div
            className="card"
            style={{ width: 420, maxWidth: "92vw" }}
            onClick={(e) => e.stopPropagation()}
          >
            <header className="card-head">
              <div><h2>Tickets en attente</h2><p>{parked.length} ticket(s) mis de côté (F8)</p></div>
              <button className="icon-btn" onClick={() => setShowParked(false)} aria-label="Fermer"><Trash2 size={15} /></button>
            </header>
            <div className="card-body" style={{ display: "flex", flexDirection: "column", gap: 8 }}>
              {parked.length === 0 && (
                <p style={{ margin: 0, fontSize: 12.5, color: "var(--muted)" }}>
                  Aucun ticket en attente — F8 met le ticket courant de côté.
                </p>
              )}
              {parked.map((t) => {
                const ht = t.lines.reduce((s, l) => s + l.item.price * l.qty, 0);
                const pct = Number(t.remisePct) || 0;
                const net = ht * (1 - pct / 100);
                const ttc = net + t.lines.reduce((s, l) => s + (l.item.price * l.qty * (1 - pct / 100) * (l.item.taxRate ?? VAT) * (1 + (props.centimesRate ?? 0) / 100)) / 100, 0);
                return (
                  <div
                    key={t.id}
                    style={{
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "space-between",
                      gap: 10,
                      padding: "10px 12px",
                      border: "1px solid var(--line)",
                      borderRadius: 10,
                    }}
                  >
                    <div>
                      <b style={{ fontSize: 12.5 }}>{t.label}</b>
                      <br />
                      <small className="cell-muted">{t.lines.length} ligne(s) · {fcfa(Math.round(ttc))}</small>
                    </div>
                    <div style={{ display: "flex", gap: 6 }}>
                      <button className="btn btn-primary btn-sm" onClick={() => resumeTicket(t)}>
                        <Play size={13} /> Reprendre
                      </button>
                      <button
                        className="btn btn-secondary btn-sm"
                        onClick={() => setParked((p) => p.filter((x) => x.id !== t.id))}
                      >
                        <Trash2 size={13} />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      )}

      {/* ─── Clôture de caisse ───────────────────────────────── */}
      {showClose && (
        <div
          style={{
            position: "fixed",
            inset: 0,
            zIndex: 60,
            background: "rgb(10 18 40 / 45%)",
            display: "grid",
            placeItems: "center",
          }}
          onClick={() => setShowClose(false)}
        >
          <div className="card" style={{ width: 400, maxWidth: "92vw" }} onClick={(e) => e.stopPropagation()}>
            <header className="card-head">
              <div><h2>Clôturer la caisse</h2><p>{props.registerLabel}</p></div>
            </header>
            <div className="card-body" style={{ display: "flex", flexDirection: "column", gap: 12 }}>
              <label className="field">
                <span>Espèces comptées en caisse (FCFA)</span>
                <input
                  style={{ padding: "9px 10px", borderRadius: 8, border: "1px solid var(--line)", font: "inherit", fontSize: 14 }}
                  type="number"
                  min={0}
                  value={counted}
                  onChange={(e) => setCounted(e.target.value)}
                  autoFocus
                />
              </label>
              <label className="field">
                <span>Note (optionnel)</span>
                <input
                  style={{ padding: "9px 10px", borderRadius: 8, border: "1px solid var(--line)", font: "inherit", fontSize: 13 }}
                  value={closeNote}
                  onChange={(e) => setCloseNote(e.target.value)}
                  placeholder="Écart constaté, motif…"
                />
              </label>
              <p style={{ margin: 0, fontSize: 11.5, color: "var(--muted)" }}>
                L&apos;écart entre le solde théorique et le comptage sera calculé automatiquement. Tout le montant compté est envoyé à la caisse coffre : la caisse finit à zéro.
              </p>
              <div style={{ display: "flex", gap: 8, justifyContent: "flex-end" }}>
                <button className="btn btn-secondary" onClick={() => setShowClose(false)}>Annuler</button>
                <button className="btn btn-primary" disabled={pending === "close"} onClick={closeRegister}>
                  {pending === "close" ? <Spinner size={14} /> : <Lock size={14} />} {pending === "close" ? "Clôture…" : "Clôturer"}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ─── Confirmation d'encaissement ─────────────────────── */}
      {ticket && (
        <div
          style={{
            position: "fixed",
            inset: 0,
            zIndex: 70,
            background: "rgb(10 18 40 / 55%)",
            display: "grid",
            placeItems: "center",
          }}
        >
          <div
            className="card"
            style={{
              width: 400,
              maxWidth: "92vw",
              textAlign: "center",
              padding: "28px 24px",
            }}
          >
            <span
              style={{
                display: "grid",
                width: 56,
                height: 56,
                margin: "0 auto 12px",
                placeItems: "center",
                borderRadius: "50%",
                background: "var(--green-soft, #e6f7f2)",
                color: "var(--green, #12b886)",
              }}
            >
              <CheckCircle2 size={30} />
            </span>
            <h2 style={{ margin: "0 0 4px", fontSize: 19 }}>Encaissement réussi</h2>
            <p style={{ margin: "0 0 14px", color: "var(--muted)", fontSize: 12.5 }}>
              Ticket <b className="num">{ticket.reference}</b> — facture validée, stock débité, écriture comptable générée.
            </p>
            <div className="num" style={{ fontSize: 30, fontWeight: 800 }}>{fcfa(ticket.total)}</div>
            {ticket.advance > 0 && (
              <p style={{ margin: "8px 0 0", fontSize: 13 }}>
                Avance déduite : <b className="num">{fcfa(ticket.advance)}</b> · encaissé : <b className="num">{fcfa(Math.max(0, ticket.total - ticket.advance))}</b>
              </p>
            )}
            {ticket.change > 0 && (
              <p style={{ margin: "8px 0 0", fontSize: 13 }}>
                Monnaie à rendre : <b className="num" style={{ color: "var(--green, #12b886)" }}>{fcfa(ticket.change)}</b>
              </p>
            )}
            <div style={{ display: "flex", flexWrap: "wrap", gap: 8, marginTop: 20 }}>
              <button className="btn btn-secondary" style={{ flex: "1 1 150px" }} onClick={() => window.print()}>
                <Printer size={15} /> Imprimer le ticket 80 mm
              </button>
              {ticket.documentId && (
                <>
                  <a
                    className="btn btn-secondary"
                    style={{ flex: "1 1 150px" }}
                    href={`/api/documents/${ticket.documentId}/pdf`}
                    download
                  >
                    <FileDown size={15} /> Facture PDF A4
                  </a>
                  <a
                    className="btn btn-secondary"
                    style={{ flex: "1 1 150px" }}
                    href={`/documents/${ticket.documentId}`}
                    target="_blank"
                    rel="noopener noreferrer"
                  >
                    <Eye size={15} /> Formats A4 / 80 mm
                  </a>
                </>
              )}
              <button className="btn btn-primary" style={{ flex: "1 1 150px" }} onClick={() => setTicket(null)}>
                Nouvelle vente
              </button>
            </div>
          </div>
        </div>
      )}
    </div>

    {/* ─── Ticket thermique 80 mm pour impression ─────────────── */}
    {ticket && (
      <div className="print-only pos-receipt-sheet">
        <div style={{ textAlign: "center", borderBottom: "1px dashed #222", paddingBottom: 8, marginBottom: 8 }}>
          {props.company.logoUrl && (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={props.company.logoUrl} alt="" style={{ maxWidth: 110, maxHeight: 48, objectFit: "contain", margin: "0 auto 4px", display: "block" }} />
          )}
          <div style={{ fontWeight: 800, fontSize: 15, textTransform: "uppercase" }}>{props.company.name}</div>
          {props.company.documentHeader && <div style={{ fontSize: 10.5, marginTop: 2 }}>{props.company.documentHeader}</div>}
          {props.company.address && <div style={{ fontSize: 11 }}>{props.company.address}</div>}
          {(props.company.phone || props.company.taxId) && (
            <div style={{ fontSize: 10.5 }}>
              {[props.company.phone && `Tél : ${props.company.phone}`, props.company.taxId && `NIU : ${props.company.taxId}`]
                .filter(Boolean)
                .join(" · ")}
            </div>
          )}
        </div>
        <div style={{ fontSize: 11, marginBottom: 8 }}>
          <div><strong>Ticket :</strong> {ticket.reference}</div>
          <div><strong>Date :</strong> {ticket.paidAt}</div>
          {ticket.buyerName && <div><strong>Client :</strong> {ticket.buyerName}</div>}
          <div><strong>Agence :</strong> {props.agencyLabel}</div>
          <div><strong>Caisse :</strong> {props.registerLabel} · {props.cashierName}</div>
        </div>
        <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 11, borderTop: "1px dashed #222", borderBottom: "1px dashed #222" }}>
          <thead>
            <tr>
              <th style={{ textAlign: "left", padding: "4px 0" }}>Article</th>
              <th style={{ textAlign: "right", padding: "4px 4px" }}>Qté</th>
              <th style={{ textAlign: "right", padding: "4px 0" }}>Total</th>
            </tr>
          </thead>
          <tbody>
            {ticket.lines.map((l, idx) => (
              <tr key={idx}>
                <td style={{ padding: "3px 0" }}>
                  <div>{l.name}</div>
                  <small style={{ color: "#555" }}>{amount(l.unitPrice)} FCFA</small>
                </td>
                <td style={{ textAlign: "right", verticalAlign: "top", padding: "3px 4px" }}>{l.qty}</td>
                <td style={{ textAlign: "right", verticalAlign: "top", padding: "3px 0" }}>{amount(l.total)}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <div style={{ fontSize: 11.5, marginTop: 8, display: "flex", flexDirection: "column", gap: 3 }}>
          {ticket.discount > 0 && (
            <div style={{ display: "flex", justifyContent: "space-between" }}>
              <span>Remise</span><span>−{fcfa(ticket.discount)}</span>
            </div>
          )}
          <div style={{ display: "flex", justifyContent: "space-between" }}>
            <span>Sous-total HT</span><span>{fcfa(ticket.subtotal)}</span>
          </div>
          <div style={{ display: "flex", justifyContent: "space-between" }}>
            <span>TVA</span><span>{fcfa(ticket.taxTotal)}</span>
          </div>
          {ticket.centimes > 0 && (
            <div style={{ display: "flex", justifyContent: "space-between" }}>
              <span>Centimes additionnels</span><span>{fcfa(ticket.centimes)}</span>
            </div>
          )}
          <div style={{ display: "flex", justifyContent: "space-between", fontWeight: 800, fontSize: 14, borderTop: "1px solid #222", paddingTop: 4, marginTop: 2 }}>
            <span>TOTAL TTC</span><span>{fcfa(ticket.total)}</span>
          </div>
          {ticket.advance > 0 && (
            <>
              <div style={{ display: "flex", justifyContent: "space-between" }}>
                <span>Avance déduite</span><span>−{fcfa(ticket.advance)}</span>
              </div>
              <div style={{ display: "flex", justifyContent: "space-between", fontWeight: 800 }}>
                <span>Net encaissé</span><span>{fcfa(Math.max(0, ticket.total - ticket.advance))}</span>
              </div>
            </>
          )}
          <div style={{ display: "flex", justifyContent: "space-between", fontSize: 11, marginTop: 4 }}>
            <span>Règlement</span><span>{ticket.methodLabel}</span>
          </div>
          {ticket.change > 0 && (
            <div style={{ display: "flex", justifyContent: "space-between", fontSize: 11 }}>
              <span>Monnaie rendue</span><span>{fcfa(ticket.change)}</span>
            </div>
          )}
        </div>
        <div style={{ textAlign: "center", fontSize: 10.5, marginTop: 12, paddingTop: 8, borderTop: "1px dashed #222" }}>
          <div>{props.company.documentFooter || "Merci pour votre confiance !"}</div>
          <div style={{ marginTop: 2 }}>AZsellpro+ — Ticket de caisse</div>
        </div>
      </div>
    )}
    </>
  );
}
