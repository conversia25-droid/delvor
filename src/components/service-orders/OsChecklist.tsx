/* Checklist de execução dentro da OS (computador e celular). Cada marcação grava na hora.
   Idêntico nos dois repos. */
import { useEffect, useMemo, useState } from "react";
import { Check, ClipboardList, Loader2, MessageSquareText, Plus, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { toast } from "@/components/ui/use-toast";
import {
  addChecklistItems, listChecklist, listTemplates, removeChecklistItem, suggestTemplate, updateChecklistItem,
  type ChecklistItem, type ChecklistTemplate,
} from "@/lib/osChecklist";

const fmtWhen = (iso: string) =>
  new Date(iso).toLocaleString("pt-BR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });

export default function OsChecklist({
  osId, companyId, equipmentCategory, editable, onProgress, reloadKey, newOsTypeName,
}: {
  osId: string | null;
  companyId: string | null | undefined;
  equipmentCategory?: string | null;
  editable: boolean;
  /** Avisa quantos marcados/total (para o título da aba). */
  onProgress?: (p: { done: number; total: number; missingRequired: number } | null) => void;
  /** Muda quando o tipo da OS é trocado (o banco troca os itens): recarrega. */
  reloadKey?: unknown;
  /** OS ainda não salva: nome do tipo escolhido, para avisar o que vai entrar. */
  newOsTypeName?: string | null;
}) {
  const [items, setItems] = useState<ChecklistItem[]>([]);
  const [templates, setTemplates] = useState<ChecklistTemplate[]>([]);
  const [missing, setMissing] = useState(false);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState<string | null>(null);
  const [newLabel, setNewLabel] = useState("");
  const [noteOpen, setNoteOpen] = useState<string | null>(null);
  const [tplId, setTplId] = useState("");

  async function load() {
    if (!osId) { setItems([]); setLoading(false); return; }
    const r = await listChecklist(osId);
    setMissing(r.missing);
    setItems(r.data);
    setLoading(false);
  }

  useEffect(() => { setLoading(true); load(); }, [osId, reloadKey]);
  useEffect(() => {
    if (!companyId) return;
    listTemplates(companyId, true).then((r) => setTemplates(r.data));
  }, [companyId]);

  const progress = useMemo(() => ({
    done: items.filter((i) => i.done).length,
    total: items.length,
    missingRequired: items.filter((i) => i.required && !i.done).length,
  }), [items]);
  useEffect(() => { onProgress?.(missing ? null : progress); }, [progress, missing]);

  const suggested = suggestTemplate(templates, equipmentCategory);
  useEffect(() => { if (!tplId && suggested) setTplId(suggested.id); }, [suggested?.id]);

  async function run(key: string, fn: () => Promise<string | null>) {
    setBusy(key);
    const error = await fn();
    setBusy(null);
    if (error) toast({ title: "Não foi possível salvar o checklist", description: error, variant: "destructive" });
    await load();
  }

  function toggle(it: ChecklistItem) {
    // Marca na tela na hora; o banco confirma em seguida.
    setItems((l) => l.map((x) => (x.id === it.id ? { ...x, done: !x.done } : x)));
    run(it.id, () => updateChecklistItem(it.id, { done: !it.done }));
  }

  function addOne() {
    const label = newLabel.trim();
    if (!label || !osId) return;
    setNewLabel("");
    run("novo", () => addChecklistItems(osId, [{ label, required: true }], items.length));
  }

  function applyTemplate() {
    const t = templates.find((x) => x.id === tplId);
    if (!t || !osId) return;
    const have = new Set(items.map((i) => i.label.trim().toLowerCase()));
    const fresh = t.items.filter((x) => !have.has(x.label.toLowerCase()));
    if (!fresh.length) { toast({ title: "Esses itens já estão no checklist" }); return; }
    run("modelo", () => addChecklistItems(osId, fresh, items.length));
  }

  if (missing) return <p className="text-sm text-muted-foreground">O checklist precisa da atualização do banco (migration 78).</p>;
  if (!osId) {
    return (
      <p className="text-sm text-muted-foreground">
        {newOsTypeName
          ? `Ao salvar a OS, entram os itens do tipo "${newOsTypeName}".`
          : "Escolha o tipo da OS (Impressora, Notebook...) e salve: o checklist dele entra sozinho."}
      </p>
    );
  }
  if (loading) return <div className="flex items-center gap-2 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" /> Carregando checklist…</div>;

  const pct = progress.total ? Math.round((progress.done / progress.total) * 100) : 0;

  return (
    <div className="space-y-3">
      {progress.total > 0 && (
        <div className="space-y-1">
          <div className="flex items-baseline justify-between text-sm">
            <span className="font-medium">{progress.done} de {progress.total} feitos</span>
            {progress.missingRequired > 0
              ? <span className="text-xs text-amber-700 dark:text-amber-400">{progress.missingRequired} obrigatório{progress.missingRequired > 1 ? "s" : ""} em aberto</span>
              : <span className="text-xs text-emerald-700 dark:text-emerald-400">Obrigatórios completos</span>}
          </div>
          <div className="h-1.5 overflow-hidden rounded-full bg-muted">
            <div className={`h-full transition-all ${progress.missingRequired ? "bg-amber-500" : "bg-emerald-500"}`} style={{ width: `${pct}%` }} />
          </div>
        </div>
      )}

      {items.length === 0 && (
        <div className="rounded-md border border-dashed p-4 text-center text-sm text-muted-foreground">
          <ClipboardList className="mx-auto mb-1 h-5 w-5" />
          Nenhum item ainda. {templates.length ? "Escolha o tipo da OS ou adicione abaixo." : "Adicione abaixo ou crie os tipos de OS em Configurações → Ativações."}
        </div>
      )}

      <ul className="divide-y rounded-md border">
        {items.map((it) => (
          <li key={it.id} className="px-3 py-2">
            <div className="flex items-start gap-3">
              <button
                type="button"
                role="checkbox"
                aria-checked={it.done}
                disabled={!editable || busy === it.id}
                onClick={() => toggle(it)}
                className={`mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-md border-2 transition-colors disabled:opacity-60 ${it.done ? "border-emerald-600 bg-emerald-600 text-white" : "border-muted-foreground/40 hover:border-primary"}`}
              >
                {it.done && <Check className="h-4 w-4" strokeWidth={3} />}
              </button>
              <div className="min-w-0 flex-1">
                <div className={`text-sm ${it.done ? "text-muted-foreground line-through decoration-muted-foreground/50" : ""}`}>
                  {it.label}
                  {!it.required && <span className="ml-1.5 text-[11px] text-muted-foreground no-underline">(opcional)</span>}
                </div>
                {it.done && it.done_at && (
                  <div className="text-[11px] text-muted-foreground">{it.done_by_name ? `${it.done_by_name} · ` : ""}{fmtWhen(it.done_at)}</div>
                )}
                {it.note && noteOpen !== it.id && <div className="text-xs text-muted-foreground">Obs.: {it.note}</div>}
                {noteOpen === it.id && (
                  <Input
                    autoFocus
                    defaultValue={it.note || ""}
                    placeholder="Observação (ex.: toner em 30%)"
                    className="mt-1 h-8 text-sm"
                    onKeyDown={(e) => { if (e.key === "Enter") (e.target as HTMLInputElement).blur(); if (e.key === "Escape") setNoteOpen(null); }}
                    onBlur={(e) => {
                      setNoteOpen(null);
                      const note = e.target.value.trim() || null;
                      if (note !== (it.note || null)) run(it.id, () => updateChecklistItem(it.id, { note }));
                    }}
                  />
                )}
              </div>
              {editable && (
                <div className="flex shrink-0">
                  <Button type="button" variant="ghost" size="icon" className="h-8 w-8" onClick={() => setNoteOpen(it.id)} aria-label="Observação do item">
                    <MessageSquareText className="h-4 w-4" />
                  </Button>
                  <Button type="button" variant="ghost" size="icon" className="h-8 w-8 text-destructive" disabled={busy === it.id}
                    onClick={() => run(it.id, () => removeChecklistItem(it.id))} aria-label="Remover item">
                    <Trash2 className="h-4 w-4" />
                  </Button>
                </div>
              )}
            </div>
          </li>
        ))}
        {editable && (
          <li className="flex gap-2 px-3 py-2">
            <Input
              value={newLabel}
              onChange={(e) => setNewLabel(e.target.value)}
              onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); addOne(); } }}
              placeholder="Novo item (Enter para adicionar)"
              className="h-9"
            />
            <Button type="button" variant="outline" size="sm" className="h-9" onClick={addOne} disabled={!newLabel.trim() || busy === "novo"}>
              <Plus className="h-4 w-4" />
            </Button>
          </li>
        )}
      </ul>

      {editable && templates.length > 0 && (
        <div className="flex flex-wrap items-center gap-2">
          <select
            value={tplId}
            onChange={(e) => setTplId(e.target.value)}
            className="h-9 min-w-0 flex-1 rounded-md border border-input bg-background px-2 text-sm sm:max-w-xs"
            aria-label="Juntar itens de outro tipo"
          >
            {templates.map((t) => (
              <option key={t.id} value={t.id}>{t.name}{suggested?.id === t.id ? " (sugerido)" : ""} · {t.items.length} itens</option>
            ))}
          </select>
          <Button type="button" variant="outline" size="sm" className="h-9" onClick={applyTemplate} disabled={!tplId || busy === "modelo"}>
            {busy === "modelo" ? <Loader2 className="mr-1 h-4 w-4 animate-spin" /> : <ClipboardList className="mr-1 h-4 w-4" />}
            Juntar itens
          </Button>
        </div>
      )}
    </div>
  );
}
