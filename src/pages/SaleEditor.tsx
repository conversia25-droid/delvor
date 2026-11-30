import { useEffect, useMemo, useRef, useState } from "react";
import { Link, useLocation, useNavigate, useParams, useSearchParams } from "react-router-dom";
import {
  ArrowLeft,
  Plus,
  Trash2,
  Save,
  Send,
  CheckCircle,
  XCircle,
  FileDown,
  MessageSquare,
  Loader2,
  CreditCard,
  UserCog,
  UserPlus,
  CheckCircle2,
  RotateCcw,
  Printer,
  Truck,
} from "lucide-react";

import { useAuth } from "@/contexts/AuthContext";
import { supabase } from "@/integrations/supabase/client";
import { toast } from "@/components/ui/use-toast";
import { addDaysISO, DEFAULT_DUE_DAYS, isPendingMethod, localISODate, splitInstallments } from "@/lib/receivables";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import MoneyInput from "@/components/MoneyInput";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Badge } from "@/components/ui/badge";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";

import type {
  Customer,
  PaymentMethod,
  PaymentStatus,
  Sale,
  SaleItem,
  SalePayment,
  SaleStatus,
} from "@/types/delvor";
import { SALE_STATUS_LABELS } from "@/types/delvor";
import { formatBRL, phoneToJid } from "@/lib/formatters";
import CustomerCombobox from "@/components/sales/CustomerCombobox";
import AddItemDialog, { type PickedItem } from "@/components/sales/AddItemDialog";
import TransferSaleDialog from "@/components/sales/TransferSaleDialog";
import { generateSalePdf } from "@/lib/salePdf";
import { imageToDataUrl, loadCompanyHeader } from "@/lib/companyInfo";
import { getOpenSession } from "@/lib/cashRegister";
import { usePermissions } from "@/hooks/usePermissions";
import { STAGE_LABEL, type TaskStage } from "@/lib/delivery";

type ItemDraft = {
  /** id no banco (se já gravado) */
  id?: string;
  product_id: string | null;
  service_id: string | null;
  description: string;
  qty: number;
  unit_price: number;
  discount: number;
  position: number;
};

type PaymentDraft = {
  id?: string;
  method: PaymentMethod;
  status: PaymentStatus;
  amount: number;
  due_date: string | null;
  paid_at: string | null;   // timestamptz — quando virou "pago"
  notes: string | null;
};

const PAYMENT_METHODS: { value: PaymentMethod; label: string }[] = [
  { value: "dinheiro",          label: "Dinheiro" },
  { value: "pix",               label: "PIX" },
  { value: "credito_avista",    label: "Crédito à vista" },
  { value: "credito_parcelado", label: "Crédito parcelado" },
  { value: "cartao_debito",     label: "Cartão débito" },
  { value: "boleto",            label: "Boleto" },
  { value: "transferencia",     label: "Transferência" },
  { value: "crediario",         label: "Crediário" },
  { value: "cartao_credito",    label: "Cartão crédito (legado)" },
  { value: "outro",             label: "Outro" },
];

const PAYMENT_STATUSES: { value: PaymentStatus; label: string }[] = [
  { value: "pendente",  label: "Pendente" },
  { value: "pago",      label: "Pago" },
  { value: "parcial",   label: "Parcial" },
  { value: "cancelado", label: "Cancelado" },
  { value: "estornado", label: "Estornado" },
];

function parseNum(v: string | number): number {
  if (typeof v === "number") return isNaN(v) ? 0 : v;
  const n = parseFloat(String(v).replace(",", "."));
  return isNaN(n) ? 0 : n;
}
function fmt(n: number) { return n.toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 }); }

/**
 * /sales/:id → /sales/new reaproveitaria o mesmo componente (estado da venda
 * anterior). A chave muda a cada ida para uma rota "/new", forçando editor
 * limpo; salvar (new → :id) mantém a chave e não recarrega a tela.
 */
export default function SaleEditor() {
  const location = useLocation();
  const newKey = useRef("");
  if (/\/new$/.test(location.pathname)) newKey.current = location.key;
  return <SaleEditorInner key={newKey.current} />;
}

