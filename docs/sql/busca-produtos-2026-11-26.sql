-- =====================================================================
-- DELVOR — Busca de produto e serviço — 26/11/2026
-- Projeto: wggvhxtfeucntdunhocn
-- Abrir em: https://supabase.com/dashboard/project/wggvhxtfeucntdunhocn/sql/new
--
--   73  busca única (PDV, venda, OS no celular, compra): nome, código,
--       código de barras, marca, modelo, descrição, NCM, compatibilidade,
--       categoria e fornecedor; sem acento; palavras em qualquer ordem.
--
-- Só cria funções novas (não mexe em dado). Pode rodar mais de uma vez.
-- =====================================================================

-- ───────── TRAVA: só roda no banco do Delvor ─────────
do $$ begin
  if to_regclass('public.sales') is null
     or to_regclass('public.products') is null
     or to_regclass('public.finance_periods') is null then
    raise exception 'TRAVA: este SQL é do Delvor (projeto wggvhxtfeucntdunhocn). Banco errado — nada foi alterado.';
  end if;
end $$;

-- =====================================================================
-- 73 — Busca de produto e serviço que acha de verdade
--
-- Antes cada tela buscava de um jeito (PDV só nome/código/EAN; venda sem
-- descrição; celular só nome/código/marca), com acento fazendo diferença
-- e a frase tendo que bater inteira ("toner hp" não achava "Toner 26A HP").
--
-- Agora uma busca só, no banco:
--   • procura em nome, código interno (SKU), código de barras, marca,
--     modelo, descrição, NCM, compatibilidade, categoria e fornecedor;
--   • ignora acento e maiúscula ("pecas" acha "Peças");
--   • cada palavra pode estar em qualquer campo e em qualquer ordem;
--   • código de barras / SKU exato vem primeiro, depois nome que começa
--     com o que foi digitado.
-- Roda com as regras de quem consulta (só produtos da própria empresa).
-- =====================================================================

create or replace function public._norm_busca(t text)
returns text
language sql
immutable
as $$
  select lower(translate(coalesce(t, ''),
    'ÁÀÂÃÄáàâãäÉÈÊËéèêëÍÌÎÏíìîïÓÒÔÕÖóòôõöÚÙÛÜúùûüÇçÑñ',
    'AAAAAaaaaaEEEEeeeeIIIIiiiiOOOOOoooooUUUUuuuuCcNn'));
$$;

create or replace function public.search_products(
  p_q            text,
  p_limit        integer default 50,
  p_only_active  boolean default true,
  p_supplier     uuid default null
)
returns setof public.products
language sql
stable
set search_path = public
as $$
  with q as (
    select btrim(coalesce(p_q, '')) as raw,
           array_remove(regexp_split_to_array(public._norm_busca(btrim(coalesce(p_q, ''))), '\s+'), '') as words
  )
  select p.*
    from public.products p
    left join public.product_categories c on c.id = p.category_id
    left join public.suppliers s on s.id = p.supplier_id
    cross join q
   where p.company_id = public.current_company_id()
     and p.hidden_at is null
     and (not coalesce(p_only_active, true) or p.active)
     and (p_supplier is null or p.supplier_id = p_supplier or p.supplier_id is null)
     and (cardinality(q.words) = 0 or not exists (
           select 1 from unnest(q.words) w
            where position(w in public._norm_busca(concat_ws(' ',
                    p.name, p.sku, p.barcode, p.brand, p.model, p.description, p.tax_ncm,
                    array_to_string(p.compatibility, ' '), c.name, s.name))) = 0))
   order by (q.raw <> '' and (p.barcode = q.raw or lower(p.sku) = lower(q.raw))) desc,
            (q.raw <> '' and public._norm_busca(p.name) like public._norm_busca(q.raw) || '%') desc,
            p.name
   limit greatest(1, least(coalesce(p_limit, 50), 500));
$$;

create or replace function public.search_services(p_q text, p_limit integer default 50)
returns setof public.services_catalog
language sql
stable
set search_path = public
as $$
  with q as (
    select btrim(coalesce(p_q, '')) as raw,
           array_remove(regexp_split_to_array(public._norm_busca(btrim(coalesce(p_q, ''))), '\s+'), '') as words
  )
  select sv.*
    from public.services_catalog sv
    cross join q
   where sv.company_id = public.current_company_id()
     and sv.active
     and (cardinality(q.words) = 0 or not exists (
           select 1 from unnest(q.words) w
            where position(w in public._norm_busca(concat_ws(' ', sv.name, sv.code, sv.description))) = 0))
   order by (q.raw <> '' and lower(sv.code) = lower(q.raw)) desc,
            (q.raw <> '' and public._norm_busca(sv.name) like public._norm_busca(q.raw) || '%') desc,
            sv.name
   limit greatest(1, least(coalesce(p_limit, 50), 500));
$$;

grant execute on function public._norm_busca(text) to authenticated;
grant execute on function public.search_products(text, integer, boolean, uuid) to authenticated;
grant execute on function public.search_services(text, integer) to authenticated;

-- ───────── CONFERÊNCIA (o Studio mostra só este resultado) ─────────
select 'busca de produto (73)' as item, to_regprocedure('public.search_products(text,integer,boolean,uuid)') is not null as ok
union all select 'busca de serviço (73)', to_regprocedure('public.search_services(text,integer)') is not null
union all select 'sem acento: "Peças" = "pecas"', public._norm_busca('Peças') = 'pecas';
