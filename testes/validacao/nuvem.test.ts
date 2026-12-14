/* ---------------------------------------------------------------------------
   A ponte com a base compartilhada, sem rede.

   O banco de verdade é imitado por uma função `fetch` que se comporta como o
   PostgREST nos pontos que importam: grava uma vez por id, ignora duplicata,
   recusa com 400 o que fere CHECK, responde 401 sem sessão. As regras do banco
   em si (quem pode o quê) são conferidas contra um Postgres de verdade, ver
   SUPABASE.md, migração 07.

   O que quebra em silêncio aqui, e por isso tem teste:
   · um registro ruim prendendo os bons atrás dele na fila
   · falha passageira (rede, sessão vencida, tabela que não existe) tratada como
     recusa definitiva, o que tiraria a coleta da fila para sempre
   · decisão da conferência que a tela mostra e a base não gravou
   · a junção no painel apagando decisão tomada localmente
--------------------------------------------------------------------------- */
import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import * as auth from '../../src/lib/auth.js';
import { BancoLocal } from '../../src/validacao/armazenamento/bd.js';
import { IdentidadeDispositivo } from '../../src/validacao/identidade/chave-dispositivo.js';
import { pseudonimoDe } from '../../src/validacao/identidade/pseudonimo.js';
import { registrarColeta } from '../../src/validacao/campo/registro-de-campo.js';
import { Sincronizador } from '../../src/validacao/sincronizacao/sincronizador.js';
import { ErroTransporte } from '../../src/validacao/sincronizacao/transporte.js';
import {
  baixarEvidencias, enviarRevisao, lerConfigNuvem, linhaDoRegistro, TransporteSupabase, _esquecerConfig,
} from '../../src/validacao/nuvem/supabase.js';
import { juntarEvidenciasDaBase } from '../../src/validacao/nuvem/conferencia.js';
import { devolverAFilaOQueNuncaSubiu, MARCA_REENVIO } from '../../src/validacao/sincronizacao/reenvio.js';
import type { DecisaoRevisao, RegistroEvidencia } from '../../src/validacao/dominio/tipos.js';

const CFG = { url: 'https://teste.supabase.co', anonKey: 'anon' };
const EU = '11111111-1111-1111-1111-111111111111';

function entrarComo(papel: 'coletor' | 'validador' = 'coletor') {
  auth._definirSessao({
    access_token: 'token', refresh_token: 'refresh', expira_em: Date.now() + 3_600_000,
    usuario: { id: EU, email: 'ana@exemplo.org' },
    papel: { papel, nome: 'Ana' },
  });
}

/* ------------------------------------------------ base imitada (PostgREST) --- */

interface Linha { id: string; peso_kg: number; registro: RegistroEvidencia; revisao: DecisaoRevisao | null; recebido_em: string }

function baseFalsa(opcoes: {
  /** ids que a base recusa por CHECK */
  recusar?: Set<string>;
  /** status forçado em toda chamada (404, 401, 503) */
  status?: number;
  /** simula queda de rede */
  semRede?: boolean;
  /** a policy barra o UPDATE (devolve lista vazia) */
  semPermissaoParaRevisar?: boolean;
} = {}) {
  const linhas = new Map<string, Linha>();
  const chamadas: Array<{ metodo: string; caminho: string; prefer: string | null; auth: string | null }> = [];

  const buscar = (async (entrada: string | URL | Request, init?: RequestInit) => {
    const url = new URL(String(entrada));
    const h = new Headers(init?.headers);
    const metodo = init?.method ?? 'GET';
    chamadas.push({ metodo, caminho: url.pathname + url.search, prefer: h.get('Prefer'), auth: h.get('Authorization') });
    if (opcoes.semRede) throw new TypeError('Failed to fetch');
    const responder = (status: number, corpo: unknown) =>
      new Response(corpo === null ? null : JSON.stringify(corpo), { status, headers: { date: 'Thu, 03 Dec 2026 12:00:00 GMT' } });
    if (opcoes.status) {
      return responder(opcoes.status, { code: opcoes.status === 404 ? '42P01' : 'X', message: `erro ${opcoes.status}` });
    }

    if (metodo === 'POST') {
      const novas = JSON.parse(String(init?.body)) as Array<Omit<Linha, 'revisao' | 'recebido_em'>>;
      const ruim = novas.find(n => opcoes.recusar?.has(n.id));
      if (ruim) return responder(400, { code: '23514', message: 'new row violates check constraint "evidencia_bate_com_registro"' });
      for (const n of novas) {
        if (!linhas.has(n.id)) linhas.set(n.id, { ...n, revisao: null, recebido_em: '2026-12-03T12:00:00+00:00' });
      }
      return responder(201, null);
    }
    if (metodo === 'GET') {
      const filtro = url.searchParams.get('id');
      if (filtro?.startsWith('in.(')) {
        const ids = filtro.slice(4, -1).split(',');
        return responder(200, ids.filter(id => linhas.has(id)).map(id => ({ id })));
      }
      return responder(200, [...linhas.values()].map(l => ({ registro: l.registro, revisao: l.revisao, recebido_em: l.recebido_em })));
    }
    if (metodo === 'PATCH') {
      const id = url.searchParams.get('id')!.replace('eq.', '');
      const linha = linhas.get(id);
      if (!linha || opcoes.semPermissaoParaRevisar) return responder(200, []);
      linha.revisao = JSON.parse(String(init?.body)).revisao;
      return responder(200, [linha]);
    }
    return responder(405, null);
  }) as typeof fetch;

  return { buscar, linhas, chamadas };
}

