-- ===========================================================================
-- MIGRAÇÃO 09 — Signatários do cofre com nomes de função
--
-- ── O QUE MUDA ────────────────────────────────────────────────────────────
-- Os três signatários do cofre (2-de-3) passam a ser identificados pela função
-- que exercem, e não pelo nome de uma organização:
--
--   territorio    equipe de território: mobilização e validação social
--   verificacao   verificação ambiental: validação da coleta
--   comunidade    representante comunitário (não muda)
--
-- O modelo continua 2-de-3: três signatários distintos, duas assinaturas para
-- liberar. Só os ids mudam.
--
-- ── O QUE ESTA MIGRAÇÃO FAZ ───────────────────────────────────────────────
-- Em `papeis.signatario` e `assinaturas.signatario`:
--   1. retira a regra (CHECK) que aceitava os ids anteriores
--   2. converte as linhas já gravadas para os ids novos
--   3. recoloca a regra, agora só com territorio, verificacao e comunidade
--
-- A ordem importa: com a regra antiga de pé, o UPDATE do passo 2 seria
-- recusado, e com a regra nova antes da conversão, ela não poderia ser criada
-- sobre as linhas antigas.
--
-- `assinaturas` é append-only para a aplicação (sem UPDATE nas policies). O
-- SQL Editor roda como dono das tabelas, e por isso consegue converter o id:
-- é a única reescrita que este registro sofre, e não muda quem assinou o quê.
--
-- O app traduz os ids anteriores que ainda estejam salvos num aparelho
-- (estado local e fila de envio), então um celular que não foi atualizado a
-- tempo não perde assinatura nem entope a sincronização.
--
-- Rode no SQL Editor, depois da 02. Idempotente: rodar de novo não muda nada.
-- Num projeto novo, que já nasceu com schema.sql e 02 atualizados, ela só
-- recria as mesmas regras.
-- ===========================================================================

begin;

-- 1. retira as regras atuais. São os nomes que o Postgres deu às regras
--    criadas junto da coluna (schema.sql e 02), conferidos no banco de produção.
alter table papeis      drop constraint if exists papeis_signatario_check;
alter table assinaturas drop constraint if exists assinaturas_signatario_check;

-- 2. converte o que já estava gravado. Na produção não há linha com os ids
--    anteriores; os UPDATEs ficam por segurança, para qualquer outra base.
update papeis      set signatario = 'territorio'  where signatario = 'viva';
update papeis      set signatario = 'verificacao' where signatario = 'detrash';
update assinaturas set signatario = 'territorio'  where signatario = 'viva';
update assinaturas set signatario = 'verificacao' where signatario = 'detrash';

-- organização gravada como texto livre no cadastro de papéis
update papeis set organizacao = 'Equipe de território'
 where organizacao ilike any (array['%vivá%', '%viva%']);
update papeis set organizacao = 'Verificação ambiental'
 where organizacao ilike '%detrash%';

-- 3. recoloca as regras com os ids novos
alter table papeis add constraint papeis_signatario_check
  check (signatario in ('territorio','verificacao','comunidade'));

alter table assinaturas add constraint assinaturas_signatario_check
  check (signatario in ('territorio','verificacao','comunidade'));

comment on column papeis.signatario is
  'Em nome de qual signatário do cofre (2-de-3) esta pessoa assina: '
  'territorio, verificacao ou comunidade. NULL = não assina.';

commit;

-- ---------------------------------------------------------------- conferência
-- As duas consultas devem voltar sem nenhuma linha.
select 'papeis' as tabela, signatario from papeis
 where signatario is not null and signatario not in ('territorio','verificacao','comunidade')
union all
select 'assinaturas', signatario from assinaturas
 where signatario not in ('territorio','verificacao','comunidade');
