-- ===========================================================================
-- MIGRAÇÃO 07 — Evidências do app de campo (Validação de Coleta) na nuvem
--
-- ── O PROBLEMA ────────────────────────────────────────────────────────────
-- O app de campo (campo.html) registra a coleta no celular: foto, sugestão da
-- IA, peso da balança, alertas antifraude, tudo assinado pela chave do
-- aparelho. Até aqui esses registros não saíam do celular, e a coordenação, no
-- notebook, não via nada.
--
-- ── O QUE SOBE, E O QUE NÃO SOBE ──────────────────────────────────────────
-- Sobe o REGISTRO DE EVIDÊNCIA (src/validacao/dominio/tipos.ts): o que a IA
-- sugeriu, a confiança, o material final, o peso, o pHash da foto, o geohash de
-- 150 m, o pseudônimo do coletor, a assinatura e os alertas.
--
-- NÃO sobe a foto. Ela é o dado pessoal de verdade (pode ter pessoa, casa,
-- placa) e fica no aparelho, com prazo. O pHash não reconstrói imagem nenhuma.
-- As fotos para treinar a IA saem pela exportação do app, por decisão humana.
--
-- ── QUEM PODE O QUÊ ───────────────────────────────────────────────────────
--   coletor             grava o que coletou, e lê só o que ele mesmo enviou
--                       (o celular precisa saber o que o servidor já tem, para
--                       não duplicar quando a rede cai no meio do envio)
--   validador, gestor   leem tudo e registram a decisão da conferência
--   ninguém             apaga, ou reescreve o que foi coletado
--
-- A decisão é a ÚNICA coisa que muda depois da gravação, e só nas três colunas
-- de revisão: o GRANT de UPDATE é por coluna. Reescrever peso ou material
-- depois de coletado é exatamente a fraude que este módulo existe para
-- impedir, então é o banco que recusa, não a tela.
--
-- ── IDEMPOTÊNCIA ──────────────────────────────────────────────────────────
-- O id nasce no aparelho (é a chave de idempotência, ver
-- src/validacao/sincronizacao/transporte.ts). Reenviar o mesmo registro não
-- grava duas vezes: o cliente usa `on_conflict=id` com ignore-duplicates.
--
-- ── O QUE O BANCO CONFERE ─────────────────────────────────────────────────
-- As colunas de resumo (material, peso, dia, ponto, hash) TÊM de bater com o
-- JSON do registro: um CHECK confere. Sem isso, dava para gravar um registro
-- dizendo 2 kg com a coluna peso_kg dizendo 200, e o relatório leria a coluna.
--
-- O que o banco NÃO confere: o keccak256 do conteúdo e a assinatura ECDSA. O
-- Postgres do Supabase não tem keccak. Quem confere é o painel de conferência,
-- na máquina de quem revisa, a cada carga: a assinatura de cada registro é
-- verificada lá e a tela mostra quando não bate.
--
-- Rode no SQL Editor, depois da 02 (usa papeis e meu_papel()). Idempotente.
-- ===========================================================================

create table if not exists evidencias_coleta (
  id             uuid primary key,
  data_lote      date not null,
  ponto_coleta   text not null,
  material       text not null check (material in ('PET','aluminio','vidro','papelao','outros')),
  -- mesmo limite do app (PESO_MAXIMO_KG e esquema-evidencia.ts): limite mais
  -- apertado aqui recusaria para sempre um registro que o celular aceitou
  peso_kg        numeric not null check (peso_kg > 0 and peso_kg <= 2000),
  hash_conteudo  text not null check (hash_conteudo ~ '^0x[0-9a-f]{64}$'),
  -- conteudo + hashConteudo + assinatura + sinalizacoes. Sem foto.
  registro       jsonb not null,
  enviado_por    uuid not null default auth.uid() references auth.users(id),
  recebido_em    timestamptz not null default now(),
  -- decisão da conferência humana: as únicas colunas que mudam depois
  revisao        jsonb,
  revisado_por   uuid references auth.users(id),
  revisado_em    timestamptz,

  constraint evidencia_bate_com_registro check (
        registro->'conteudo'->>'id' = id::text
    and registro->>'hashConteudo' = hash_conteudo
    and registro->'conteudo'->'classificacao'->>'classeFinal' = material
    and (registro->'conteudo'->>'pesoKg')::numeric = peso_kg
    and registro->'conteudo'->>'pontoColetaId' = ponto_coleta
    and registro->'conteudo'->>'versaoEsquema' = 'evidencia-coleta-v1'
  ),
  constraint revisao_valida check (
    revisao is null or (
          revisao->>'decisao' in ('aprovado','rejeitado')
      and length(coalesce(revisao->>'justificativa','')) >= 12
    )
  )
);

comment on table evidencias_coleta is
  'Registros do app de campo (Validação de Coleta). Sem foto. Sem DELETE para '
  'ninguém; UPDATE só nas colunas de revisão, por validador ou gestor.';

create index if not exists evidencias_por_dia on evidencias_coleta (data_lote);
create index if not exists evidencias_pendentes on evidencias_coleta (recebido_em)
  where revisao is null;

alter table evidencias_coleta enable row level security;

-- Privilégios por coluna: o UPDATE alcança só a revisão. A policy decide QUEM;
-- o GRANT decide O QUÊ. As duas coisas juntas, porque policy de UPDATE sozinha
-- deixaria o validador reescrever o peso.
revoke all on evidencias_coleta from anon;
revoke update, delete, truncate on evidencias_coleta from authenticated;
grant select, insert on evidencias_coleta to authenticated;
grant update (revisao, revisado_por, revisado_em) on evidencias_coleta to authenticated;

drop policy if exists evid_registrar on evidencias_coleta;
create policy evid_registrar on evidencias_coleta for insert to authenticated
  with check (
    meu_papel() in ('coletor','validador','gestor')
    and enviado_por = auth.uid()
    -- quem coleta não chega com a conferência já decidida
    and revisao is null and revisado_por is null and revisado_em is null
  );

drop policy if exists evid_ler on evidencias_coleta;
create policy evid_ler on evidencias_coleta for select to authenticated
  using (
    meu_papel() in ('validador','gestor')
    or (meu_papel() = 'coletor' and enviado_por = auth.uid())
  );

drop policy if exists evid_revisar on evidencias_coleta;
create policy evid_revisar on evidencias_coleta for update to authenticated
  using (meu_papel() in ('validador','gestor'))
  with check (
    meu_papel() in ('validador','gestor')
    and revisao is not null
    and revisado_por = auth.uid()
  );

-- sem policy de DELETE: ninguém apaga evidência.
