// Icônes colorées de l'interface classique (style « tuiles de bureau »).
// Module sans état : importable par les composants serveur et client.
// Règle : une fonction = un pictogramme. Aucune icône Lucide n'est utilisée
// deux fois dans cette table (contrôlé au chargement en développement).

import { TriangleAlert,
  Activity, ArrowDownToLine, ArrowLeftRight, ArrowRightLeft, ArrowUpFromLine, BadgeDollarSign, Bell,
  BookOpen, BookText, Boxes, Building, Building2, CalendarClock, ChartPie, CheckCircle2, CircleUserRound,
  ClipboardCheck, ClipboardList, Coins, CreditCard, Crown, Database, Factory, FileBarChart, FileSignature,
  FileSpreadsheet, FileStack, Files, FileText, FolderInput, FolderTree, Gauge, HandCoins, History, Hourglass, ImageIcon,
  KeyRound, Landmark, LayoutDashboard, Link2, ListChecks, LifeBuoy, LogOut, ChartColumnBig, MessagesSquare, MapPinned, MonitorSmartphone, NotebookTabs,
  Package, PackageCheck, PackageSearch, Percent, PiggyBank, Printer, Receipt, RefreshCw, Scale, Settings2,
  Search, ShieldCheck, ShoppingCart, SlidersHorizontal, Stamp, Store, Tag, TrendingUp, Trophy, Truck, Undo2, UserPlus,
  Users, Vault, Wallet, Warehouse, Waves, Workflow, type LucideIcon,
} from "lucide-react";
import type { ClassicIcon } from "@/lib/classic-home";

export const CLASSIC_ICONS: Record<ClassicIcon, { Icon: LucideIcon; color: string }> = {
  // Achats
  purchase: { Icon: ShoppingCart, color: "#0d9488" },
  purchaseOrders: { Icon: ListChecks, color: "#0f766e" },
  purchaseInvoices: { Icon: FileStack, color: "#b45309" },
  purchaseReturn: { Icon: Undo2, color: "#7c3aed" },
  supplier: { Icon: Factory, color: "#ea580c" },
  partyPay: { Icon: FileText, color: "#78716c" },
  // Ventes
  orders: { Icon: ClipboardCheck, color: "#16a34a" },
  quote: { Icon: FileSignature, color: "#7c3aed" },
  delivery: { Icon: PackageCheck, color: "#0d9488" },
  invoice: { Icon: Receipt, color: "#4f46e5" },
  salesDocs: { Icon: Files, color: "#4338ca" },
  saleReturn: { Icon: ArrowLeftRight, color: "#2563eb" },
  customer: { Icon: UserPlus, color: "#16a34a" },
  partyIn: { Icon: ArrowDownToLine, color: "#7c3aed" },
  pos: { Icon: Store, color: "#db2777" },
  netSales: { Icon: CheckCircle2, color: "#22c55e" },
  grossProfit: { Icon: Coins, color: "#15803d" },
  // Stock
  item: { Icon: Package, color: "#475569" },
  categories: { Icon: FolderTree, color: "#0f766e" },
  stock: { Icon: Boxes, color: "#f59e0b" },
  inventory: { Icon: ClipboardList, color: "#f97316" },
  adjustments: { Icon: PackageSearch, color: "#ea580c" },
  transfer: { Icon: Truck, color: "#0891b2" },
  price: { Icon: Tag, color: "#06b6d4" },
  priceList: { Icon: Printer, color: "#64748b" },
  // Trésorerie
  cashPay: { Icon: Wallet, color: "#166534" },
  cashIn: { Icon: HandCoins, color: "#f59e0b" },
  cashSessions: { Icon: Vault, color: "#92400e" },
  cashQuery: { Icon: Search, color: "#92400e" },
  bankPay: { Icon: BadgeDollarSign, color: "#10b981" },
  bankIn: { Icon: Landmark, color: "#334155" },
  bankTransfer: { Icon: ArrowRightLeft, color: "#0284c7" },
  bankAccounts: { Icon: CreditCard, color: "#1e40af" },
  cashBank: { Icon: Building, color: "#0ea5e9" },
  // Comptabilité
  dayBook: { Icon: BookText, color: "#1f2937" },
  ledger: { Icon: BookOpen, color: "#a855f7" },
  trialBalance: { Icon: Scale, color: "#a16207" },
  lettrage: { Icon: Link2, color: "#9333ea" },
  recPay: { Icon: FileSpreadsheet, color: "#0891b2" },
  aging: { Icon: CalendarClock, color: "#dc2626" },
  expenses: { Icon: ChartPie, color: "#0ea5e9" },
  profitLoss: { Icon: TrendingUp, color: "#059669" },
  bilan: { Icon: ArrowUpFromLine, color: "#0f766e" },
  flux: { Icon: Waves, color: "#0891b2" },
  dsf: { Icon: NotebookTabs, color: "#be123c" },
  assets: { Icon: Warehouse, color: "#9333ea" },
  tax: { Icon: Percent, color: "#b45309" },
  accounts: { Icon: PiggyBank, color: "#16a34a" },
  // Pilotage
  dashboard: { Icon: LayoutDashboard, color: "#2563eb" },
  supervision: { Icon: Gauge, color: "#1d4ed8" },
  direction: { Icon: Crown, color: "#1d4ed8" },
  trophy: { Icon: Trophy, color: "#d97706" },
  reports: { Icon: FileBarChart, color: "#0369a1" },
  validation: { Icon: Stamp, color: "#4f46e5" },
  // Configuration
  admin: { Icon: Settings2, color: "#475569" },
  agencies: { Icon: MapPinned, color: "#2563eb" },
  users: { Icon: Users, color: "#2563eb" },
  danger: { Icon: TriangleAlert, color: "#dc2626" },
  security: { Icon: ShieldCheck, color: "#0f766e" },
  circuits: { Icon: Workflow, color: "#7c3aed" },
  settings: { Icon: SlidersHorizontal, color: "#475569" },
  branding: { Icon: ImageIcon, color: "#db2777" },
  imports: { Icon: FolderInput, color: "#0d9488" },
  database: { Icon: Database, color: "#7c3aed" },
  audit: { Icon: History, color: "#334155" },
  // Compte & divers
  profile: { Icon: CircleUserRound, color: "#0ea5e9" },
  twofa: { Icon: KeyRound, color: "#0f766e" },
  bell: { Icon: Bell, color: "#f59e0b" },
  refresh: { Icon: RefreshCw, color: "#2563eb" },
  exit: { Icon: LogOut, color: "#dc2626" },
  company: { Icon: Building2, color: "#2563eb" },
  desktop: { Icon: MonitorSmartphone, color: "#334155" },
  activity: { Icon: Activity, color: "#7c3aed" },
  pending: { Icon: Hourglass, color: "#ea580c" },
  chat: { Icon: MessagesSquare, color: "#0ea5e9" },
  docs: { Icon: LifeBuoy, color: "#0d9488" },
  stats: { Icon: ChartColumnBig, color: "#2563eb" },
};

export function ClassicGlyph({ icon, size = 22 }: { icon: ClassicIcon; size?: number }) {
  const { Icon, color } = CLASSIC_ICONS[icon];
  return (
    <span className="cl-glyph" style={{ "--g": color, width: size + 16, height: size + 16 } as React.CSSProperties}>
      <Icon size={size} strokeWidth={1.9} />
    </span>
  );
}
