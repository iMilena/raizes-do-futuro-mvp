/* ---------------------------------------------------------------------------
   Fotos das coletas no armazenamento da base, sem rede.

   O Storage do Supabase é imitado nos pontos que importam: recusa (por policy)
   a foto de coleta que não está na base, responde "Duplicate" para foto que já
   tem, e devolve "não encontrado" para foto que não está lá. As regras de
   verdade são conferidas contra um Postgres, ver SUPABASE.md, migração 08.

   O que quebra em silêncio aqui, e por isso tem teste:
   · a foto ORIGINAL subindo (com o GPS do EXIF) em vez da regravada
   · foto subindo antes do registro, e ficando marcada como enviada sem estar
   · queda de rede marcando foto como enviada
   · o expurgo apagando sem --apagar, ou rodando com a chave errada
--------------------------------------------------------------------------- */
import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import * as auth from '../../src/lib/auth.js';
import { BancoLocal } from '../../src/validacao/armazenamento/bd.js';
import { IdentidadeDispositivo } from '../../src/validacao/identidade/chave-dispositivo.js';
import { pseudonimoDe } from '../../src/validacao/identidade/pseudonimo.js';
import { registrarColeta } from '../../src/validacao/campo/registro-de-campo.js';
import { baixarFoto, caminhoDaFoto, enviarFoto } from '../../src/validacao/nuvem/supabase.js';
import { enviarFotosPendentes } from '../../src/validacao/sincronizacao/fotos.js';
import { ErroTransporte } from '../../src/validacao/sincronizacao/transporte.js';
import { exportarColetas } from '../../src/validacao/exportacao/exportar-coletas.js';
// @ts-expect-error script em JavaScript puro, sem tipos
import { conferirChave, expurgar } from '../../scripts/expurgar-fotos.mjs';

const CFG = { url: 'https://teste.supabase.co', anonKey: 'anon' };

/* ------------------------------------------------ armazenamento imitado --- */

function armazenamentoFalso(opcoes: { semRede?: boolean; status?: number } = {}) {
  /** ids cujo registro está na base em nome de quem envia */
  const registrosNaBase = new Set<string>();
  const objetos = new Map<string, Blob>();
  const chamadas: Array<{ metodo: string; caminho: string; tipo: string | null; upsert: string | null }> = [];

  const buscar = (async (entrada: string | URL | Request, init?: RequestInit) => {
    const url = new URL(String(entrada));
    const h = new Headers(init?.headers);
    const metodo = init?.method ?? 'GET';
    chamadas.push({ metodo, caminho: url.pathname, tipo: h.get('content-type'), upsert: h.get('x-upsert') });
    if (opcoes.semRede) throw new TypeError('Failed to fetch');
    const json = (status: number, corpo: unknown) => new Response(JSON.stringify(corpo), { status });
    if (opcoes.status) return json(opcoes.status, { statusCode: String(opcoes.status), message: 'fora do ar' });

    const subir = url.pathname.match(/^\/storage\/v1\/object\/fotos-coleta\/(.+)\.jpg$/);
    if (metodo === 'POST' && subir) {
      const id = subir[1]!;
      if (objetos.has(id)) return json(400, { statusCode: '409', error: 'Duplicate', message: 'The resource already exists' });
      if (!registrosNaBase.has(id)) {
        return json(400, { statusCode: '403', error: 'Unauthorized', message: 'new row violates row-level security policy' });
      }
      objetos.set(id, init!.body as Blob);
      return json(200, { Key: `fotos-coleta/${id}.jpg` });
    }
    const ler = url.pathname.match(/^\/storage\/v1\/object\/authenticated\/fotos-coleta\/(.+)\.jpg$/);
    if (metodo === 'GET' && ler) {
      const foto = objetos.get(ler[1]!);
      return foto ? new Response(foto, { status: 200 }) : json(400, { statusCode: '404', error: 'not_found', message: 'Object not found' });
    }
    return json(405, {});
  }) as typeof fetch;

  return { buscar, registrosNaBase, objetos, chamadas };
}

/* ------------------------------------------------------------- preparo --- */

let banco: BancoLocal;
let identidade: IdentidadeDispositivo;
let contador = 0;
let seq = 0;

