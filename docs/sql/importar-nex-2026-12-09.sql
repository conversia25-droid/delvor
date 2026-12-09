-- =====================================================================
-- DELVOR — Importar backup do NEX pelo painel master (80) — 09/12/2026
-- Projeto: wggvhxtfeucntdunhocn
-- Abrir em: https://supabase.com/dashboard/project/wggvhxtfeucntdunhocn/sql/new
-- Não altera nenhum dado. Só cria as funções da tela de importação.
-- Pode rodar mais de uma vez. Não depende da 79.
-- =====================================================================

-- ───────── TRAVA: só roda no banco do Delvor ─────────
do $$ begin
  if to_regclass('public.sales') is null
     or to_regclass('public.customers') is null
     or to_regclass('public.products') is null
     or to_regclass('public.rental_invoices') is null
     or not exists (select 1 from information_schema.columns
                     where table_schema = 'public' and table_name = 'sales' and column_name = 'hidden_at') then
    raise exception 'TRAVA: banco errado (não é o do Delvor). Nada foi alterado.';
  end if;
end $$;

-- =====================================================================
-- 80 — Importar backup do NEX pelo painel master
--
-- A tela /master/empresas/:id/importar-nex lê os arquivos .nx1 no navegador
-- e manda as linhas para estas funções. Só ACRESCENTA:
-- * cliente que já existe (mesmo nome, mesmo NEX ID ou mesmo CPF/CNPJ) fica como está;
-- * produto que já existe (mesmo EAN ou mesmo nome) fica como está, preço incluso;
-- * venda que já veio do NEX (mesmo número) não entra de novo.
-- Pode rodar quantas vezes quiser com o mesmo backup: não duplica.
-- p_dry = true só conta o que entraria (nada é gravado).
-- =====================================================================

-- Venda importada não pode sair com o super admin como vendedor.
create or replace function public.tg_sale_set_seller()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.seller_id is null and coalesce(current_setting('delvor.sem_vendedor', true), '') <> 'on' then
    new.seller_id := auth.uid();
  end if;
  return new;
end $$;

-- ───────── como está a empresa (antes de importar) ─────────
create or replace function public.nex_import_status(p_company uuid)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare
  v jsonb;
begin
  if not coalesce((select public.is_super_admin()), false) then
    raise exception 'Só o painel master pode importar.';
  end if;
  with nex as (
    select substring(s.notes from '^NEX_HISTORICO codigo=(\d+)')::bigint as codigo, s.issue_date, s.hidden_at
      from public.sales s
     where s.company_id = p_company and s.source = 'NEX_HISTORICO'
  )
  select jsonb_build_object(
    'company_name',  (select c.name from public.companies c where c.id = p_company),
    'customers',     (select count(*) from public.customers c where c.company_id = p_company),
    'customers_nex', (select count(*) from public.customers c where c.company_id = p_company and c.source = 'NEX_MIGRATION'),
    'products',      (select count(*) from public.products p where p.company_id = p_company),
    'categories',    (select count(*) from public.product_categories pc where pc.company_id = p_company),
    'sales_nex',     (select count(*) from nex),
    'sales_nex_hidden', (select count(*) from nex where hidden_at is not null),
    'codigo_min',    (select min(codigo) from nex),
    'codigo_max',    (select max(codigo) from nex),
    'date_min',      (select min(issue_date) from nex),
    'date_max',      (select max(issue_date) from nex)
  ) into v;
  return v;
end $$;

-- ───────── importa um lote: clientes, produtos ou vendas ─────────
create or replace function public.nex_import(p_company uuid, p_kind text, p_rows jsonb, p_dry boolean default true)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_recebidos int := coalesce(jsonb_array_length(p_rows), 0);
  v_novos     int := 0;
  v_cats      int := 0;
  v_total     numeric := 0;
  v_amostra   jsonb := '[]'::jsonb;
  v_cf        uuid;
  v_hide      boolean;
