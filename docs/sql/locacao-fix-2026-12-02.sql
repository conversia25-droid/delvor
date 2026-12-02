-- =====================================================================
-- DELVOR — Corrige o erro ao marcar aluguel como pago — 02/12/2026
-- Projeto: wggvhxtfeucntdunhocn
-- Abrir em: https://supabase.com/dashboard/project/wggvhxtfeucntdunhocn/sql/new
-- Não altera vendas nem faturas existentes. Pode rodar mais de uma vez.
-- =====================================================================

-- ───────── TRAVA: só roda no banco do Delvor ─────────
do $$ begin
  if to_regclass('public.sales') is null
     or to_regclass('public.rental_invoices') is null
     or to_regclass('public.finance_periods') is null
     or to_regprocedure('public.rental_invoice_to_receivable(uuid,text,date,boolean,date)') is null then
    raise exception 'TRAVA: banco errado, ou falta rodar antes o pendentes-2026-11-26.sql. Nada foi alterado.';
  end if;
end $$;

-- =====================================================================
-- 76 — Corrige o lançamento da fatura da locação
--
-- 1) Erro ao cobrar/receber: 'new row for relation "sale_items" violates
--    check constraint "sale_items_check"'. Todo item de venda precisa de
--    um produto ou um serviço, e os itens da locação iam sem nenhum. Agora
--    usam o serviço "Locação de equipamento" (código LOCACAO) da empresa.
-- 2) Estas funções podiam ser chamadas SEM LOGIN (o Postgres libera para
--    todos por padrão). generate_rental_invoice não conferia quem chamava
--    e a trava da 74 só olhava usuário logado.
-- =====================================================================

create or replace function public.rental_invoice_to_receivable(
  p_invoice  uuid,
  p_method   text default 'boleto',
  p_due      date default null,
  p_received boolean default false,
  p_paid_on  date default null      -- quando foi recebido (só com p_received); padrão hoje
)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_inv   public.rental_invoices%rowtype;
  v_ct    public.rental_contracts%rowtype;
  v_sale  uuid;
  v_today date := (now() at time zone 'America/Sao_Paulo')::date;
  v_ref   text;
  v_has_items boolean;
  v_paid  date;
  v_svc   uuid;
begin
  select * into v_inv from public.rental_invoices where id = p_invoice for update;
  if not found then raise exception 'Fatura não encontrada.'; end if;
  -- coalesce: sem empresa atual (ex.: usuário desativado) a conta dá NULL, e NULL não barrava
  if not coalesce(public.is_super_admin()
          or (v_inv.company_id = public.current_company_id()
              and (public.is_admin_or_manager() or public.has_financial_access())), false) then
    raise exception 'Só admin, gerente ou financeiro lança a fatura no financeiro.' using errcode = '42501';
  end if;
  if v_inv.status = 'cancelada' then raise exception 'Fatura cancelada.'; end if;
  if v_inv.sale_id is not null then
    return v_inv.sale_id;          -- já lançada: devolve a mesma venda
  end if;
  if coalesce(v_inv.total, 0) <= 0 then
    raise exception 'Fatura sem valor (R$ 0,00). Confira a mensalidade dos equipamentos do contrato e gere a fatura de novo.';
  end if;
  v_paid := coalesce(p_paid_on, v_today);
  if p_received and v_paid > v_today then raise exception 'A data do pagamento não pode ser no futuro.'; end if;

  select * into v_ct from public.rental_contracts where id = v_inv.contract_id;
  v_ref := to_char(v_inv.reference_month, 'MM/YYYY');

  -- sale_items exige produto OU serviço: a locação usa um serviço próprio da
  -- empresa, inativo para não aparecer nas listas de venda e de OS.
  insert into public.services_catalog (company_id, code, name, active)
  values (v_inv.company_id, 'LOCACAO', 'Locação de equipamento', false)
  on conflict (company_id, code) do nothing;
  select id into v_svc from public.services_catalog
   where company_id = v_inv.company_id and code = 'LOCACAO';

  insert into public.sales (company_id, customer_id, seller_id, status, issue_date,
                            subtotal, discount, freight, total, source, commission_rate, notes)
  values (v_inv.company_id, v_ct.customer_id, v_ct.seller_id, 'faturado', v_today,
          v_inv.total, 0, 0, v_inv.total, 'locacao', 0,
          format('Locação — contrato nº %s — referência %s (fatura nº %s)', v_ct.number, v_ref, v_inv.number))
  returning id into v_sale;

  select exists (select 1 from public.rental_invoice_items where invoice_id = v_inv.id) into v_has_items;
  if v_has_items then
    insert into public.sale_items (sale_id, service_id, description, qty, unit_price, position)
    select v_sale, v_svc, ii.description || ' — ' || v_ref, ii.qty, ii.unit_price,
           (row_number() over (order by ii.kind, ii.description))::int - 1
      from public.rental_invoice_items ii
     where ii.invoice_id = v_inv.id;
  else
    insert into public.sale_items (sale_id, service_id, description, qty, unit_price, position)
    values (v_sale, v_svc, 'Locação — ' || v_ref, 1, v_inv.total, 0);
  end if;

  insert into public.sale_payments (sale_id, method, status, amount, due_date, paid_at)
  values (v_sale, coalesce(nullif(p_method, ''), 'boleto')::public.payment_method,
          case when p_received then 'pago' else 'pendente' end::public.payment_status,
          v_inv.total,
          case when p_received then v_paid else coalesce(p_due, v_inv.due_date) end,
          case when p_received then
            case when v_paid = v_today then now()
                 else (v_paid::timestamp + interval '12 hours') at time zone 'America/Sao_Paulo' end
          end);

  update public.rental_invoices
     set sale_id = v_sale,
         status  = case when p_received then 'paga' else 'faturada' end::public.rental_invoice_status
   where id = v_inv.id;
  return v_sale;
end $$;

revoke execute on function public.rental_invoice_to_receivable(uuid, text, date, boolean, date) from public, anon;
grant  execute on function public.rental_invoice_to_receivable(uuid, text, date, boolean, date) to authenticated, service_role;

revoke execute on function public.generate_rental_invoice(uuid, date) from public, anon;
grant  execute on function public.generate_rental_invoice(uuid, date) to authenticated, service_role;

-- ───────── CONFERÊNCIA (o Studio mostra só este resultado) ─────────
select 'item da locação leva um serviço (76)' as item,
       pg_get_functiondef('public.rental_invoice_to_receivable(uuid,text,date,boolean,date)'::regprocedure) like '%v_svc%' as ok
union all select 'lançar fatura só com login (76)', not has_function_privilege('anon', 'public.rental_invoice_to_receivable(uuid,text,date,boolean,date)', 'execute')
union all select 'gerar fatura só com login (76)', not has_function_privilege('anon', 'public.generate_rental_invoice(uuid,date)', 'execute')
union all select 'usuário logado continua podendo (76)', has_function_privilege('authenticated', 'public.rental_invoice_to_receivable(uuid,text,date,boolean,date)', 'execute')
       and has_function_privilege('authenticated', 'public.generate_rental_invoice(uuid,date)', 'execute');
