/* Lista de outros endereços do cliente, editável dentro do cadastro (migration 77).
   Só mexe na lista em memória: quem usa grava com syncCustomerAddresses.
   Idêntico nos dois repos. */
import { useState } from "react";
import { ChevronDown, ChevronUp, MapPin, Plus, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import PhoneInput from "@/components/PhoneInput";
import { customerAddress } from "@/lib/delivery";
import { addressHint, newAddress, type CustomerAddress } from "@/lib/customerAddresses";
import { fetchAddressByCep, formatCep, formatPhone, maskCep } from "@/lib/formatters";

const SUGGESTIONS = ["Filial", "Matriz", "Casa", "Trabalho", "Obra", "Entrega"];

export default function CustomerAddressesEditor({
  value, onChange,
}: {
  value: CustomerAddress[];
  onChange: (update: (list: CustomerAddress[]) => CustomerAddress[]) => void;
}) {
  // undefined = ninguém mexeu ainda: um único endereço em branco já vem aberto.
  const [openKey, setOpenKey] = useState<string | null | undefined>(undefined);

  const patch = (key: string, p: Partial<CustomerAddress>) => onChange((l) => l.map((a) => (a.key === key ? { ...a, ...p } : a)));

  function add() {
    const a = newAddress();
    onChange((l) => [...l, a]);
    setOpenKey(a.key);
  }

  async function cep(a: CustomerAddress) {
    const found = await fetchAddressByCep(a.zipcode);
    if (!found) return;
    onChange((l) => l.map((x) => (x.key !== a.key ? x : {
      ...x, street: found.street || x.street, district: found.district || x.district,
      city: found.city || x.city, state: found.state || x.state,
    })));
  }

  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between gap-2">
        <div className="text-sm font-medium">Outros endereços{value.length ? ` (${value.length})` : ""}</div>
        <Button type="button" variant="outline" size="sm" onClick={add}>
          <Plus className="mr-1 h-3.5 w-3.5" /> Adicionar endereço
        </Button>
      </div>
      {value.length === 0 && (
        <p className="text-xs text-muted-foreground">Filial, obra, casa, local de entrega: cadastre aqui e escolha na OS ou na expedição.</p>
      )}

      {value.map((a) => {
        const open = openKey === a.key || (openKey === undefined && value.length === 1 && !a.id);
        const line = customerAddress(a);
        const extra = addressHint(a);
        return (
          <div key={a.key} className="rounded-md border">
            <div className="flex items-center gap-1 px-3 py-2">
              <button type="button" className="flex min-w-0 flex-1 items-start gap-2 text-left" onClick={() => setOpenKey(open ? null : a.key)} aria-expanded={open}>
                <MapPin className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" />
                <span className="min-w-0">
                  <span className="block text-sm font-medium">{a.label || "Novo endereço"}</span>
                  {!open && <span className="block truncate text-xs text-muted-foreground">{line || "Preencha o endereço"}</span>}
                  {!open && extra && <span className="block truncate text-xs text-muted-foreground">{extra}</span>}
                </span>
              </button>
              <Button type="button" variant="ghost" size="icon" className="h-8 w-8" onClick={() => setOpenKey(open ? null : a.key)} aria-label={open ? "Fechar endereço" : "Editar endereço"}>
                {open ? <ChevronUp className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />}
              </Button>
              <Button type="button" variant="ghost" size="icon" className="h-8 w-8 text-destructive" onClick={() => onChange((l) => l.filter((x) => x.key !== a.key))} aria-label="Remover endereço">
                <Trash2 className="h-4 w-4" />
              </Button>
            </div>

            {open && (
              <div className="grid grid-cols-1 gap-3 border-t p-3 md:grid-cols-6">
                <div className="md:col-span-6">
                  <Label>Nome do endereço</Label>
                  <Input autoFocus value={a.label} onChange={(e) => patch(a.key, { label: e.target.value })} placeholder="Ex.: Filial Centro" list="delv-end-nomes" />
                  <datalist id="delv-end-nomes">{SUGGESTIONS.map((s) => <option key={s} value={s} />)}</datalist>
                </div>
                <div className="md:col-span-2">
                  <Label>CEP</Label>
                  <Input value={formatCep(a.zipcode)} onChange={(e) => patch(a.key, { zipcode: maskCep(e.target.value) })} onBlur={() => cep(a)} placeholder="00000-000" inputMode="numeric" />
                </div>
                <div className="md:col-span-3">
                  <Label>Logradouro</Label>
                  <Input value={a.street} onChange={(e) => patch(a.key, { street: e.target.value })} />
                </div>
                <div>
                  <Label>Número</Label>
                  <Input value={a.number} onChange={(e) => patch(a.key, { number: e.target.value })} />
                </div>
                <div className="md:col-span-2">
                  <Label>Complemento</Label>
                  <Input value={a.complement} onChange={(e) => patch(a.key, { complement: e.target.value })} />
                </div>
                <div className="md:col-span-2">
                  <Label>Bairro</Label>
                  <Input value={a.district} onChange={(e) => patch(a.key, { district: e.target.value })} />
                </div>
                <div className="md:col-span-2">
                  <Label>Cidade</Label>
                  <Input value={a.city} onChange={(e) => patch(a.key, { city: e.target.value })} />
                </div>
                <div>
                  <Label>UF</Label>
                  <Input value={a.state} maxLength={2} onChange={(e) => patch(a.key, { state: e.target.value.toUpperCase() })} />
                </div>
                <div className="md:col-span-3">
                  <Label>Quem procurar</Label>
                  <Input value={a.contact_name} onChange={(e) => patch(a.key, { contact_name: e.target.value })} placeholder="Opcional" />
                </div>
                <div className="md:col-span-2">
                  <Label>Telefone</Label>
                  <PhoneInput value={formatPhone(a.contact_phone)} onChange={(v) => patch(a.key, { contact_phone: v })} placeholder="(11) 90000-0000" />
                </div>
                <div className="md:col-span-6">
                  <Label>Referência</Label>
                  <Input value={a.notes} onChange={(e) => patch(a.key, { notes: e.target.value })} placeholder="Ponto de referência, horário de recebimento..." />
                </div>
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}
