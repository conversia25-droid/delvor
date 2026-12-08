/* Escolha do tipo da OS (Impressora, Notebook...). Os tipos vêm de Configurações → Ativações.
   Idêntico nos dois repos. */
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import type { ChecklistTemplate } from "@/lib/osChecklist";

export default function OsTypeSelect({
  types, value, onChange, disabled, id,
}: {
  types: ChecklistTemplate[];
  value: string | null;
  onChange: (id: string | null) => void;
  disabled?: boolean;
  id?: string;
}) {
  // Tipo desativado só aparece se for o desta OS.
  const list = types.filter((t) => t.active || t.id === value);
  return (
    <Select value={value || "__none__"} onValueChange={(v) => onChange(v === "__none__" ? null : v)} disabled={disabled}>
      <SelectTrigger id={id}><SelectValue placeholder="Sem tipo" /></SelectTrigger>
      <SelectContent>
        <SelectItem value="__none__">Sem tipo</SelectItem>
        {list.map((t) => (
          <SelectItem key={t.id} value={t.id}>
            {t.name}{t.items.length ? ` · ${t.items.length} ${t.items.length === 1 ? "item" : "itens"}` : ""}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}
