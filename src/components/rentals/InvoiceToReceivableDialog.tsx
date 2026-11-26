/* Lança a fatura da locação em Contas a receber (migration 74): cria a venda
   "Locação" com o pagamento pendente (ou já recebido) e liga à fatura.
   A baixa depois é feita em Contas a receber, como qualquer venda.
   Idêntico nos dois repos. */
import { useEffect, useState } from "react";
import { Loader2 } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { toast } from "@/components/ui/use-toast";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { formatBRL } from "@/lib/formatters";
import { localISODate, notifyReceivablesChanged } from "@/lib/receivables";

const A_PRAZO = [
  { value: "boleto", label: "Boleto" },
  { value: "pix", label: "Pix (cobrar depois)" },
  { value: "transferencia", label: "Transferência" },
  { value: "crediario", label: "Crediário" },
  { value: "cartao_credito", label: "Cartão de crédito" },
];
const NA_HORA = [
  { value: "pix", label: "Pix" },
  { value: "dinheiro", label: "Dinheiro" },
  { value: "cartao_debito", label: "Cartão de débito" },
  { value: "transferencia", label: "Transferência" },
  { value: "cartao_credito", label: "Cartão de crédito" },
];

export type InvoiceLite = { id: string; number: number; reference_month: string; due_date: string; total: number };

export default function InvoiceToReceivableDialog({
  invoice, onClose, onDone,
}: { invoice: InvoiceLite | null; onClose: () => void; onDone: () => void }) {
  const [received, setReceived] = useState(false);
  const [method, setMethod] = useState("boleto");
  const [due, setDue] = useState("");
  const [paidOn, setPaidOn] = useState(localISODate());
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!invoice) return;
    setReceived(false);
    setMethod("boleto");
    setDue(invoice.due_date?.slice(0, 10) || "");
    setPaidOn(localISODate());
  }, [invoice]);

  if (!invoice) return null;
  const ref = new Date(invoice.reference_month + "T00:00:00").toLocaleString("pt-BR", { month: "long", year: "numeric" });
  const options = received ? NA_HORA : A_PRAZO;
  const zero = !(Number(invoice.total) > 0);

  async function confirm() {
    if (!invoice || zero) return;
    if (received && (!paidOn || paidOn > localISODate())) {
      toast({ title: "Confira a data do pagamento", description: "Não pode ficar vazia nem no futuro.", variant: "destructive" });
      return;
    }
    setSaving(true);
    const { error } = await supabase.rpc("rental_invoice_to_receivable" as any, {
      p_invoice: invoice.id, p_method: method, p_due: received ? null : (due || null), p_received: received,
      p_paid_on: received ? paidOn : null,
    });
    setSaving(false);
    if (error) {
      const missing = /rental_invoice_to_receivable|could not find the function/i.test(error.message);
      toast({
        title: "Não foi possível lançar",
        description: missing ? "Aplique a atualização do banco (migration 74)." : error.message,
        variant: "destructive",
      });
      return;
    }
    notifyReceivablesChanged();
    toast({
      title: received ? "Fatura recebida" : "Fatura lançada em Contas a receber",
      description: received
        ? `${formatBRL(invoice.total)} recebido em ${paidOn.split("-").reverse().join("/")}.`
        : "A baixa é feita em Financeiro → Contas a receber.",
    });
    onDone();
    onClose();
  }

  return (
    <Dialog open onOpenChange={(o) => { if (!o) onClose(); }}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>Fatura nº {String(invoice.number).padStart(4, "0")} — {formatBRL(invoice.total)}</DialogTitle>
          <DialogDescription className="capitalize">Referência {ref}</DialogDescription>
        </DialogHeader>
        <div className="space-y-4">
          <div className="grid grid-cols-2 gap-1 rounded-md bg-muted p-1 text-sm">
            {([[false, "Cobrar (a receber)"], [true, "Já recebi agora"]] as const).map(([v, label]) => (
              <button key={String(v)} type="button" onClick={() => { setReceived(v); setMethod(v ? "pix" : "boleto"); }}
                className={`rounded px-2 py-1.5 font-medium transition-colors ${received === v ? "bg-background text-foreground shadow-sm" : "text-muted-foreground"}`}>
                {label}
              </button>
            ))}
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="inv-method" className="text-xs">Forma</Label>
            <select id="inv-method" value={method} onChange={(e) => setMethod(e.target.value)} className="h-9 w-full rounded-md border bg-background px-2 text-sm">
              {options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
            </select>
          </div>
          {received ? (
            <div className="space-y-1.5">
              <Label htmlFor="inv-paid" className="text-xs">Data do pagamento</Label>
              <Input id="inv-paid" type="date" value={paidOn} max={localISODate()} onChange={(e) => setPaidOn(e.target.value)} />
            </div>
          ) : (
            <div className="space-y-1.5">
              <Label htmlFor="inv-due" className="text-xs">Vencimento</Label>
              <Input id="inv-due" type="date" value={due} onChange={(e) => setDue(e.target.value)} />
            </div>
          )}
          {zero && (
            <p className="rounded-md bg-red-500/10 px-3 py-2 text-xs text-red-700 dark:text-red-400">
              Esta fatura está com R$ 0,00. Confira a mensalidade dos equipamentos do contrato (aba Equipamentos) e gere a fatura de novo.
            </p>
          )}
          <p className="text-xs text-muted-foreground">
            {received
              ? "Entra como recebido na data acima e a fatura fica Paga. A baixa aparece em Contas a receber → Recebidos."
              : "Vira um recebível em Contas a receber. Quando der a baixa lá, a fatura fica Paga sozinha."}
          </p>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>Cancelar</Button>
          <Button onClick={confirm} disabled={saving || zero}>
            {saving && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
            {received ? "Registrar recebimento" : "Lançar em Contas a receber"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
