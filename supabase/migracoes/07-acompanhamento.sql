-- ===========================================================================
-- MIGRAÇÃO 07 — Acompanhamento do projeto (/acompanhamento/)
--
-- O quadro onde a equipe e os mentores registram melhorias, ideias, próximas
-- etapas, responsáveis, comentários e feedbacks.
--
-- QUEM PODE O QUÊ
--   · Ler: qualquer pessoa, inclusive sem login. O quadro é público de
--     propósito (mentores, banca, parceiros). Não guarde aqui dado pessoal de
--     família, criança ou coletor: só trabalho da equipe.
--   · Escrever: quem entrou com o link enviado por e-mail (role `authenticated`).
--     Estas tabelas não usam `papeis`: estar logado basta. As tabelas da
--     operação continuam exigindo papel, como manda a migração 02.
--   · Autoria: o nome de quem cria, edita, comenta ou dá feedback é carimbado
--     pelo banco (gatilho), a partir do nome que a pessoa escolheu no primeiro
--     acesso. O navegador não consegue assinar em nome de outra pessoa.
--
-- Rode no SQL Editor. Idempotente. Depois, siga os passos de ACOMPANHAMENTO.md
-- (variáveis na Vercel e endereço de retorno do login no Supabase).
-- ===========================================================================

-- --------------------------------------------------------------- nome atual
create or replace function acomp_nome_atual() returns text
language sql stable security definer set search_path = public, auth as $$
  select case
    when auth.uid() is null then 'Equipe Raízes'
    else coalesce(
      (select nullif(trim(u.raw_user_meta_data->>'nome'), '') from auth.users u where u.id = auth.uid()),
      'Alguém da equipe')
  end
$$;

-- ------------------------------------------------------------------ pessoas
create table if not exists acomp_pessoas (
  id         uuid primary key default gen_random_uuid(),
  nome       text not null check (char_length(trim(nome)) between 1 and 60),
  papel      text not null default '' check (char_length(papel) <= 60),
  criado_em  timestamptz not null default now(),
  criado_por uuid default auth.uid()
);
create unique index if not exists acomp_pessoas_nome_unico on acomp_pessoas (lower(trim(nome)));

-- -------------------------------------------------------------------- itens
create table if not exists acomp_itens (
  id                  uuid primary key default gen_random_uuid(),
  titulo              text not null check (char_length(trim(titulo)) between 1 and 140),
  status              text not null default 'ideia' check (status in ('ideia','planejado','andamento','feito')),
  tipo                text not null default 'Melhoria' check (tipo in ('Melhoria','Funcionalidade','Pesquisa','Ponto de atenção')),
  area                text not null default '' check (char_length(area) <= 60),
  responsavel_id      uuid references acomp_pessoas(id) on delete set null,
  prazo               date,
  descricao           text not null default '' check (char_length(descricao) <= 3000),
  ordem               integer not null default 0,
  origem              text check (origem in ('feedback')),
  concluido_em        date,
  criado_em           timestamptz not null default now(),
  criado_por          uuid,
  criado_por_nome     text,
  atualizado_em       timestamptz not null default now(),
  atualizado_por      uuid,
  atualizado_por_nome text
);
create index if not exists acomp_itens_status on acomp_itens (status);

create or replace function acomp_carimbar_item() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is not null then
    if tg_op = 'INSERT' then
      new.criado_em := now();
      new.criado_por := auth.uid();
      new.criado_por_nome := acomp_nome_atual();
    end if;
    new.atualizado_em := now();
    new.atualizado_por := auth.uid();
    new.atualizado_por_nome := acomp_nome_atual();
  else
    new.criado_por_nome := coalesce(new.criado_por_nome, 'Equipe Raízes');
  end if;
  if tg_op = 'UPDATE' then
    new.criado_em := old.criado_em;
    new.criado_por := old.criado_por;
    new.criado_por_nome := old.criado_por_nome;
  end if;
  if new.status = 'feito' and new.concluido_em is null then
    new.concluido_em := current_date;
  elsif new.status <> 'feito' then
    new.concluido_em := null;
  end if;
  return new;
end $$;
drop trigger if exists acomp_itens_carimbo on acomp_itens;
create trigger acomp_itens_carimbo before insert or update on acomp_itens
  for each row execute function acomp_carimbar_item();

-- -------------------------------------------------------------- comentários
create table if not exists acomp_comentarios (
  id         uuid primary key default gen_random_uuid(),
  item_id    uuid not null references acomp_itens(id) on delete cascade,
  texto      text not null check (char_length(trim(texto)) between 1 and 1500),
  autor      uuid,
  autor_nome text,
  criado_em  timestamptz not null default now()
);
create index if not exists acomp_comentarios_item on acomp_comentarios (item_id, criado_em);

