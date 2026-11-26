-- =====================================================================
-- 75 — Ativações (liga/desliga automações por empresa)
--
-- companies.settings (jsonb) guarda as escolhas novas; as duas chaves
-- que já existiam continuam em colunas próprias:
--   notify_customer_os_status  avisar o cliente no WhatsApp quando a OS muda de status
--   notify_technician_new_os   avisar o técnico quando recebe uma OS
-- Chaves do settings (ausente = ligado, o comportamento de antes):
--   os_notify_default       "avisar o cliente" já vem marcado ao mudar o status da OS
--   os_auto_notify_done     avisa sozinho ao concluir/entregar, mesmo sem marcar
--   courier_whatsapp_alert  manda WhatsApp ao motoqueiro ao atribuir entrega
-- Só admin altera (policy companies_update já existente).
-- =====================================================================

alter table public.companies
  add column if not exists settings jsonb not null default '{}'::jsonb;

-- Existe no banco do ar, mas não estava em nenhuma migration do repositório.
alter table public.companies
  add column if not exists notify_customer_os_status boolean not null default true;
