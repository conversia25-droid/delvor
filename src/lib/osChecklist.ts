/* Checklist de execução da OS (migration 78).
   Modelos da empresa + itens marcados em cada OS. A trava de "não concluir
   com item obrigatório em aberto" está no banco; aqui só a conferência antes
   de virar venda (para não criar venda órfã). Idêntico nos dois repos. */
import { supabase } from "@/integrations/supabase/client";
import { getCompanySettings } from "@/lib/companySettings";

const db = supabase as any;

export type TemplateItem = { label: string; required: boolean };
export type ChecklistTemplate = {
  id: string; company_id: string; name: string; category: string | null;
  is_default: boolean; active: boolean; items: TemplateItem[];
};
export type ChecklistItem = {
  id: string; service_order_id: string; position: number; label: string; required: boolean;
  done: boolean; done_at: string | null; done_by: string | null; note: string | null;
  done_by_name?: string | null;
};

export const MISSING_CHECKLIST_MSG = "O checklist precisa da atualização do banco (migration 78).";
export function isMissingChecklist(err: { code?: string; message?: string } | null | undefined) {
  return !!err && (["42P01", "PGRST205"].includes(err.code || "") || /(os_checklist_templates|service_order_checklist).*(does not exist|schema cache)/i.test(err.message || ""));
}
/** Erro da trava do banco ("Checklist incompleto: falta marcar ..."). */
export function isChecklistBlock(message: string | null | undefined) {
  return /^Checklist incompleto/i.test(message || "");
}

function normItems(v: unknown): TemplateItem[] {
  return (Array.isArray(v) ? v : [])
    .map((x: any) => ({ label: String(x?.label ?? "").trim(), required: x?.required !== false }))
    .filter((x) => x.label);
}

export async function listTemplates(companyId: string, onlyActive = false): Promise<{ data: ChecklistTemplate[]; missing: boolean; error: string | null }> {
  let q = db.from("os_checklist_templates").select("*").eq("company_id", companyId).order("name");
  if (onlyActive) q = q.eq("active", true);
  const { data, error } = await q;
  if (error) return { data: [], missing: isMissingChecklist(error), error: error.message };
  return { data: ((data as any[]) || []).map((t) => ({ ...t, items: normItems(t.items) })), missing: false, error: null };
}

export async function saveTemplate(t: Omit<ChecklistTemplate, "id"> & { id?: string }): Promise<string | null> {
  const payload = {
    company_id: t.company_id, name: t.name.trim(), category: t.category?.trim() || null,
    is_default: t.is_default && t.active, active: t.active, items: normItems(t.items),
  };
  // Só um padrão por empresa: tira o padrão dos outros antes.
  if (payload.is_default) {
    let q = db.from("os_checklist_templates").update({ is_default: false }).eq("company_id", t.company_id).eq("is_default", true);
    if (t.id) q = q.neq("id", t.id);
    const { error } = await q;
    if (error) return error.message;
  }
  const { error } = t.id
    ? await db.from("os_checklist_templates").update(payload).eq("id", t.id)
    : await db.from("os_checklist_templates").insert(payload);
  return error ? error.message : null;
}

export async function deleteTemplate(id: string): Promise<string | null> {
  const { error } = await db.from("os_checklist_templates").delete().eq("id", id);
  return error ? error.message : null;
}

/** Modelo sugerido para o equipamento: o da categoria, senão o padrão. */
export function suggestTemplate(templates: ChecklistTemplate[], category: string | null | undefined) {
  const cat = (category || "").trim().toLowerCase();
  const active = templates.filter((t) => t.active);
  return (cat && active.find((t) => (t.category || "").trim().toLowerCase() === cat)) || active.find((t) => t.is_default) || null;
}

export async function listChecklist(osId: string): Promise<{ data: ChecklistItem[]; missing: boolean; error: string | null }> {
  const { data, error } = await db.from("service_order_checklist").select("*, profiles(nome)").eq("service_order_id", osId).order("position").order("created_at");
  if (error) return { data: [], missing: isMissingChecklist(error), error: error.message };
  return { data: ((data as any[]) || []).map((r) => ({ ...r, done_by_name: r.profiles?.nome ?? null })), missing: false, error: null };
}

export async function addChecklistItems(osId: string, items: TemplateItem[], startAt: number): Promise<string | null> {
  const rows = normItems(items).map((it, i) => ({ service_order_id: osId, position: startAt + i, label: it.label, required: it.required }));
  if (!rows.length) return null;
  // company_id, done_at e done_by o banco preenche a partir da OS (gatilho).
  const { error } = await db.from("service_order_checklist").insert(rows);
  return error ? error.message : null;
}

export async function updateChecklistItem(id: string, patch: Partial<Pick<ChecklistItem, "done" | "note" | "label" | "required">>): Promise<string | null> {
  const { error } = await db.from("service_order_checklist").update(patch).eq("id", id);
  return error ? error.message : null;
}

export async function removeChecklistItem(id: string): Promise<string | null> {
  const { error } = await db.from("service_order_checklist").delete().eq("id", id);
  return error ? error.message : null;
}

/** Itens obrigatórios em aberto que impedem concluir (vazio = pode). Respeita a Ativação. */
export async function pendingRequired(osId: string, companyId: string): Promise<string[]> {
  const settings = await getCompanySettings(companyId);
  if (!settings.osChecklistRequired) return [];
  const { data, error } = await db.from("service_order_checklist").select("label").eq("service_order_id", osId).eq("required", true).eq("done", false).order("position");
  if (error) return [];
  return ((data as any[]) || []).map((r) => r.label);
}

export function pendingMessage(labels: string[]) {
  const head = labels.slice(0, 3).join(", ");
  return `Falta marcar: ${head}${labels.length > 3 ? ` e mais ${labels.length - 3}` : ""}.`;
}

/* ───────── Tipo da OS (migration 79): os modelos acima são os tipos ───────── */
let typeColumn: boolean | null = null;
/** O banco já tem service_orders.os_type_id? (sem a 79 a tela esconde o campo). */
export async function osTypeAvailable(): Promise<boolean> {
  if (typeColumn !== null) return typeColumn;
  const { error } = await db.from("service_orders").select("os_type_id").limit(1);
  typeColumn = !error;
  return typeColumn;
}

/** Troca o tipo da OS já gravada: o banco tira os itens não marcados do tipo anterior e põe os do novo. */
export async function setOsType(osId: string, typeId: string | null): Promise<string | null> {
  const { error } = await db.from("service_orders").update({ os_type_id: typeId }).eq("id", osId);
  return error ? error.message : null;
}
