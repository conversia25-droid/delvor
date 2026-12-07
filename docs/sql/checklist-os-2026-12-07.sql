-- =====================================================================
-- DELVOR — Checklist de execução da OS (78) — 07/12/2026
-- Projeto: wggvhxtfeucntdunhocn
-- Abrir em: https://supabase.com/dashboard/project/wggvhxtfeucntdunhocn/sql/new
-- Não altera nenhuma OS existente. Pode rodar mais de uma vez.
-- =====================================================================

-- ───────── TRAVA: só roda no banco do Delvor ─────────
do $$ begin
  if to_regclass('public.service_orders') is null
     or to_regclass('public.rental_invoices') is null
     or to_regclass('public.finance_periods') is null
     or not exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'companies' and column_name = 'settings')
     or to_regprocedure('public.is_admin_or_manager()') is null then
    raise exception 'TRAVA: banco errado, ou falta rodar antes a 75 (ativações). Nada foi alterado.';
  end if;
end $$;

-- =====================================================================
-- 78 — Checklist de execução da OS
--
-- * Modelos de checklist da empresa (ex.: "Manutenção de impressora"),
--   cada um com seus itens; o item pode ser obrigatório ou não.
-- * Ao abrir a OS, entra sozinho o modelo da categoria do equipamento
--   (ex.: "Impressora") ou, se não houver, o modelo padrão.
-- * O técnico marca item por item (quem marcou e quando fica gravado).
-- * A OS não passa para Concluída/Entregue/Faturada com item obrigatório
--   sem marcar. Dá para desligar em Configurações → Ativações
--   (companies.settings.os_checklist_required = false).
-- Não altera nenhuma OS existente. Pode rodar mais de uma vez.
-- =====================================================================

-- ───────── modelos ─────────
create table if not exists public.os_checklist_templates (
  id          uuid primary key default gen_random_uuid(),
  company_id  uuid not null references public.companies(id) on delete cascade,
  name        text not null,
  category    text,                                   -- categoria do equipamento que puxa este modelo
  is_default  boolean not null default false,         -- usado quando nenhuma categoria bate
  active      boolean not null default true,
  items       jsonb not null default '[]'::jsonb,     -- [{"label": "...", "required": true}]
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  check (jsonb_typeof(items) = 'array')
);
create index if not exists os_checklist_templates_company_idx on public.os_checklist_templates(company_id);
create unique index if not exists os_checklist_templates_one_default
  on public.os_checklist_templates(company_id) where is_default and active;

drop trigger if exists trg_os_checklist_templates_updated on public.os_checklist_templates;
create trigger trg_os_checklist_templates_updated
  before update on public.os_checklist_templates
  for each row execute function public.tg_set_updated_at();

-- ───────── itens de cada OS ─────────
create table if not exists public.service_order_checklist (
  id                uuid primary key default gen_random_uuid(),
  company_id        uuid not null references public.companies(id) on delete cascade,
  service_order_id  uuid not null references public.service_orders(id) on delete cascade,
  position          integer not null default 0,
  label             text not null check (length(btrim(label)) > 0),
  required          boolean not null default true,
  done              boolean not null default false,
  done_at           timestamptz,
  done_by           uuid references public.profiles(id) on delete set null,
  note              text,
  created_at        timestamptz not null default now()
);
create index if not exists service_order_checklist_os_idx on public.service_order_checklist(service_order_id);

-- empresa vem da OS; quem marcou e quando, o banco preenche
create or replace function public.tg_os_checklist_fill()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'UPDATE' then
    new.service_order_id := old.service_order_id;
  end if;
  select o.company_id into new.company_id from public.service_orders o where o.id = new.service_order_id;
  if new.done and (tg_op = 'INSERT' or not old.done) then
    new.done_at := now();
    new.done_by := auth.uid();
  elsif not new.done then
    new.done_at := null;
    new.done_by := null;
  elsif tg_op = 'UPDATE' then
    new.done_at := old.done_at;
    new.done_by := old.done_by;
  end if;
  return new;
end $$;

drop trigger if exists trg_os_checklist_fill on public.service_order_checklist;
create trigger trg_os_checklist_fill
  before insert or update on public.service_order_checklist
  for each row execute function public.tg_os_checklist_fill();

-- ───────── RLS ─────────
alter table public.os_checklist_templates  enable row level security;
alter table public.service_order_checklist enable row level security;

-- modelos: a equipe toda vê; só administrador/gerente cria e altera
drop policy if exists "os_ck_tpl_select" on public.os_checklist_templates;
create policy "os_ck_tpl_select" on public.os_checklist_templates for select
  using ((select public.is_super_admin()) or company_id = (select public.current_company_id()));

