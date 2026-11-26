/* Busca de produto/serviço igual em todas as telas (migration 73):
   nome, SKU, código de barras, marca, modelo, descrição, NCM,
   compatibilidade, categoria e fornecedor; sem acento; palavras em
   qualquer ordem. Sem a migration, cai na busca antiga. Idêntico nos dois repos. */
import { supabase } from "@/integrations/supabase/client";

const db = supabase as any;

/** Mesma normalização do banco (_norm_busca): minúsculo e sem acento. */
export function normBusca(t: string | null | undefined): string {
  return (t || "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
}

/** Busca no cliente com a mesma regra: cada palavra tem que aparecer em algum campo. */
export function matchesSearch(fields: Array<string | null | undefined | string[]>, q: string): boolean {
  const words = normBusca(q).split(/\s+/).filter(Boolean);
  if (!words.length) return true;
  const hay = normBusca(fields.flat().filter(Boolean).join(" "));
  return words.every((w) => hay.includes(w));
}

const missingRpc = (e: any) => !!e && (["PGRST202", "42883"].includes(e.code) || /search_(products|services)|could not find the function/i.test(e.message || ""));
/** O `.or()` do PostgREST quebra com vírgula/parênteses no texto. */
const safe = (q: string) => q.replace(/[,()]/g, " ").trim();

export async function searchProducts(companyId: string, q: string, opts: {
  limit?: number; onlyActive?: boolean; supplierId?: string | null;
} = {}): Promise<any[]> {
  const limit = opts.limit ?? 50;
  const onlyActive = opts.onlyActive ?? true;
  const { data, error } = await db.rpc("search_products", {
    p_q: q, p_limit: limit, p_only_active: onlyActive, p_supplier: opts.supplierId || null,
  });
  if (!error) return (data as any[]) || [];
  if (!missingRpc(error)) return [];

  // Banco sem a migration 73: busca antiga (frase inteira, com acento).
  let req = db.from("products").select("*").eq("company_id", companyId).is("hidden_at", null).order("name").limit(limit);
  if (onlyActive) req = req.eq("active", true);
  if (opts.supplierId) req = req.or(`supplier_id.eq.${opts.supplierId},supplier_id.is.null`);
  const s = safe(q);
  if (s) {
    const like = `%${s}%`;
    req = req.or(`name.ilike.${like},sku.ilike.${like},brand.ilike.${like},model.ilike.${like},barcode.ilike.${like},description.ilike.${like}`);
  }
  const r = await req;
  return (r.data as any[]) || [];
}

export async function searchServices(companyId: string, q: string, limit = 50): Promise<any[]> {
  const { data, error } = await db.rpc("search_services", { p_q: q, p_limit: limit });
  if (!error) return (data as any[]) || [];
  if (!missingRpc(error)) return [];
  let req = db.from("services_catalog").select("*").eq("company_id", companyId).eq("active", true).order("name").limit(limit);
  const s = safe(q);
  if (s) {
    const like = `%${s}%`;
    req = req.or(`name.ilike.${like},code.ilike.${like},description.ilike.${like}`);
  }
  const r = await req;
  return (r.data as any[]) || [];
}