/* ------------------------------------------------------------- preparo --- */

let banco: BancoLocal;
let identidade: IdentidadeDispositivo;
let contador = 0;
let seq = 0;

beforeEach(async () => {
  banco = await BancoLocal.abrir(`nuvem-${++contador}`);
  identidade = await IdentidadeDispositivo.carregar(banco);
  entrarComo('coletor');
});
afterEach(() => auth._definirSessao(null));

async function coletar(mudancas: { pesoKg?: number } = {}) {
  seq++;
  const { registro } = await registrarColeta({
    foto: new Blob([`foto ${seq}`], { type: 'image/jpeg' }),
    pHash: seq.toString(16).padStart(16, '0'),
    ocupacaoQuadro: 0.4, classeSugerida: 'PET', confianca: 0.95, classeFinal: 'PET',
    versaoModelo: 'm', pesoKg: mudancas.pesoKg ?? 10, pontoColetaId: 'ponto-cueira',
    coletorPseudonimo: await pseudonimoDe('BOI-001'),
    // longe uma da outra no tempo, para o antifraude não juntar as coletas
    posicao: { lat: -13.632, lng: -38.917 },
  }, banco, identidade, { agora: () => new Date(Date.UTC(2026, 11, 3, 8 + seq * 2)) });
  return registro;
}

/* ---------------------------------------------------------- transporte --- */