drop policy if exists "os_ck_tpl_write" on public.os_checklist_templates;
create policy "os_ck_tpl_write" on public.os_checklist_templates for all
  using (company_id = (select public.current_company_id()) and coalesce((select public.is_admin_or_manager()), false))
  with check (company_id = (select public.current_company_id()) and coalesce((select public.is_admin_or_manager()), false));

-- itens: quem enxerga a OS (a regra da própria OS vale aqui: técnico só as dele)
drop policy if exists "os_ck_rw" on public.service_order_checklist;
create policy "os_ck_rw" on public.service_order_checklist for all
  using ((select public.is_super_admin()) or exists (
    select 1 from public.service_orders o
     where o.id = service_order_checklist.service_order_id
       and o.company_id = (select public.current_company_id())
  ))
  with check (exists (
    select 1 from public.service_orders o
     where o.id = service_order_checklist.service_order_id
       and o.company_id = (select public.current_company_id())
  ));

revoke all on public.os_checklist_templates, public.service_order_checklist from public, anon;
grant select, insert, update, delete on public.os_checklist_templates, public.service_order_checklist to authenticated;
grant all on public.os_checklist_templates, public.service_order_checklist to service_role;

-- ───────── OS nova já vem com o checklist ─────────
create or replace function public.tg_os_checklist_apply()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  v_cat text;
  v_tpl public.os_checklist_templates%rowtype;
begin
  if new.equipment_id is not null then
    select nullif(lower(btrim(e.category)), '') into v_cat
      from public.customer_equipments e where e.id = new.equipment_id;
  end if;
  if v_cat is not null then
    select * into v_tpl from public.os_checklist_templates t
     where t.company_id = new.company_id and t.active and lower(btrim(t.category)) = v_cat
     order by t.created_at limit 1;
  end if;
  if v_tpl.id is null then
    select * into v_tpl from public.os_checklist_templates t
     where t.company_id = new.company_id and t.active and t.is_default
     limit 1;
  end if;
  if v_tpl.id is null then
    return new;
  end if;
  insert into public.service_order_checklist(company_id, service_order_id, position, label, required)
  select new.company_id, new.id, (x.ord - 1)::int, btrim(x.it->>'label'), coalesce((x.it->>'required')::boolean, true)
    from jsonb_array_elements(v_tpl.items) with ordinality as x(it, ord)
   where length(btrim(coalesce(x.it->>'label', ''))) > 0;
  return new;
end $$;

drop trigger if exists trg_os_checklist_apply on public.service_orders;
create trigger trg_os_checklist_apply
  after insert on public.service_orders
  for each row execute function public.tg_os_checklist_apply();

-- ───────── não conclui com item obrigatório em aberto ─────────
create or replace function public.tg_os_checklist_guard()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  v_off   boolean;
  v_count int;
  v_list  text;
begin
  if new.status not in ('concluida', 'entregue', 'faturada')
     or old.status in ('concluida', 'entregue', 'faturada') then
    return new;
  end if;
  select coalesce(c.settings->>'os_checklist_required', '') = 'false' into v_off
    from public.companies c where c.id = new.company_id;
  if coalesce(v_off, false) then
    return new;
  end if;
  select count(*), string_agg(label, ', ' order by position) filter (where rn <= 3)
    into v_count, v_list
    from (select label, position, row_number() over (order by position) rn
            from public.service_order_checklist
           where service_order_id = new.id and required and not done) p;
  if v_count > 0 then
    v_list := v_list || case when v_count > 3 then format(' e mais %s', v_count - 3) else '' end;
    raise exception 'Checklist incompleto: falta marcar %', v_list
      using errcode = 'P0001',
            hint = 'Marque os itens obrigatórios do checklist da OS antes de concluir.';
  end if;
  return new;
end $$;

drop trigger if exists trg_os_checklist_guard on public.service_orders;
create trigger trg_os_checklist_guard
  before update of status on public.service_orders
  for each row execute function public.tg_os_checklist_guard();

revoke execute on function public.tg_os_checklist_fill(), public.tg_os_checklist_apply(), public.tg_os_checklist_guard() from public, anon;

-- ───────── CONFERÊNCIA (o Studio mostra só este resultado) ─────────
select 'modelos de checklist (78)' as item, to_regclass('public.os_checklist_templates') is not null as ok
union all select 'checklist de cada OS (78)', to_regclass('public.service_order_checklist') is not null
union all select 'trava por empresa ligada (78)', (select bool_and(relrowsecurity) from pg_class where oid in ('public.os_checklist_templates'::regclass, 'public.service_order_checklist'::regclass))
union all select 'OS nova puxa o modelo (78)', exists (select 1 from pg_trigger where tgname = 'trg_os_checklist_apply')
union all select 'não conclui com item em aberto (78)', exists (select 1 from pg_trigger where tgname = 'trg_os_checklist_guard')
union all select 'sem login não lê checklist (78)', not has_table_privilege('anon', 'public.service_order_checklist', 'select');
