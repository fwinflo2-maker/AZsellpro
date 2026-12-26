"use client";

import { confirmBelowCost } from "@/lib/below-cost-confirm";
import { tell } from "@/lib/dialogs";
import { DocumentPreview } from "@/components/document-preview";
import Link from "next/link";
import { useEffect, useMemo, useRef, useState, useTransition, type CSSProperties } from "react";
import { useRouter } from "next/navigation";
import { Barcode, CheckCircle2, ChevronDown, FileText, Landmark, Printer, Save, Search, Trash2, Truck, X, Store, UserRound } from "lucide-react";
import { CashFlowVisual } from "@/components/cash-flow-visual";
import { createSalesDocAction, createValidatedInvoiceAction, type SalesDocPayload } from "../../actions";
import { Spinner } from "@/components/spinner";
import { PrintDocument } from "@/components/print-document";
import type { PrintDocumentData } from "@/lib/documents";
import type { SalesLineInput } from "@/lib/sales";
import { amount, dateFr } from "@/lib/format";
import { ComboSelect } from "@/components/combo-select";
import { centimesOn } from "@/lib/vat-congo";
import { mergeServerDrafts, removeInvoiceDraft, saveInvoiceDraft, type InvoiceDraft } from "@/lib/invoice-draft-store";
import { removeWipAction, saveWipAction } from "../../wip-actions";

const PAYMENT_METHODS = [
  { value: "cash", label: "Espèces" },
  { value: "bank", label: "Virement bancaire" },
  { value: "mobile_money", label: "Mobile Money" },
  { value: "check", label: "Chèque" },
] as const;

const STATUS_PILL: Record<string, string> = {
  PAID: "green",
  PARTIALLY_PAID: "blue",
  VALIDATED: "teal",
  DRAFT: "gray",
  CANCELLED: "red",
};

interface CustomerInfo {
  id: string;
  code: string;
  name: string;
  phone: string | null;
  email: string | null;
  address: string | null;
  creditLimit: number;
  paymentTermsDays: number;
  /** Client comptoir (divers) : vente au comptant uniquement. */
  isCounter: boolean;
}

interface ItemInfo {
  id: string;
  sku: string;
  barcode: string | null;
  name: string;
  type: string;
  salePrice: number;
  /** TVA propre à l'article (null = taux par défaut). */
  taxRate?: number | null;
}

interface AgencyInfo {
  id: string;
  name: string;
  code: string;
}

interface DocLineInfo {
  itemId: string | null;
  description: string;
  quantity: number;
  unitPrice: number;
  discount: number;
}

interface SalesDocInfo {
  id: string;
  reference: string;
  type: string;
  typeLabel: string;
  status: string;
  statusLabel: string;
  issueDate: string;
  total: number;
  customerId: string;
  billed: boolean;
  lines: DocLineInfo[];
}

interface Line {
  key: number;
  itemId: string;
  description: string;
  quantity: number;
  unitPrice: number;
  discount: number;
}

const inputStyle: CSSProperties = {
  width: "100%",
  padding: "8px 10px",
  borderRadius: 8,
  border: "1px solid var(--line)",
  background: "var(--surface)",
  font: "inherit",
  fontSize: 13,
  color: "var(--ink)",
};

