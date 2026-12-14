#!/usr/bin/env node
/* ---------------------------------------------------------------------------
   Apaga do armazenamento da base as fotos de coleta com prazo vencido.

   A foto tem prazo, a evidência não: o registro da coleta (peso, material,
   hash, assinatura) fica; o arquivo da foto sai. O prazo conta da COLETA, e a
   lista de quem venceu vem do banco (`fotos_coleta_vencidas`, migração 08), que
   segura a foto de coleta sinalizada ainda sem decisão.

   Uso (na máquina da coordenação, nunca no site):

     SUPABASE_URL=https://xxxx.supabase.co \
     SUPABASE_SERVICE_ROLE_KEY=... \
     node scripts/expurgar-fotos.mjs              só lista o que venceu
     node scripts/expurgar-fotos.mjs --apagar     apaga de verdade
     node scripts/expurgar-fotos.mjs --dias=60    prazo diferente (padrão 90)

   A chave de serviço passa por cima de todas as regras do banco. Ela fica só
   no terminal de quem roda este script: não vai para arquivo do repositório,
   para variável VITE_ (que acabaria no site) nem para mensagem.

   Por que pela API do Storage e não por DELETE em SQL: apagar a linha de
   storage.objects deixa o arquivo para trás no armazenamento.
--------------------------------------------------------------------------- */
import { pathToFileURL } from 'node:url';

export const BUCKET = 'fotos-coleta';
export const DIAS_PADRAO = 90;
const POR_VEZ = 100;

/** Recusa chave que dá para reconhecer como não sendo a de serviço. */
export function conferirChave(chave) {
  if (!chave) throw new Error('Defina SUPABASE_SERVICE_ROLE_KEY (Supabase → Project Settings → API).');
  if (chave.startsWith('sb_publishable_')) {
    throw new Error('Essa é a chave pública (publishable). O expurgo precisa da chave de serviço (secret).');
  }
  const partes = chave.split('.');
  if (partes.length === 3) {
    try {
      const { role } = JSON.parse(Buffer.from(partes[1], 'base64url').toString('utf8'));
      if (role !== 'service_role') {
        throw new Error(`Essa chave é de "${role}". O expurgo precisa da service_role.`);
      }
    } catch (e) {
      if (e instanceof SyntaxError) return; // não é JWT legível; o servidor decide
      throw e;
    }
  }
}

export async function expurgar({ url, chave, dias = DIAS_PADRAO, apagar = false, buscar = fetch, log = console.log }) {
  conferirChave(chave);
  if (!url) throw new Error('Defina SUPABASE_URL.');
  if (!Number.isInteger(dias) || dias < 1) throw new Error(`Prazo inválido: ${dias}`);
  const base = url.replace(/\/$/, '');
  const cabecalhos = { apikey: chave, Authorization: `Bearer ${chave}`, 'content-type': 'application/json' };

  const r = await buscar(`${base}/rest/v1/rpc/fotos_coleta_vencidas`, {
    method: 'POST', headers: cabecalhos, body: JSON.stringify({ dias }),
  });
  if (!r.ok) {
    const texto = await r.text();
    throw new Error(`A base recusou a lista de vencidas (${r.status}): ${texto.slice(0, 300)}\n`
      + 'Confira se a migração 08 (supabase/migracoes/08-fotos-coleta.sql) foi aplicada.');
  }
  const vencidas = await r.json();
  const nomes = vencidas.map(v => v.nome);

  log(`${nomes.length} foto(s) com mais de ${dias} dias desde a coleta.`);
  if (nomes.length === 0) return { vencidas: 0, apagadas: 0 };

  if (!apagar) {
    for (const v of vencidas.slice(0, 20)) log(`  ${v.nome}  (coletada em ${v.coletada_em})`);
    if (vencidas.length > 20) log(`  … e mais ${vencidas.length - 20}`);
    log('Nada foi apagado. Para apagar, rode de novo com --apagar.');
    return { vencidas: nomes.length, apagadas: 0 };
  }

  let apagadas = 0;
  for (let i = 0; i < nomes.length; i += POR_VEZ) {
    const lote = nomes.slice(i, i + POR_VEZ);
    const d = await buscar(`${base}/storage/v1/object/${BUCKET}`, {
      method: 'DELETE', headers: cabecalhos, body: JSON.stringify({ prefixes: lote }),
    });
    if (!d.ok) {
      const texto = await d.text();
      throw new Error(`O armazenamento recusou o lote ${i / POR_VEZ + 1} (${d.status}): ${texto.slice(0, 300)}. `
        + `${apagadas} já tinham sido apagadas; rodar de novo continua de onde parou.`);
    }
    const removidos = await d.json().catch(() => lote);
    apagadas += Array.isArray(removidos) ? removidos.length : lote.length;
  }
  log(`${apagadas} foto(s) apagadas. Os registros das coletas continuam na base.`);
  return { vencidas: nomes.length, apagadas };
}

function argumentos(lista) {
  const apagar = lista.includes('--apagar');
  const comDias = lista.find(a => a.startsWith('--dias='));
  const dias = comDias ? Number(comDias.slice('--dias='.length)) : DIAS_PADRAO;
  const desconhecidos = lista.filter(a => a !== '--apagar' && !a.startsWith('--dias='));
  if (desconhecidos.length) throw new Error(`Opção desconhecida: ${desconhecidos.join(' ')}`);
  return { apagar, dias };
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  try {
    const { apagar, dias } = argumentos(process.argv.slice(2));
    await expurgar({
      url: process.env.SUPABASE_URL, chave: process.env.SUPABASE_SERVICE_ROLE_KEY, dias, apagar,
    });
  } catch (e) {
    console.error(e instanceof Error ? e.message : e);
    process.exit(1);
  }
}