begin
  if not coalesce((select public.is_super_admin()), false) then
    raise exception 'Só o painel master pode importar.';
  end if;
  if not exists (select 1 from public.companies where id = p_company) then
    raise exception 'Empresa não encontrada.';
  end if;
  if p_rows is null or jsonb_typeof(p_rows) <> 'array' then
    raise exception 'Lote inválido.';
  end if;
  if v_recebidos > 5000 then
    raise exception 'Lote grande demais (máx. 5000 linhas por vez).';
  end if;

  begin
    if p_kind = 'clientes' then
      with src as (
        select distinct on (lower(btrim(r.name)))
               case when btrim(r.nex_id) ~ '^\d{1,9}$' then btrim(r.nex_id) end as nex_id,
               btrim(r.name) as name,
               case when r.person_type = 'PJ' then 'PJ' else 'PF' end as person_type,
               nullif(btrim(r.document), '') as document,
               nullif(btrim(r.email), '') as email,
               nullif(btrim(r.phone), '') as phone,
               nullif(btrim(r.whatsapp), '') as whatsapp,
               nullif(btrim(r.zipcode), '') as zipcode,
               nullif(btrim(r.street), '') as street,
               nullif(btrim(r.number), '') as number,
               nullif(btrim(r.district), '') as district,
               nullif(btrim(r.city), '') as city,
               nullif(btrim(r.state), '') as state
          from jsonb_to_recordset(p_rows) as r(nex_id text, name text, person_type text, document text, email text,
               phone text, whatsapp text, zipcode text, street text, number text, district text, city text, state text)
         where length(btrim(coalesce(r.name, ''))) > 0
         order by lower(btrim(r.name)), r.nex_id
      ), novos as (
        -- CPF/CNPJ repetido no próprio backup: o segundo entra sem o documento (não some)
        select s.nex_id, s.name, s.person_type,
               case when row_number() over (partition by s.document order by s.name) > 1 then null else s.document end as document,
               s.email, s.phone, s.whatsapp, s.zipcode, s.street, s.number, s.district, s.city, s.state
          from src s
         where not exists (
           select 1 from public.customers c
            where c.company_id = p_company
              and (lower(btrim(c.name)) = lower(s.name)
                   or (s.nex_id is not null and c.source = 'NEX_MIGRATION'
                       and c.notes ~ ('NEX ID: ' || s.nex_id || '(\D|$)'))
                   or (s.document is not null and c.document = s.document)))
      ), ins as (
        insert into public.customers (company_id, person_type, name, document, email, phone, whatsapp, remote_jid,
               zipcode, street, number, district, city, state, country, notes, source, active)
        select p_company, s.person_type::public.person_type, s.name, s.document, s.email, s.phone, s.whatsapp,
               case when s.whatsapp is not null then s.whatsapp || '@s.whatsapp.net' end,
               s.zipcode, s.street, s.number, s.district, s.city, s.state, 'BR',
               'Importado do NEX' || coalesce(' • NEX ID: ' || s.nex_id, ''), 'NEX_MIGRATION', true
          from novos s
        on conflict do nothing
        returning name
      )
      select count(*), coalesce((select jsonb_agg(x.name) from (select name from ins order by name limit 40) x), '[]'::jsonb)
        into v_novos, v_amostra
        from ins;

    elsif p_kind = 'produtos' then
      with src as (
        select distinct on (lower(btrim(r.name)))
               btrim(r.name) as name,
               nullif(btrim(r.barcode), '') as barcode,
               nullif(btrim(r.sku), '') as sku,
               nullif(btrim(r.category), '') as category,
               coalesce(nullif(btrim(r.unit), ''), 'UN') as unit,
               greatest(coalesce(r.sale_price, 0), 0) as sale_price,
               case when r.type in ('equipamento','suprimento','peca','acessorio','servico_avulso') then r.type else 'suprimento' end as type
          from jsonb_to_recordset(p_rows) as r(name text, barcode text, sku text, category text, unit text, sale_price numeric, type text)
         where length(btrim(coalesce(r.name, ''))) > 0
         order by lower(btrim(r.name)), r.barcode
      ), novos as (
        select s.*,
               case when s.sku is null
                      or count(*) over (partition by s.sku) > 1
                      or exists (select 1 from public.products p where p.company_id = p_company and p.sku = s.sku)
                    then null else s.sku end as sku_ok
          from src s
         where not exists (
           select 1 from public.products p
            where p.company_id = p_company
              and ((s.barcode is not null and p.barcode = s.barcode) or lower(btrim(p.name)) = lower(s.name)))
      ), cats_novas as (
        -- só a categoria de produto novo, e só se ainda não existe
        insert into public.product_categories (company_id, name)
        select p_company, min(n.category)
          from novos n
         where n.category is not null
           and not exists (select 1 from public.product_categories pc
                            where pc.company_id = p_company and upper(btrim(pc.name)) = upper(n.category))
         group by upper(n.category)
        on conflict do nothing
        returning id, upper(btrim(name)) as k
      ), cats as (
        select id, upper(btrim(name)) as k from public.product_categories where company_id = p_company
        union all
        select id, k from cats_novas
      ), ins as (
        insert into public.products (company_id, category_id, sku, barcode, name, type, unit, active, description, sale_price)
        select p_company, (select c.id from cats c where c.k = upper(n.category) limit 1),
               n.sku_ok, n.barcode, n.name, n.type::public.product_type, n.unit, true,
               'Importado do NEX' || coalesce(' — Cat. NEX: ' || n.category, ''), round(n.sale_price, 2)
          from novos n
        on conflict do nothing
        returning name
      )
      select count(*), coalesce((select jsonb_agg(x.name) from (select name from ins order by name limit 40) x), '[]'::jsonb),
             (select count(*) from cats_novas)
        into v_novos, v_amostra, v_cats
        from ins;

    elsif p_kind = 'vendas' then
      perform set_config('delvor.sem_vendedor', 'on', true);
      -- vendas sem cliente vão para o CONSUMIDOR FINAL da empresa
      select c.id into v_cf from public.customers c
       where c.company_id = p_company and upper(btrim(c.name)) = 'CONSUMIDOR FINAL'
       order by c.created_at limit 1;
      if v_cf is null then
        insert into public.customers (company_id, person_type, name, country, notes, source, active)
        values (p_company, 'PF', 'CONSUMIDOR FINAL', 'BR', 'Cliente genérico das vendas do NEX sem nome', 'NEX_MIGRATION', true)
        returning id into v_cf;
      end if;
      -- se o histórico do NEX já foi escondido (Arquivo), o que entra agora também fica escondido
      v_hide := exists (select 1 from public.sales s where s.company_id = p_company
                          and s.source = 'NEX_HISTORICO' and s.hidden_at is not null);
      with src as (
        select distinct on (r.codigo) r.codigo, nullif(btrim(r.customer), '') as customer,
               round(greatest(coalesce(r.total, 0), 0), 2) as total, r.issue_date
          from jsonb_to_recordset(p_rows) as r(codigo bigint, customer text, total numeric, issue_date date)
         where r.codigo > 0 and r.issue_date is not null
         order by r.codigo
      ), novos as (
        select s.* from src s
         where not exists (select 1 from public.sales v
                            where v.company_id = p_company and v.source = 'NEX_HISTORICO'
                              and v.notes = 'NEX_HISTORICO codigo=' || s.codigo)
      ), ins as (
        insert into public.sales (company_id, customer_id, status, issue_date, delivery_date,
               subtotal, discount, freight, total, notes, source, hidden_at)
        select p_company,
               coalesce((select c.id from public.customers c
                          where c.company_id = p_company and lower(btrim(c.name)) = lower(n.customer)
                          order by c.created_at limit 1), v_cf),
               'entregue', n.issue_date, n.issue_date, n.total, 0, 0, n.total,
               'NEX_HISTORICO codigo=' || n.codigo, 'NEX_HISTORICO',
               case when v_hide then now() end
          from novos n
        returning total
      )
      select count(*), coalesce(sum(total), 0) into v_novos, v_total from ins;

    else
      raise exception 'Tipo de lote desconhecido: %', p_kind;
    end if;

    if p_dry then
      raise exception using errcode = 'P0001', message = 'nex_dry_run';
    end if;
  exception when sqlstate 'P0001' then
    if sqlerrm <> 'nex_dry_run' then raise; end if;
  end;

  return jsonb_build_object('kind', p_kind, 'dry', p_dry, 'recebidos', v_recebidos, 'novos', v_novos,
                            'categorias_novas', v_cats, 'total', v_total, 'amostra', v_amostra);
end $$;

revoke execute on function public.nex_import_status(uuid) from public, anon;
revoke execute on function public.nex_import(uuid, text, jsonb, boolean) from public, anon;
grant execute on function public.nex_import_status(uuid) to authenticated;
grant execute on function public.nex_import(uuid, text, jsonb, boolean) to authenticated;

-- ───────── CONFERÊNCIA (o Studio mostra só este resultado) ─────────
select 'tela de status do NEX (80)' as item, to_regprocedure('public.nex_import_status(uuid)') is not null as ok
union all select 'importar do NEX (80)', to_regprocedure('public.nex_import(uuid,text,jsonb,boolean)') is not null
union all select 'venda importada sem vendedor (80)', pg_get_functiondef('public.tg_sale_set_seller()'::regprocedure) like '%delvor.sem_vendedor%'
union all select 'só usuário logado chama (80)', not has_function_privilege('anon', 'public.nex_import(uuid,text,jsonb,boolean)', 'execute');
