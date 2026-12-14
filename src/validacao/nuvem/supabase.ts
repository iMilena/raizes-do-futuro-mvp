/* ---------------------------------------------------------------------------
   A ponte entre o módulo de Validação de Coleta e a base compartilhada.

   O que passa por aqui:
     · TransporteSupabase: o celular do catador sobe a fila (enviar, jaRecebidos)
     · baixarEvidencias: o painel da coordenação puxa o que chegou
     · enviarRevisao: o painel grava a decisão da conferência
     · enviarFoto / baixarFoto: a foto da coleta, no armazenamento privado,
       só quando o envio de fotos está ligado (migração 08)

   Fala com o PostgREST direto, como src/lib/nuvem.js, e usa a MESMA sessão
   (src/lib/auth.js): o app de campo, o painel e a tela de revisão estão no mesmo
   domínio, e quem entrou num entrou em todos.

   As regras de quem pode o quê estão no banco, não aqui:
   supabase/migracoes/07-evidencias-coleta.sql e 08-fotos-coleta.sql. Este arquivo só traduz as
   respostas do banco para o que o sincronizador e as telas entendem.
--------------------------------------------------------------------------- */
import * as auth from '../../lib/auth.js';
import type { ConfigSupabase } from '../../lib/auth.js';
import { dataLoteDe } from '../ancoragem/lote-diario.js';
import type { DecisaoRevisao, RegistroEvidencia } from '../dominio/tipos.js';
import { ErroTransporte } from '../sincronizacao/transporte.js';
import type { RespostaEnvio, TransporteSincronizacao } from '../sincronizacao/transporte.js';

export type { ConfigSupabase };

export const TABELA = 'evidencias_coleta';
export const BUCKET_FOTOS = 'fotos-coleta';

/**
 * A configuração da nuvem, como o site a publica.
 *
 * `enviarFotos` fica desligado até alguém ligar de propósito (VITE_ENVIAR_FOTOS=sim
 * na hospedagem), e isso só depois que o termo de consentimento cobrir a foto
 * indo para a nuvem. Desligado, a foto continua só no celular, como sempre.
 */
export interface ConfigNuvem extends ConfigSupabase {
  enviarFotos: boolean;
}

/* ------------------------------------------------------------ configuração --- */

let configEmCache: Promise<ConfigNuvem | null> | null = null;

/**
 * Lê `supabase.json`, servido pelo site. Sem ele, não há nuvem, e o módulo
 * continua inteiro local, como sempre foi.
 *
 * Em produção o arquivo é gerado no build a partir de VITE_SUPABASE_URL e
 * VITE_SUPABASE_ANON_KEY (ver vite.config.js), porque public/supabase.json não
 * vai para o git.
 */
export function lerConfigNuvem(buscar: typeof fetch = fetch): Promise<ConfigNuvem | null> {
  configEmCache ??= (async () => {
    try {
      const r = await buscar('./supabase.json', { cache: 'no-store' });
      if (!r.ok) return null;
      const j = await r.json() as Partial<ConfigNuvem>;
      if (!j.url || !j.anonKey) return null;
      // Só `true` liga. Qualquer outra coisa (ausente, "sim", 1) deixa desligado.
      return { url: j.url.replace(/\/$/, ''), anonKey: j.anonKey, enviarFotos: j.enviarFotos === true };
    } catch {
      return null;
    }
  })();
  return configEmCache;
}

/** Só para os testes. */
export function _esquecerConfig(): void { configEmCache = null; }

/* ------------------------------------------------------------------ http --- */

interface RespostaHttp { status: number; corpo: unknown; data: string | null }

async function chamar(
  cfg: ConfigSupabase,
  caminho: string,
  init: RequestInit & { headers?: Record<string, string> } = {},
  buscar: typeof fetch = fetch,
): Promise<RespostaHttp> {
  const token = await auth.token(cfg);
  if (!token) throw new ErroTransporte('ninguém entrou neste aparelho; as coletas esperam o login', true);

  let r: Response;
  try {
    r = await buscar(`${cfg.url}/rest/v1/${caminho}`, {
      ...init,
      headers: {
        apikey: cfg.anonKey,
        Authorization: `Bearer ${token}`,
        'content-type': 'application/json',
        ...init.headers,
      },
    });
  } catch (e) {
    // fetch só rejeita quando não houve resposta: sem rede, DNS, conexão caiu.
    throw new ErroTransporte(`sem conexão com a base (${e instanceof Error ? e.message : String(e)})`, true);
  }

  const texto = await r.text();
  let corpo: unknown = null;
  try { corpo = texto ? JSON.parse(texto) : null; } catch { corpo = texto; }
  return { status: r.status, corpo, data: r.headers.get('date') };
}