/** Calcul en UTC : à minuit heure locale, la conversion reculait la date d'un jour. */
function addDays(iso: string, days: number): string {
  const d = new Date(`${iso}T00:00:00Z`);
  if (Number.isNaN(d.getTime())) return iso;
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/** Échéance par défaut : le jour même au comptoir, sinon le délai du client. */
function defaultDueDate(customer: CustomerInfo | null | undefined, issueDate: string): string {
  return customer?.isCounter ? issueDate : addDays(issueDate, customer?.paymentTermsDays ?? 30);
}

/** Saisies terminées depuis ce poste (les données serveur déjà chargées peuvent encore les contenir). */
const forgotten = new Set<string>();
/** Saisie à retrouver au retour d'un détour (nouveau client, nouvelle vendeuse). */
let resumeOnReturn: string | undefined;

type InvoiceFormProps = {
  /** Clé de la saisie gardée sur le poste. */
  userId: string;
  /** Saisies en cours gardées sur le serveur. */
  wip: { drafts: InvoiceDraft[]; done: string[] };
  /** Saisie à reprendre ; « new » pour en commencer une autre. */
  resumeId?: string;
  initialCustomerId?: string;
  /** Proforma à facturer : client et lignes préremplis. */
  source?: {
    id: string; reference: string; customerId: string; agencyId: string; buyerName: string; buyerPhone: string;
    lines: { itemId: string | null; description: string; quantity: number; unitPrice: number; discount: number }[];
  };
  customers: CustomerInfo[];
  items: ItemInfo[];
  agencies: AgencyInfo[];
  defaultAgencyId: string;
  canChooseAgency: boolean;
  canValidate: boolean;
  /** Caissière : facture émise en un geste, sans brouillon. */
  direct?: boolean;
  nextReference: string;
  today: string;
  vatRate: number;
  /** Centimes additionnels en % de la TVA (0 = non appliqués). */
  centimesRate?: number;
  /** Avances déjà versées et non servies, par client. */
  advances?: Record<string, number>;
  documentHeader?: string | null;
  documentFooter?: string | null;
  company: PrintDocumentData["company"];
  creditUsed: Record<string, number>;
  stock: Record<string, Record<string, number>>;
  documents: SalesDocInfo[];
  /** Vendeuses actives (agence null = toutes les agences). */
  salesReps?: { id: string; name: string; agencyId: string | null }[];
  /** Acheteurs comptoir déjà connus (autocomplétion du nom). */
  counterBuyers?: { id: string; name: string; phone: string | null }[];
};

/** Après impression de l'aperçu, le formulaire repart à vide ; la saisie reste reprenable. */
export function NewInvoiceForm(props: InvoiceFormProps) {
  const [cleared, setCleared] = useState<{ count: number; printedId?: string; resumeId?: string }>({ count: 0 });
  const restart = cleared.count
    ? { source: undefined, initialCustomerId: undefined, resumeId: cleared.resumeId ?? "new" }
    : {};
  return (
    <InvoiceForm
      key={cleared.count}
      {...props}
      {...restart}
      printedId={cleared.printedId}
      onPrinted={(id) => setCleared((c) => ({ count: c.count + 1, printedId: id }))}
      onRestore={(id) => setCleared((c) => ({ count: c.count + 1, resumeId: id }))}
    />
  );
}

function InvoiceForm(props: InvoiceFormProps & {
  /** Saisie dont l'aperçu vient d'être imprimé. */
  printedId?: string;
  onPrinted: (id: string) => void;
  onRestore: (id: string) => void;
}) {
  const router = useRouter();
  const [pendingAction, setPendingAction] = useState<"save" | "validate" | null>(null);
  const submitLock = useRef(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [showPreview, setShowPreview] = useState(false);
  const [previewFormat, setPreviewFormat] = useState<"a4" | "thermal">("a4");

  const [customerId, setCustomerId] = useState(props.initialCustomerId ?? props.customers[0]?.id ?? "");
  const [customerQuery, setCustomerQuery] = useState("");
  const [customerOpen, setCustomerOpen] = useState(false);
  const [agencyId, setAgencyId] = useState(props.source?.agencyId ?? props.defaultAgencyId);
  const [issueDate, setIssueDate] = useState(props.today);
  const initialCustomer = props.customers.find((c) => c.id === (props.initialCustomerId ?? props.customers[0]?.id));
  const [dueDate, setDueDate] = useState(() => defaultDueDate(initialCustomer, props.today));
  const [dueDateTouched, setDueDateTouched] = useState(false);
  const [paymentMethod, setPaymentMethod] = useState<string>(initialCustomer?.isCounter ? "cash" : "bank");
  const [salesRepId, setSalesRepId] = useState<string>("");
  const [buyerName, setBuyerName] = useState<string>(props.source?.buyerName ?? "");
  const [buyerPhone, setBuyerPhone] = useState<string>(props.source?.buyerPhone ?? "");
  const [advance, setAdvance] = useState<string>("");

  const [lines, setLines] = useState<Line[]>(() =>
    props.source
      ? props.source.lines.map((l, idx) => ({ ...l, key: idx + 1, itemId: l.itemId ?? "" }))
      : [{ key: 1, itemId: "", description: "", quantity: 1, unitPrice: 0, discount: 0 }],
  );
  const [scanCode, setScanCode] = useState("");
  const [scanMsg, setScanMsg] = useState<string | null>(null);
  const [, startTransition] = useTransition();
  const nextKey = useMemo(() => Math.max(0, ...lines.map((l) => l.key)) + 1, [lines]);

  const customer = props.customers.find((c) => c.id === customerId) ?? null;

  const customerDocs = useMemo(
    () => props.documents.filter((d) => d.customerId === customerId),
    [props.documents, customerId],
  );
  const [preview, setPreview] = useState<{ id: string; reference: string } | null>(null);
  const history = useMemo(
    () => customerDocs.filter((d) => d.type === "INVOICE").slice(0, 6),
    [customerDocs],
  );
  const linkedDocs = useMemo(
    () =>
      customerDocs
        .filter((d) => d.type !== "INVOICE" && d.type !== "CREDIT_NOTE")
        .slice(0, 8),
    [customerDocs],
  );

  /** Taux de TVA d'une ligne : taxe de l'article, sinon taux par défaut. */
  const rateOf = (itemId: string | null | undefined) => props.items.find((i) => i.id === itemId)?.taxRate ?? props.vatRate;
  const mixedVat = lines.some((l) => rateOf(l.itemId) !== props.vatRate);
  const totals = useMemo(() => {
    let brut = 0;
    let remise = 0;
    let ht = 0;
    let tax = 0;
    for (const l of lines) {
      const base = l.quantity * l.unitPrice;
      const lineRemise = (base * (l.discount || 0)) / 100;
      const lineHt = base - lineRemise;
      brut += base;
      remise += lineRemise;
      ht += lineHt;
      tax += (lineHt * rateOf(l.itemId)) / 100;
    }
    const centimes = centimesOn(tax, props.centimesRate ?? 0);
    return { brut, remise, ht, tax, centimes, total: ht + tax + centimes };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lines, props.vatRate, props.centimesRate, props.items]);

  const isCounter = customer?.isCounter ?? false;
  const agencyReps = (props.salesReps ?? []).filter((r) => !r.agencyId || r.agencyId === agencyId);
  const counterCustomer = props.customers.find((c) => c.isCounter) ?? null;
  const accountCustomers = props.customers.filter((c) => !c.isCounter);
  const creditLimit = isCounter ? 0 : customer?.creditLimit ?? 0;
  const creditUsedAmt = props.creditUsed[customerId] ?? 0;
  const availableAdvance = isCounter ? 0 : props.advances?.[customerId] ?? 0;
  const advanceAmount = isCounter ? 0 : Math.max(0, Number(advance) || 0);
  const remainingDue = Math.max(0, totals.total - availableAdvance - advanceAmount);
  const creditProjected = creditUsedAmt + Math.max(0, totals.total - advanceAmount);
  const creditExceeded = creditLimit > 0 && creditProjected > creditLimit + 0.005;
  const creditRatio = creditLimit > 0 ? Math.min(1, creditUsedAmt / creditLimit) : 0;
  const creditAfterRatio = creditLimit > 0 ? Math.min(1, creditProjected / creditLimit) : 0;

  const agencyStock = agencyId ? (props.stock[agencyId] ?? {}) : {};

  function selectCustomer(id: string) {
    setCustomerId(id);
    setCustomerQuery("");
    setCustomerOpen(false);
    const c = props.customers.find((x) => x.id === id);
    if (!c?.isCounter) setSalesRepId("");
    if (c?.isCounter) {
      // Vente au comptant : échéance le jour même, espèces par défaut.
      setDueDate(issueDate);
      setPaymentMethod("cash");
    } else if (c && !dueDateTouched) {
      setDueDate(defaultDueDate(c, issueDate));
    }
  }

  /** L'échéance suit la date de facture et ne la précède jamais. */
  function changeIssueDate(value: string) {
    setIssueDate(value);
    if (!value) return;
    if (!dueDateTouched) setDueDate(defaultDueDate(customer, value));
    else if (dueDate && dueDate < value) setDueDate(value);
  }

  function updateLine(key: number, patch: Partial<Line>) {
    setLines((ls) => ls.map((l) => (l.key === key ? { ...l, ...patch } : l)));
  }

  function pickItem(key: number, itemId: string) {
    const item = props.items.find((i) => i.id === itemId);
    updateLine(key, {
      itemId,
      description: item?.name ?? "",
      unitPrice: item?.salePrice ?? 0,
    });
  }

  function addLine(item?: ItemInfo) {
    setLines((ls) => [
      ...ls,
      {
        key: nextKey,
        itemId: item?.id ?? "",
        description: item?.name ?? "",
        quantity: 1,
        unitPrice: item?.salePrice ?? 0,
        discount: 0,
      },
    ]);
  }

  function scanSubmit() {
    const code = scanCode.trim();
    if (!code) return;
    const item = props.items.find(
      (i) => i.barcode === code || i.sku.toLowerCase() === code.toLowerCase(),
    );
    if (item) {
      addLine(item);
      setScanMsg(`${item.sku} — ${item.name} ajouté.`);
    } else {
      setScanMsg(`Aucun article pour le code « ${code} ».`);
    }
    setScanCode("");
  }

  function importDelivery(doc: SalesDocInfo) {
    setCustomerId(doc.customerId);
    setLines(
      doc.lines.map((l, idx) => ({
        key: idx + 1,
        itemId: l.itemId ?? "",
        description: l.description,
        quantity: l.quantity,
        unitPrice: l.unitPrice,
        discount: l.discount,
      })),
    );
    setNotice(`Lignes importées depuis ${doc.reference}.`);
  }

  // ─── Saisie conservée sur le poste ─────────────────────
  const draftId = useRef("");
  const flags = useRef<{ interrupted: boolean; submittedAt?: number; done: boolean }>({ interrupted: false, done: false });
  const [ready, setReady] = useState(false);
  const [resumed, setResumed] = useState(false);
  /** Dernière saisie non terminée, proposée sans être rechargée d'office. */
  const [unfinished, setUnfinished] = useState<string | null>(null);
  const printed = useRef(false);
  const [offline, setOffline] = useState(false);
  const [parent, setParent] = useState(props.source ? { id: props.source.id, customerId: props.source.customerId } : null);

  useEffect(() => {
    const all = mergeServerDrafts(props.userId, props.wip).filter((d) => !forgotten.has(d.id));
    const back = resumeOnReturn;
    resumeOnReturn = undefined;
    // Un formulaire neuf reste vide : seuls un détour ou une coupure rechargent la saisie.
    const saved = props.source || props.resumeId === "new" ? undefined
      : props.resumeId ? all.find((d) => d.id === props.resumeId)
      : all.find((d) => d.id === back || d.interrupted || d.submittedAt);
    if (!saved && !props.source) setUnfinished(all.find((d) => d.id !== props.printedId)?.id ?? null);
    draftId.current = saved?.id ?? `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    if (saved) {
      const s = saved.form;
      flags.current = { interrupted: saved.interrupted, submittedAt: saved.submittedAt, done: false };
      // Retour depuis « Nouveau client » : le client demandé prime.
      const id = props.initialCustomerId ?? s.customerId;
      if (props.customers.some((c) => c.id === id)) setCustomerId(id);
      if (props.agencies.some((a) => a.id === s.agencyId)) setAgencyId(s.agencyId);
      setIssueDate(s.issueDate);
      // Une saisie gardée avant le correctif peut porter une échéance décalée.
      const savedCustomer = props.customers.find((c) => c.id === id);
      setDueDate(!s.dueDateTouched ? defaultDueDate(savedCustomer, s.issueDate) : s.dueDate < s.issueDate ? s.issueDate : s.dueDate);
      setDueDateTouched(s.dueDateTouched);
      setPaymentMethod(s.paymentMethod);
      setSalesRepId(s.salesRepId);
      setBuyerName(s.buyerName);
      setBuyerPhone(s.buyerPhone);
      setAdvance(s.advance);
      setParent(s.parent);
      setLines(s.lines);
      setResumed(true);
    }
    setReady(true);
    // Reprise une seule fois, à l'ouverture.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function linesPayload(): SalesLineInput[] {
    return lines
      .filter((l) => l.description.trim() && l.quantity > 0)
      .map((l) => ({
        itemId: l.itemId || null,
        description: l.description.trim(),
        quantity: l.quantity,
        unitPrice: l.unitPrice,
        discount: l.discount || 0,
      })) as SalesLineInput[];
  }

  function toPayload(payload: SalesLineInput[]): SalesDocPayload {
    return {
      customerId,
      agencyId,
      issueDate,
      dueDate: dueDate || undefined,
      paymentMethod,
      salesRepId: isCounter && salesRepId ? salesRepId : undefined,
      counterBuyerName: isCounter && buyerName.trim() ? buyerName.trim() : undefined,
      counterBuyerPhone: isCounter && buyerPhone.trim() ? buyerPhone.trim() : undefined,
      advanceAmount: advanceAmount || undefined,
      // Lien avec le proforma, tant que le client reste le même.
      parentId: parent && parent.customerId === customerId ? parent.id : undefined,
      lines: payload,
    };
  }

  // Copie serveur, pour reprendre la saisie depuis un autre poste.
  const push = useRef<{ signature: string; timer?: ReturnType<typeof setTimeout>; draft?: InvoiceDraft }>({ signature: "" });

  function sendNow() {
    clearTimeout(push.current.timer);
    const draft = push.current.draft;
    push.current.draft = undefined;
    return draft ? saveWipAction(draft).catch(() => {}) : Promise.resolve();
  }

  /** Saisie terminée ou abandonnée : oubliée ici et sur les autres postes. */
  async function forget() {
    flags.current.done = true;
    forgotten.add(draftId.current);
    clearTimeout(push.current.timer);
    push.current.draft = undefined;
    removeInvoiceDraft(props.userId, draftId.current);
    await removeWipAction(draftId.current, true).catch(() => {});
  }

  function keep() {
    if (!ready || flags.current.done) return;
    const valid = linesPayload();
    if (!valid.length) {
      clearTimeout(push.current.timer);
      push.current.draft = undefined;
      if (push.current.signature) void removeWipAction(draftId.current, false).catch(() => {});
      push.current.signature = "";
      return removeInvoiceDraft(props.userId, draftId.current);
    }
    const draft: InvoiceDraft = {
      id: draftId.current,
      updatedAt: Date.now(),
      interrupted: flags.current.interrupted,
      submittedAt: flags.current.submittedAt,
      label: (isCounter && buyerName.trim()) || props.customers.find((c) => c.id === customerId)?.name,
      form: { customerId, agencyId, issueDate, dueDate, dueDateTouched, paymentMethod, salesRepId, buyerName, buyerPhone, advance, parent, lines },
      payload: toPayload(valid),
    };
    saveInvoiceDraft(props.userId, draft);
    const signature = JSON.stringify([draft.form, draft.interrupted]);
    if (signature === push.current.signature) return;
    push.current.signature = signature;
    push.current.draft = draft;
    clearTimeout(push.current.timer);
    push.current.timer = setTimeout(sendNow, 2500);
  }

  useEffect(keep);

  useEffect(() => {
    const down = () => { flags.current.interrupted = true; setOffline(true); };
    const up = () => setOffline(false);
    if (!navigator.onLine) down();
    window.addEventListener("offline", down);
    window.addEventListener("online", up);
    return () => {
      window.removeEventListener("offline", down);
      window.removeEventListener("online", up);
    };
  }, []);

  async function clearDraft() {
    await forget();
    window.location.assign("/ventes/factures/nouvelle?saisie=new");
  }

  async function startOther() {
    await sendNow();
    window.location.assign("/ventes/factures/nouvelle?saisie=new");
  }

  function closePreview() {
    setShowPreview(false);
    if (!printed.current) return;
    keep();
    void sendNow();
    props.onPrinted(linesPayload().length ? draftId.current : "");
  }

  const keepForReturn = () => { resumeOnReturn = draftId.current; };

  function buildPayload(): SalesDocPayload | null {
    const payload = linesPayload();
    if (!customerId) {
      setError("Sélectionnez un client.");
      return null;
    }
    if (!payload.length) {
      setError("Ajoutez au moins une ligne valide.");
      return null;
    }
    return toPayload(payload);
  }

  async function submit(mode: "save" | "validate") {
    // Un double clic n'envoie qu'une facture.
    if (submitLock.current) return;
    setError(null);
    setNotice(null);
    const payload = buildPayload();
    if (!payload) return;
    if (isCounter && !buyerName.trim()) {
      setError("Indiquez le nom de l'acheteur (client comptoir).");
      return;
    }
    if (isCounter && agencyReps.length > 0 && !salesRepId) {
      setError("Indiquez la vendeuse qui a amené ce client comptoir.");
      return;
    }
    if (mode === "save" && advanceAmount > 0) {
      setError("L'acompte s'encaisse à la validation : validez la facture ou videz le champ.");
      return;
    }
    if (mode === "validate" && creditExceeded) {
      setError("Plafond de crédit dépassé : la validation est bloquée.");
      return;
    }
    const interrupted = () => {
      flags.current.interrupted = true;
      keep();
    };
    if (!navigator.onLine) {
      interrupted();
      setError("Vous êtes hors ligne : la saisie est conservée. Validez au retour de la connexion.");
      return;
    }
    submitLock.current = true;
    const accepted = await confirmBelowCost({ lines: payload.lines, discount: "discount" in payload ? Number(payload.discount) || 0 : 0 });
    submitLock.current = false;
    if (!accepted) return;
    const retryAgeMs = flags.current.submittedAt ? Date.now() - flags.current.submittedAt : undefined;
    flags.current.submittedAt ??= Date.now();
    keep();
    submitLock.current = true;
    setPendingAction(mode);
    startTransition(async () => {
      const res = await (mode === "validate"
        ? createValidatedInvoiceAction({ ...payload, retryAgeMs })
        : createSalesDocAction({ ...payload, retryAgeMs, type: "INVOICE" })
      ).catch(() => ({ ok: false, lost: true, error: "Connexion interrompue : la saisie est conservée, vous pouvez réessayer." } as { ok: boolean; lost?: boolean; error?: string; documentId?: string; warning?: string }));
      setPendingAction(null);
      if (res.ok) {
        await forget();
        if (res.warning) tell(res.warning);
        router.push(res.documentId ? `/documents/${res.documentId}` : "/ventes");
      } else {
        // Échec : le formulaire redevient utilisable (après succès, il reste
        // verrouillé pendant l'ouverture du document).
        submitLock.current = false;
        if (("lost" in res && res.lost) || res.error === "Session expirée.") interrupted();
        else {
          // Refus du serveur : rien n'a été créé.
          flags.current.submittedAt = undefined;
          keep();
        }
        setError(res.error ?? "Erreur inconnue.");
      }
    });
  }

  const filteredCustomers = useMemo(() => {
    const q = customerQuery.trim().toLowerCase();
    const registered = props.customers.filter((c) => !c.isCounter);
    const list = q
      ? registered.filter(
          (c) =>
            c.name.toLowerCase().includes(q) ||
            c.code.toLowerCase().includes(q) ||
            (c.phone ?? "").includes(q),
        )
      : registered;
    return list.slice(0, 8);
  }, [props.customers, customerQuery]);

  const pending = pendingAction !== null;
  const activeAgency = props.agencies.find((a) => a.id === agencyId) ?? null;

  const previewData: PrintDocumentData = {
    doc: {
      id: "draft-preview",
      reference: props.nextReference,
      type: "INVOICE",
      typeLabel: "FACTURE",
      status: "DRAFT",
      statusLabel: "Brouillon (aperçu)",
      issueDate,
      dueDate: dueDate || null,
      currency: props.company.currency,
      subtotal: totals.ht,
      discount: 0,
      taxTotal: totals.tax,
      total: totals.total,
      centimes: totals.centimes,
      paidAmount: advanceAmount,
      paymentMethod,
      partyRoleLabel: "Facturé à",
    },
    lines: lines
      .filter((l) => l.description.trim() || l.unitPrice > 0)
      .map((l) => {
        const lineHt = l.quantity * l.unitPrice * (1 - (l.discount || 0) / 100);
        const lineTtc = lineHt * (1 + rateOf(l.itemId) / 100);
        const item = props.items.find((i) => i.id === l.itemId);
        return {
          id: String(l.key),
          sku: item?.sku ?? null,
          unit: null,
          description: l.description.trim() || item?.name || "Article",
          quantity: l.quantity,
          unitPrice: l.unitPrice,
          discount: l.discount || 0,
          taxRate: rateOf(l.itemId),
          total: lineTtc,
        };
      }),
    customer: customer
      ? {
          name: customer.name,
          code: customer.code,
          address: customer.address,
          phone: customer.phone,
          email: customer.email,
        }
      : null,
    agency: activeAgency ? { name: activeAgency.name, code: activeAgency.code, address: null } : null,
    company: props.company,
    template:
      props.documentHeader || props.documentFooter
        ? {
            name: "Identité société",
            headerText: props.documentHeader ?? null,
            footerText: props.documentFooter ?? null,
            legalMentions: null,
            showLogo: true,
            showPrices: true,
          }
        : null,
  };

  return (
    <>
    <div className="page-stack no-print" style={{ display: "flex", flexDirection: "column", gap: 20 }}>
      {/* ─── En-tête ─────────────────────────────────────────── */}
      <header className="page-head">
        <div>
          <nav style={{ display: "flex", gap: 6, alignItems: "center", fontSize: 11.5, color: "var(--muted)" }}>
            <Link href="/ventes" style={{ color: "inherit" }}>Ventes</Link>
            <span>/</span>
            <Link href="/ventes" style={{ color: "inherit" }}>Factures</Link>
            <span>/</span>
            <b style={{ color: "var(--ink)" }}>Nouvelle facture</b>
          </nav>
          <h1 style={{ display: "flex", alignItems: "center", gap: 12, flexWrap: "wrap" }}>
            Nouvelle facture
            {!props.direct && <span className="pill gray"><i />Brouillon</span>}
          </h1>
          <p>
            Facture {props.nextReference} — {props.source ? `d'après le proforma ${props.source.reference}` : "saisie en cours"}. {props.direct ? "Son émission" : "La validation"} débitera le stock,
            contrôlera le plafond de crédit et générera l&apos;écriture comptable VE.
          </p>
        </div>
        <div className="head-actions">
          <button className="btn btn-secondary" onClick={() => setShowPreview(true)}>
            <Printer size={14} /> Aperçu A4 / 80 mm
          </button>
          {!props.direct && (
            <button
              className="btn btn-secondary"
              disabled={pending}
              onClick={() => submit("save")}
            >
              {pendingAction === "save" ? <Spinner size={14} /> : <Save size={14} />} {pendingAction === "save" ? "Enregistrement…" : "Enregistrer"}
            </button>
          )}
          <button
            className="btn btn-primary"
            disabled={pending || !props.canValidate || creditExceeded}
            title={!props.canValidate ? "Permission « valider » requise" : creditExceeded ? "Plafond de crédit dépassé" : undefined}
            onClick={() => submit("validate")}
          >
            {pendingAction === "validate" ? <Spinner size={14} /> : <CheckCircle2 size={14} />} {pendingAction === "validate" ? "Validation…" : "Valider et comptabiliser"}
          </button>
        </div>
      </header>

      {error && <p className="form-error">{error}</p>}
      {offline && <p className="form-error" role="status">Connexion perdue : la saisie est conservée sur ce poste. Elle apparaîtra dans Documents de vente si vous quittez cet écran.</p>}
      {resumed && (
        <p style={{ margin: 0, fontSize: 12.5, color: "var(--muted)" }}>
          Saisie non terminée reprise.{" "}
          <button type="button" className="btn btn-secondary btn-sm" onClick={clearDraft}>Effacer et recommencer</button>{" "}
          <button type="button" className="btn btn-secondary btn-sm" onClick={startOther}>Garder et en saisir une autre</button>
        </p>
      )}
      {props.printedId && (
        <p style={{ margin: 0, fontSize: 12.5, color: "var(--muted)" }} role="status">
          Aperçu imprimé : le formulaire a été vidé.{" "}
          <button type="button" className="btn btn-secondary btn-sm" onClick={() => props.onRestore(props.printedId!)}>Reprendre cette saisie</button>
        </p>
      )}
      {unfinished && !props.printedId && (
        <p style={{ margin: 0, fontSize: 12.5, color: "var(--muted)" }}>
          Une saisie précédente n&apos;a pas été terminée.{" "}
          <button type="button" className="btn btn-secondary btn-sm" onClick={() => props.onRestore(unfinished)}>La reprendre</button>
        </p>
      )}
      {notice && <p style={{ margin: 0, color: "var(--green)", fontSize: 12.5 }}>{notice}</p>}

      <DocumentPreview doc={preview} onClose={() => setPreview(null)} />
      <div className="inv-layout">
        {/* ─── Colonne principale ────────────────────────────── */}
        <div style={{ display: "flex", flexDirection: "column", gap: 20, minWidth: 0 }}>
          <section className="card">
            <header className="card-head">
              <div>
                <h2>Entête de facture</h2>
                <p>Client, dates, agence et mode de paiement.</p>
              </div>
            </header>
            <div className="card-body">
              <CashFlowVisual
                from={{ icon: Store, label: "Agence", name: props.agencies.find((a) => a.id === agencyId)?.name ?? "Agence" }}
                to={{ icon: UserRound, label: "Client", name: (isCounter ? buyerName.trim() : customer?.name) || "À choisir" }}
                value={totals.total}
              />
              <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginBottom: 14 }} role="radiogroup" aria-label="Type de client">
                <button
                  type="button"
                  role="radio"
                  aria-checked={isCounter}
                  className={`btn btn-sm ${isCounter ? "btn-primary" : ""}`}
                  disabled={!counterCustomer}
                  onClick={() => counterCustomer && selectCustomer(counterCustomer.id)}
                >
                  Client comptoir (comptant)
                </button>
                <button
                  type="button"
                  role="radio"
                  aria-checked={!isCounter}
                  className={`btn btn-sm ${!isCounter ? "btn-primary" : ""}`}
                  disabled={accountCustomers.length === 0}
                  onClick={() => {
                    if (!isCounter) return;
                    const c = accountCustomers[0];
                    if (c) selectCustomer(c.id);
                  }}
                >
                  Client enregistré (crédit possible)
                </button>
                <Link href="/clients" className="btn btn-sm btn-secondary" onClick={keepForReturn}>+ Nouveau client</Link>
              </div>
              <div className="form-grid-2">
                {!isCounter && (
                <label className="field" style={{ position: "relative" }}>
                  <span>Client enregistré</span>
                  <div style={{ position: "relative" }}>
                    <Search
                      size={14}
                      style={{ position: "absolute", left: 10, top: "50%", transform: "translateY(-50%)", color: "var(--faint)", pointerEvents: "none" }}
                    />
                    <input
                      style={{ ...inputStyle, paddingLeft: 30 }}
                      placeholder="Rechercher un client…"
                      value={customerOpen ? customerQuery : customer ? `${customer.code} — ${customer.name}` : ""}
                      onFocus={() => {
                        setCustomerOpen(true);
                        setCustomerQuery("");
                      }}
                      onChange={(e) => {
                        setCustomerQuery(e.target.value);
                        setCustomerOpen(true);
                      }}
                      onBlur={() => setTimeout(() => setCustomerOpen(false), 150)}
                    />
                    <ChevronDown
                      size={14}
                      style={{ position: "absolute", right: 10, top: "50%", transform: "translateY(-50%)", color: "var(--faint)", pointerEvents: "none" }}
                    />
                  </div>
                  {customerOpen && (
                    <div
                      style={{
                        position: "absolute",
                        zIndex: 30,
                        top: "calc(100% + 4px)",
                        left: 0,
                        right: 0,
                        background: "var(--surface)",
                        border: "1px solid var(--line)",
                        borderRadius: 10,
                        boxShadow: "0 12px 32px rgb(15 30 70 / 12%)",
                        maxHeight: 260,
                        overflowY: "auto",
                      }}
                    >
                      {filteredCustomers.map((c) => (
                        <button
                          key={c.id}
                          type="button"
                          onMouseDown={(e) => {
                            e.preventDefault();
                            selectCustomer(c.id);
                          }}
                          style={{
                            display: "flex",
                            width: "100%",
                            flexDirection: "column",
                            gap: 1,
                            padding: "8px 12px",
                            border: 0,
                            background: c.id === customerId ? "var(--accent-soft, #eef2ff)" : "transparent",
                            textAlign: "left",
                            font: "inherit",
                            cursor: "pointer",
                          }}
                        >
                          <b style={{ fontSize: 12.5, color: "var(--ink)" }}>{c.code} — {c.name}</b>
                          <small style={{ fontSize: 10.5, color: "var(--muted)" }}>
                            {c.phone ?? c.email ?? ""}{c.creditLimit > 0 ? ` · Plafond ${amount(c.creditLimit)} F` : " · Crédit autorisé"}
                          </small>
                        </button>
                      ))}
                      {filteredCustomers.length === 0 && (
                        <p style={{ padding: 12, margin: 0, fontSize: 12, color: "var(--muted)" }}>
                          Aucun client ne correspond à « {customerQuery} ».
                        </p>
                      )}
                    </div>
                  )}
                </label>
                )}

                {isCounter && (
                  <div className="counter-buyer-box">
                    <label className="field">
                      <span>Nom de l&apos;acheteur *</span>
                      <input
                        style={inputStyle}
                        list="counter-buyers-list"
                        value={buyerName}
                        maxLength={120}
                        autoComplete="off"
                        placeholder="Ex. : Mme Mabiala"
                        aria-required
                        onChange={(e) => {
                          const v = e.target.value;
                          setBuyerName(v);
                          const known = (props.counterBuyers ?? []).find((b) => b.name.toLowerCase() === v.trim().toLowerCase());
                          if (known?.phone && !buyerPhone) setBuyerPhone(known.phone);
                        }}
                      />
                      <datalist id="counter-buyers-list">
                        {(props.counterBuyers ?? []).map((b) => (
                          <option key={b.id} value={b.name}>{b.phone ?? ""}</option>
                        ))}
                      </datalist>
                    </label>
                    <label className="field">
                      <span>Téléphone (facultatif)</span>
                      <input style={inputStyle} type="tel" value={buyerPhone} maxLength={30} onChange={(e) => setBuyerPhone(e.target.value)} placeholder="Pour les relances" />
                    </label>
                    <small>Enregistré comme client comptoir (pas de compte client) — repris sur la facture et dans la liste des clients comptoir.</small>
                  </div>
                )}

                <label className="field">
                  <span>Numéro de facture</span>
                  <input style={{ ...inputStyle, background: "var(--surface-3, #f4f6fb)", color: "var(--muted)" }} value={props.nextReference} readOnly />
                  <small style={{ color: "var(--faint)", fontSize: 10.5 }}>Attribué automatiquement à l&apos;enregistrement.</small>
                </label>

                <label className="field">
                  <span>Date de facture</span>
                  <input style={inputStyle} type="date" value={issueDate} onChange={(e) => changeIssueDate(e.target.value)} />
                </label>

                <label className="field">
                  <span>Date d&apos;échéance</span>
                  <input
                    style={inputStyle}
                    type="date"
                    value={dueDate}
                    min={issueDate}
                    onBlur={() => { if (dueDate && dueDate < issueDate) setDueDate(issueDate); }}
                    onChange={(e) => {
                      setDueDate(e.target.value);
                      setDueDateTouched(true);
                    }}
                  />
                </label>

                {props.canChooseAgency && (
                  <label className="field">
                    <span>Agence</span>
                    <select style={inputStyle} value={agencyId} onChange={(e) => setAgencyId(e.target.value)}>
                      {props.agencies.map((a) => (
                        <option key={a.id} value={a.id}>{a.name}</option>
                      ))}
                    </select>
                  </label>
                )}

                {isCounter && (
                  <div className="field rep-counter-box">
                    <span>Vendeuse (commerciale) qui a amené le client *</span>
                    {agencyReps.length > 0 ? (
                      <select style={inputStyle} value={salesRepId} onChange={(e) => setSalesRepId(e.target.value)} aria-required aria-label="Vendeuse">
                        <option value="">— Choisir la vendeuse —</option>
                        {agencyReps.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
                      </select>
                    ) : (
                      <small className="rep-counter-empty">
                        Aucune vendeuse déclarée pour cette agence. <Link href="/vendeuses" onClick={keepForReturn}>Ajouter une vendeuse</Link>
                      </small>
                    )}
                  </div>
                )}

                <label className="field">
                  <span>{isCounter ? "Mode de paiement (encaissé à la validation)" : "Mode de règlement prévu"}</span>
                  <select style={inputStyle} value={paymentMethod} onChange={(e) => setPaymentMethod(e.target.value)}>
                    {PAYMENT_METHODS.map((m) => (
                      <option key={m.value} value={m.value}>{m.label}</option>
                    ))}
                  </select>
                </label>

                {!isCounter && (
                  <label className="field">
                    <span>Acompte versé maintenant (FCFA)</span>
                    <input style={inputStyle} type="number" min={0} step="any" value={advance} placeholder="0 = aucune avance" onChange={(e) => setAdvance(e.target.value)} />
                    <small style={{ color: "var(--faint)", fontSize: 10.5 }}>
                      Encaissé à la validation par le mode de règlement ci-contre.
                      {availableAdvance > 0 ? ` Avance déjà versée par ce client : ${amount(availableAdvance)} FCFA, déduite d'office.` : ""}
                    </small>
                  </label>
                )}
              </div>

              {customer && isCounter && (
                <div style={{ marginTop: 16, padding: "12px 14px", borderRadius: 10, border: "1px solid var(--line)", background: "var(--surface-3, #f4f6fb)", fontSize: 12 }}>
                  <b style={{ fontSize: 12.5 }}>Vente au comptant — client comptoir</b>
                  <p style={{ margin: "4px 0 0", color: "var(--muted)" }}>
                    Aucun crédit n&apos;est accordé au client comptoir : à la validation, la facture est encaissée en totalité
                    ({amount(totals.total)} FCFA) par le mode de paiement choisi et passe au statut « Payée ».
                    Pour vendre à crédit, choisissez un client enregistré.
                  </p>
                </div>
              )}

              {/* ─── Plafond de crédit ─────────────────────── */}
              {customer && !isCounter && (
                <div
                  style={{
                    marginTop: 16,
                    padding: "12px 14px",
                    borderRadius: 10,
                    border: `1px solid ${creditExceeded ? "var(--red, #e5484d)" : "var(--line)"}`,
                    background: creditExceeded ? "var(--red-soft, #fdecec)" : "var(--surface-3, #f4f6fb)",
                  }}
                >
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", gap: 12, flexWrap: "wrap" }}>
                    <b style={{ fontSize: 12.5 }}>Plafond de crédit — {customer.name}</b>
                    <span style={{ fontSize: 11.5, color: "var(--muted)" }}>
                      {creditLimit > 0 ? (
                        <>
                          Utilisé <b className="num">{amount(creditUsedAmt)}</b> /{" "}
                          <b className="num">{amount(creditLimit)}</b> FCFA — après facture :{" "}
                          <b className="num" style={{ color: creditExceeded ? "var(--red, #e5484d)" : "var(--ink)" }}>
                            {amount(creditProjected)}
                          </b>
                        </>
                      ) : (
                        "Client en compte : crédit autorisé sans plafond (définissez un plafond sur la fiche client si besoin)."
                      )}
                    </span>
                  </div>
                  {creditLimit > 0 && (
                    <>
                      <div className="meter" style={{ marginTop: 8 }}>
                        <i
                          style={{
                            width: `${creditAfterRatio * 100}%`,
                            background: creditExceeded
                              ? "linear-gradient(90deg, #e5484d, #f08a8d)"
                              : undefined,
                          }}
                        />
                      </div>
                      <div style={{ display: "flex", justifyContent: "space-between", marginTop: 5, fontSize: 10.5, color: "var(--faint)" }}>
                        <span>Consommé : {Math.round(creditRatio * 100)} %</span>
                        <span>Projection avec cette facture : {Math.round(creditAfterRatio * 100)} %</span>
                      </div>
                      {creditExceeded && (
                        <p style={{ margin: "8px 0 0", fontSize: 11.5, color: "var(--red, #e5484d)", fontWeight: 600 }}>
                          Plafond dépassé de {amount(creditProjected - creditLimit)} FCFA — la validation est bloquée.
                          Enregistrez le brouillon ou réduisez le montant.
                        </p>
                      )}
                    </>
                  )}
                </div>
              )}
            </div>
          </section>

          {/* ─── Lignes de facture ────────────────────────── */}
          <section className="card">
            <header className="card-head">
              <div>
                <h2>Lignes de facture</h2>
                <p>Articles du catalogue ou lignes libres. Disponibilité calculée sur l&apos;agence sélectionnée.</p>
              </div>
              <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
                <Barcode size={15} style={{ color: "var(--faint)" }} />
                <input
                  style={{ ...inputStyle, width: 220 }}
                  placeholder="Scanner / saisir un code-barres…"
                  value={scanCode}
                  onChange={(e) => setScanCode(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      e.preventDefault();
                      scanSubmit();
                    }
                  }}
                />
              </div>
            </header>
            <div className="card-body" style={{ paddingTop: 0 }}>
              {scanMsg && (
                <p style={{ margin: "0 0 10px", fontSize: 11.5, color: "var(--muted)" }}>{scanMsg}</p>
              )}
              <div className="table-wrap">
                <table className="tbl tbl-lines">
                  <thead>
                    <tr>
                      <th style={{ width: "32%" }}>Article / désignation</th>
                      <th className="num" style={{ width: 80 }}>Qté</th>
                      <th className="num" style={{ width: 120 }}>P.U. HT</th>
                      <th className="num" style={{ width: 80 }}>Rem. %</th>
                      <th className="num" style={{ width: 120 }}>Total HT</th>
                      <th className="num" style={{ width: 90 }}>Dispo</th>
                      <th style={{ width: 36 }} />
                    </tr>
                  </thead>
                  <tbody>
                    {lines.map((l) => {
                      const lineHt = l.quantity * l.unitPrice * (1 - (l.discount || 0) / 100);
                      const item = props.items.find((i) => i.id === l.itemId);
                      const dispo = l.itemId ? (agencyStock[l.itemId] ?? null) : null;
                      const overStock = dispo !== null && item?.type === "PRODUCT" && l.quantity > dispo;
                      return (
                        <tr key={l.key}>
                          <td>
                            <ComboSelect style={inputStyle} value={l.itemId} onChange={(e) => pickItem(l.key, e.target.value)}>
                              <option value="">— Article du catalogue —</option>
                              {props.items.map((i) => (
                                <option key={i.id} value={i.id} data-search={i.barcode}>{i.sku} · {i.name}</option>
                              ))}
                            </ComboSelect>
                            <input
                              style={{ ...inputStyle, marginTop: 6 }}
                              placeholder="Désignation libre…"
                              value={l.description}
                              onChange={(e) => updateLine(l.key, { description: e.target.value })}
                            />
                          </td>
                          <td>
                            <input style={inputStyle} type="number" min={0} step="any" value={l.quantity}
                              onChange={(e) => updateLine(l.key, { quantity: Number(e.target.value) })} />
                          </td>
                          <td>
                            <input style={inputStyle} type="number" min={0} step="any" value={l.unitPrice}
                              onChange={(e) => updateLine(l.key, { unitPrice: Number(e.target.value) })} />
                          </td>
                          <td>
                            <input style={inputStyle} type="number" min={0} max={100} step="any" value={l.discount}
                              onChange={(e) => updateLine(l.key, { discount: Number(e.target.value) })} />
                          </td>
                          <td className="num cell-strong">{amount(lineHt)}</td>
                          <td className="num" style={{ color: overStock ? "var(--red, #e5484d)" : "var(--muted)", fontWeight: overStock ? 700 : 400 }}>
                            {item?.type === "SERVICE" ? "Service" : dispo === null ? "—" : amount(dispo)}
                          </td>
                          <td>
                            <button
                              className="icon-btn"
                              disabled={lines.length === 1}
                              onClick={() => setLines((ls) => ls.filter((x) => x.key !== l.key))}
                              aria-label="Supprimer la ligne"
                            >
                              <Trash2 size={14} />
                            </button>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
              <button className="btn btn-secondary btn-sm" style={{ marginTop: 10 }} onClick={() => addLine()}>
                Ajouter une ligne
              </button>
            </div>
          </section>
        </div>

        {/* ─── Colonne latérale ──────────────────────────────── */}
        <aside style={{ display: "flex", flexDirection: "column", gap: 20, minWidth: 0 }}>
          <section className="card">
            <header className="card-head">
              <div>
                <h2>Total</h2>
                <p>Calculé en direct — {mixedVat ? "TVA selon les articles" : `TVA ${props.vatRate} %`}.</p>
              </div>
            </header>
            <div className="card-body">
              <div className="totals-box">
                <div><span>Total brut HT</span><b className="num">{amount(totals.brut)} FCFA</b></div>
                <div><span>Remises</span><b className="num">− {amount(totals.remise)} FCFA</b></div>
                <div><span>Sous-total HT</span><b className="num">{amount(totals.ht)} FCFA</b></div>
                <div><span>{mixedVat ? "TVA" : `TVA ${props.vatRate} %`}</span><b className="num">{amount(totals.tax)} FCFA</b></div>
                {totals.centimes > 0 && (
                  <div><span>Centimes additionnels {props.centimesRate} %</span><b className="num">{amount(totals.centimes)} FCFA</b></div>
                )}
                <div className="grand"><span>Total TTC</span><b className="num">{amount(totals.total)} FCFA</b></div>
                {advanceAmount + availableAdvance > 0 && (
                  <>
                    <div><span>Avance / acompte</span><b className="num">− {amount(Math.min(totals.total, advanceAmount + availableAdvance))} FCFA</b></div>
                    <div className="grand"><span>Reste à payer</span><b className="num">{amount(remainingDue)} FCFA</b></div>
                  </>
                )}
              </div>
            </div>
          </section>

          <section className="card">
            <header className="card-head">
              <div>
                <h2>Écriture générée automatiquement</h2>
                <p>Journal VE — comptabilisée à la validation.</p>
              </div>
              <Landmark size={16} style={{ color: "var(--faint)" }} />
            </header>
            <div className="card-body">
              <table className="tbl">
                <thead>
                  <tr><th>Compte</th><th>Libellé</th><th className="num">Débit</th><th className="num">Crédit</th></tr>
                </thead>
                <tbody>
                  <tr>
                    <td className="cell-strong num">411</td>
                    <td>Clients</td>
                    <td className="num cell-strong">{amount(totals.total)}</td>
                    <td className="num">—</td>
                  </tr>
                  <tr>
                    <td className="cell-strong num">701</td>
                    <td>Ventes de marchandises</td>
                    <td className="num">—</td>
                    <td className="num">{amount(totals.ht)}</td>
                  </tr>
                  {totals.tax > 0 && (
                    <tr>
                      <td className="cell-strong num">443</td>
                      <td>TVA facturée</td>
                      <td className="num">—</td>
                      <td className="num">{amount(totals.tax)}</td>
                    </tr>
                  )}
                  {totals.centimes > 0 && (
                    <tr>
                      <td className="cell-strong num">443</td>
                      <td>Centimes additionnels</td>
                      <td className="num">—</td>
                      <td className="num">{amount(totals.centimes)}</td>
                    </tr>
                  )}
                </tbody>
              </table>
              <p style={{ margin: "10px 0 0", fontSize: 10.5, color: "var(--faint)" }}>
                411 {props.nextReference} — {customer?.name ?? "client"} · analytique agence
              </p>
            </div>
          </section>

          <section className="card">
            <header className="card-head">
              <div>
                <h2>Historique du client</h2>
                <p>Dernières factures.</p>
              </div>
              <FileText size={16} style={{ color: "var(--faint)" }} />
            </header>
            <div className="card-body">
              {history.length === 0 ? (
                <p style={{ margin: 0, fontSize: 12, color: "var(--muted)" }}>
                  Aucune facture pour ce client.
                </p>
              ) : (
                <table className="tbl tbl-fit">
                  <tbody>
                    {history.map((d) => (
                      <tr key={d.id} className="is-clickable" onClick={() => setPreview(d)}>
                        <td>
                          <button type="button" className="link-btn num" title={`Aperçu ${d.reference}`}>{d.reference}</button>
                          <br />
                          <small className="cell-muted">{dateFr(d.issueDate)}</small>
                        </td>
                        <td className="num" style={{ textAlign: "right" }}>{amount(d.total)}</td>
                        <td style={{ textAlign: "right" }}>
                          <span className={`pill ${STATUS_PILL[d.status] ?? "gray"}`}><i />{d.statusLabel}</span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>
          </section>

          <section className="card">
            <header className="card-head">
              <div>
                <h2>Documents liés</h2>
                <p>Devis, commandes et livraisons du client.</p>
              </div>
              <Truck size={16} style={{ color: "var(--faint)" }} />
            </header>
            <div className="card-body">
              {linkedDocs.length === 0 ? (
                <p style={{ margin: 0, fontSize: 12, color: "var(--muted)" }}>
                  Aucun document lié pour ce client.
                </p>
              ) : (
                <table className="tbl tbl-fit">
                  <tbody>
                    {linkedDocs.map((d) => (
                      <tr key={d.id}>
                        <td>
                          <span className="pill gray"><i />{d.typeLabel}</span>{" "}
                          <button type="button" className="link-btn num" title={`Aperçu ${d.reference}`} onClick={() => setPreview(d)}>{d.reference}</button>
                          <br />
                          <small className="cell-muted">{dateFr(d.issueDate)} · {amount(d.total)} F</small>
                        </td>
                        <td style={{ textAlign: "right", whiteSpace: "nowrap" }}>
                          <span className={`pill ${STATUS_PILL[d.status] ?? "gray"}`}><i />{d.statusLabel}</span>
                          {d.type === "DELIVERY" && d.status === "VALIDATED" && !d.billed && (
                            <button
                              className="btn btn-secondary btn-sm"
                              style={{ marginTop: 6 }}
                              onClick={() => importDelivery(d)}
                            >
                              Importer
                            </button>
                          )}
                          {d.billed && (
                            <small className="cell-muted" style={{ display: "block", marginTop: 4 }}>Facturée</small>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>
          </section>
        </aside>
      </div>
    </div>

    {showPreview && (
      <div className="modal-backdrop no-print" onClick={closePreview}>
        <div className="modal-card" style={{ maxWidth: 880, width: "95vw", maxHeight: "92vh", overflowY: "auto" }} onClick={(e) => e.stopPropagation()}>
          <header className="modal-head">
            <div>
              <h3>Aperçu {previewFormat === "thermal" ? "thermique 80 mm" : "A4"} — {props.nextReference}</h3>
              <p>Choisissez le format puis lancez l’impression.</p>
            </div>
            <div style={{ display: "flex", gap: 6, alignItems: "center", flexWrap: "wrap" }}>
              <button type="button" className={`btn btn-sm ${previewFormat === "a4" ? "btn-primary" : "btn-secondary"}`} aria-pressed={previewFormat === "a4"} onClick={() => setPreviewFormat("a4")}>A4</button>
              <button type="button" className={`btn btn-sm ${previewFormat === "thermal" ? "btn-primary" : "btn-secondary"}`} aria-pressed={previewFormat === "thermal"} onClick={() => setPreviewFormat("thermal")}>Thermique 80 mm</button>
              <button type="button" className="btn btn-secondary btn-sm" onClick={() => { printed.current = true; window.print(); }}>
                <Printer size={14} /> Imprimer
              </button>
              <button type="button" className="icon-btn" onClick={closePreview} aria-label="Fermer"><X size={16} /></button>
            </div>
          </header>
          <div className="modal-body" style={{ background: "#eef2f6", padding: 18 }}>
            <PrintDocument data={previewData} format={previewFormat} />
          </div>
        </div>
      </div>
    )}

    <div className="print-only">
      <PrintDocument data={previewData} format={previewFormat} />
    </div>
    </>
  );
}
