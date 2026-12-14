-- ===========================================================================
-- MIGRAÇÃO 08 — Fotos das coletas num armazenamento privado
--
-- ── ANTES DE LIGAR: O TERMO ───────────────────────────────────────────────
-- Até aqui a foto ficava no celular de quem coletou. Com esta migração ela pode
-- subir para a nuvem, e a foto é o dado pessoal de verdade da coleta: pode
-- mostrar pessoa, casa, placa, o rosto de quem passava. O termo de
-- consentimento precisa cobrir esse uso (a coordenação vê a foto e ela serve
-- para treinar a IA) ANTES de o envio ser ligado.
--
-- Por isso esta migração cria o lugar e as regras, mas não liga nada. Quem liga
-- é a variável VITE_ENVIAR_FOTOS=sim na hospedagem. Sem ela, o celular não
-- manda foto nenhuma, mesmo com o bucket pronto.
--
-- ── O QUE SOBE ────────────────────────────────────────────────────────────
-- A foto REGRAVADA no celular: 1024 px no lado maior, JPEG novo, sem EXIF.
-- Regravar tira a coordenada exata que a câmera pode gravar dentro do arquivo;
-- o resto do módulo guarda posição com precisão de 150 m de propósito.
-- O nome do arquivo é o id da coleta: <uuid>.jpg. Nada de nome de pessoa.
--
-- ── QUEM PODE O QUÊ ───────────────────────────────────────────────────────
--   coletor             envia a foto de uma coleta QUE ELE MESMO registrou na
--                       base, e só isso. Não lê foto nenhuma, nem a dele.
--   validador, gestor   veem as fotos (a tela pede link temporário)
--   ninguém             substitui ou apaga pela aplicação
--
-- Substituir é proibido de propósito: trocar a foto depois de coletada é a
-- fraude que o pHash do registro existe para pegar.
--
-- ── PRAZO ─────────────────────────────────────────────────────────────────
-- A foto tem prazo, a evidência não. `fotos_coleta_vencidas(dias)` lista as
-- fotos cujo prazo passou, contado da COLETA, exceto as de coleta sinalizada
-- que ainda espera decisão (apagar o que alguém precisa olhar transformaria a
-- revisão em carimbo). Quem apaga é scripts/expurgar-fotos.mjs, com a chave
-- de serviço, na rotina mensal de retenção (IMPLANTACAO.md).
--
-- Por que um script, e não um DELETE em SQL: apagar a linha de storage.objects
-- por SQL deixa o arquivo para trás no armazenamento do Supabase. O caminho
-- que apaga o arquivo de verdade é a API do Storage.
--
-- Rode no SQL Editor, depois da 07. Idempotente.
-- ===========================================================================

-- Bucket privado: sem URL pública. Até 2 MB por foto, e só JPEG (a foto chega
-- regravada pelo celular, com uns 150 kB).
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('fotos-coleta', 'fotos-coleta', false, 2097152, array['image/jpeg'])
on conflict (id) do update
  set public = false,
      file_size_limit = excluded.file_size_limit,
      allowed_mime_types = excluded.allowed_mime_types;

-- O coletor envia a foto de uma coleta que já está na base em nome dele. A
-- subconsulta respeita a policy de evidencias_coleta, que mostra ao coletor
-- só o que ele enviou: é isso que amarra a foto a quem coletou.
drop policy if exists fotos_coleta_enviar on storage.objects;
create policy fotos_coleta_enviar on storage.objects for insert to authenticated
  with check (
    bucket_id = 'fotos-coleta'
    and public.meu_papel() in ('coletor','validador','gestor')
    and name ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.jpg$'
    and exists (
      select 1 from public.evidencias_coleta e
      where e.id::text = left(name, 36) and e.enviado_por = auth.uid()
    )
  );

drop policy if exists fotos_coleta_ver on storage.objects;
create policy fotos_coleta_ver on storage.objects for select to authenticated
  using (bucket_id = 'fotos-coleta' and public.meu_papel() in ('validador','gestor'));

-- Sem policy de UPDATE nem de DELETE neste bucket: ninguém substitui nem apaga
-- pela aplicação. O expurgo usa a chave de serviço.

-- ------------------------------------------------------------------ prazo
create or replace function public.fotos_coleta_vencidas(dias integer default 90)
returns table (nome text, coletada_em timestamptz)
language sql stable security definer set search_path = public, storage as
$$
  select o.name,
         coalesce((e.registro->'conteudo'->>'timestampDispositivo')::timestamptz, o.created_at)
    from storage.objects o
    left join public.evidencias_coleta e on e.id::text = left(o.name, 36)
   where o.bucket_id = 'fotos-coleta'
     and coalesce((e.registro->'conteudo'->>'timestampDispositivo')::timestamptz, o.created_at)
           < now() - make_interval(days => dias)
     -- segura a foto de coleta sinalizada que ainda espera decisão humana
     and not (
           e.id is not null
       and e.revisao is null
       and jsonb_array_length(coalesce(e.registro->'sinalizacoes', '[]'::jsonb)) > 0
     )
$$;

comment on function public.fotos_coleta_vencidas(integer) is
  'Fotos com prazo vencido, contado da coleta. Usada por scripts/expurgar-fotos.mjs '
  'com a chave de serviço. Fechada para anon e authenticated.';

revoke all on function public.fotos_coleta_vencidas(integer) from public, anon, authenticated;
grant execute on function public.fotos_coleta_vencidas(integer) to service_role;