function SaleEditorInner() {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const location = useLocation();
  const [searchParams] = useSearchParams();
  const { user } = useAuth();
  const isNew = !id || id === "new";
  // Se a URL bate /orcamentos/new, esse editor cria um orçamento em vez de
  // venda direta. Só influencia o status INICIAL — depois de criar, a rota
  // volta a ser /sales/:id (o editor edita qualquer sale por id).
  const isOrcamentoNew = isNew && location.pathname.startsWith("/orcamentos");

  // Header
  const [sale, setSale] = useState<Sale | null>(null);
  // Pré-seleção do cliente via query param — vem, por exemplo, da tela do
  // cliente ("Nova Venda") ou de link direto. Só aplica em venda nova.
  const initialCustomerId = isNew ? searchParams.get("customer") : null;
  const [customerId, setCustomerId] = useState<string | null>(initialCustomerId);
  const [customer, setCustomer] = useState<Customer | null>(null);
  const [issueDate, setIssueDate] = useState<string>(new Date().toISOString().slice(0, 10));
  const [deliveryDate, setDeliveryDate] = useState<string>("");
  // Default do status:
  //  - /orcamentos/new → "orcamento" (proposta pro cliente, sem obrigação)
  //  - /sales/new      → "aprovado"  (venda já ativa, pula direto pra faturamento)
  //  - editando venda existente → sobrescrito quando a linha carrega
  const [status, setStatus] = useState<SaleStatus>(isOrcamentoNew ? "orcamento" : "aprovado");
  const [discount, setDiscount] = useState(0);
  const [freight, setFreight] = useState(0);
  const [paymentTerms, setPaymentTerms] = useState("");
  const [notes, setNotes] = useState("");
  const [internalNotes, setInternalNotes] = useState("");

  const [items, setItems] = useState<ItemDraft[]>([]);
  const [payments, setPayments] = useState<PaymentDraft[]>([]);
  const [removedItemIds, setRemovedItemIds] = useState<string[]>([]);
  const [removedPaymentIds, setRemovedPaymentIds] = useState<string[]>([]);

  const [loading, setLoading] = useState(!isNew);
  const [saving, setSaving] = useState(false);
  const [actioning, setActioning] = useState<null | "approve" | "invoice" | "cancel" | "deliver">(null);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [confirmCancel, setConfirmCancel] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [transferOpen, setTransferOpen] = useState(false);
  const [sellerName, setSellerName] = useState<string>("");

  // Vendedor da venda. Default = usuário logado, mas admin/gerente pode trocar
  // pra atribuir a venda a outro vendedor (típico: admin atende no balcão
  // mas a comissão e o histórico vão pro vendedor real).
  const [selectedSellerId, setSelectedSellerId] = useState<string | null>(null);
  const [team, setTeam] = useState<Array<{ id: string; nome: string }>>([]);

  const perms = usePermissions();
  const canPickSeller = perms.isManager;  // admin ou gerente

  // Inicializa selectedSellerId com o user logado quando é venda nova
  useEffect(() => {
    if (isNew && user?.id && !selectedSellerId) setSelectedSellerId(user.id);
  }, [isNew, user?.id, selectedSellerId]);

  // Carrega lista de vendedores (admin/gerente/vendedor) — só pra quem pode trocar
  useEffect(() => {
    if (!canPickSeller || !user?.company_id) return;
    let cancelled = false;
    (async () => {
      // Pega profiles da empresa que tenham role de vendedor/gerente/admin
      const { data: profiles } = await supabase
        .from("profiles" as any)
        .select("id, nome")
        .eq("company_id", user.company_id)
        .order("nome");
      if (cancelled || !profiles) return;
      const ids = (profiles as any[]).map((p) => p.id);
      const { data: roles } = await supabase
        .from("user_roles" as any)
        .select("user_id, role")
        .in("user_id", ids)
        .in("role", ["admin", "gerente", "vendedor"]);
      const eligible = new Set(((roles as any[]) ?? []).map((r) => r.user_id));
      const list = (profiles as any[])
        .filter((p) => eligible.has(p.id))
        .map((p) => ({ id: p.id, nome: p.nome }));
      setTeam(list);
    })();
    return () => { cancelled = true; };
  }, [canPickSeller, user?.company_id]);

  /* =========================================================
     LOAD venda existente
  ========================================================= */
  useEffect(() => {
    if (isNew) return;
    let cancelled = false;
    (async () => {
      const [sr, ir, pr] = await Promise.all([
        supabase.from("sales" as any).select("*").eq("id", id).maybeSingle(),
        supabase.from("sale_items" as any).select("*").eq("sale_id", id).order("position"),
        supabase.from("sale_payments" as any).select("*").eq("sale_id", id).order("due_date", { nullsFirst: false }),
      ]);
      if (cancelled) return;
      if (sr.error || !sr.data) {
        toast({ title: "Venda não encontrada", variant: "destructive" });
        navigate("/sales");
        return;
      }
      const s = sr.data as Sale;
      setSale(s);
      // Resolve nome do vendedor pra mostrar no header e no dialog de transferência
      if (s.seller_id) {
        supabase.from("profiles" as any).select("nome").eq("id", s.seller_id).maybeSingle()
          .then(({ data }) => setSellerName((data as any)?.nome || ""));
      }
      setSelectedSellerId(s.seller_id);
      setCustomerId(s.customer_id);
      setIssueDate(s.issue_date.slice(0, 10));
      setDeliveryDate(s.delivery_date ? s.delivery_date.slice(0, 10) : "");
      setStatus(s.status);
      setDiscount(s.discount || 0);
      setFreight(s.freight || 0);
      setPaymentTerms(s.payment_terms || "");
      setNotes(s.notes || "");
      setInternalNotes(s.internal_notes || "");
      setItems(((ir.data as any[]) ?? []).map((i: any) => ({
        id: i.id,
        product_id: i.product_id,
        service_id: i.service_id,
        description: i.description,
        qty: Number(i.qty),
        unit_price: Number(i.unit_price),
        discount: Number(i.discount),
        position: i.position,
      })));
      setPayments(((pr.data as any[]) ?? []).map((p: any) => ({
        id: p.id,
        method: p.method,
        status: p.status,
        amount: Number(p.amount),
        due_date: p.due_date,
        paid_at: p.paid_at,
        notes: p.notes,
      })));
      setLoading(false);
    })();
    return () => { cancelled = true; };
  }, [id, isNew, navigate]);

  // Tarefa de entrega aberta desta venda (expedição) — tolerante se a tabela não existir
  const [deliveryTask, setDeliveryTask] = useState<{ stage: TaskStage; courier: string | null } | null>(null);
  useEffect(() => {
    setDeliveryTask(null);
    if (isNew || !id) return;
    let cancelled = false;
    (async () => {
      try {
        const { data, error } = await supabase
          .from("delivery_tasks" as any)
          .select("stage, couriers(name)")
          .eq("sale_id", id)
          .in("stage", ["separar", "pronto", "atribuida", "em_rota"])
          .order("created_at", { ascending: false })
          .limit(1);
        if (cancelled || error) return;
        const t = ((data as any[]) || [])[0];
        if (t) setDeliveryTask({ stage: t.stage, courier: t.couriers?.name ?? null });
      } catch { /* expedição indisponível */ }
    })();
    return () => { cancelled = true; };
  }, [id, isNew]);

  // Carrega o cliente atual (pra mostrar nome no header e usar no PDF/whatsapp)
  useEffect(() => {
    if (!customerId) { setCustomer(null); return; }
    if (customer?.id === customerId) return;
    supabase.from("customers" as any).select("*").eq("id", customerId).maybeSingle()
      .then(({ data }) => setCustomer((data as any) || null));
  }, [customerId]);

  /* =========================================================
     TOTAIS computados
  ========================================================= */
  const subtotal = useMemo(
    () => items.reduce((s, it) => s + (it.qty * it.unit_price - (it.discount || 0)), 0),
    [items]
  );
  const total = Math.max(0, subtotal - (discount || 0) + (freight || 0));

  const isOwner = !!user && sale?.seller_id === user.id;
  const canEdit = (status === "orcamento" || status === "aprovado") && (perms.isManager || isOwner || isNew);
  const editable = canEdit;
  // Pagamentos podem ser atualizados mesmo depois de faturar/entregar
  // (fluxo legítimo: cliente leva o produto hoje e paga depois). Só bloqueia
  // edição quando a venda foi cancelada.
  const canEditPayments = (perms.isManager || isOwner || isNew) && status !== "cancelado";

  /* =========================================================
     ITENS — handlers
  ========================================================= */
  function pickItem(picked: PickedItem) {
    if (picked.kind === "product") {
      const p = picked.product;
      // Alerta de estoque: quanto sobra depois de vender essa qtd (soma o que já
      // está no formulário desse mesmo produto + a unidade que estamos adicionando).
      if (p.stock_qty != null) {
        const alreadyInSale = items
          .filter((it) => it.product_id === p.id)
          .reduce((sum, it) => sum + Number(it.qty || 0), 0);
        const afterSale = Number(p.stock_qty) - (alreadyInSale + 1);
        if (afterSale < 0) {
          toast({
            title: "Estoque insuficiente",
            description: `${p.name} — disponível: ${p.stock_qty}${p.unit ? " " + p.unit : ""}`,
            variant: "destructive",
          });
        } else if (p.stock_min != null && p.stock_min > 0 && afterSale <= p.stock_min) {
          toast({
            title: "⚠️ Estoque no limite",
            description: `${p.name} ficará com ${afterSale}${p.unit ? " " + p.unit : ""} (mínimo: ${p.stock_min}). Considere repor.`,
          });
        }
      }
      setItems((arr) => [
        ...arr,
        {
          product_id: p.id,
          service_id: null,
          description: [p.name, p.brand, p.model].filter(Boolean).join(" "),
          qty: 1,
          unit_price: p.sale_price || 0,
          discount: 0,
          position: arr.length,
        },
      ]);
    } else {
      const s = picked.service;
      setItems((arr) => [
        ...arr,
        {
          product_id: null,
          service_id: s.id,
          description: s.name,
          qty: 1,
          unit_price: s.default_price || 0,
          discount: 0,
          position: arr.length,
        },
      ]);
    }
  }

  function updateItem(idx: number, patch: Partial<ItemDraft>) {
    setItems((arr) => arr.map((it, i) => (i === idx ? { ...it, ...patch } : it)));
  }
  function removeItem(idx: number) {
    setItems((arr) => {
      const it = arr[idx];
      if (it.id) setRemovedItemIds((r) => [...r, it.id!]);
      return arr.filter((_, i) => i !== idx).map((x, i) => ({ ...x, position: i }));
    });
  }

  /* =========================================================
     PAGAMENTOS — handlers
  ========================================================= */
  function addPayment() {
    const remaining = Math.max(0, total - payments.reduce((s, p) => s + p.amount, 0));
    // Pix cai na hora: já nasce pago.
    const now = new Date().toISOString();
    setPayments((arr) => [...arr, { method: "pix", status: "pago", amount: remaining, due_date: now.slice(0, 10), paid_at: now, notes: null }]);
  }

  /** Adiciona pagamento com método pré-selecionado a partir dos quick buttons.
   *  Pra "credito_parcelado", abre o dialog de parcelas em vez de criar 1 linha. */
  function addPaymentWithMethod(method: PaymentMethod) {
    if (method === "credito_parcelado") {
      setInstallMethod(method);
      setInstallDialogOpen(true);
      return;
    }
    const remaining = Math.max(0, total - payments.reduce((s, p) => s + p.amount, 0));
    const amount = remaining > 0 ? remaining : total;
    // Pago na hora só dinheiro, Pix e débito; o resto nasce pendente com vencimento sugerido.
    const isImmediate = !isPendingMethod(method);
    setPayments((arr) => [...arr, {
      method,
      status: isImmediate ? "pago" : "pendente",
      amount,
      due_date: isImmediate ? localISODate() : addDaysISO((DEFAULT_DUE_DAYS as Record<string, number>)[method] ?? 30),
      paid_at: isImmediate ? new Date().toISOString() : null,
      notes: null,
    }]);
  }

  // Quanto falta (ou passa) para os pagamentos fecharem o total. Cancelado/estornado não conta.
  const paymentsGap = useMemo(() => {
    const lancado = payments.filter((p) => p.status !== "cancelado" && p.status !== "estornado").reduce((s, p) => s + p.amount, 0);
    return Math.round((total - lancado) * 100) / 100;
  }, [payments, total]);
  /** Linha pendente com o valor que falta (Crediário; a pessoa troca a forma se quiser). */
  function pendingRemainder(amount: number): PaymentDraft {
    return { method: "crediario", status: "pendente", amount, due_date: addDaysISO(30), paid_at: null, notes: null };
  }

  // Diálogo de parcelamento — cria N parcelas distribuindo o valor restante
  const [installDialogOpen, setInstallDialogOpen] = useState(false);
  const [installCount, setInstallCount] = useState(2);
  const [installMethod, setInstallMethod] = useState<PaymentMethod>("credito_parcelado");
  const [installFirstDate, setInstallFirstDate] = useState(() => {
    const d = new Date();
    d.setDate(d.getDate() + 30);
    return d.toISOString().slice(0, 10);
  });
  // 0 = mensal no mesmo dia (boleto/carnê); senão, a cada X dias
  const [installInterval, setInstallInterval] = useState(0);

  const remainingForInstall = useMemo(
    () => Math.max(0, total - payments.reduce((s, p) => s + p.amount, 0)),
    [total, payments],
  );

  function generateInstallments() {
    if (remainingForInstall <= 0) {
      toast({ title: "Sem valor restante pra parcelar", variant: "destructive" });
      return;
    }
    if (installCount < 1 || installCount > 60) {
      toast({ title: "Quantidade inválida (1-60)", variant: "destructive" });
      return;
    }
    // Divide o valor; última parcela absorve o resto do arredondamento
    const parts = splitInstallments(remainingForInstall, installCount, installFirstDate, installInterval);
    const novas: PaymentDraft[] = parts.map((x) => ({
      method: installMethod,
      status: "pendente",
      amount: x.amount,
      due_date: x.due_date,
      paid_at: null,
      notes: x.label || null,
    }));
    setPayments((arr) => [...arr, ...novas]);
    setInstallDialogOpen(false);
    toast({ title: `${installCount} parcelas adicionadas`, description: `R$ ${parts[0].amount.toFixed(2).replace(".", ",")} cada` });
  }

  /* =========================================================
     ATALHOS DE TECLADO (estilo PDV de mercado)
     F2 item · F3 cliente · F7 desconto · F8 pagamento · F9 faturar
     F10 / Ctrl+S salvar · Ctrl+P imprimir. Com uma janela aberta, só
     o Esc vale (as teclas não disparam por trás do diálogo).
  ========================================================= */
  useEffect(() => {
    const click = (id: string) => (document.getElementById(id) as HTMLButtonElement | null)?.click();
    function onKey(e: KeyboardEvent) {
      if (document.querySelector('[role="dialog"][data-state="open"], [role="alertdialog"][data-state="open"]')) return;
      const k = e.key;
      if ((e.ctrlKey || e.metaKey) && k.toLowerCase() === "s") { e.preventDefault(); click("sale-save-btn"); }
      else if ((e.ctrlKey || e.metaKey) && k.toLowerCase() === "p") { e.preventDefault(); click("sale-print-btn"); }
      else if (k === "F10") { e.preventDefault(); click("sale-save-btn"); }
      else if (k === "F2") { e.preventDefault(); click("sale-additem-btn"); }
      else if (k === "F3") { e.preventDefault(); (document.querySelector("#sale-customer button") as HTMLButtonElement | null)?.click(); }
      else if (k === "F7") {
        e.preventDefault();
        const el = document.querySelector<HTMLInputElement>("#sale-discount input");
        el?.focus(); el?.select();
      }
      else if (k === "F8") { e.preventDefault(); click("sale-addparcel-btn"); }
      else if (k === "F9") { e.preventDefault(); click("sale-invoice-btn"); }
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
  function updatePayment(idx: number, patch: Partial<PaymentDraft>) {
    setPayments((arr) => arr.map((p, i) => (i === idx ? { ...p, ...patch } : p)));
  }
  function removePayment(idx: number) {
    setPayments((arr) => {
      const p = arr[idx];
      if (p.id) setRemovedPaymentIds((r) => [...r, p.id!]);
      return arr.filter((_, i) => i !== idx);
    });
  }

  /* =========================================================
     SAVE
  ========================================================= */
  async function persist(opts?: { newStatus?: SaleStatus; forceId?: string; skipGapCheck?: boolean }) {
    if (!user?.company_id) return null;

    // Modo "só pagamentos": venda já fechada (faturada/entregue) — só atualiza
    // os pagamentos sem mexer em header/items (que ficam imutáveis nesse estado).
    // EXCEÇÃO: quando há uma transição de status pedida explicitamente
    // (Aprovar / Faturar / Marcar entregue / Cancelar) o header PRECISA atualizar.
    const paymentsOnly = !editable && canEditPayments && !!sale?.id && !opts?.newStatus;

    if (!paymentsOnly) {
      if (!customerId) {
        toast({ title: "Selecione um cliente", variant: "destructive" });
        return null;
      }
      if (items.length === 0) {
        toast({ title: "Adicione pelo menos um item", variant: "destructive" });
        return null;
      }
    }

    // Pagamentos não fecham o total: oferece lançar a diferença como pendente.
    let pays = payments;
    if (!opts?.skipGapCheck && pays.length > 0 && paymentsGap > 0.009 && (editable || canEditPayments)) {
      const ok = window.confirm(
        `Faltam ${formatBRL(paymentsGap)} para fechar o total da venda.\n\n` +
        `OK: lançar esse valor como pendente (Crediário — dá para trocar a forma depois).\n` +
        `Cancelar: salvar assim mesmo.`,
      );
      if (ok) {
        pays = [...pays, pendingRemainder(paymentsGap)];
        setPayments(pays);
      }
    }

    setSaving(true);
    const newStatus = opts?.newStatus || status;

    let saleId = opts?.forceId || sale?.id;

    if (!paymentsOnly) {
      const headerPayload: any = {
        company_id: user.company_id,
        customer_id: customerId,
        seller_id: selectedSellerId || user.id,
        status: newStatus,
        issue_date: issueDate,
        delivery_date: deliveryDate || null,
        subtotal,
        discount,
        freight,
        total,
        payment_terms: paymentTerms.trim() || null,
        notes: notes.trim() || null,
        internal_notes: internalNotes.trim() || null,
        remote_jid: customer?.remote_jid || null,
        source: "manual",
      };

      // Amarra a venda no caixa aberto do VENDEDOR — em 2 momentos:
      //  1. CREATE (INSERT) — captura caixa que estava aberto na criação
      //  2. UPDATE — se ainda não tem cash_session_id (porque foi criada
      //     sem caixa aberto e agora o caixa foi aberto), tenta amarrar.
      //     Isso cobre o fluxo: cria orçamento → abre caixa → fatura/entrega.
      const sellerForCash = selectedSellerId || user.id;
      const needsCashBinding = !sale?.cash_session_id;
      if (needsCashBinding) {
        const openCash = await getOpenSession(sellerForCash);
        if (openCash) {
          headerPayload.cash_session_id = openCash.id;
        }
      }

      if (isNew && !saleId) {
        const { data, error } = await supabase.from("sales" as any).insert(headerPayload).select().single();
        if (error || !data) {
          setSaving(false);
          toast({ title: "Erro ao salvar", description: error?.message, variant: "destructive" });
          return null;
        }
        saleId = (data as any).id;
        setSale(data as any);
      } else {
        const { error } = await supabase.from("sales" as any).update(headerPayload).eq("id", saleId!);
        if (error) {
          setSaving(false);
          toast({ title: "Erro ao salvar", description: error.message, variant: "destructive" });
          return null;
        }
      }

      // Itens: deletar removidos, upsert dos restantes
      if (removedItemIds.length) {
        await supabase.from("sale_items" as any).delete().in("id", removedItemIds);
        setRemovedItemIds([]);
      }
    }
    if (!paymentsOnly) {
      for (const [i, it] of items.entries()) {
        const itPayload: any = {
          sale_id: saleId,
          product_id: it.product_id,
          service_id: it.service_id,
          description: it.description,
          qty: it.qty,
          unit_price: it.unit_price,
          discount: it.discount,
          position: i,
        };
        if (it.id) {
          await supabase.from("sale_items" as any).update(itPayload).eq("id", it.id);
        } else {
          const { data } = await supabase.from("sale_items" as any).insert(itPayload).select("id").single();
          if (data) it.id = (data as any).id;
        }
      }
    }

    // Pagamentos
    if (removedPaymentIds.length) {
      await supabase.from("sale_payments" as any).delete().in("id", removedPaymentIds);
      setRemovedPaymentIds([]);
    }
    const payErrors: string[] = [];
    for (const p of pays) {
      // Sincroniza paid_at com o status: pago → carimba agora se ainda não tinha;
      // pendente/atrasado/estornado → zera o paid_at.
      const paidAt = p.status === "pago"
        ? (p.paid_at || new Date().toISOString())
        : null;
      const pPayload: any = {
        sale_id: saleId,
        method: p.method,
        status: p.status,
        amount: p.amount,
        due_date: p.due_date,
        paid_at: paidAt,
        notes: p.notes,
      };
      if (p.id) {
        const { error } = await supabase.from("sale_payments" as any).update(pPayload).eq("id", p.id);
        if (error) payErrors.push(error.message);
      } else {
        const { data, error } = await supabase.from("sale_payments" as any).insert(pPayload).select("id").single();
        if (data) p.id = (data as any).id;
        if (error) payErrors.push(error.message);
      }
      p.paid_at = paidAt;  // reflete no draft pra UI não ficar dessincronizada
    }
    if (payErrors.length) {
      toast({ title: "Algum pagamento não foi salvo", description: payErrors[0], variant: "destructive" });
    }

    setSaving(false);
    setStatus(newStatus);
    if (isNew && saleId) {
      navigate(`/sales/${saleId}`, { replace: true });
    }
    return saleId;
  }

  async function handleSave() {
    const sid = await persist();
    if (sid) toast({ title: "Salvo" });
  }

  async function handleApprove() {
    setActioning("approve");
    const sid = await persist({ newStatus: "aprovado" });
    setActioning(null);
    if (sid) toast({ title: "Pedido aprovado" });
  }

  async function handleInvoice() {
    if (actioning || saving) return;
    setActioning("invoice");
    // Venda ainda não salva: grava primeiro e fatura numa segunda etapa. A baixa
    // de estoque é disparada na MUDANÇA para faturado; gravar já faturada pulava a baixa.
    let sid: string | null | undefined = sale?.id;
    if (!sid) sid = await persist();
    const done = sid ? await persist({ newStatus: "faturado", forceId: sid, skipGapCheck: !sale?.id }) : null;
    setActioning(null);
    if (done) toast({ title: "Pedido faturado", description: "Estoque foi baixado automaticamente." });
  }

  async function handleDeliver() {
    setActioning("deliver");
    const sid = await persist({ newStatus: "entregue" });
    setActioning(null);
    if (sid) toast({ title: "Pedido entregue" });
  }

  async function handleCancel() {
    setActioning("cancel");
    const sid = await persist({ newStatus: "cancelado" });
    setActioning(null);
    setConfirmCancel(false);
    if (sid) toast({ title: "Venda cancelada" });
  }

  async function handleDelete() {
    if (!sale?.id) return;
    setDeleting(true);
    const { error } = await supabase.rpc("delete_sale" as any, { p_id: sale.id });
    setDeleting(false);
    if (error) {
      const missing = /delete_sale|could not find the function/i.test(error.message);
      toast({
        title: "Não foi possível apagar",
        description: missing ? "Aplique a atualização do banco (migration 66) para apagar vendas." : error.message,
        variant: "destructive",
      });
      return;
    }
    setConfirmDelete(false);
    toast({ title: `Venda #${String(sale.number).padStart(6, "0")} apagada` });
    navigate(status === "orcamento" ? "/orcamentos" : "/sales");
  }

  /* =========================================================
     PDF
  ========================================================= */
  async function handlePdf(mode: "download" | "print" = "download") {
    const sid = sale?.id || (await persist());
    if (!sid || !user?.company_id) return;
    // Recarrega tudo pra garantir que numeração e itens estão consistentes
    const [sr, ir, pr, company] = await Promise.all([
      supabase.from("sales" as any).select("*").eq("id", sid).single(),
      supabase.from("sale_items" as any).select("*").eq("sale_id", sid).order("position"),
      supabase.from("sale_payments" as any).select("*").eq("sale_id", sid).order("due_date", { nullsFirst: false }),
      loadCompanyHeader(user.company_id),
    ]);
    if (sr.error || !sr.data) {
      toast({ title: "Erro ao carregar venda pra PDF", variant: "destructive" });
      return;
    }
    const logoData = company?.logo_url ? await imageToDataUrl(company.logo_url) : null;
    const eqId = (sr.data as any).equipment_id as string | null | undefined;
    const pdfEquipment = eqId
      ? ((await supabase.from("customer_equipments" as any).select("*").eq("id", eqId).maybeSingle()).data as any) ?? null
      : null;
    generateSalePdf({
      sale: sr.data as any,
      customer,
      items: (ir.data as any[]) ?? [],
      payments: (pr.data as any[]) ?? [],
      equipment: pdfEquipment,
      company,
      companyLogoDataUrl: logoData,
      companyName: user?.company_name || "Delvor",
      sellerName: sellerName || user?.nome,
      output: mode,
    });
  }

  /* =========================================================
     RENDER
  ========================================================= */
  if (loading) {
    return (
      <div className="flex items-center justify-center min-h-[60vh] text-muted-foreground">
        <Loader2 className="h-5 w-5 animate-spin mr-2" /> Carregando venda...
      </div>
    );
  }

  const statusBadge = SALE_STATUS_LABELS[status];

  return (
    <div className="space-y-6">
      {/* ============== HEADER ============== */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <Button variant="ghost" size="icon" asChild>
            <Link to={status === "orcamento" ? "/orcamentos" : "/sales"}>
              <ArrowLeft className="h-5 w-5" />
            </Link>
          </Button>
          <div>
            <h1 className="text-2xl font-bold">
              {isNew && !sale ? "Nova venda" : `Venda #${String(sale?.number ?? "—").padStart(6, "0")}`}
            </h1>
            <div className="flex items-center gap-2 mt-1 flex-wrap">
              <Badge className={`${statusBadge.tone} ring-1`}>{statusBadge.label}</Badge>
              {sellerName && (
                <span className="text-xs text-muted-foreground">
                  Vendedor: <span className="text-foreground">{sellerName}</span>
                </span>
              )}
              {sale?.created_at && (
                <span className="text-xs text-muted-foreground">
                  Criado em {new Date(sale.created_at).toLocaleString("pt-BR")}
                </span>
              )}
            </div>
          </div>
        </div>

        <div className="flex flex-wrap gap-2">
          {!isNew && (
            <Button variant="outline" asChild>
              <Link to="/sales/new">
                <Plus className="h-4 w-4 mr-1" /> Nova venda
              </Link>
            </Button>
          )}
          {!isNew && customerId && (
            <Button variant="outline" asChild title={customer?.name ? `Nova venda para ${customer.name}` : undefined}>
              <Link to={`/sales/new?customer=${customerId}`}>
                <UserPlus className="h-4 w-4 mr-1" /> Nova venda p/ este cliente
              </Link>
            </Button>
          )}
          {customer?.remote_jid && (
            <Button variant="outline" asChild>
              <Link to={`/chat?jid=${encodeURIComponent(customer.remote_jid)}`}>
                <MessageSquare className="h-4 w-4 mr-1 text-emerald-500" /> WhatsApp
              </Link>
            </Button>
          )}
          {!isNew && (
            <>
              <Button variant="outline" onClick={() => handlePdf("download")} title="Baixar PDF">
                <FileDown className="h-4 w-4 mr-1" /> PDF
              </Button>
              <Button id="sale-print-btn" variant="outline" onClick={() => handlePdf("print")} title="Abrir e imprimir direto (Ctrl+P)">
                <Printer className="h-4 w-4 mr-1" /> Imprimir
              </Button>
            </>
          )}

          {/* Transferir venda — vendedor dono ou admin/gerente */}
          {!isNew && sale && (perms.isManager || isOwner) && status !== "cancelado" && (
            <Button variant="outline" onClick={() => setTransferOpen(true)} title="Transferir venda para outro vendedor">
              <UserCog className="h-4 w-4 mr-1" /> Transferir
            </Button>
          )}

          {/* Expedição — mandar para entrega ou ver a etapa */}
          {!isNew && sale?.id && status !== "cancelado" && (
            deliveryTask ? (
              <Button variant="outline" asChild title="Ver na expedição" className="border-sky-500/40 bg-sky-500/10 text-sky-700 dark:text-sky-300 hover:bg-sky-500/20">
                <Link to="/expedicao">
                  <Truck className="h-4 w-4 mr-1" />
                  {STAGE_LABEL[deliveryTask.stage] ?? deliveryTask.stage}
                  {deliveryTask.courier ? ` · ${deliveryTask.courier}` : ""}
                </Link>
              </Button>
            ) : (
              <Button variant="outline" onClick={() => navigate(`/expedicao?nova=venda&id=${sale.id}`)} title="Mandar para a expedição">
                <Truck className="h-4 w-4 mr-1" /> Entrega
              </Button>
            )
          )}

          {(editable || canEditPayments) && (
            <Button id="sale-save-btn" variant="outline" onClick={handleSave} disabled={saving}>
              {saving ? <Loader2 className="h-4 w-4 animate-spin mr-1" /> : <Save className="h-4 w-4 mr-1" />}
              Salvar
              <kbd className="ml-2 text-[10px] font-mono bg-muted rounded px-1.5 py-0.5">F10</kbd>
            </Button>
          )}

          {status === "orcamento" && !isNew && (
            <Button onClick={handleApprove} disabled={!!actioning} className="bg-blue-600 hover:bg-blue-700 text-white">
              {actioning === "approve" ? <Loader2 className="h-4 w-4 animate-spin mr-1" /> : <Send className="h-4 w-4 mr-1" />}
              Aprovar orçamento
            </Button>
          )}
          {(status === "aprovado" || status === "orcamento") && editable && (
            <Button id="sale-invoice-btn" onClick={handleInvoice} disabled={!!actioning} className={`bg-teal-600 hover:bg-teal-700 text-white ${status === "orcamento" ? "hidden" : ""}`}>
              {actioning === "invoice" ? <Loader2 className="h-4 w-4 animate-spin mr-1" /> : <CheckCircle className="h-4 w-4 mr-1" />}
              Faturar
              <kbd className="ml-2 text-[10px] font-mono bg-white/15 rounded px-1.5 py-0.5">F9</kbd>
            </Button>
          )}
          {status === "faturado" && (
            <Button onClick={handleDeliver} disabled={!!actioning} className="bg-emerald-600 hover:bg-emerald-700 text-white">
              {actioning === "deliver" ? <Loader2 className="h-4 w-4 animate-spin mr-1" /> : <CheckCircle className="h-4 w-4 mr-1" />}
              Marcar entregue
            </Button>
          )}
          {(status === "orcamento" || status === "aprovado") && !isNew && (
            <Button variant="outline" onClick={() => setConfirmCancel(true)} className="text-rose-500 hover:text-rose-600 border-rose-500/30">
              <XCircle className="h-4 w-4 mr-1" /> Cancelar
            </Button>
          )}
          {perms.isManager && !isNew && sale?.id && (
            <Button variant="ghost" onClick={() => setConfirmDelete(true)} className="text-rose-600 hover:text-rose-700" title="Apagar venda">
              <Trash2 className="h-4 w-4 mr-1" /> Apagar
            </Button>
          )}
        </div>
      </div>

      {/* ============== CLIENTE / VENDEDOR / DATAS ============== */}
      <div className="rounded-lg border bg-card p-4">
        <div className="grid grid-cols-1 md:grid-cols-[2fr_1.2fr_1fr_1fr] gap-3">
          <div id="sale-customer">
            <Label>Cliente * <kbd className="ml-1 rounded bg-muted px-1 font-mono text-[10px] font-normal text-muted-foreground">F3</kbd></Label>
            <CustomerCombobox
              value={customerId}
              onChange={(id) => setCustomerId(id)}
              disabled={!editable}
              createMode="full"
            />
          </div>
          <div>
            <Label>Vendedor</Label>
            {canPickSeller ? (
              <Select
                value={selectedSellerId || ""}
                onValueChange={(v) => setSelectedSellerId(v)}
                disabled={!editable}
              >
                <SelectTrigger><SelectValue placeholder="Escolha o vendedor" /></SelectTrigger>
                <SelectContent>
                  {team.map((t) => (
                    <SelectItem key={t.id} value={t.id}>{t.nome}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            ) : (
              <Input
                value={sellerName || (selectedSellerId === user?.id ? (user as any)?.nome || "Você" : "—")}
                disabled
              />
            )}
          </div>
          <div>
            <Label>Data emissão</Label>
            <Input type="date" value={issueDate} onChange={(e) => setIssueDate(e.target.value)} disabled={!editable} />
          </div>
          <div>
            <Label>Data entrega</Label>
            <Input type="date" value={deliveryDate} onChange={(e) => setDeliveryDate(e.target.value)} disabled={!editable} />
          </div>
        </div>
      </div>

      {/* ============== ITENS ============== */}
      <div className="rounded-lg border bg-card">
        <div className="flex items-center justify-between p-4 border-b">
          <h2 className="font-semibold">Itens</h2>
          {editable && (
            <Button id="sale-additem-btn" onClick={() => setPickerOpen(true)}>
              <Plus className="h-4 w-4 mr-1" /> Adicionar item
              <kbd className="ml-2 text-[10px] font-mono bg-white/15 rounded px-1.5 py-0.5">F2</kbd>
            </Button>
          )}
        </div>
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead className="w-12">#</TableHead>
              <TableHead>Descrição</TableHead>
              <TableHead className="w-20 text-right">Qtd</TableHead>
              <TableHead className="w-32 text-right">Unitário</TableHead>
              <TableHead className="w-32 text-right">Desconto</TableHead>
              <TableHead className="w-32 text-right">Total</TableHead>
              {editable && <TableHead className="w-12"></TableHead>}
            </TableRow>
          </TableHeader>
          <TableBody>
            {items.length === 0 && (
              <TableRow>
                <TableCell colSpan={editable ? 7 : 6} className="text-center py-10 text-muted-foreground">
                  Nenhum item. {editable && "Clique em \"Adicionar item\" pra começar."}
                </TableCell>
              </TableRow>
            )}
            {items.map((it, idx) => {
              const lineTotal = it.qty * it.unit_price - (it.discount || 0);
              return (
                <TableRow key={it.id || `new-${idx}`}>
                  <TableCell className="text-muted-foreground">{idx + 1}</TableCell>
                  <TableCell>
                    <Input
                      value={it.description}
                      onChange={(e) => updateItem(idx, { description: e.target.value })}
                      disabled={!editable}
                      className="h-8"
                    />
                  </TableCell>
                  <TableCell>
                    <Input
                      value={String(it.qty)}
                      onChange={(e) => updateItem(idx, { qty: parseNum(e.target.value) })}
                      disabled={!editable}
                      inputMode="decimal"
                      className="h-8 text-right"
                    />
                  </TableCell>
                  <TableCell>
                    <MoneyInput
                      value={it.unit_price}
                      onChange={(v) => updateItem(idx, { unit_price: v })}
                      disabled={!editable}
                      className="h-8 text-right font-mono"
                    />
                  </TableCell>
                  <TableCell>
                    <MoneyInput
                      value={it.discount || 0}
                      onChange={(v) => updateItem(idx, { discount: v })}
                      disabled={!editable}
                      className="h-8 text-right font-mono"
                    />
                  </TableCell>
                  <TableCell className="text-right font-mono font-medium">{formatBRL(lineTotal)}</TableCell>
                  {editable && (
                    <TableCell>
                      <Button variant="ghost" size="icon" onClick={() => removeItem(idx)}>
                        <Trash2 className="h-4 w-4 text-rose-500" />
                      </Button>
                    </TableCell>
                  )}
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
      </div>

      {/* ============== TOTAIS + OBSERVAÇÕES ============== */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        <div className="lg:col-span-2 space-y-4">
          <div className="rounded-lg border bg-card p-4 space-y-3">
            <div className="flex items-center justify-between">
              <h2 className="font-semibold flex items-center gap-2">
                <CreditCard className="h-4 w-4" /> Pagamentos
              </h2>
              {payments.length > 0 && (
                <span className="text-xs text-muted-foreground font-mono">
                  {payments.length} parcela{payments.length > 1 ? "s" : ""}
                </span>
              )}
            </div>
            {payments.length === 0 && (
              <div className="py-4 text-center space-y-3">
                <p className="text-sm text-muted-foreground">Nenhum pagamento cadastrado.</p>
                {editable && (
                  <div className="flex flex-wrap justify-center gap-2">
                    <Button id="sale-addparcel-btn" size="sm" onClick={addPayment}>
                      <Plus className="h-3.5 w-3.5 mr-1.5" /> Adicionar pagamento
                      <kbd className="ml-2 text-[10px] font-mono bg-white/15 rounded px-1.5 py-0.5">F8</kbd>
                    </Button>
                    <Button size="sm" variant="outline" onClick={() => { setInstallMethod("boleto"); setInstallDialogOpen(true); }}>
                      <CreditCard className="h-3.5 w-3.5 mr-1.5" /> Parcelar (boleto, carnê, cartão)
                    </Button>
                  </div>
                )}
              </div>
            )}
            {/* Header de colunas — só aparece quando tem parcela cadastrada */}
            {payments.length > 0 && (
              <div className="hidden md:grid grid-cols-[2rem_1.6fr_1fr_1fr_1fr_auto] gap-2 px-1 text-[11px] uppercase tracking-wider text-muted-foreground font-medium">
                <div></div>
                <div>Método</div>
                <div>Vencimento</div>
                <div className="text-right">Valor</div>
                <div>Status</div>
                <div className="w-[88px]"></div>
              </div>
            )}
            {payments.map((p, idx) => (
              <div key={p.id || `pn-${idx}`} className="grid grid-cols-1 md:grid-cols-[2rem_1.6fr_1fr_1fr_1fr_auto] gap-2 items-center">
                <div className="hidden md:flex items-center justify-center h-9 text-xs font-mono text-muted-foreground">
                  {idx + 1}
                </div>
                <div>
                  <Label className="text-xs md:hidden">Método</Label>
                  <Select
                    value={p.method}
                    onValueChange={(v: PaymentMethod) => {
                      // Se escolheu "Crédito parcelado" numa parcela existente,
                      // remove esta linha e abre o dialog de parcelas — é mais útil
                      // que ter uma linha solta de "credito_parcelado".
                      if (v === "credito_parcelado") {
                        // Remove a linha atual (sem marcar como removida no banco se for nova)
                        setPayments((arr) => arr.filter((_, i) => i !== idx));
                        if (p.id) setRemovedPaymentIds((r) => [...r, p.id!]);
                        setInstallMethod("credito_parcelado");
                        setInstallDialogOpen(true);
                        return;
                      }
                      // Dinheiro, Pix e débito: pago na hora. Qualquer outra forma
                      // (boleto, crediário, cartão de crédito...) volta para pendente.
                      const isImmediate = !isPendingMethod(v);
                      const today = localISODate();
                      updatePayment(idx, {
                        method: v,
                        ...(isImmediate && p.status === "pendente"
                          ? { status: "pago", paid_at: new Date().toISOString(), due_date: p.due_date || today }
                          : !isImmediate && p.status === "pago"
                            ? {
                                status: "pendente", paid_at: null,
                                due_date: p.due_date && p.due_date > today
                                  ? p.due_date
                                  : addDaysISO((DEFAULT_DUE_DAYS as Record<string, number>)[v] ?? 30),
                              }
                            : {}),
                      });
                    }}
                    disabled={!editable}
                  >
                    <SelectTrigger className="h-9"><SelectValue /></SelectTrigger>
                    <SelectContent>
                      {PAYMENT_METHODS.map((m) => <SelectItem key={m.value} value={m.value}>{m.label}</SelectItem>)}
                    </SelectContent>
                  </Select>
                </div>
                <div>
                  <Label className="text-xs md:hidden">Vencimento</Label>
                  <Input type="date" className="h-9" value={p.due_date || ""} onChange={(e) => updatePayment(idx, { due_date: e.target.value || null })} disabled={!editable} />
                </div>
                <div>
                  <Label className="text-xs md:hidden">Valor</Label>
                  <MoneyInput className="h-9 text-right font-mono" value={p.amount} onChange={(v) => updatePayment(idx, { amount: v })} disabled={!editable} />
                </div>
                <div>
                  <Label className="text-xs md:hidden">Status</Label>
                  <Select value={p.status} onValueChange={(v: PaymentStatus) => updatePayment(idx, { status: v })} disabled={!canEditPayments}>
                    <SelectTrigger className="h-9"><SelectValue /></SelectTrigger>
                    <SelectContent>
                      {PAYMENT_STATUSES.map((s) => <SelectItem key={s.value} value={s.value}>{s.label}</SelectItem>)}
                    </SelectContent>
                  </Select>
                </div>
                <div className="flex items-center gap-1 justify-end">
                  {/* Toggle rápido pendente ↔ pago — funciona mesmo com venda faturada */}
                  {canEditPayments && p.status === "pendente" && (
                    <Button
                      variant="ghost"
                      size="icon"
                      onClick={() => updatePayment(idx, { status: "pago", paid_at: new Date().toISOString() })}
                      title="Marcar como pago"
                      className="text-emerald-500 hover:text-emerald-600 hover:bg-emerald-500/10"
                    >
                      <CheckCircle2 className="h-4 w-4" />
                    </Button>
                  )}
                  {canEditPayments && p.status === "pago" && (
                    <Button
                      variant="ghost"
                      size="icon"
                      onClick={() => updatePayment(idx, { status: "pendente", paid_at: null })}
                      title="Reabrir (marcar como pendente)"
                      className="text-amber-500 hover:text-amber-600 hover:bg-amber-500/10"
                    >
                      <RotateCcw className="h-4 w-4" />
                    </Button>
                  )}
                  {editable && (
                    <Button variant="ghost" size="icon" onClick={() => removePayment(idx)} title="Remover">
                      <Trash2 className="h-4 w-4 text-rose-500" />
                    </Button>
                  )}
                </div>
              </div>
            ))}
            {payments.length > 0 && Math.abs(paymentsGap) > 0.009 && (
              <div className={`flex flex-wrap items-center gap-2 rounded-md px-3 py-2 text-sm ${paymentsGap > 0 ? "bg-amber-500/10 text-amber-800 dark:text-amber-400" : "bg-red-500/10 text-red-700 dark:text-red-400"}`}>
                <span>
                  {paymentsGap > 0
                    ? <>Faltam <strong className="font-mono">{formatBRL(paymentsGap)}</strong> para fechar o total da venda.</>
                    : <>Os pagamentos passam <strong className="font-mono">{formatBRL(-paymentsGap)}</strong> do total da venda.</>}
                </span>
                {paymentsGap > 0 && (editable || canEditPayments) && (
                  <Button size="sm" variant="outline" className="ml-auto h-7" onClick={() => setPayments((arr) => [...arr, pendingRemainder(paymentsGap)])}>
                    <Plus className="h-3.5 w-3.5 mr-1" /> Lançar {formatBRL(paymentsGap)} como pendente
                  </Button>
                )}
              </div>
            )}
            {editable && payments.length > 0 && (
              <div className="flex gap-2 flex-wrap pt-2 border-t border-border/40">
                <Button variant="outline" size="sm" onClick={() => setInstallDialogOpen(true)}>
                  <CreditCard className="h-3.5 w-3.5 mr-1.5" /> Parcelar restante
                </Button>
                <Button id="sale-addparcel-btn" variant="ghost" size="sm" onClick={addPayment}>
                  <Plus className="h-3.5 w-3.5 mr-1.5" /> Adicionar parcela
                  <kbd className="ml-2 text-[10px] font-mono bg-muted rounded px-1.5 py-0.5">F8</kbd>
                </Button>
              </div>
            )}
          </div>

          <div className="rounded-lg border bg-card p-4 grid grid-cols-1 md:grid-cols-2 gap-3">
            <div>
              <Label>Condições de pagamento</Label>
              <Input value={paymentTerms} onChange={(e) => setPaymentTerms(e.target.value)} disabled={!editable} placeholder="Ex: 30/60/90" />
            </div>
            <div className="md:col-span-2">
              <Label>Observações (aparece no PDF)</Label>
              <Textarea rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} disabled={!editable} />
            </div>
            <div className="md:col-span-2">
              <Label>Notas internas (não aparece no PDF)</Label>
              <Textarea rows={2} value={internalNotes} onChange={(e) => setInternalNotes(e.target.value)} disabled={!editable} />
            </div>
          </div>
        </div>

        {/* Totais à direita */}
        <div className="rounded-lg border bg-card p-4 space-y-3 h-fit lg:sticky lg:top-4">
          <h2 className="font-semibold">Totais</h2>
          <div className="flex justify-between text-sm">
            <span className="text-muted-foreground">Subtotal</span>
            <span className="font-mono">{formatBRL(subtotal)}</span>
          </div>
          <div className="flex justify-between text-sm items-center">
            <span className="text-muted-foreground">Desconto geral</span>
            <span id="sale-discount" className="flex items-center gap-1.5">
              <kbd className="rounded bg-muted px-1 font-mono text-[10px] text-muted-foreground">F7</kbd>
              <MoneyInput value={discount} onChange={setDiscount} disabled={!editable} className="h-7 w-28 text-right font-mono" />
            </span>
          </div>
          <div className="flex justify-between text-sm items-center">
            <span className="text-muted-foreground">Frete</span>
            <MoneyInput value={freight} onChange={setFreight} disabled={!editable} className="h-7 w-28 text-right font-mono" />
          </div>
          <div className="border-t pt-3 flex justify-between text-lg font-bold">
            <span>TOTAL</span>
            <span className="font-mono">{formatBRL(total)}</span>
          </div>
        </div>
      </div>

      {editable && (
        <div className="hidden lg:flex flex-wrap items-center gap-x-4 gap-y-1 rounded-md border bg-card px-3 py-2 text-[11px] text-muted-foreground">
          <span className="font-semibold text-foreground/70">Teclas:</span>
          {[["F2", "item"], ["F3", "cliente"], ["F7", "desconto"], ["F8", "pagamento"], ["F9", "faturar"], ["F10", "salvar"], ["Ctrl+P", "imprimir"], ["F1", "ajuda"]].map(([k, l]) => (
            <span key={k}><kbd className="rounded bg-muted px-1 font-mono">{k}</kbd> {l}</span>
          ))}
        </div>
      )}

      <AddItemDialog open={pickerOpen} onOpenChange={setPickerOpen} onPick={pickItem} />

      {/* Dialog de parcelamento — divide o valor restante em N parcelas */}
      <Dialog open={installDialogOpen} onOpenChange={setInstallDialogOpen}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <CreditCard className="h-5 w-5" /> Parcelar venda
            </DialogTitle>
            <DialogDescription>
              Divide o valor restante em N parcelas. Cria automaticamente as linhas de pagamento.
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-4">
            <div>
              <Label className="text-xs">Quantidade de parcelas</Label>
              <div className="flex flex-wrap gap-1.5 mt-1">
                {[2, 3, 4, 5, 6, 10, 12].map((n) => (
                  <Button
                    key={n}
                    type="button"
                    variant={installCount === n ? "default" : "outline"}
                    size="sm"
                    className="h-8 px-2.5"
                    onClick={() => setInstallCount(n)}
                  >
                    {n}x
                  </Button>
                ))}
                <Input
                  type="number"
                  min={1}
                  max={60}
                  value={installCount}
                  onChange={(e) => setInstallCount(Math.max(1, Math.min(60, Number(e.target.value) || 1)))}
                  className="h-8 w-16 text-center"
                />
              </div>
            </div>

            <div>
              <Label className="text-xs">Método</Label>
              <Select value={installMethod} onValueChange={(v: PaymentMethod) => setInstallMethod(v)}>
                <SelectTrigger className="h-9"><SelectValue /></SelectTrigger>
                <SelectContent>
                  {PAYMENT_METHODS.map((m) => <SelectItem key={m.value} value={m.value}>{m.label}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <Label className="text-xs">Vencimento 1ª parcela</Label>
                <Input type="date" className="h-9" value={installFirstDate} onChange={(e) => setInstallFirstDate(e.target.value)} />
              </div>
              <div>
                <Label className="text-xs">Intervalo</Label>
                <Select value={String(installInterval)} onValueChange={(v) => setInstallInterval(Number(v))}>
                  <SelectTrigger className="h-9"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="0">Todo mês, mesmo dia</SelectItem>
                    {[7, 10, 14, 15, 21, 28, 30, 45, 60].map((d) => <SelectItem key={d} value={String(d)}>A cada {d} dias</SelectItem>)}
                  </SelectContent>
                </Select>
              </div>
            </div>

            <div className="rounded-md bg-muted/40 p-2.5 text-sm">
              <div className="font-medium">Preview</div>
              {remainingForInstall > 0 ? (
                <div className="text-muted-foreground text-xs mt-0.5">
                  {installCount}× de <span className="font-mono text-foreground">
                    R$ {splitInstallments(remainingForInstall, installCount, installFirstDate, installInterval)[0].amount.toFixed(2).replace(".", ",")}
                  </span> · primeira em <span className="text-foreground">{installFirstDate.split("-").reverse().join("/")}</span> · {installInterval ? `a cada ${installInterval} dias` : "todo mês"}
                </div>
              ) : (
                <div className="text-rose-700 dark:text-rose-400 text-xs mt-0.5">Não há valor restante (todas as parcelas já cobrem o total).</div>
              )}
            </div>
          </div>

          <DialogFooter>
            <Button variant="outline" onClick={() => setInstallDialogOpen(false)}>Cancelar</Button>
            <Button onClick={generateInstallments} disabled={remainingForInstall <= 0}>
              Adicionar {installCount} parcelas
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {sale && (
        <TransferSaleDialog
          open={transferOpen}
          onOpenChange={setTransferOpen}
          saleId={sale.id}
          currentSellerId={sale.seller_id}
          currentSellerName={sellerName}
          onTransferred={(newId) => {
            setSale((cur) => cur ? { ...cur, seller_id: newId } : cur);
            // recarrega nome do novo vendedor
            supabase.from("profiles" as any).select("nome").eq("id", newId).maybeSingle()
              .then(({ data }) => setSellerName((data as any)?.nome || ""));
          }}
        />
      )}

      <AlertDialog open={confirmDelete} onOpenChange={setConfirmDelete}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Apagar {status === "orcamento" ? "orçamento" : "venda"} #{sale ? String(sale.number).padStart(6, "0") : ""}?</AlertDialogTitle>
            <AlertDialogDescription>
              Some de vez, junto com itens e parcelas em aberto. Se já baixou estoque, as quantidades voltam.
              Pagamento já recebido impede apagar: desfaça a baixa em Contas a receber antes. Não dá para desfazer.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={deleting}>Voltar</AlertDialogCancel>
            <AlertDialogAction
              className="bg-rose-600 hover:bg-rose-700 text-white"
              disabled={deleting}
              onClick={(e) => { e.preventDefault(); handleDelete(); }}
            >
              {deleting && <Loader2 className="h-4 w-4 animate-spin mr-1" />} Apagar de vez
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <AlertDialog open={confirmCancel} onOpenChange={setConfirmCancel}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Cancelar venda?</AlertDialogTitle>
            <AlertDialogDescription>
              A venda fica registrada como <b>cancelada</b> mas continua no histórico. Estoque não é afetado se ainda não foi faturada.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Voltar</AlertDialogCancel>
            <AlertDialogAction className="bg-rose-600 hover:bg-rose-700 text-white" onClick={handleCancel}>
              Cancelar venda
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
