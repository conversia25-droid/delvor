/* Ativações da empresa (migration 75): liga/desliga automações.
   Ausente = ligado (comportamento de antes). Idêntico nos dois repos. */
import { useCallback, useEffect, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/contexts/AuthContext";

const db = supabase as any;

export type CompanySettings = {
  /** Avisar o cliente no WhatsApp quando a OS muda de status (chave geral). */
  notifyCustomerOs: boolean;
  /** "Avisar o cliente" já vem marcado ao mudar o status da OS. */
  osNotifyDefault: boolean;
  /** Ao concluir/entregar a OS, avisa sozinho mesmo sem marcar. */
  osAutoNotifyDone: boolean;
  /** Avisar o técnico quando recebe uma OS. */
  notifyTechnician: boolean;
  /** WhatsApp ao motoqueiro ao atribuir entrega/coleta. */
  courierAlert: boolean;
  /** OS só conclui com os itens obrigatórios do checklist marcados (migration 78). */
  osChecklistRequired: boolean;
};

export const DEFAULT_SETTINGS: CompanySettings = {
  notifyCustomerOs: true,
  osNotifyDefault: true,
  osAutoNotifyDone: true,
  notifyTechnician: true,
  courierAlert: true,
  osChecklistRequired: true,
};

let cache: { companyId: string; value: CompanySettings; at: number } | null = null;
const CHANGED = "company-settings-changed";

export async function getCompanySettings(companyId: string, force = false): Promise<CompanySettings> {
  if (!force && cache && cache.companyId === companyId && Date.now() - cache.at < 60_000) return cache.value;
  let { data, error } = await db.from("companies").select("notify_customer_os_status, notify_technician_new_os, settings").eq("id", companyId).maybeSingle();
  if (error) ({ data, error } = await db.from("companies").select("notify_technician_new_os").eq("id", companyId).maybeSingle());
  const st = (data?.settings || {}) as Record<string, unknown>;
  const on = (v: unknown) => v !== false;
  const value: CompanySettings = {
    notifyCustomerOs: on(data?.notify_customer_os_status),
    notifyTechnician: on(data?.notify_technician_new_os),
    osNotifyDefault: on(st.os_notify_default),
    osAutoNotifyDone: on(st.os_auto_notify_done),
    courierAlert: on(st.courier_whatsapp_alert),
    osChecklistRequired: on(st.os_checklist_required),
  };
  cache = { companyId, value, at: Date.now() };
  return value;
}

export async function saveCompanySettings(companyId: string, s: CompanySettings): Promise<{ error: string | null }> {
  const { data: cur } = await db.from("companies").select("settings").eq("id", companyId).maybeSingle();
  const { error } = await db.from("companies").update({
    notify_customer_os_status: s.notifyCustomerOs,
    notify_technician_new_os: s.notifyTechnician,
    settings: {
      ...((cur?.settings as object) || {}),
      os_notify_default: s.osNotifyDefault,
      os_auto_notify_done: s.osAutoNotifyDone,
      courier_whatsapp_alert: s.courierAlert,
      os_checklist_required: s.osChecklistRequired,
    },
  }).eq("id", companyId);
  if (error) {
    const missing = /settings|notify_customer_os_status|column/i.test(error.message);
    return { error: missing ? "Aplique a atualização do banco (migration 75) para salvar as ativações." : error.message };
  }
  cache = { companyId, value: s, at: Date.now() };
  if (typeof window !== "undefined") window.dispatchEvent(new Event(CHANGED));
  return { error: null };
}

/** Ativações da empresa do usuário logado (padrão: tudo ligado até carregar). */
export function useCompanySettings() {
  const { user } = useAuth();
  const companyId = user?.company_id || null;
  const [settings, setSettings] = useState<CompanySettings>(cache?.companyId === companyId && cache ? cache.value : DEFAULT_SETTINGS);
  const [loaded, setLoaded] = useState(false);
  const reload = useCallback(async (force = false) => {
    if (!companyId) return;
    setSettings(await getCompanySettings(companyId, force));
    setLoaded(true);
  }, [companyId]);
  useEffect(() => {
    reload();
    const h = () => reload();
    window.addEventListener(CHANGED, h);
    return () => window.removeEventListener(CHANGED, h);
  }, [reload]);
  return { settings, loaded, reload };
}