beforeEach(async () => {
  banco = await BancoLocal.abrir(`fotos-${++contador}`);
  identidade = await IdentidadeDispositivo.carregar(banco);
  auth._definirSessao({
    access_token: 'token', refresh_token: 'refresh', expira_em: Date.now() + 3_600_000,
    usuario: { id: '11111111-1111-1111-1111-111111111111', email: 'ana@exemplo.org' },
    papel: { papel: 'coletor', nome: 'Ana' },
  });
});
afterEach(() => auth._definirSessao(null));

async function coletar() {
  seq++;
  const { registro } = await registrarColeta({
    foto: new Blob([`original ${seq} com GPS no EXIF`], { type: 'image/jpeg' }),
    pHash: seq.toString(16).padStart(16, '0'),
    ocupacaoQuadro: 0.4, classeSugerida: 'PET', confianca: 0.95, classeFinal: 'PET',
    versaoModelo: 'm', pesoKg: 10, pontoColetaId: 'ponto-cueira',
    coletorPseudonimo: await pseudonimoDe('BOI-001'),
    posicao: { lat: -13.632, lng: -38.917 },
  }, banco, identidade, { agora: () => new Date(Date.UTC(2026, 11, 3, 8 + seq * 2)) });
  return registro.conteudo.id;
}

/** Marca o registro como já recebido pela base, como o sincronizador faz. */
async function registroSubiu(id: string, falso: ReturnType<typeof armazenamentoFalso>) {
  const item = (await banco.itensDaFila()).find(i => i.id === id)!;
  await banco.atualizarItemFila({ ...item, situacao: 'enviado' });
  falso.registrosNaBase.add(id);
}

/** A "regravação": marca o conteúdo, para o teste saber que não subiu o original. */
const preparar = async (foto: Blob) => new Blob([`limpa(${await foto.text()})`], { type: 'image/jpeg' });

const textoDe = async (b: Blob | undefined) => (b ? await b.text() : undefined);

/* -------------------------------------------------------------- cliente --- */

describe('cliente do armazenamento', () => {
  it('o nome do arquivo é só o id da coleta, e id estranho é recusado', () => {
    expect(caminhoDaFoto('aaaaaaaa-0000-4000-8000-000000000001')).toBe('fotos-coleta/aaaaaaaa-0000-4000-8000-000000000001.jpg');
    expect(() => caminhoDaFoto('../outro-bucket/x')).toThrow();
    expect(() => caminhoDaFoto('Ana Souza')).toThrow();
  });

  it('envia JPEG sem substituir; duplicata conta como já enviada; policy é recusa', async () => {
    const falso = armazenamentoFalso();
    const id = 'aaaaaaaa-0000-4000-8000-000000000001';
    expect(await enviarFoto(CFG, id, new Blob(['x']), falso.buscar)).toMatchObject({ situacao: 'recusada' });
    falso.registrosNaBase.add(id);
    expect(await enviarFoto(CFG, id, new Blob(['x']), falso.buscar)).toEqual({ situacao: 'enviada' });
    expect(await enviarFoto(CFG, id, new Blob(['y']), falso.buscar)).toEqual({ situacao: 'ja-estava' });
    expect(await textoDe(falso.objetos.get(id))).toBe('x');
    expect(falso.chamadas.every(c => c.tipo === 'image/jpeg' && c.upsert === 'false')).toBe(true);
  });

  it('rede, servidor fora e sessão ausente são passageiros', async () => {
    const id = 'aaaaaaaa-0000-4000-8000-000000000001';
    await expect(enviarFoto(CFG, id, new Blob(['x']), armazenamentoFalso({ semRede: true }).buscar))
      .rejects.toBeInstanceOf(ErroTransporte);
    await expect(enviarFoto(CFG, id, new Blob(['x']), armazenamentoFalso({ status: 503 }).buscar))
      .rejects.toBeInstanceOf(ErroTransporte);
    auth._definirSessao(null);
    await expect(enviarFoto(CFG, id, new Blob(['x']), armazenamentoFalso().buscar))
      .rejects.toBeInstanceOf(ErroTransporte);
  });

  it('baixar devolve a foto, ou null quando ela não está na base', async () => {
    const falso = armazenamentoFalso();
    const id = 'aaaaaaaa-0000-4000-8000-000000000001';
    expect(await baixarFoto(CFG, id, falso.buscar)).toBeNull();
    falso.objetos.set(id, new Blob(['foto']));
    expect(await textoDe((await baixarFoto(CFG, id, falso.buscar)) ?? undefined)).toBe('foto');
  });
});

