-- =====================================================================
-- DELVOR — Conferência (SÓ LEITURA): pagamentos a prazo que nasceram
-- "pagos" sem ninguém ter dado baixa — 26/11/2026
-- Projeto: wggvhxtfeucntdunhocn
-- Abrir em: https://supabase.com/dashboard/project/wggvhxtfeucntdunhocn/sql/new
--
-- Até hoje, trocar a forma de Pix para boleto/crédito na venda deixava o
-- pagamento como "pago". Esta consulta lista os suspeitos: forma a prazo
-- (boleto, crediário, cartão de crédito, transferência, outro), marcado
-- pago no mesmo minuto em que foi lançado. NÃO altera nada.
-- Se a lista bater, me mande que eu preparo a correção (voltar para
-- pendente) com trava e conferência.
-- =====================================================================

select s.number                              as venda,
       c.name                                as cliente,
       sp.method                             as forma,
       sp.amount                             as valor,
       sp.due_date                           as vencimento,
       (sp.created_at at time zone 'America/Sao_Paulo')::date as lancado_em,
       s.status                              as situacao_venda
  from public.sale_payments sp
  join public.sales s on s.id = sp.sale_id
  left join public.customers c on c.id = s.customer_id
 where sp.status = 'pago'
   and sp.method::text in ('boleto', 'crediario', 'cartao_credito', 'credito_avista', 'credito_parcelado', 'transferencia', 'outro')
   and sp.paid_at is not null
   and abs(extract(epoch from (sp.paid_at - sp.created_at))) < 120
   and s.status not in ('cancelado', 'perdido')
 order by sp.created_at desc
 limit 500;
