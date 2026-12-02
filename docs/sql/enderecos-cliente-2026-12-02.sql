-- =====================================================================
-- DELVOR — Mais de um endereço por cliente (77) — 02/12/2026
-- Projeto: wggvhxtfeucntdunhocn
-- Abrir em: https://supabase.com/dashboard/project/wggvhxtfeucntdunhocn/sql/new
-- Não altera nenhum cadastro existente. Pode rodar mais de uma vez.
-- =====================================================================

-- ───────── TRAVA: só roda no banco do Delvor ─────────
do $$ begin
  if to_regclass('public.customers') is null
     or to_regclass('public.rental_invoices') is null
     or to_regclass('public.finance_periods') is null
     or to_regprocedure('public.current_company_id()') is null
     or to_regprocedure('public.tg_set_updated_at()') is null then
    raise exception 'TRAVA: banco errado. Nada foi alterado.';
  end if;
end $$;

-- =====================================================================
-- 77 — Mais de um endereço por cliente
--
-- O endereço que já existe no cadastro (customers.street etc.) continua
-- sendo o PRINCIPAL: é o que sai nos PDFs e o que a expedição puxa.
-- Esta tabela guarda os OUTROS endereços (filial, obra, casa, entrega...).
-- Não altera nenhum cadastro existente. Pode rodar mais de uma vez.
-- =====================================================================

create table if not exists public.customer_addresses (
  id             uuid primary key default gen_random_uuid(),
  company_id     uuid not null references public.companies(id) on delete cascade,
  customer_id    uuid not null references public.customers(id) on delete cascade,
  label          text not null default 'Outro endereço',   -- Filial Centro, Obra, Casa...
  zipcode        text,
  street         text,
  number         text,
  complement     text,
  district       text,
  city           text,
  state          text,
  contact_name   text,                                     -- quem recebe nesse endereço
  contact_phone  text,
  notes          text,                                     -- ponto de referência, horário
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now()
);

create index if not exists customer_addresses_customer_idx on public.customer_addresses(customer_id);
create index if not exists customer_addresses_company_idx  on public.customer_addresses(company_id);

drop trigger if exists trg_customer_addresses_updated on public.customer_addresses;
create trigger trg_customer_addresses_updated
  before update on public.customer_addresses
  for each row execute function public.tg_set_updated_at();

alter table public.customer_addresses enable row level security;

-- Mesma regra do cadastro de clientes: só a própria empresa, e o cliente
-- tem que ser dessa empresa.
drop policy if exists "caddresses_company_rw" on public.customer_addresses;
create policy "caddresses_company_rw" on public.customer_addresses for all
  using ((select public.is_super_admin()) or company_id = (select public.current_company_id()))
  with check (
    company_id = (select public.current_company_id())
    and exists (
      select 1 from public.customers c
       where c.id = customer_id and c.company_id = customer_addresses.company_id
    )
  );

revoke all on public.customer_addresses from public, anon;
grant select, insert, update, delete on public.customer_addresses to authenticated;
grant all on public.customer_addresses to service_role;

-- ───────── CONFERÊNCIA (o Studio mostra só este resultado) ─────────
select 'tabela de endereços do cliente (77)' as item, to_regclass('public.customer_addresses') is not null as ok
union all select 'trava por empresa ligada (77)', (select relrowsecurity from pg_class where oid = 'public.customer_addresses'::regclass)
union all select 'regra de acesso criada (77)', exists (select 1 from pg_policies where tablename = 'customer_addresses' and policyname = 'caddresses_company_rw')
union all select 'sem login não lê endereço (77)', not has_table_privilege('anon', 'public.customer_addresses', 'select')
union all select 'usuário logado pode gravar (77)', has_table_privilege('authenticated', 'public.customer_addresses', 'insert');