function mensagemDoBanco(corpo: unknown): string {
  if (corpo && typeof corpo === 'object') {
    const c = corpo as Record<string, unknown>;
    return String(c['message'] ?? c['hint'] ?? c['details'] ?? JSON.stringify(c)).slice(0, 200);
  }
  return String(corpo ?? '').slice(0, 200);
}

/**
 * Falha que vale para o lote inteiro, e não para um registro: sessão vencida,
 * tabela que não existe, servidor fora. Reenviar depois resolve.
 */
function erroDoLote(status: number, corpo: unknown): ErroTransporte | null {
  const texto = mensagemDoBanco(corpo);
  if (status === 401) return new ErroTransporte('a sessão venceu; entre de novo', true);
  if (status === 404 || /42P01|does not exist|schema cache/i.test(texto)) {
    return new ErroTransporte(
      `a tabela ${TABELA} não existe na base: aplique supabase/migracoes/07-evidencias-coleta.sql`, true);
  }
  if (status >= 500 || status === 0) return new ErroTransporte(`a base respondeu ${status}: ${texto}`, true);
  return null;
}

/* ------------------------------------------------------ envio (celular) --- */

/** A linha que vai para a tabela. A foto não está aqui, e nunca esteve no registro. */
export function linhaDoRegistro(registro: RegistroEvidencia) {
  const { conteudo } = registro;
  return {
    id: conteudo.id,
    data_lote: dataLoteDe(conteudo.timestampDispositivo),
    ponto_coleta: conteudo.pontoColetaId,
    material: conteudo.classificacao.classeFinal,
    peso_kg: conteudo.pesoKg,
    hash_conteudo: registro.hashConteudo,
    // O que é do servidor ou da conferência não viaja do celular: o carimbo do
    // servidor é dado pelo servidor, e a decisão, por quem revisa.
    registro: { ...registro, timestampServidor: null, revisao: null },
  };
}

export class TransporteSupabase implements TransporteSincronizacao {
  constructor(
    private readonly cfg: ConfigSupabase,
    private readonly buscar: typeof fetch = (...a) => fetch(...a),
  ) {}

  async enviar(registros: RegistroEvidencia[]): Promise<RespostaEnvio> {
    if (registros.length === 0) return { aceitos: [], rejeitados: [], timestampServidor: new Date().toISOString() };

    const lote = await this.inserir(registros.map(linhaDoRegistro));
    if (lote.ok) {
      return { aceitos: registros.map(r => r.conteudo.id), rejeitados: [], timestampServidor: lote.quando };
    }

    /* O lote foi recusado por regra (400 de CHECK, 403 de policy). Um registro
       ruim não pode prender os bons atrás dele: envio um a um para saber qual. */
    const aceitos: string[] = [];
    const rejeitados: RespostaEnvio['rejeitados'] = [];
    let quando = lote.quando;
    for (const registro of registros) {
      const um = await this.inserir([linhaDoRegistro(registro)]);
      quando = um.quando;
      if (um.ok) aceitos.push(registro.conteudo.id);
      else rejeitados.push({ id: registro.conteudo.id, motivo: um.motivo });
    }
    return { aceitos, rejeitados, timestampServidor: quando };
  }

  /** Lança em falha passageira; devolve `ok: false` em recusa por regra. */
  private async inserir(linhas: ReturnType<typeof linhaDoRegistro>[]) {
    const r = await chamar(this.cfg, `${TABELA}?on_conflict=id`, {
      method: 'POST',
      // ignore-duplicates: reenviar o que o servidor já tem não é erro, é o
      // caso normal depois de uma queda de rede no meio do envio.
      headers: { Prefer: 'resolution=ignore-duplicates,return=minimal' },
      body: JSON.stringify(linhas),
    }, this.buscar);

    const quando = r.data ? new Date(r.data).toISOString() : new Date().toISOString();
    if (r.status >= 200 && r.status < 300) return { ok: true as const, quando, motivo: '' };
    const passageiro = erroDoLote(r.status, r.corpo);
    if (passageiro) throw passageiro;
    return { ok: false as const, quando, motivo: `recusado pela base: ${mensagemDoBanco(r.corpo)}` };
  }

