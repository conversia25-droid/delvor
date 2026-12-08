/* Configurações → Ativações: tipos de OS (Impressora, Notebook...) e o checklist de cada um (migrations 78/79).
   Idêntico nos dois repos. */
import { useEffect, useState } from "react";
import { ArrowDown, ArrowUp, ClipboardList, Loader2, Pencil, Plus, Trash2 } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/contexts/AuthContext";
import { toast } from "@/components/ui/use-toast";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Badge } from "@/components/ui/badge";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription,
  AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { deleteTemplate, listTemplates, saveTemplate, type ChecklistTemplate, type TemplateItem } from "@/lib/osChecklist";

type Draft = Omit<ChecklistTemplate, "id" | "company_id"> & { id?: string };
const EMPTY: Draft = { name: "", category: "", is_default: false, active: true, items: [{ label: "", required: true }] };
const noun = (n: number) => `${n} ${n === 1 ? "item" : "itens"}`;

export default function ChecklistTemplatesSettings() {
  const { user } = useAuth();
  const companyId = user?.company_id;
  const [list, setList] = useState<ChecklistTemplate[]>([]);
  const [missing, setMissing] = useState(false);
  const [loading, setLoading] = useState(true);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [saving, setSaving] = useState(false);
  const [toDelete, setToDelete] = useState<ChecklistTemplate | null>(null);
  const [categories, setCategories] = useState<string[]>([]);

  async function load() {
    if (!companyId) return;
    const r = await listTemplates(companyId);
    setList(r.data); setMissing(r.missing); setLoading(false);
  }
  useEffect(() => { load(); }, [companyId]);
  useEffect(() => {
    if (!companyId) return;
    (supabase as any).from("customer_equipments").select("category").eq("company_id", companyId).not("category", "is", null).limit(1000)
      .then(({ data }: any) => {
        const seen = new Map<string, string>();
        for (const r of data || []) { const c = String(r.category || "").trim(); if (c && !seen.has(c.toLowerCase())) seen.set(c.toLowerCase(), c); }
        setCategories([...seen.values()].sort((a, b) => a.localeCompare(b, "pt-BR")));
      });
  }, [companyId]);

  const setItem = (i: number, p: Partial<TemplateItem>) =>
    setDraft((d) => d && { ...d, items: d.items.map((x, j) => (j === i ? { ...x, ...p } : x)) });
  const move = (i: number, dir: -1 | 1) =>
    setDraft((d) => {
      if (!d) return d;
      const items = [...d.items]; const j = i + dir;
      if (j < 0 || j >= items.length) return d;
      [items[i], items[j]] = [items[j], items[i]];
      return { ...d, items };
    });

  async function save() {
    if (!draft || !companyId) return;
    if (!draft.name.trim()) { toast({ title: "Dê um nome ao tipo", variant: "destructive" }); return; }
    setSaving(true);
    const error = await saveTemplate({ ...draft, company_id: companyId });
    setSaving(false);
    if (error) { toast({ title: "Não foi possível salvar", description: error, variant: "destructive" }); return; }
    toast({ title: "Tipo de OS salvo", description: "O checklist novo vale para as próximas OS desse tipo." });
    setDraft(null);
    load();
  }

  async function confirmDelete() {
    if (!toDelete) return;
    const error = await deleteTemplate(toDelete.id);
    setToDelete(null);
    if (error) { toast({ title: "Não foi possível excluir", description: error, variant: "destructive" }); return; }
    toast({ title: "Tipo excluído", description: "As OS desse tipo ficam sem tipo e mantêm os itens." });
    load();
  }

  return (
    <section className="max-w-2xl rounded-lg border bg-card">
      <div className="flex items-center justify-between gap-3 border-b px-4 py-3">
        <div>
          <h2 className="text-sm font-semibold">Tipos de OS e checklist</h2>
          <p className="text-xs text-muted-foreground">Impressora, Notebook, Monitor... Ao escolher o tipo na OS, entra o checklist dele.</p>
        </div>
        {!missing && (
          <Button size="sm" onClick={() => setDraft({ ...EMPTY, items: [{ label: "", required: true }] })}>
            <Plus className="mr-1 h-4 w-4" /> Novo tipo
          </Button>
        )}
      </div>

      {loading ? (
        <div className="flex items-center gap-2 px-4 py-4 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" /> Carregando…</div>
      ) : missing ? (
        <p className="px-4 py-4 text-sm text-muted-foreground">Aplique a atualização do banco (migrations 78 e 79) para criar os tipos de OS.</p>
      ) : list.length === 0 ? (
        <div className="px-4 py-6 text-center text-sm text-muted-foreground">
          <ClipboardList className="mx-auto mb-1 h-5 w-5" />
          Nenhum tipo ainda. Ex.: "Impressora" com limpeza, teste de impressão e contador anotado; "Notebook" com backup, teste de bateria...
        </div>
      ) : (
        <ul className="divide-y">
          {list.map((t) => (
            <li key={t.id} className={`flex items-center gap-3 px-4 py-3 ${t.active ? "" : "opacity-60"}`}>
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-1.5 text-sm font-medium">
                  {t.name}
                  {t.is_default && <Badge variant="secondary" className="text-[10px]">Padrão</Badge>}
                  {!t.active && <Badge variant="outline" className="text-[10px]">Desativado</Badge>}
                </div>
                <div className="text-xs text-muted-foreground">
                  {t.items.length ? `${noun(t.items.length)} no checklist · ${t.items.filter((x) => x.required).length} obrigatório(s)` : "sem checklist"}
                  {t.category ? ` · escolhido sozinho p/ equipamento "${t.category}"` : ""}
                </div>
              </div>
              <Button variant="ghost" size="icon" className="h-8 w-8" onClick={() => setDraft({ ...t, category: t.category || "", items: t.items.map((x) => ({ ...x })) })} aria-label="Editar tipo">
                <Pencil className="h-4 w-4" />
              </Button>
              <Button variant="ghost" size="icon" className="h-8 w-8 text-destructive" onClick={() => setToDelete(t)} aria-label="Excluir tipo">
                <Trash2 className="h-4 w-4" />
              </Button>
            </li>
          ))}
        </ul>
      )}

      <Dialog open={!!draft} onOpenChange={(o) => { if (!o) setDraft(null); }}>
        <DialogContent className="max-h-[90vh] max-w-xl overflow-y-auto">
          <DialogHeader>
            <DialogTitle>{draft?.id ? "Editar tipo de OS" : "Novo tipo de OS"}</DialogTitle>
            <DialogDescription>Mudar o checklist aqui não altera as OS que já existem.</DialogDescription>
          </DialogHeader>
          {draft && (
            <div className="space-y-4">
              <div className="grid gap-3 sm:grid-cols-2">
                <div>
                  <Label>Nome</Label>
                  <Input autoFocus value={draft.name} onChange={(e) => setDraft({ ...draft, name: e.target.value })} placeholder="Ex.: Impressora, Notebook, Monitor" />
                </div>
                <div>
                  <Label>Escolher sozinho quando o equipamento for</Label>
                  <Input value={draft.category || ""} onChange={(e) => setDraft({ ...draft, category: e.target.value })} placeholder="Categoria (opcional)" list="ck-categorias" />
                  <datalist id="ck-categorias">{categories.map((c) => <option key={c} value={c} />)}</datalist>
                </div>
              </div>
              <div className="space-y-2 rounded-md border p-3">
                <label className="flex items-center justify-between gap-3 text-sm">
                  <span>
                    <span className="block font-medium">Tipo padrão</span>
                    <span className="block text-xs text-muted-foreground">OS nova vem com este tipo quando o equipamento não define outro.</span>
                  </span>
                  <Switch checked={draft.is_default} onCheckedChange={(v) => setDraft({ ...draft, is_default: v })} />
                </label>
                <label className="flex items-center justify-between gap-3 text-sm">
                  <span className="font-medium">Ativo</span>
                  <Switch checked={draft.active} onCheckedChange={(v) => setDraft({ ...draft, active: v })} />
                </label>
              </div>

              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <Label>Checklist</Label>
                  <span className="text-xs text-muted-foreground">Desmarque "obrigatório" para itens que podem ficar sem marcar.</span>
                </div>
                {draft.items.map((it, i) => (
                  <div key={i} className="flex items-center gap-1.5">
                    <span className="w-5 text-right text-xs text-muted-foreground">{i + 1}</span>
                    <Input
                      value={it.label}
                      onChange={(e) => setItem(i, { label: e.target.value })}
                      onKeyDown={(e) => {
                        if (e.key === "Enter") { e.preventDefault(); setDraft((d) => d && { ...d, items: [...d.items.slice(0, i + 1), { label: "", required: true }, ...d.items.slice(i + 1)] }); }
                      }}
                      placeholder="Ex.: Testar impressão"
                      className="h-9"
                    />
                    <label className="flex shrink-0 items-center gap-1 text-xs text-muted-foreground" title="Obrigatório para concluir a OS">
                      <input type="checkbox" checked={it.required} onChange={(e) => setItem(i, { required: e.target.checked })} />
                      <span className="hidden sm:inline">obrigatório</span>
                    </label>
                    <Button type="button" variant="ghost" size="icon" className="h-8 w-8" onClick={() => move(i, -1)} disabled={i === 0} aria-label="Subir item"><ArrowUp className="h-3.5 w-3.5" /></Button>
                    <Button type="button" variant="ghost" size="icon" className="h-8 w-8" onClick={() => move(i, 1)} disabled={i === draft.items.length - 1} aria-label="Descer item"><ArrowDown className="h-3.5 w-3.5" /></Button>
                    <Button type="button" variant="ghost" size="icon" className="h-8 w-8 text-destructive" onClick={() => setDraft({ ...draft, items: draft.items.filter((_, j) => j !== i) })} aria-label="Remover item"><Trash2 className="h-3.5 w-3.5" /></Button>
                  </div>
                ))}
                <Button type="button" variant="outline" size="sm" onClick={() => setDraft({ ...draft, items: [...draft.items, { label: "", required: true }] })}>
                  <Plus className="mr-1 h-4 w-4" /> Adicionar item
                </Button>
              </div>
            </div>
          )}
          <DialogFooter>
            <Button variant="outline" onClick={() => setDraft(null)} disabled={saving}>Cancelar</Button>
            <Button onClick={save} disabled={saving}>{saving && <Loader2 className="mr-1 h-4 w-4 animate-spin" />} Salvar</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <AlertDialog open={!!toDelete} onOpenChange={(o) => { if (!o) setToDelete(null); }}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Excluir o tipo "{toDelete?.name}"?</AlertDialogTitle>
            <AlertDialogDescription>As OS desse tipo ficam sem tipo e mantêm os itens do checklist. Se quiser só parar de usar, desative em vez de excluir.</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancelar</AlertDialogCancel>
            <AlertDialogAction onClick={confirmDelete}>Excluir</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </section>
  );
}
