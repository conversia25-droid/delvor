-- =====================================================================
-- DELVOR — Tipo da OS (Impressora, Notebook...) (79) — 08/12/2026
-- Projeto: wggvhxtfeucntdunhocn
-- Abrir em: https://supabase.com/dashboard/project/wggvhxtfeucntdunhocn/sql/new
-- Não altera nenhuma OS existente. Pode rodar mais de uma vez.
-- =====================================================================

-- ───────── TRAVA: só roda no banco do Delvor, depois da 78 ─────────
do $$ begin
  if to_regclass('public.service_orders') is null
     or to_regclass('public.rental_invoices') is null
     or to_regclass('public.os_checklist_templates') is null
     or to_regclass('public.service_order_checklist') is null then
    raise exception 'TRAVA: banco errado, ou falta rodar antes o checklist-os-2026-12-07.sql. Nada foi alterado.';
  end if;
end $$;

-- =====================================================================
-- 79 — Tipo da OS (Impressora, Notebook, Monitor...)
--
-- Os modelos de checklist da 78 passam a ser os TIPOS de OS. A OS guarda
-- o tipo escolhido (service_orders.os_type_id):
-- * OS nova sem tipo: o banco escolhe pelo equipamento (categoria) ou o padrão;
-- * escolheu o tipo: entram os itens dele;
-- * trocou o tipo: saem os itens NÃO marcados do tipo anterior e entram os do
--   novo. Itens marcados e itens avulsos ficam.
-- Não altera nenhuma OS existente (as antigas ficam "sem tipo").
-- Pode rodar mais de uma vez.
-- =====================================================================

alter table public.service_orders
  add column if not exists os_type_id uuid references public.os_checklist_templates(id) on delete set null;
create index if not exists service_orders_os_type_idx on public.service_orders(os_type_id);

-- ───────── escolhe/valida o tipo antes de gravar ─────────
create or replace function public.tg_os_type_pick()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  v_cat text;
begin
  if new.os_type_id is not null then
    if not exists (select 1 from public.os_checklist_templates t
                    where t.id = new.os_type_id and t.company_id = new.company_id) then
      raise exception 'Tipo de OS inválido para esta empresa.';
    end if;
    return new;
  end if;
  if tg_op <> 'INSERT' then
    return new;  -- tirar o tipo de uma OS existente é permitido
  end if;
  if new.equipment_id is not null then
    select nullif(lower(btrim(e.category)), '') into v_cat
      from public.customer_equipments e where e.id = new.equipment_id;
  end if;
  if v_cat is not null then
    select t.id into new.os_type_id from public.os_checklist_templates t
     where t.company_id = new.company_id and t.active and lower(btrim(t.category)) = v_cat
     order by t.created_at limit 1;
  end if;
  if new.os_type_id is null then
    select t.id into new.os_type_id from public.os_checklist_templates t
     where t.company_id = new.company_id and t.active and t.is_default
     limit 1;
  end if;
  return new;
end $$;

drop trigger if exists trg_os_type_pick on public.service_orders;
create trigger trg_os_type_pick
  before insert or update of os_type_id on public.service_orders
  for each row execute function public.tg_os_type_pick();

-- ───────── OS nova: itens do tipo (substitui a regra da 78) ─────────
create or replace function public.tg_os_checklist_apply()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.os_type_id is null then
    return new;
  end if;
  insert into public.service_order_checklist(company_id, service_order_id, position, label, required)
  select new.company_id, new.id, (x.ord - 1)::int, btrim(x.it->>'label'), coalesce((x.it->>'required')::boolean, true)
    from public.os_checklist_templates t,
         jsonb_array_elements(t.items) with ordinality as x(it, ord)
   where t.id = new.os_type_id
     and length(btrim(coalesce(x.it->>'label', ''))) > 0;
  return new;
end $$;

-- ───────── trocou o tipo: troca os itens ─────────
create or replace function public.tg_os_type_swap()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  v_next int;
begin
  if old.os_type_id is not distinct from new.os_type_id then
    return new;
  end if;
  -- sai o que veio do tipo anterior e ninguém marcou
  if old.os_type_id is not null then
    delete from public.service_order_checklist c
     where c.service_order_id = new.id and not c.done
       and lower(btrim(c.label)) in (
         select lower(btrim(x->>'label')) from public.os_checklist_templates t, jsonb_array_elements(t.items) x
          where t.id = old.os_type_id)
       and lower(btrim(c.label)) not in (   -- item que o novo tipo também tem fica onde está
         select lower(btrim(coalesce(x->>'label', ''))) from public.os_checklist_templates t, jsonb_array_elements(t.items) x
          where t.id = new.os_type_id);
  end if;
  -- entra o do novo tipo (sem repetir o que já está lá)
  if new.os_type_id is not null then
    select coalesce(max(position) + 1, 0) into v_next from public.service_order_checklist where service_order_id = new.id;
    insert into public.service_order_checklist(company_id, service_order_id, position, label, required)
    select new.company_id, new.id, v_next + (x.ord - 1)::int, btrim(x.it->>'label'), coalesce((x.it->>'required')::boolean, true)
      from public.os_checklist_templates t,
           jsonb_array_elements(t.items) with ordinality as x(it, ord)
     where t.id = new.os_type_id
       and length(btrim(coalesce(x.it->>'label', ''))) > 0
       and not exists (select 1 from public.service_order_checklist c
                        where c.service_order_id = new.id and lower(btrim(c.label)) = lower(btrim(x.it->>'label')));
  end if;
  return new;
end $$;

drop trigger if exists trg_os_type_swap on public.service_orders;
create trigger trg_os_type_swap
  after update of os_type_id on public.service_orders
  for each row execute function public.tg_os_type_swap();

revoke execute on function public.tg_os_type_pick(), public.tg_os_type_swap(), public.tg_os_checklist_apply() from public, anon;

-- ───────── CONFERÊNCIA (o Studio mostra só este resultado) ─────────
select 'OS guarda o tipo (79)' as item, exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'service_orders' and column_name = 'os_type_id') as ok
union all select 'OS nova escolhe o tipo (79)', exists (select 1 from pg_trigger where tgname = 'trg_os_type_pick')
union all select 'trocar o tipo troca o checklist (79)', exists (select 1 from pg_trigger where tgname = 'trg_os_type_swap')
union all select 'checklist vem do tipo da OS (79)', pg_get_functiondef('public.tg_os_checklist_apply()'::regprocedure) like '%os_type_id%';