  async jaRecebidos(ids: string[]): Promise<string[]> {
    if (ids.length === 0) return [];
    const r = await chamar(this.cfg, `${TABELA}?select=id&id=in.(${ids.map(encodeURIComponent).join(',')})`,
      { method: 'GET' }, this.buscar);
    if (r.status !== 200) {
      throw erroDoLote(r.status, r.corpo)
        ?? new ErroTransporte(`não deu para conferir o que a base já tem: ${mensagemDoBanco(r.corpo)}`, true);
    }
    return (r.corpo as Array<{ id: string }>).map(l => l.id);
  }
}

/* ------------------------------------------------- conferência (painel) --- */

interface LinhaEvidencia {
  registro: RegistroEvidencia;
  revisao: DecisaoRevisao | null;
  recebido_em: string;
}

/**
 * O que chegou à base, como registro de evidência pronto para a tela.
 *
 * A decisão e o carimbo do servidor vêm das colunas, que são a verdade: o JSON
 * `registro` é o que o celular mandou, e o celular não sabe da conferência.
 */
export async function baixarEvidencias(
  cfg: ConfigSupabase,
  opcoes: { limite?: number; buscar?: typeof fetch } = {},
): Promise<RegistroEvidencia[]> {
  const limite = opcoes.limite ?? 2000;
  const r = await chamar(cfg,
    `${TABELA}?select=registro,revisao,recebido_em&order=recebido_em.desc&limit=${limite}`,
    { method: 'GET' }, opcoes.buscar);
  if (r.status !== 200) {
    throw erroDoLote(r.status, r.corpo) ?? new Error(`a base recusou a leitura: ${mensagemDoBanco(r.corpo)}`);
  }
  return (r.corpo as LinhaEvidencia[]).map(l => ({
    ...l.registro,
    timestampServidor: l.recebido_em,
    revisao: l.revisao,
  }));
}

/** Grava a decisão. Lança se a base não aceitou, para a tela não fingir que gravou. */
export async function enviarRevisao(
  cfg: ConfigSupabase,
  id: string,
  revisao: DecisaoRevisao,
  buscar?: typeof fetch,
): Promise<void> {
  const quem = auth.atual()?.usuario.id;
  if (!quem) throw new Error('Entre com seu usuário para registrar a decisão na base.');

  const r = await chamar(cfg, `${TABELA}?id=eq.${encodeURIComponent(id)}`, {
    method: 'PATCH',
    // return=representation: UPDATE barrado por policy devolve 200 com lista
    // VAZIA, não erro. Só olhando o que voltou dá para saber se gravou.
    headers: { Prefer: 'return=representation' },
    body: JSON.stringify({ revisao, revisado_por: quem, revisado_em: new Date().toISOString() }),
  }, buscar);

  if (r.status >= 300) {
    throw erroDoLote(r.status, r.corpo) ?? new Error(`A base recusou a decisão: ${mensagemDoBanco(r.corpo)}`);
  }
  if (!Array.isArray(r.corpo) || r.corpo.length !== 1) {
    throw new Error('A base não gravou a decisão. Só quem tem papel de validador ou gestor pode decidir.');
  }
}

/* ------------------------------------------------------------------ fotos --- */

/** Caminho da foto no bucket: o id da coleta, e nada mais. */
export function caminhoDaFoto(id: string): string {
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(id)) {
    throw new Error(`id de coleta inválido para nome de foto: ${id}`);
  }
  return `${BUCKET_FOTOS}/${id}.jpg`;
}

async function chamarArmazenamento(
  cfg: ConfigSupabase,
  caminho: string,
  init: RequestInit & { headers?: Record<string, string> },
  buscar: typeof fetch = fetch,
): Promise<Response> {
  const token = await auth.token(cfg);
  if (!token) throw new ErroTransporte('ninguém entrou neste aparelho; as fotos esperam o login', true);
  try {
    return await buscar(`${cfg.url}/storage/v1/${caminho}`, {
      ...init,
      headers: { apikey: cfg.anonKey, Authorization: `Bearer ${token}`, ...init.headers },
    });
  } catch (e) {
    throw new ErroTransporte(`sem conexão com o armazenamento (${e instanceof Error ? e.message : String(e)})`, true);
  }
}