-- ---------------------------------------------------------------- feedbacks
create table if not exists acomp_feedbacks (
  id         uuid primary key default gen_random_uuid(),
  tipo       text not null default 'Sugestão' check (tipo in ('Sugestão','Elogio','Dúvida','Ponto de atenção')),
  texto      text not null check (char_length(trim(texto)) between 1 and 1500),
  autor      uuid,
  autor_nome text,
  criado_em  timestamptz not null default now(),
  item_id    uuid references acomp_itens(id) on delete set null
);

-- comentário e feedback: autoria carimbada na criação e imutável depois.
-- No feedback, a única coisa que muda depois de criado é o vínculo com o item.
create or replace function acomp_carimbar_autoria() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'INSERT' then
    new.autor := auth.uid();
    new.autor_nome := acomp_nome_atual();
    new.criado_em := now();
  else
    new.autor := old.autor;
    new.autor_nome := old.autor_nome;
    new.criado_em := old.criado_em;
    new.texto := old.texto;
    if tg_table_name = 'acomp_feedbacks' then new.tipo := old.tipo; end if;
  end if;
  return new;
end $$;
drop trigger if exists acomp_comentarios_carimbo on acomp_comentarios;
create trigger acomp_comentarios_carimbo before insert or update on acomp_comentarios
  for each row execute function acomp_carimbar_autoria();
drop trigger if exists acomp_feedbacks_carimbo on acomp_feedbacks;
create trigger acomp_feedbacks_carimbo before insert or update on acomp_feedbacks
  for each row execute function acomp_carimbar_autoria();

-- ----------------------------------------------------------------- acessos
alter table acomp_pessoas     enable row level security;
alter table acomp_itens       enable row level security;
alter table acomp_comentarios enable row level security;
alter table acomp_feedbacks   enable row level security;

grant select on acomp_pessoas, acomp_itens, acomp_comentarios, acomp_feedbacks to anon, authenticated;
grant insert, update, delete on acomp_pessoas, acomp_itens, acomp_comentarios, acomp_feedbacks to authenticated;

do $$
declare t text;
begin
  foreach t in array array['acomp_pessoas','acomp_itens','acomp_comentarios','acomp_feedbacks'] loop
    execute format('drop policy if exists %I on %I', t || '_ler', t);
    execute format('create policy %I on %I for select to anon, authenticated using (true)', t || '_ler', t);
  end loop;
end $$;

drop policy if exists acomp_pessoas_escrever on acomp_pessoas;
create policy acomp_pessoas_escrever on acomp_pessoas for all to authenticated using (true) with check (true);
drop policy if exists acomp_itens_escrever on acomp_itens;
create policy acomp_itens_escrever on acomp_itens for all to authenticated using (true) with check (true);

drop policy if exists acomp_comentarios_criar on acomp_comentarios;
create policy acomp_comentarios_criar on acomp_comentarios for insert to authenticated with check (true);
drop policy if exists acomp_comentarios_apagar on acomp_comentarios;
create policy acomp_comentarios_apagar on acomp_comentarios for delete to authenticated using (autor = auth.uid());

drop policy if exists acomp_feedbacks_criar on acomp_feedbacks;
create policy acomp_feedbacks_criar on acomp_feedbacks for insert to authenticated with check (true);
drop policy if exists acomp_feedbacks_vincular on acomp_feedbacks;
create policy acomp_feedbacks_vincular on acomp_feedbacks for update to authenticated using (true) with check (true);
drop policy if exists acomp_feedbacks_apagar on acomp_feedbacks;
create policy acomp_feedbacks_apagar on acomp_feedbacks for delete to authenticated using (autor = auth.uid());

-- ------------------------------------------------- atualização em tempo real
do $$
declare t text;
begin
  foreach t in array array['acomp_pessoas','acomp_itens','acomp_comentarios','acomp_feedbacks'] loop
    if exists (select 1 from pg_publication where pubname = 'supabase_realtime')
       and not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and tablename = t) then
      execute format('alter publication supabase_realtime add table %I', t);
    end if;
  end loop;
end $$;

-- ------------------------------------------------------- itens de partida
-- Só entram se o quadro estiver vazio. Datas de "feito" vêm do histórico do
-- repositório.
insert into acomp_itens (titulo, status, tipo, area, descricao, ordem, concluido_em, criado_em, atualizado_em, criado_por_nome)
select v.titulo, v.status, v.tipo, v.area, v.descricao, v.ordem, v.concluido::date,
       coalesce(v.concluido::timestamptz, now()), coalesce(v.concluido::timestamptz, now()), 'Equipe Raízes'