describe('transporte para a base', () => {
  it('a linha bate com o registro e não leva foto, decisão nem carimbo do servidor', async () => {
    const registro = await coletar({ pesoKg: 12.5 });
    const linha = linhaDoRegistro({ ...registro, timestampServidor: 'x', revisao: { decisao: 'aprovado', autor: 'a', justificativa: 'j'.repeat(12), timestamp: 't' } });
    expect(linha).toMatchObject({ id: registro.conteudo.id, material: 'PET', peso_kg: 12.5, ponto_coleta: 'ponto-cueira', hash_conteudo: registro.hashConteudo, data_lote: '2026-12-03' });
    expect(linha.registro.revisao).toBeNull();
    expect(linha.registro.timestampServidor).toBeNull();
    // Nenhum campo de arquivo nem bytes de imagem. A palavra "foto" pode
    // aparecer, e aparece, no texto dos alertas antifraude.
    expect(JSON.stringify(linha)).not.toMatch(/"(foto|arquivo|imagem)"\s*:|data:image|\/9j\//);
  });

  it('sobe a fila, com o token da pessoa e ignorando duplicata', async () => {
    const base = baseFalsa();
    await coletar(); await coletar();
    const resultado = await new Sincronizador(banco, new TransporteSupabase(CFG, base.buscar)).sincronizar();

    expect(resultado).toMatchObject({ enviados: 2, rejeitados: 0, erro: null });
    expect(base.linhas.size).toBe(2);
    const post = base.chamadas.find(c => c.metodo === 'POST')!;
    expect(post.caminho).toContain('on_conflict=id');
    expect(post.prefer).toContain('resolution=ignore-duplicates');
    expect(post.auth).toBe('Bearer token');
    expect(await banco.contarFila()).toMatchObject({ enviado: 2, pendente: 0 });
  });

  it('um registro recusado não prende os bons', async () => {
    const bom = await coletar();
    const ruim = await coletar();
    const base = baseFalsa({ recusar: new Set([ruim.conteudo.id]) });
    const resposta = await new TransporteSupabase(CFG, base.buscar).enviar([bom, ruim]);

    expect(resposta.aceitos).toEqual([bom.conteudo.id]);
    expect(resposta.rejeitados).toHaveLength(1);
    expect(resposta.rejeitados[0]!.motivo).toMatch(/recusado pela base/);
    expect(base.linhas.has(bom.conteudo.id)).toBe(true);
  });

  it.each([
    ['sem rede', { semRede: true }, /sem conexão/],
    ['tabela ainda não criada', { status: 404 }, /07-evidencias-coleta\.sql/],
    ['sessão vencida', { status: 401 }, /entre de novo/],
    ['servidor fora', { status: 503 }, /503/],
  ])('%s é falha passageira: lança, e a coleta continua na fila', async (_nome, opcoes, mensagem) => {
    const registro = await coletar();
    const transporte = new TransporteSupabase(CFG, baseFalsa(opcoes).buscar);
    const erro = await transporte.enviar([registro]).catch(e => e);
    expect(erro).toBeInstanceOf(ErroTransporte);
    expect((erro as ErroTransporte).recuperavel).toBe(true);
    expect((erro as Error).message).toMatch(mensagem);

    await new Sincronizador(banco, transporte).sincronizar();
    expect(await banco.contarFila()).toMatchObject({ pendente: 1, falhou: 0 });
  });

  it('sem ninguém conectado, nem tenta: a coleta espera o login', async () => {
    auth._definirSessao(null);
    const base = baseFalsa();
    await coletar();
    const resultado = await new Sincronizador(banco, new TransporteSupabase(CFG, base.buscar)).sincronizar();
    expect(base.chamadas).toHaveLength(0);
    expect(resultado.erro).toMatch(/login/);
    expect(await banco.contarFila()).toMatchObject({ pendente: 1 });
  });

  it('reconcilia o que ficou preso em "enviando" perguntando à base', async () => {
    const base = baseFalsa();
    const registro = await coletar();
    await new TransporteSupabase(CFG, base.buscar).enviar([registro]);   // gravou, resposta "perdida"
    const [item] = await banco.itensDaFila();
    await banco.atualizarItemFila({ ...item!, situacao: 'enviando' });

    const resultado = await new Sincronizador(banco, new TransporteSupabase(CFG, base.buscar)).sincronizar();
    expect(resultado.reconciliados).toBe(1);
    expect(base.linhas.size).toBe(1);
  });
});

/* ------------------------------------------------------------- painel --- */

describe('conferência pela base', () => {
  it('baixa com a decisão e o carimbo vindos das colunas', async () => {
    const base = baseFalsa();
    const registro = await coletar();
    await new TransporteSupabase(CFG, base.buscar).enviar([registro]);
    const decisao: DecisaoRevisao = { decisao: 'aprovado', autor: 'Coord', justificativa: 'conferido na balança', timestamp: 't' };
    base.linhas.get(registro.conteudo.id)!.revisao = decisao;

    entrarComo('validador');
    const [vindo] = await baixarEvidencias(CFG, { buscar: base.buscar });
    expect(vindo!.revisao).toEqual(decisao);
    expect(vindo!.timestampServidor).toBe('2026-12-03T12:00:00+00:00');
    expect(vindo!.hashConteudo).toBe(registro.hashConteudo);
  });

  it('grava a decisão, e lança quando a base não gravou', async () => {
    const base = baseFalsa();
    const registro = await coletar();
    await new TransporteSupabase(CFG, base.buscar).enviar([registro]);
    entrarComo('validador');
    const decisao: DecisaoRevisao = { decisao: 'rejeitado', autor: 'Coord', justificativa: 'foto repetida de ontem', timestamp: 't' };

    await enviarRevisao(CFG, registro.conteudo.id, decisao, base.buscar);
    expect(base.linhas.get(registro.conteudo.id)!.revisao).toEqual(decisao);
    const patch = base.chamadas.find(c => c.metodo === 'PATCH')!;
    expect(patch.prefer).toBe('return=representation');

    const barrada = baseFalsa({ semPermissaoParaRevisar: true });
    await expect(enviarRevisao(CFG, registro.conteudo.id, decisao, barrada.buscar)).rejects.toThrow(/validador ou gestor/);
  });

  it('junta no banco do painel sem fila, e sem apagar decisão local', async () => {
    const painel = await BancoLocal.abrir(`painel-${contador}`);
    const a = await coletar();
    const b = await coletar();
    const decisaoBase: DecisaoRevisao = { decisao: 'aprovado', autor: 'Coord', justificativa: 'conferido na balança', timestamp: 't1' };
    const decisaoLocal: DecisaoRevisao = { decisao: 'rejeitado', autor: 'Eu', justificativa: 'decidi aqui antes de entrar', timestamp: 't0' };

    expect(await juntarEvidenciasDaBase(painel, [a, b])).toEqual({ novos: 2, atualizados: 0, total: 2 });
    expect(await painel.itensDaFila()).toHaveLength(0);

    const localB = (await painel.lerRegistro(b.conteudo.id))!;
    await painel.atualizarRegistro({ ...localB, registro: { ...localB.registro, revisao: decisaoLocal } });

    const r = await juntarEvidenciasDaBase(painel, [{ ...a, revisao: decisaoBase }, { ...b, revisao: null }]);
    expect(r).toEqual({ novos: 0, atualizados: 1, total: 2 });
    expect((await painel.lerRegistro(a.conteudo.id))!.registro.revisao).toEqual(decisaoBase);
    expect((await painel.lerRegistro(b.conteudo.id))!.registro.revisao).toEqual(decisaoLocal);
  });
});

/* -------------------------------------------------------------- outros --- */

describe('configuração e reenvio', () => {
  it('lê supabase.json, e sem ele não há nuvem', async () => {
    _esquecerConfig();
    const comArquivo = (async () => new Response(JSON.stringify({ url: 'https://x.supabase.co/', anonKey: 'k' }))) as typeof fetch;
    // sem a chave, o envio de fotos fica desligado
    expect(await lerConfigNuvem(comArquivo)).toEqual({ url: 'https://x.supabase.co', anonKey: 'k', enviarFotos: false });
    _esquecerConfig();
    const fotosComTexto = (async () => new Response(JSON.stringify({ url: 'https://x', anonKey: 'k', enviarFotos: 'sim' }))) as typeof fetch;
    expect((await lerConfigNuvem(fotosComTexto))!.enviarFotos).toBe(false);
    _esquecerConfig();
    const fotosLigadas = (async () => new Response(JSON.stringify({ url: 'https://x', anonKey: 'k', enviarFotos: true }))) as typeof fetch;
    expect((await lerConfigNuvem(fotosLigadas))!.enviarFotos).toBe(true);
    _esquecerConfig();
    const semArquivo = (async () => new Response('<!doctype html>', { status: 404 })) as typeof fetch;
    expect(await lerConfigNuvem(semArquivo)).toBeNull();
    _esquecerConfig();
  });

  it('devolve à fila, uma vez só, o que a versão sem nuvem marcou como enviado', async () => {
    await coletar(); await coletar();
    const itens = await banco.itensDaFila();
    await banco.atualizarItensFila(itens.map(i => ({ ...i, situacao: 'enviado' as const })));
    const memoria = new Map<string, string>();
    const armazem = { getItem: (k: string) => memoria.get(k) ?? null, setItem: (k: string, v: string) => void memoria.set(k, v) };

    expect(await devolverAFilaOQueNuncaSubiu(banco, armazem)).toBe(2);
    expect(await banco.contarFila()).toMatchObject({ pendente: 2, enviado: 0 });
    expect(memoria.has(MARCA_REENVIO)).toBe(true);

    await banco.atualizarItensFila((await banco.itensDaFila()).map(i => ({ ...i, situacao: 'enviado' as const })));
    expect(await devolverAFilaOQueNuncaSubiu(banco, armazem)).toBe(0);
    expect(await banco.contarFila()).toMatchObject({ enviado: 2 });
  });
});