/**
 * O Storage do Supabase às vezes responde 400 com o código de verdade dentro do
 * corpo (`{"statusCode":"409","error":"Duplicate"}`), e às vezes no próprio
 * status. Lê os dois.
 */
async function situacaoDoArmazenamento(r: Response): Promise<{ codigo: number; mensagem: string }> {
  const texto = await r.text().catch(() => '');
  let corpo: Record<string, unknown> = {};
  try { corpo = texto ? JSON.parse(texto) as Record<string, unknown> : {}; } catch { /* texto puro */ }
  const doCorpo = Number(corpo['statusCode']);
  const mensagem = String(corpo['message'] ?? corpo['error'] ?? texto).slice(0, 200);
  return { codigo: Number.isFinite(doCorpo) && doCorpo > 0 ? doCorpo : r.status, mensagem };
}

export type ResultadoEnvioFoto =
  | { situacao: 'enviada' }
  /** O armazenamento já tinha a foto: um envio anterior chegou e a resposta se perdeu. */
  | { situacao: 'ja-estava' }
  /** Recusada por regra. Pode ser só cedo demais (o registro ainda não está na base). */
  | { situacao: 'recusada'; motivo: string };

/**
 * Sobe a foto de uma coleta. Lança `ErroTransporte` em falha passageira (sem
 * rede, sessão vencida, servidor fora, bucket que não existe).
 *
 * Nunca substitui: `x-upsert: false`, e o banco não tem policy de UPDATE.
 */
export async function enviarFoto(
  cfg: ConfigSupabase,
  id: string,
  jpeg: Blob,
  buscar?: typeof fetch,
): Promise<ResultadoEnvioFoto> {
  const r = await chamarArmazenamento(cfg, `object/${caminhoDaFoto(id)}`, {
    method: 'POST',
    headers: { 'content-type': 'image/jpeg', 'x-upsert': 'false', 'cache-control': '3600' },
    body: jpeg,
  }, buscar);
  if (r.ok) return { situacao: 'enviada' };

  const { codigo, mensagem } = await situacaoDoArmazenamento(r);
  if (codigo === 409 || /duplicate|already exists/i.test(mensagem)) return { situacao: 'ja-estava' };
  if (codigo === 401 || /jwt|token/i.test(mensagem)) {
    throw new ErroTransporte('a sessão venceu; entre de novo', true);
  }
  if (/bucket not found/i.test(mensagem)) {
    throw new ErroTransporte(
      `o armazenamento ${BUCKET_FOTOS} não existe na base: aplique supabase/migracoes/08-fotos-coleta.sql`, true);
  }
  if (codigo >= 500 || codigo === 0 || codigo === 429) {
    throw new ErroTransporte(`o armazenamento respondeu ${codigo}: ${mensagem}`, true);
  }
  return { situacao: 'recusada', motivo: `recusada pelo armazenamento (${codigo}): ${mensagem}` };
}

/**
 * Baixa a foto de uma coleta, para quem confere (validador e gestor). Devolve
 * `null` quando a foto não está lá: o envio de fotos pode estar desligado, o
 * celular pode não ter mandado ainda, ou o prazo de guarda passou.
 */
export async function baixarFoto(
  cfg: ConfigSupabase,
  id: string,
  buscar?: typeof fetch,
): Promise<Blob | null> {
  const r = await chamarArmazenamento(cfg, `object/authenticated/${caminhoDaFoto(id)}`, { method: 'GET' }, buscar);
  if (r.ok) return r.blob();
  const { codigo, mensagem } = await situacaoDoArmazenamento(r);
  // Sem permissão de leitura o Storage também responde "não encontrado": quem
  // não pode ver não fica sabendo se a foto existe.
  if (codigo === 404 || codigo === 400 || /not found/i.test(mensagem)) return null;
  if (codigo === 401 || codigo === 403) throw new Error('Só quem tem papel de validador ou gestor vê as fotos.');
  throw new Error(`O armazenamento respondeu ${codigo}: ${mensagem}`);
}