/* ----------------------------------------------------------- no celular --- */

describe('envio das fotos pelo celular', () => {
  it('só sobe foto de coleta cujo registro já está na base, e sobe a regravada', async () => {
    const falso = armazenamentoFalso();
    const subiu = await coletar();
    const naoSubiu = await coletar();
    await registroSubiu(subiu, falso);
    const enviar = (cfg: typeof CFG, id: string, jpeg: Blob) => enviarFoto(cfg, id, jpeg, falso.buscar);

    const r = await enviarFotosPendentes(banco, CFG, { preparar, enviar });
    expect(r).toMatchObject({ enviadas: 1, recusadas: 0, restantes: 1 });
    expect(await textoDe(falso.objetos.get(subiu))).toMatch(/^limpa\(original/);
    expect(falso.objetos.has(naoSubiu)).toBe(false);
    expect(await banco.fotosNaoEnviadas()).toEqual([naoSubiu]);
    // o arquivo do aparelho continua lá, com o prazo dele
    expect(await textoDe((await banco.lerFoto(subiu))?.arquivo)).toMatch(/^original/);

    // segunda rodada: nada a fazer com a que já foi
    const de_novo = await enviarFotosPendentes(banco, CFG, { preparar, enviar });
    expect(de_novo.enviadas).toBe(0);
    expect(falso.chamadas.filter(c => c.metodo === 'POST')).toHaveLength(1);
  });

  it('sem rede, para e não marca nada; quando volta, sobe', async () => {
    const id = await coletar();
    const fora = armazenamentoFalso({ semRede: true });
    await registroSubiu(id, fora);
    const r = await enviarFotosPendentes(banco, CFG, {
      preparar, enviar: (c, i, j) => enviarFoto(c, i, j, fora.buscar),
    });
    expect(r.enviadas).toBe(0);
    expect(r.erro).toMatch(/sem conexão/);
    expect(await banco.fotosNaoEnviadas()).toEqual([id]);

    const volta = armazenamentoFalso();
    volta.registrosNaBase.add(id);
    const r2 = await enviarFotosPendentes(banco, CFG, {
      preparar, enviar: (c, i, j) => enviarFoto(c, i, j, volta.buscar),
    });
    expect(r2.enviadas).toBe(1);
  });

  it('foto que já estava lá (resposta perdida) é marcada como enviada', async () => {
    const id = await coletar();
    const falso = armazenamentoFalso();
    await registroSubiu(id, falso);
    falso.objetos.set(id, new Blob(['de antes']));
    const r = await enviarFotosPendentes(banco, CFG, {
      preparar, enviar: (c, i, j) => enviarFoto(c, i, j, falso.buscar),
    });
    expect(r.enviadas).toBe(1);
    expect(await banco.fotosNaoEnviadas()).toEqual([]);
  });

  it('se não dá para regravar, não sobe o original', async () => {
    const id = await coletar();
    const falso = armazenamentoFalso();
    await registroSubiu(id, falso);
    const r = await enviarFotosPendentes(banco, CFG, {
      preparar: async () => { throw new Error('imagem corrompida'); },
      enviar: (c, i, j) => enviarFoto(c, i, j, falso.buscar),
    });
    expect(r).toMatchObject({ enviadas: 0, recusadas: 1 });
    expect(falso.chamadas).toHaveLength(0);
  });

  it('respeita o limite por rodada', async () => {
    const falso = armazenamentoFalso();
    for (let i = 0; i < 3; i++) await registroSubiu(await coletar(), falso);
    const r = await enviarFotosPendentes(banco, CFG, {
      preparar, enviar: (c, i, j) => enviarFoto(c, i, j, falso.buscar), limite: 2,
    });
    expect(r).toMatchObject({ enviadas: 2, restantes: 1 });
  });
});

/* -------------------------------------------------------------- painel --- */

describe('ZIP do painel com as fotos da base', () => {
  it('usa a foto da base, e diz quando ela não está lá', async () => {
    const comFoto = await coletar();
    const semFoto = await coletar();
    const falso = armazenamentoFalso();
    falso.objetos.set(comFoto, new Blob(['JPEG-DA-BASE']));

    const pronta = await exportarColetas(banco, {
      prepararFoto: async f => f,
      lerFoto: id => baixarFoto(CFG, id, falso.buscar),
      semFoto: { planilha: 'não está na base', leiaMe: 'a foto não está na base' },
      fusoHorario: 'America/Bahia',
    });
    expect(pronta.resumo).toMatchObject({ coletas: 2, fotos: 1, semFoto: 1 });
    // ZIP sem compressão: o conteúdo aparece cru nos bytes
    const bytes = new TextDecoder().decode(await pronta.arquivo.arrayBuffer());
    expect(bytes).toContain('JPEG-DA-BASE');
    expect(bytes).not.toContain('original');
    expect(bytes).toContain('não está na base');
    expect(bytes).toContain('Coletas sem foto (a foto não está na base): 1');
    expect(bytes).toContain(`_${comFoto.slice(0, 8)}.jpg`);
    expect(bytes).not.toContain(`_${semFoto.slice(0, 8)}.jpg`);
  });
});

/* ------------------------------------------------------------- expurgo --- */

function jwt(role: string) {
  const parte = (o: object) => Buffer.from(JSON.stringify(o)).toString('base64url');
  return `${parte({ alg: 'HS256' })}.${parte({ role })}.assinatura`;
}

describe('expurgo das fotos vencidas', () => {
  function servidor(vencidas: string[]) {
    const apagadas: string[] = [];
    const chamadas: string[] = [];
    const buscar = (async (entrada: string | URL | Request, init?: RequestInit) => {
      const url = new URL(String(entrada));
      chamadas.push(`${init?.method} ${url.pathname}`);
      if (url.pathname === '/rest/v1/rpc/fotos_coleta_vencidas') {
        expect(JSON.parse(String(init?.body))).toEqual({ dias: 90 });
        return new Response(JSON.stringify(vencidas.map(nome => ({ nome, coletada_em: '2026-01-01T00:00:00Z' }))));
      }
      if (url.pathname === '/storage/v1/object/fotos-coleta' && init?.method === 'DELETE') {
        const { prefixes } = JSON.parse(String(init.body)) as { prefixes: string[] };
        apagadas.push(...prefixes);
        return new Response(JSON.stringify(prefixes.map(name => ({ name }))));
      }
      return new Response('{}', { status: 404 });
    }) as typeof fetch;
    return { buscar, apagadas, chamadas };
  }
  const nomes = Array.from({ length: 150 }, (_, i) => `aaaaaaaa-0000-4000-8000-${String(i).padStart(12, '0')}.jpg`);
  const silencio = () => {};

  it('sem --apagar só lista', async () => {
    const s = servidor(nomes);
    const r = await expurgar({ url: CFG.url, chave: jwt('service_role'), buscar: s.buscar, log: silencio });
    expect(r).toEqual({ vencidas: 150, apagadas: 0 });
    expect(s.apagadas).toHaveLength(0);
  });

  it('com --apagar, apaga em lotes pela API do Storage', async () => {
    const s = servidor(nomes);
    const r = await expurgar({ url: CFG.url, chave: jwt('service_role'), apagar: true, buscar: s.buscar, log: silencio });
    expect(r).toEqual({ vencidas: 150, apagadas: 150 });
    expect(s.apagadas).toEqual(nomes);
    expect(s.chamadas.filter(c => c.startsWith('DELETE'))).toHaveLength(2);
  });

  it('recusa chave que não é a de serviço', () => {
    expect(() => conferirChave(jwt('anon'))).toThrow(/service_role/);
    expect(() => conferirChave('sb_publishable_abc')).toThrow(/pública/);
    expect(() => conferirChave('')).toThrow(/SUPABASE_SERVICE_ROLE_KEY/);
    expect(() => conferirChave(jwt('service_role'))).not.toThrow();
  });
});
