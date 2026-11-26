-- =====================================================================
-- 74 — Fatura da locação entra em Contas a receber
--
-- Antes: a fatura mensal da locação ficava só dentro do contrato, sem
-- baixa e fora do financeiro (caixa, contas, fluxo, DRE).
--
-- Agora: rental_invoice_to_receivable(fatura, forma, vencimento, recebido, data do pagamento)
--   • cria uma venda "Locação" faturada para o cliente do contrato, com os
--     itens da fatura e UM pagamento: pendente (aparece em Contas a
--     receber, com baixa, conta, comprovante, cobrança) ou já pago, se
--     foi recebido na hora;
--   • liga a venda à fatura (status "faturada").
-- Quando todos os pagamentos dessa venda ficam pagos, a fatura vira
-- "paga" sozinha; se a baixa for desfeita, volta para "faturada". Se a
-- venda for apagada, a fatura volta para "pendente".
-- Locação não gera comissão (commission_rate 0).
--
-- Também fecha uma brecha: generate_rental_invoice (security definer)
-- deixava gerar fatura de contrato de outra empresa.
-- =====================================================================

-- ───────── trava: fatura só da própria empresa ─────────
create or replace function public.tg_guard_rental_invoice_company()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if auth.uid() is not null and not public.is_super_admin()
     and new.company_id is distinct from public.current_company_id() then
    raise exception 'Contrato de outra empresa.' using errcode = '42501';
  end if;
  return new;
end $$;
drop trigger if exists trg_guard_rental_invoice_company on public.rental_invoices;
create trigger trg_guard_rental_invoice_company
  before insert on public.rental_invoices
  for each row execute function public.tg_guard_rental_invoice_company();

-- ───────── fatura → Contas a receber ─────────
-- (versão anterior sem a data do pagamento sai, para não ficarem duas)
drop function if exists public.rental_invoice_to_receivable(uuid, text, date, boolean);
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
begin
  select * into v_inv from public.rental_invoices where id = p_invoice for update;
  if not found then raise exception 'Fatura não encontrada.'; end if;
  if not (public.is_super_admin()
          or (v_inv.company_id = public.current_company_id()
              and (public.is_admin_or_manager() or public.has_financial_access()))) then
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

  insert into public.sales (company_id, customer_id, seller_id, status, issue_date,
                            subtotal, discount, freight, total, source, commission_rate, notes)
  values (v_inv.company_id, v_ct.customer_id, v_ct.seller_id, 'faturado', v_today,
          v_inv.total, 0, 0, v_inv.total, 'locacao', 0,
          format('Locação — contrato nº %s — referência %s (fatura nº %s)', v_ct.number, v_ref, v_inv.number))
  returning id into v_sale;

  select exists (select 1 from public.rental_invoice_items where invoice_id = v_inv.id) into v_has_items;
  if v_has_items then
    insert into public.sale_items (sale_id, description, qty, unit_price, position)
    select v_sale, ii.description || ' — ' || v_ref, ii.qty, ii.unit_price,
           (row_number() over (order by ii.kind, ii.description))::int - 1
      from public.rental_invoice_items ii
     where ii.invoice_id = v_inv.id;
  else
    insert into public.sale_items (sale_id, description, qty, unit_price, position)
    values (v_sale, 'Locação — ' || v_ref, 1, v_inv.total, 0);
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

grant execute on function public.rental_invoice_to_receivable(uuid, text, date, boolean, date) to authenticated;

-- ───────── baixa/estorno da venda acompanha a fatura ─────────
create or replace function public.tg_rental_invoice_paid_sync()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_sale   uuid := coalesce(new.sale_id, old.sale_id);
  v_open   integer;
  v_paid   integer;
begin
  if not exists (select 1 from public.rental_invoices where sale_id = v_sale) then
    return null;
  end if;
  select count(*) filter (where status in ('pendente', 'parcial')),
         count(*) filter (where status = 'pago')
    into v_open, v_paid
    from public.sale_payments where sale_id = v_sale;
  update public.rental_invoices
     set status = case when v_open = 0 and v_paid > 0 then 'paga' else 'faturada' end::public.rental_invoice_status
   where sale_id = v_sale and status in ('faturada', 'paga');
  return null;
end $$;

drop trigger if exists trg_rental_invoice_paid_sync on public.sale_payments;
create trigger trg_rental_invoice_paid_sync
  after insert or update of status or delete on public.sale_payments
  for each row execute function public.tg_rental_invoice_paid_sync();

-- Venda da locação apagada: fatura volta a pendente (FK já zera sale_id).
create or replace function public.tg_rental_invoice_unlinked()
returns trigger
language plpgsql
as $$
begin
  if old.sale_id is not null and new.sale_id is null and new.status in ('faturada', 'paga') then
    new.status := 'pendente';
  end if;
  return new;
end $$;
drop trigger if exists trg_rental_invoice_unlinked on public.rental_invoices;
create trigger trg_rental_invoice_unlinked
  before update of sale_id on public.rental_invoices
  for each row execute function public.tg_rental_invoice_unlinked();