from (values
  ('Cofre multisig 2-de-3 com liberações reais', 'feito', 'Melhoria', 'Blockchain e cofre', 'Liberações do Fundo Infância exigem 2 de 3 assinaturas, com prova pública de cada uma.', 0, '2026-07-26'),
  ('Relatórios ancorados na Solana devnet', 'feito', 'Melhoria', 'Blockchain e cofre', 'O SHA-256 de cada relatório fica registrado num memo na blockchain.', 0, '2026-07-26'),
  ('Acesso por papel e termo de consentimento', 'feito', 'Melhoria', 'Segurança e privacidade', 'Cada perfil vê só o que precisa, e a família consente antes de qualquer registro.', 0, '2026-07-26'),
  ('Prazo de retenção e expurgo de dados', 'feito', 'Melhoria', 'Segurança e privacidade', 'Os dados têm prazo e são apagados automaticamente ao fim dele.', 0, '2026-07-26'),
  ('Vários aparelhos offline com detecção de divergência', 'feito', 'Melhoria', 'Dados e sincronização', 'O app funciona sem internet em mais de um celular e avisa quando os registros divergem.', 0, '2026-07-26'),
  ('Canal de contestação da família sem conta', 'feito', 'Melhoria', 'App da família', 'A família confere as próprias entregas e pode discordar de um registro sem precisar de login.', 0, '2026-07-27'),
  ('Meta de poupança da família', 'feito', 'Melhoria', 'App da família', 'A família define uma meta, com travas para que ninguém decida por ela.', 0, '2026-07-27'),
  ('Evidência de coleta gerada no celular do catador', 'feito', 'Melhoria', 'Validação e IA', 'Peso, foto e local registrados no aparelho, mesmo sem sinal, no formato que a auditoria pede.', 0, '2026-09-14'),
  ('Modelo de visão publicado e versionado', 'feito', 'Melhoria', 'Validação e IA', 'O app de campo reconhece o material com o modelo publicado no site.', 0, '2026-09-14'),
  ('Painel redesenhado com acessibilidade verificada', 'feito', 'Melhoria', 'Painel', 'Todas as telas refeitas, com regras de acessibilidade checadas automaticamente.', 0, '2026-09-15'),
  ('Novo site com mapa interativo do ciclo', 'feito', 'Melhoria', 'Site e conteúdo', 'Página inicial, contato e o mapa com o ciclo animado.', 0, '2026-09-24'),
  ('Site em português, inglês e espanhol', 'feito', 'Melhoria', 'Site e conteúdo', 'Todo o site traduzido nos três idiomas.', 0, '2026-11-15'),
  ('Projeto aberto para qualquer território', 'feito', 'Melhoria', 'Site e conteúdo', 'O site deixa de falar de um único lugar e passa a servir qualquer comunidade.', 0, '2026-12-02'),
  ('Financiar a primeira fase', 'andamento', 'Funcionalidade', 'Impacto e negócio', 'Capital para iniciar a coleta e a validação no território, e os primeiros compradores do Relatório de Circularidade.', 1, null),
  ('Validação antifraude para qualquer território', 'andamento', 'Melhoria', 'Validação e IA', 'A checagem de localização ainda aceita um único território. Ela precisa valer para cada comunidade que entrar.', 2, null),
  ('Calibrar a IA com coletas reais', 'andamento', 'Pesquisa', 'Validação e IA', 'Ajustar o modelo de visão e os detectores antifraude com fotos e pesagens de verdade.', 3, null),
  ('Começar o piloto', 'planejado', 'Funcionalidade', 'Impacto e negócio', 'Metas da primeira fase: 12 toneladas de resíduo, 30 famílias e 60 crianças com bônus de saúde e educação.', 1, null),
  ('Cofre na rede principal da Solana', 'planejado', 'Funcionalidade', 'Blockchain e cofre', 'O cofre multisig sai da devnet e passa a guardar dinheiro de verdade.', 2, null),
  ('Números medidos no site', 'planejado', 'Melhoria', 'Site e conteúdo', 'Os resultados reais do piloto aparecem ao lado das metas, com a prova de cada um.', 3, null),
  ('Testes de navegador automáticos', 'planejado', 'Melhoria', 'Qualidade e testes', 'A suíte que testa o app no navegador passa a rodar sozinha a cada mudança.', 4, null),
  ('Levar o modelo a novos territórios', 'ideia', 'Funcionalidade', 'Impacto e negócio', 'Replicar o ciclo em outras comunidades, com a mesma divisão automática por contrato.', 1, null),
  ('Mercado de produtos rastreados', 'ideia', 'Funcionalidade', 'Impacto e negócio', 'Peças feitas com o material coletado, cada uma com QR code que mostra de onde veio e para onde foi o dinheiro.', 2, null)
) as v(titulo, status, tipo, area, descricao, ordem, concluido)
where not exists (select 1 from acomp_itens);
