import React, { createContext, useContext, useEffect, useReducer, useRef, useState } from 'react';
import * as nuvem from '../lib/nuvem.js';
import * as sinc from '../lib/sincronizacao.js';
import { normalizarSignatario } from '../lib/signatarios.js';

const KEY = 'raizes-mvp-v2';

/* --------------------------------------------------- constantes públicas ---- */
export const REDE = 'Solana';
export const MOEDA = 'BRZ/cRED';
export const PROVIDER_CARTEIRA = 'Decaf';
export const TAXA_SOLANA = 0.000005; // SOL — patrocinada pela operação
export const BONUS_POR_CRIANCA = 30;
export const SPLIT = { renda: 0.6, fundo: 0.25, operacao: 0.15 };

/* `iniciais` no lugar do emoji que a refatoração de UI removeu.
   O avatar do signatário é `assinou ? '✓' : <o que vem aqui>` — com emoji vazio,
   quem ainda não assinou ficava um círculo verde em branco, e o painel do cofre é
   exatamente onde alguém precisa ver DE QUEM se está esperando assinatura. Sigla
   segue a mesma decisão do menu, que trocou emoji por marca curta. */
export const SIGNATARIOS = [
  { id: 'territorio', nome: 'Equipe de território', papel: 'Mobilização e validação social', iniciais: 'ET', endereco: null },
  { id: 'verificacao', nome: 'Verificação ambiental', papel: 'Validação da coleta', iniciais: 'VA', endereco: null },
  { id: 'comunidade', nome: 'Representante Comunitário', papel: 'Controle social do território', iniciais: 'RC', endereco: null },
];
export { normalizarSignatario };
export const signatarioPor = id => SIGNATARIOS.find(s => s.id === normalizarSignatario(id));

/** Traduz os ids antigos de signatário num estado salvo antes da migração 09. */
export function normalizarSignatariosDoEstado(s) {
  for (const p of s?.propostas || []) {
    if (Array.isArray(p.assinaturas)) p.assinaturas = [...new Set(p.assinaturas.map(normalizarSignatario))];
  }
  for (const t of s?.transacoes || []) {
    if (t?.signatario) t.signatario = normalizarSignatario(t.signatario);
  }
  return s;
}

export const TIPOS_TX = {
  'GÊNESE': { rot: 'Implantação do cofre multisig', cor: '#8a5cf6' },
  'RECEITA': { rot: 'Venda com split 60/25/15 automático', cor: '#1cabe2' },
  'VALIDAÇÃO': { rot: 'Coleta validada (verificação ambiental)', cor: '#1b7a43' },
  'CIRCULARIDADE': { rot: 'Relatório de Circularidade emitido', cor: '#0b7ba8' },
  'PROPOSTA': { rot: 'Proposta de transferência criada no cofre', cor: '#8a5cf6' },
  'ASSINATURA': { rot: 'Assinatura de signatário do cofre', cor: '#b3541e' },
  'LIBERAÇÃO': { rot: 'Bônus executado pelo cofre (limiar atingido)', cor: '#1b7a43' },
  'RESERVA': { rot: 'Bônus reservado, nunca perdido', cor: '#f2c14e' },
  'CARTEIRA': { rot: 'Conta da família conectada', cor: '#1cabe2' },
  'SAQUE': { rot: 'Conversão para reais via Pix', cor: '#b3541e' },
  'ANCORAGEM': { rot: 'Relatório ancorado na Solana devnet (registro real)', cor: '#0f7a6c' },
  'CONSENTIMENTO': { rot: 'Consentimento do responsável registrado ou revogado', cor: '#6d4de8' },
  'RENDA': { rot: 'Renda incondicional da coleta, direto para a família', cor: '#0b7ba8' },
  'CONTESTACAO': { rot: 'Família contestou um registro, e foi respondida', cor: '#b3541e' },
};
export const tipoTx = t => TIPOS_TX[t] || { rot: t, cor: '#6b7a70' };

/* ------------------------------------------------------- consentimento ----- */
/**
 * Termo apresentado ao responsável. Fica no código de propósito: o hash que vai
 * para o registro tem de ser o hash DESTE texto, e um texto que mora só no banco
 * pode ser trocado depois sem ninguém notar. Aqui ele é versionado com o app.
 */
export const VERSAO_TERMO = 'termo-piloto-boipeba-v1';
export const FINALIDADES_PADRAO = [
  'registrar a coleta de resíduos da família',
  'comprovar as condições de saúde e educação das crianças',
  'transferir o bônus para a conta indicada',
  'prestar contas do piloto de forma agregada',
];
export const TEXTO_TERMO = [
  'Autorizo a equipe do Raízes do Futuro a registrar, no sistema, os dados',
  'necessários para participar do piloto: as coletas realizadas pela',
  'minha família, a comprovação das condições de saúde e educação das crianças e',
  'a conta para receber o bônus.',
  '',
  'Sei que:',
  '· meu nome NÃO é enviado para a base compartilhada — ela usa um código;',
  '· as fotos dos comprovantes ficam no aparelho, e o sistema guarda apenas um',
  '  código de verificação (hash) que prova que a foto não foi trocada;',
  '· posso pedir para sair a qualquer momento, sem perder o que já recebi;',
  '· pedir para sair faz meus dados pararem de ser compartilhados.',
].join('\n');

/* ------------------------------------------------------------------ PIN ----- */
/**
 * PIN da família: verificado de verdade, e NUNCA sai do aparelho.
 *
 * Antes a tela só checava `pin.length === 4` — qualquer quatro dígitos abriam a
 * conta de qualquer família. Na demonstração isso estava escrito na tela, então
 * não mentia; em campo significaria que o celular da família abre a conta dela
 * sem segredo nenhum.
 *
 * Desenho:
 *  · guarda SHA-256 de `sal + pin`, não o PIN. Sal por família, para dois PINs
 *    iguais não terem o mesmo hash (com 4 dígitos, sem sal, uma tabela de 10 mil
 *    entradas resolve tudo de uma vez).
 *  · o hash fica SÓ no localStorage do aparelho: `recorteFamilia()` não o envia,
 *    e há teste garantindo isso. PIN de família não é assunto da base
 *    compartilhada — se subisse, um vazamento da base viraria vazamento de
 *    acesso às contas.
 *  · 4 dígitos são fracos por natureza. O que os torna aceitáveis é o bloqueio
 *    por tentativas (abaixo) e o fato de o app não dar acesso a dinheiro sem o
 *    agente humano no fluxo de saque.
 */
export const MAX_TENTATIVAS_PIN = 5;

/* nome distinto do hex(str) de baixo, que serve a outra coisa (derivar os
   endereços simulados). Dois hex no mesmo módulo derrubavam o build. */
const bytesParaHex = bytes => [...new Uint8Array(bytes)].map(b => b.toString(16).padStart(2, '0')).join('');

/** Sal aleatório por família. Sem crypto disponível, degrada para pseudoaleatório. */
export function novoSal() {
  const c = globalThis.crypto;
  if (c?.getRandomValues) return bytesParaHex(c.getRandomValues(new Uint8Array(16)));
  return Array.from({ length: 32 }, () => Math.floor(Math.random() * 16).toString(16)).join('');
}

export async function hashPin(pin, sal) {
  const sub = globalThis.crypto?.subtle;
  if (!sub) return '';
  /* bytesParaHex, NÃO o hex(str) de baixo. Passar um ArrayBuffer para aquele
     devolve o hash de "[object ArrayBuffer]" — idêntico para qualquer PIN, e o
     build compila sem reclamar. É o tipo de erro que só um teste pega. */
  return bytesParaHex(await sub.digest('SHA-256', new TextEncoder().encode(`${sal}:${pin}`)));
}

/** A família já definiu PIN neste aparelho? */
export const temPin = f => Boolean(f?.pin?.hash);

/** Confere o PIN. Devolve false também quando não há PIN definido. */
export async function conferirPin(f, pin) {
  if (!temPin(f)) return false;
  return (await hashPin(pin, f.pin.sal)) === f.pin.hash;
}

/** SHA-256 do termo exato apresentado. Prova qual texto a pessoa aceitou. */
export async function hashTermo(texto = TEXTO_TERMO) {
  const cripto = globalThis.crypto?.subtle;
  if (!cripto) return '';
  const bytes = await cripto.digest('SHA-256', new TextEncoder().encode(texto));
  return [...new Uint8Array(bytes)].map(b => b.toString(16).padStart(2, '0')).join('');
}

/* ------------------------------------------------------------- retenção ----- */
/**
 * Prazo padrão do consentimento. Dado sem prazo é dado para sempre — a LGPD
 * (art. 15/16) exige que o tratamento termine quando a finalidade acaba.
 * 24 meses cobrem um ciclo de piloto com folga para renovar em visita de campo.
 */
export const VALIDADE_MESES = 24;
/** Carência entre o fim da autorização e o expurgo, para dar tempo de renovar. */
export const CARENCIA_DIAS = 30;

const maisMeses = (iso, meses) => {
  const d = new Date(iso);
  d.setMonth(d.getMonth() + meses);
  return d;
};

/** Quando este consentimento vence. */
export const venceEm = c => (c ? maisMeses(c.coletadoEm, c.validadeMeses ?? VALIDADE_MESES) : null);

/**
 * Situação do consentimento: 'vigente' | 'vencendo' | 'vencido' | 'revogado'.
 * Espelha a view `retencao_status` da migração 03 — se divergirem, a tela mente
 * sobre o que o banco vai fazer.
 */
export function situacaoConsentimento(c, agora = Date.now()) {
  if (!c) return 'ausente';
  if (c.revogadoEm) return 'revogado';
  const v = venceEm(c).getTime();
  if (v <= agora) return 'vencido';
  if (v <= agora + 60 * 24 * 3600 * 1000) return 'vencendo';
  return 'vigente';
}

/**
 * Consentimento que de fato autoriza tratar o dado: não revogado E no prazo.
 *
 * Antes bastava não estar revogado. Sem a checagem de prazo, a validade seria
 * decoração: venceria e o dado seguiria sendo compartilhado.
 */
export const consentimentoAtivo = f =>
  (f?.consentimentos || []).find(c => ['vigente', 'vencendo'].includes(situacaoConsentimento(c))) || null;

/**
 * Renda que de fato caiu em conta de família — não os 60% destinados.
 *
 * O painel dizia "direto para as famílias" mostrando `caixas.renda`, que é o
 * valor DESTINADO. Se um coletor não está vinculado a família cadastrada, o
 * dinheiro não chega a conta nenhuma, e o número virava afirmação generosa
 * demais. Este é o número honesto; a diferença aparece do lado, nomeada.
 */
export const rendaCreditada = state =>
  (state.familias || []).reduce((a, f) =>
    a + (f.extrato || []).filter(e => e.tipo === 'renda').reduce((b, e) => b + e.valor, 0), 0);

/**
 * Progresso da meta, em fato: quanto já tem, quanto falta, quantos por cento.
 * Devolve null sem meta — a tela não deve inventar meta para quem não pediu.
 */
export function progressoMeta(f) {
  const m = f?.meta;
  if (!m || !(m.valor > 0)) return null;
  const tem = Math.max(0, Number(f.saldo) || 0);
  const pct = Math.min(100, (tem / m.valor) * 100);
  return {
    nome: m.nome,
    alvo: m.valor,
    tem,
    falta: Math.max(0, Number((m.valor - tem).toFixed(2))),
    pct,
    alcancada: tem >= m.valor,
  };
}

/** O último registro, mesmo vencido/revogado — é o que a tela precisa explicar. */
export const consentimentoMaisRecente = f => {
  const l = f?.consentimentos || [];
  return l.length ? l[l.length - 1] : null;
};

/** Saldo do cofre menos o comprometido em propostas ainda aguardando assinatura. */
export const disponivelCofre = s =>
  s.caixas.fundo - s.propostas.filter(p => p.status === 'aguardando').reduce((a, p) => a + p.valor, 0);

/* ------------------------------------------------ hash / base58 simulados ---- */
function hex(str) {
  let h1 = 0xdeadbeef, h2 = 0x41c6ce57;
  for (let i = 0; i < str.length; i++) {
    const ch = str.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (h2 >>> 0).toString(16).padStart(8, '0') + (h1 >>> 0).toString(16).padStart(8, '0');
}

const B58 = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';

/** Endereço estilo Solana (base58 simulado, 44 caracteres por padrão). */
export function solAddr(seed, len = 44) {
  let out = '', h = hex(seed);
  while (out.length < len) {
    for (let i = 0; i < h.length && out.length < len; i += 2) {
      out += B58[parseInt(h.slice(i, i + 2), 16) % 58];
    }
    h = hex(h + seed + out.length);
  }
  return out;
}

/** Signature estilo Solana (~88 caracteres). */
export const solSig = seed => solAddr('sig:' + seed, 88);

/** Trunca endereço/signature: abc123…xyz789 */
export const trunc = (s, a = 6, b = 6) => (!s ? '' : s.length <= a + b + 1 ? s : s.slice(0, a) + '…' + s.slice(-b));

export const fmt = v => 'R$ ' + Number(v).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

SIGNATARIOS.forEach(s => { s.endereco = solAddr('signatario-' + s.id); });

/* ------------------------------------------------------------- transações ---- */
function pushTx(state, tipo, desc, valor, extra = {}) {
  const prev = state.transacoes.length
    ? state.transacoes[state.transacoes.length - 1].signature
    : solSig('genesis-raizes-do-futuro');
  const seq = state.transacoes.length;
  state.slot += 1 + (seq % 3); // slots avançam de forma irregular, como na rede real
  state.transacoes.push({
    seq,
    slot: state.slot,
    tipo,
    desc,
    valor,
    signature: solSig(seq + tipo + desc + valor + prev),
    prevSignature: prev,
    ts: Date.now(),
    taxa: TAXA_SOLANA,
    ...extra,
  });
  return state.transacoes[state.transacoes.length - 1];
}

function aplicarSplit(state, venda) {
  state.caixas.renda += venda.valor * SPLIT.renda;
  state.caixas.fundo += venda.valor * SPLIT.fundo;
  state.caixas.operacao += venda.valor * SPLIT.operacao;
  // vendaId liga esta transação à peça vendida: é o que a página de rastreio usa
  // para mostrar ao turista em qual registro a compra dele entrou
  pushTx(state, 'RECEITA', `${venda.descricao}, ${venda.comprador} (${fmt(venda.valor)}), split 60/25/15`, venda.valor, { vendaId: venda.id });
  creditarRenda(state, venda);
}

/**
 * Credita os 60% de renda a QUEM COLETOU o material desta venda.
 *
 * ── POR QUE ISTO PRECISAVA EXISTIR ────────────────────────────────────────
 * O extrato da família recebia só bônus e retirada. Os 60% iam para
 * `caixas.renda`, uma caixa do PROJETO, e nunca apareciam na tela dela.
 *
 * O efeito era o oposto do que o projeto defende. O princípio nº 1 é "a renda do
 * trabalho é incondicional", e a família via na tela apenas a parte
 * CONDICIONAL — o bônus que depende de saúde e escola em dia. A parte que é dela
 * sem condição nenhuma era invisível. A tela contradizia o discurso.
 *
 * Divisão: proporcional aos QUILOS que cada família coletou no lote da venda.
 * Coleta sem família vinculada (coletor que não é de família participante) não
 * gera crédito — o valor fica no total do projeto, como antes, e isso aparece na
 * conferência do Mercado.
 */
function creditarRenda(state, venda) {
  const totalRenda = venda.valor * SPLIT.renda;
  const daOrigem = (venda.origem || [])
    .map(id => state.coletas.find(c => c.id === id))
    .filter(c => c && c.familiaId);

  /* Venda sem `origem` — o caso do Relatório de Circularidade vendido a empresa —
     não sai do material de UMA peça: ela vende o dado construído a partir de
     todos os quilos validados. Então a renda dela se divide entre quem coletou
     esses quilos. Sem este ramo, "direto para as famílias" no painel contaria um
     dinheiro que nenhuma família recebeu — foi o que aconteceu: o painel dizia
     R$ 1.548 e só R$ 48 tinham chegado a uma conta. */
  const coletas = daOrigem.length
    ? daOrigem
    : state.coletas.filter(c => c.familiaId && c.status === 'validada');

  const kgTotal = coletas.reduce((a, c) => a + Number(c.kg), 0);
  if (!coletas.length || kgTotal <= 0) return;

  /* rateio por quilo, com o resto do arredondamento indo para a última família —
     senão a soma dos créditos não fecha com o valor da renda e aparece centavo
     sumido no extrato, que é exatamente o tipo de coisa que destrói confiança */
  let distribuido = 0;
  coletas.forEach((c, i) => {
    const f = state.familias.find(x => x.id === c.familiaId);
    if (!f) return;
    const ultima = i === coletas.length - 1;
    const parte = ultima
      ? Number((totalRenda - distribuido).toFixed(2))
      : Number((totalRenda * (Number(c.kg) / kgTotal)).toFixed(2));
    distribuido = Number((distribuido + parte).toFixed(2));
    if (parte <= 0) return;

    f.saldo = Number((f.saldo + parte).toFixed(2));
    f.extrato.push({
      ts: Date.now(),
      tipo: 'renda',
      desc: daOrigem.length
        ? `Renda da sua coleta, ${c.kg} kg de ${String(c.material).toLowerCase()}`
        : `Renda da sua coleta, sua parte em "${venda.descricao}"`,
      valor: parte,
    });
    pushTx(state, 'RENDA',
      `Renda incondicional de ${fmt(parte)} para ${f.resp}, ${c.kg} kg na venda "${venda.descricao}"`,
      parte, { familiaId: f.id, vendaId: venda.id, coletaId: c.id });
  });
}

/**
 * Id novo, único entre aparelhos.
 *
 * Não pode ser contador local (`nextId++`): dois aparelhos offline alocam o
 * MESMO id para coisas diferentes, e o upsert por chave primária faz um apagar
 * o registro do outro na base compartilhada. Aconteceu no teste de dois
 * aparelhos — uma coleta sobrescreveu outra em silêncio.
 *
 * Milissegundo + sufixo aleatório cabe em bigint e torna a colisão irrelevante
 * na escala do piloto ENTRE aparelhos. DENTRO do mesmo aparelho, não bastava:
 * abrir o mês cria um compromisso por família no mesmo milissegundo, e com
 * dezenas deles o sufixo aleatório repetia (paradoxo do aniversário). Dois
 * compromissos com o mesmo id, e remover um apagava o outro. Por isso cada id
 * novo é, no mínimo, o anterior + 1.
 */
let ultimoId = 0;
function novoId() {
  ultimoId = Math.max(Date.now() * 1000 + Math.floor(Math.random() * 1000), ultimoId + 1);
  return ultimoId;
}
/* ---------------------------- rastreio do produto (QR na etiqueta) ---------- */
/* alfabeto sem O/0/I/1: ninguém erra ao ditar o código por telefone */
const ALFA_CODIGO = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';

/** Código curto e legível impresso na etiqueta da peça: RF-XXXX */
export function codigoRastreio(semente) {
  const h = hex(String(semente));
  let out = '';
  for (let i = 0; i < 4; i++) out += ALFA_CODIGO[parseInt(h.slice(i * 2, i * 2 + 2), 16) % 32];
  return 'RF-' + out;
}

/**
 * Coletas validadas que forneceram o material desta peça.
 * Prefere as do mesmo material; se nenhuma casar (lona de vela, rede de pesca),
 * cai para as últimas validadas — o turista sempre vê uma origem concreta, e a
 * página deixa claro quando o vínculo é do lote e não da peça.
 */
function coletasDeOrigem(state, materiais) {
  const validadas = state.coletas.filter(c => c.status === 'validada');
  const lista = Array.isArray(materiais) ? materiais.filter(Boolean) : [];
  const casaMaterial = validadas.filter(c =>
    lista.some(m => c.material.toLowerCase().includes(String(m).toLowerCase().split(' ')[0])));
  return (casaMaterial.length ? casaMaterial : validadas).slice(-2).map(c => c.id);
}

export const vendaPorRastreio = (state, codigo) =>
  state.vendas.find(v => v.rastreio && v.rastreio.toUpperCase() === String(codigo || '').toUpperCase());

/** URL absoluta que vai dentro do QR — precisa ser absoluta para o celular abrir. */
export const urlRastreio = codigo =>
  `${location.origin}${location.pathname}#/rastreio/${codigo}`;

/** "Vacinação em dia (2 crianças)" → "vacinação em dia" (extrato lido pela família). */
function simplificar(tipo) {
  return String(tipo).replace(/\s*\([^)]*\)\s*$/, '').replace(/≥.*$/, 'em dia').trim().toLowerCase();
}

/** Executa uma proposta que atingiu o limiar: transfere o bônus para a família. */
function executarProposta(state, p) {
  const f = state.familias.find(f => f.id === p.familiaId);
  const c = f?.condicoes.find(c => c.id === p.condicaoId);
  if (!f) return;

  // Salvaguarda da regra "nunca perdido": se na hora de executar faltar saldo ou
  // conta, a proposta volta a reservada. Sem isto ela ficaria presa em
  // "aguardando" com as 2 assinaturas já dadas, e o bônus sumiria do radar.
  if (state.caixas.fundo < p.valor || !f.carteira) {
    p.status = 'reservada';
    if (c) c.status = 'validada-aguardando';
    pushTx(state, 'RESERVA',
      `Proposta #${p.id} atingiu o limiar mas não executou, ${fmt(p.valor)} reservado para ${f.resp} (${!f.carteira ? 'sem conta conectada' : 'cofre sem saldo'}); liberação retroativa garantida`,
      0, { propostaId: p.id });
    return;
  }

  state.caixas.fundo -= p.valor;
  state.caixas.fundoLiberado += p.valor;
  f.saldo += p.valor;
  // extrato é lido pela família: linguagem do dia a dia, sem jargão do programa
  f.extrato.push({
    ts: Date.now(),
    desc: c ? `Bônus de ${c.mes.toLowerCase()}, ${simplificar(c.tipo)}` : 'Bônus por compromisso cumprido',
    valor: p.valor,
  });
  if (c) c.status = 'liberada';
  p.status = 'executada';
  const tx = pushTx(state, 'LIBERAÇÃO',
    `Cofre executou proposta #${p.id}: ${fmt(p.valor)} para a conta ${PROVIDER_CARTEIRA} de ${f.resp} (${trunc(f.carteira?.end, 4, 4)})`,
    p.valor, { propostaId: p.id });
  p.signature = tx.signature;
}

/* ------------------------------------------------------- estado inicial ---- */
function seed() {
  const state = {
    cofre: {
      endereco: solAddr('cofre-fundo-infancia-boipeba'),
      /* O cofre real na devnet usa o multisig NATIVO do SPL Token
         (`createMultisig` em onchain/implantar-devnet.mjs), não o programa da
         Squads. A tela dizia "padrão Squads" e mostrava este endereço simulado
         ao lado — nomear um programa de terceiro que não roda aqui é afirmação
         falsa, ainda que o painel todo seja simulado. Squads é alternativa para
         produção (ver onchain/README.md), não o que está implantado. */
      programa: solAddr('programa-multisig-spl-token'),
      limiar: 2,
    },
    slot: 4021,
    transacoes: [],
    coletas: [
      { id: 1, coletor: 'Seu Antônio', material: 'Plástico PET', kg: 45, local: 'Praia Norte', data: '2026-07-10', status: 'validada', signature: solSig('coleta-1'), familiaId: 3 },
      { id: 2, coletor: 'Dona Nilza', material: 'Vidro', kg: 60, local: 'Vila Centro', data: '2026-07-14', status: 'validada', signature: solSig('coleta-2'), familiaId: 1 },
      { id: 3, coletor: 'Grupo Jovem da Praia Sul', material: 'Plástico misto', kg: 38, local: 'Praia Sul', data: '2026-07-22', status: 'pendente', signature: null },
    ],
    relatorios: [
      { id: 1, periodo: 'Julho 2026, quinzena 1', kg: 105, acoes: 2, signature: solSig('rel-1'), data: '2026-07-15' },
    ],
    vendas: [
      { id: 1, tipo: 'produto', descricao: 'Luminária de vidro reaproveitado', comprador: 'Turista (Pousada Mar Azul)', valor: 80, data: '2026-07-16', materiais: ['Vidro'], rastreio: codigoRastreio('rastreio-1-luminaria'), origem: [2] },
      { id: 2, tipo: 'esg', descricao: 'Relatório de Circularidade, Julho Q1', comprador: 'Empresa Costa Verde Ltda.', valor: 2500, data: '2026-07-18' },
    ],
    caixas: { renda: 0, fundo: 0, operacao: 0, fundoLiberado: 0 },
    ciclos: [],   // fechamentos de ciclo (regra 4: residual → ações coletivas)
    /* contestações: append-only. Reclamação não é apagada, é respondida —
       apagar e o jeito mais facil de um programa parecer que nao tem nenhuma. */
    contestacoes: [],
    familias: [
      {
        id: 1, resp: 'Maria de Lourdes', criancas: 2, saldo: 0,
        carteira: { end: solAddr('familia-1'), provider: 'Decaf', rede: REDE, criadaEm: '2026-07-08', celular: '(75) 9 9124-3311' },
        condicoes: [
          { id: 1, mes: 'Julho', tipo: 'Vacinação em dia (2 crianças)', status: 'liberada' },
          { id: 5, mes: 'Julho', tipo: 'Consulta pediátrica em dia', status: 'pendente' },
        ],
        extrato: [],
      },
      {
        id: 2, resp: 'José Raimundo', criancas: 3, saldo: 0,
        carteira: { end: solAddr('familia-2'), provider: 'Decaf', rede: REDE, criadaEm: '2026-07-09', celular: '(75) 9 8871-0456' },
        condicoes: [
          { id: 3, mes: 'Julho', tipo: 'Matrícula escolar (3 crianças)', status: 'aguardando-assinaturas' },
        ],
        extrato: [],
      },
      {
        id: 3, resp: 'Ana Cláudia', criancas: 1, saldo: 0,
        carteira: null,
        condicoes: [
          { id: 4, mes: 'Julho', tipo: 'Acompanhamento de saúde (1 criança)', status: 'validada-aguardando' },
        ],
        extrato: [],
      },
    ],
    propostas: [
      { id: 1, familiaId: 2, condicaoId: 3, valor: BONUS_POR_CRIANCA * 3, assinaturas: ['territorio'], status: 'aguardando', signature: null },
      { id: 2, familiaId: 3, condicaoId: 4, valor: BONUS_POR_CRIANCA * 1, assinaturas: [], status: 'reservada', signature: null },
    ],
    nextId: 100, // mantido só para estados salvos antes de novoId(); não é mais usado
  };

  /* história registrada na cadeia (na ordem em que aconteceu) */
  pushTx(state, 'GÊNESE', `Cofre multisig do Fundo Infância implantado na ${REDE}, limiar 2 de 3 (equipe de território, verificação ambiental, Representante Comunitário)`, 0);
  pushTx(state, 'CARTEIRA', `Carteira Decaf (${REDE}) conectada para família de Maria de Lourdes, sem dados pessoais on-chain`, 0);
  pushTx(state, 'CARTEIRA', `Carteira Decaf (${REDE}) conectada para família de José Raimundo, sem dados pessoais on-chain`, 0);
  pushTx(state, 'VALIDAÇÃO', 'Coleta validada: 45 kg de Plástico PET, Praia Norte', 0);
  pushTx(state, 'VALIDAÇÃO', 'Coleta validada: 60 kg de Vidro, Vila Centro', 0);
  pushTx(state, 'CIRCULARIDADE', 'Relatório de Circularidade emitido: 105 kg validados (Julho 2026, quinzena 1)', 0);
  for (const v of state.vendas) aplicarSplit(state, v);

  // bônus de vacinação da Maria já executado pelo cofre (2 assinaturas colhidas antes)
  const bonusMaria = BONUS_POR_CRIANCA * 2;
  state.caixas.fundo -= bonusMaria;
  state.caixas.fundoLiberado += bonusMaria;
  state.familias[0].saldo += bonusMaria;
  state.familias[0].extrato.push({ ts: Date.now() - 86400000 * 5, desc: 'Bônus de julho, vacinação em dia', valor: bonusMaria });
  pushTx(state, 'LIBERAÇÃO', `Cofre executou proposta: ${fmt(bonusMaria)} para a conta Decaf de Maria de Lourdes (assinaturas: equipe de território + verificação ambiental)`, bonusMaria);

  pushTx(state, 'PROPOSTA', `Proposta #1 criada: ${fmt(BONUS_POR_CRIANCA * 3)} para José Raimundo, Matrícula escolar validada pela equipe de território`, 0, { propostaId: 1 });
  pushTx(state, 'ASSINATURA', 'Equipe de território assinou a proposta #1 (1 de 2 necessárias)', 0, { propostaId: 1, signatario: 'territorio' });
  pushTx(state, 'RESERVA', `Comprovação de Ana Cláudia validada, ${fmt(BONUS_POR_CRIANCA)} reservado (família ainda sem conta ${PROVIDER_CARTEIRA}); liberação retroativa garantida`, 0, { propostaId: 2 });

  return state;
}

/* ---------------------------------------------------------------- reducer ---- */
function reducer(state, action) {
  const s = structuredClone(state);
  switch (action.type) {
    case 'RESET':
      return seed();

    case 'NOVA_COLETA': {
      /* familiaId e OPCIONAL: coletor pode nao ser de familia participante. Sem
         ele a renda fica so no total do projeto, e o Mercado mostra isso. */
      s.coletas.push({ id: novoId(), ...action.payload, status: 'pendente', signature: null });
      return s;
    }

    case 'VALIDAR_COLETA': {
      const c = s.coletas.find(c => c.id === action.id);
      if (c && c.status === 'pendente') {
        c.status = 'validada';
        const tx = pushTx(s, 'VALIDAÇÃO', `Coleta validada: ${c.kg} kg de ${c.material}, ${c.local}`, 0);
        c.signature = tx.signature;
      }
      return s;
    }

    case 'ANCORAR_RELATORIO': {
      // Registro REAL na Solana devnet, feito por onchain/ancorar-relatorio.mjs.
      // Guardamos só o que é público: hash do relatório e assinatura da transação.
      const rel = s.relatorios.find(r => r.id === action.id);
      if (rel && action.txId && !rel.ancoragem) {
        rel.ancoragem = {
          rede: 'Solana devnet',
          hash: action.hash,
          txId: action.txId,
          url: `https://explorer.solana.com/tx/${action.txId}?cluster=devnet`,
          em: Date.now(),
        };
        pushTx(s, 'ANCORAGEM',
          `Relatório "${rel.periodo}" ancorado na Solana devnet: ${rel.kg} kg, SHA-256 ${String(action.hash).slice(0, 16)}…`,
          0, { relatorioId: rel.id, real: true, txExterna: action.txId, urlExterna: rel.ancoragem.url });
      }
      return s;
    }

    case 'EMITIR_RELATORIO': {
      const validadas = s.coletas.filter(c => c.status === 'validada');
      const kg = validadas.reduce((a, c) => a + Number(c.kg), 0);
      const tx = pushTx(s, 'CIRCULARIDADE', `Relatório de Circularidade emitido: ${kg} kg validados (${action.periodo})`, 0);
      s.relatorios.push({ id: novoId(), periodo: action.periodo, kg, acoes: validadas.length, signature: tx.signature, data: new Date().toISOString().slice(0, 10) });
      return s;
    }

    case 'NOVA_VENDA': {
      const venda = { id: novoId(), ...action.payload, data: new Date().toISOString().slice(0, 10) };
      // peça física leva etiqueta com QR: o turista escaneia e vê de onde veio o material
      if (venda.tipo === 'produto') {
        venda.rastreio = codigoRastreio('rastreio-' + venda.id + '-' + venda.descricao);
        venda.origem = coletasDeOrigem(s, venda.materiais);
      }
      s.vendas.push(venda);
      aplicarSplit(s, venda);
      return s;
    }

    /* -------------------------------------------- execução no cofre real -- */
    /* Comprovante de que a liberação desta proposta aconteceu de fato na
       devnet, com 2 de 3 organizações assinando. A assinatura vem colada pela
       operação depois de rodar onchain/liberar-bonus.mjs — o app não tem (nem
       pode ter) chave privada para assinar sozinho. */
    case 'REGISTRAR_EXECUCAO_ONCHAIN': {
      const p = s.propostas.find(p => p.id === action.propostaId);
      if (p && action.txId) {
        p.execucaoOnchain = {
          rede: 'Solana devnet',
          txId: action.txId,
          url: `https://explorer.solana.com/tx/${action.txId}?cluster=devnet`,
          em: new Date().toISOString(),
        };
        const f = s.familias.find(f => f.id === p.familiaId);
        pushTx(s, 'LIBERAÇÃO',
          `Liberação de ${fmt(p.valor)}${f ? ` para ${f.resp}` : ''} executada NA REDE pelo cofre 2-de-3, registro real`,
          0, { propostaId: p.id, familiaId: p.familiaId, real: true });
      }
      return s;
    }

    /* ------------------------------- regra 4: fechamento de ciclo --------- */
    /* Saldo residual → ações coletivas definidas com a comunidade.
       A decisão é da assembleia; o que fica registrado aqui (e ancorado) é a
       PROVA de qual decisão foi tomada, com qual valor. Um contrato que
       distribuísse o residual sozinho tomaria a decisão no lugar das pessoas. */
    case 'FECHAR_CICLO': {
      const valor = Number(action.valor || 0);
      if (valor > 0 && action.acao) {
        s.ciclos = [...(s.ciclos || []), {
          id: novoId(),
          ciclo: action.ciclo || new Date().toISOString().slice(0, 7),
          acao: action.acao,
          valor,
          comoFoiDecidido: action.comoFoiDecidido || 'assembleia comunitária',
          participantes: action.participantes || '',
          data: new Date().toISOString().slice(0, 10),
          hash: action.hash || '',
          ancoragem: null,
        }];
        s.caixas.fundo = Number((s.caixas.fundo - valor).toFixed(2));
        pushTx(s, 'RESERVA',
          `Fechamento de ciclo: ${fmt(valor)} do saldo residual destinado a "${action.acao}", decidido em ${action.comoFoiDecidido || 'assembleia comunitária'}`,
          valor, { cicloId: s.ciclos[s.ciclos.length - 1].id });
      }
      return s;
    }

    case 'ANCORAR_DECISAO': {
      const c = (s.ciclos || []).find(c => c.id === action.cicloId);
      if (c && action.txId) {
        c.ancoragem = {
          rede: 'Solana devnet',
          hash: c.hash,
          txId: action.txId,
          url: `https://explorer.solana.com/tx/${action.txId}?cluster=devnet`,
        };
        pushTx(s, 'ANCORAGEM',
          `Decisão coletiva do ciclo ${c.ciclo} ancorada na Solana devnet, prova pública de "${c.acao}"`,
          0, { cicloId: c.id, real: true });
      }
      return s;
    }

    /* Aviso no WhatsApp quando o bônus cai. Opt-in, e o registro fica no
       aparelho: antes a família só descobria que o dinheiro chegou abrindo o app
       por acaso — e ninguém abre um app todo dia para conferir. */
    case 'AVISO_WHATSAPP': {
      const f = s.familias.find(f => f.id === action.familiaId);
      if (f) f.avisarWhatsapp = Boolean(action.ligar);
      return s;
    }

    /* ---------------------------------------------------------- PIN ------- */
    /* Define o PIN na primeira entrada. Recebe já o hash e o sal: o reducer é
       sincrono e o hash é assíncrono (Web Crypto), então quem chama calcula. */
    case 'DEFINIR_PIN': {
      const f = s.familias.find(f => f.id === action.familiaId);
      if (f && action.hash && action.sal) {
        f.pin = { hash: action.hash, sal: action.sal, definidoEm: new Date().toISOString(), tentativas: 0, bloqueado: false };
      }
      return s;
    }

    /* Tentativa errada conta; ao chegar no limite, bloqueia. O bloqueio é local
       e só o agente de campo destrava — de propósito: recuperação automática por
       SMS seria mais um canal para falhar em cima de quem tem menos recurso. */
    case 'PIN_ERRADO': {
      const f = s.familias.find(f => f.id === action.familiaId);
      if (f?.pin) {
        f.pin.tentativas = (f.pin.tentativas || 0) + 1;
        if (f.pin.tentativas >= MAX_TENTATIVAS_PIN) f.pin.bloqueado = true;
      }
      return s;
    }

    case 'PIN_CERTO': {
      const f = s.familias.find(f => f.id === action.familiaId);
      if (f?.pin) { f.pin.tentativas = 0; f.pin.bloqueado = false; }
      return s;
    }

    /* Destravar é ato do agente, presencialmente, e apaga o PIN: a família
       escolhe um novo. O agente nunca vê nem escolhe o PIN de ninguém. */
    case 'DESTRAVAR_PIN': {
      const f = s.familias.find(f => f.id === action.familiaId);
      if (f) {
        f.pin = null;
        pushTx(s, 'CONSENTIMENTO',
          `PIN da família de ${f.resp} destravado pelo agente de campo, a família define um novo no próximo acesso`,
          0, { familiaId: f.id });
      }
      return s;
    }

    /* ----------------------------------------------- contestação ---------- */
    /**
     * A família discorda de um registro.
     *
     * ── A INVERSÃO QUE ISTO CORRIGE ──────────────────────────────────────
     * O projeto vende verificabilidade: o turista audita a jornada da peça, o
     * júri audita o cofre no explorer, a operação vê tudo. A FAMÍLIA via
     * dinheiro, e não o registro que produziu aquele dinheiro — não tinha como
     * saber se os 60 kg que entregou foram lançados como 60 ou como 6. E não
     * tinha como discordar: o único canal era um chat que não virava pendência
     * de ninguém.
     *
     * Num programa que condiciona dinheiro a comprovação, quem é avaliado
     * precisa poder contestar a avaliação. Sem isso, "erro do sistema" é sempre
     * problema da família.
     *
     * O registro é APPEND-ONLY: contestação não é apagada, é respondida. Apagar
     * reclamação é o modo mais fácil de um programa parecer que não tem nenhuma.
     */
    case 'ABRIR_CONTESTACAO': {
      const f = s.familias.find(f => f.id === action.familiaId);
      if (!f || !action.motivo) return s;
      /* uma contestação aberta por alvo: reclamar duas vezes do mesmo item não
         acelera nada e polui a fila de quem vai responder */
      const jaAberta = (s.contestacoes || []).some(c =>
        c.alvoId === action.alvoId && c.status === 'aberta');
      if (jaAberta) return s;

      s.contestacoes = [...(s.contestacoes || []), {
        id: novoId(),
        /* segredo que permite a ela LER a resposta sem ter conta no sistema.
           Nasce aqui, no celular, e não é exibido em nenhuma tela — ver
           migracao-04 e contestacao_por_chave(). */
        chaveLeitura: nuvem.novaChaveLeitura(),
        familiaId: f.id,
        tipo: action.tipo || 'coleta',
        alvoId: action.alvoId ?? null,
        alvoDesc: action.alvoDesc || '',
        motivo: action.motivo,
        detalhe: String(action.detalhe || '').slice(0, 300),
        criadoEm: new Date().toISOString(),
        status: 'aberta',
        resposta: null,
        respondidoEm: null,
      }];
      /* a transação usa o CÓDIGO, não o nome: ela vai para a base compartilhada */
      pushTx(s, 'CONTESTACAO',
        `Família ${f.codigo || f.id} contestou um registro (${action.motivo})`,
        0, { familiaId: f.id, contestacaoId: s.contestacoes[s.contestacoes.length - 1].id });
      return s;
    }

    /* Resposta que chegou da nuvem, buscada pelo segredo. É como o celular da
       família — que não tem sessão — recebe o retorno da operação. */
    case 'CONTESTACAO_RESPONDIDA_REMOTO': {
      const c = (s.contestacoes || []).find(c => c.id === action.id);
      if (c && action.resposta && !c.resposta) {
        c.resposta = action.resposta;
        c.status = action.status === 'resolvida' ? 'resolvida' : 'respondida';
        c.respondidoEm = action.respondidoEm || new Date().toISOString();
      }
      return s;
    }

    case 'RESPONDER_CONTESTACAO': {
      const c = (s.contestacoes || []).find(c => c.id === action.id);
      if (!c || !action.resposta) return s;
      c.resposta = String(action.resposta).slice(0, 500);
      c.respondidoEm = new Date().toISOString();
      c.status = action.resolver ? 'resolvida' : 'respondida';
      const f = s.familias.find(f => f.id === c.familiaId);
      pushTx(s, 'CONTESTACAO',
        `Contestação da família ${f?.codigo || c.familiaId} ${action.resolver ? 'resolvida' : 'respondida'} pela equipe do Raízes`,
        0, { familiaId: c.familiaId, contestacaoId: c.id });
      return s;
    }

    /**
     * Corrige o peso de uma coleta — o caso concreto que mais aparece.
     *
     * Só antes da validação: depois dela o peso já entrou em relatório e pode ter
     * virado receita, e mudar o número sem refazer a cadeia produziria um
     * relatório que não fecha com as coletas que o compõem.
     */
    case 'CORRIGIR_COLETA': {
      const c = s.coletas.find(c => c.id === action.id);
      const kg = Number(action.kg);
      if (!c || !(kg > 0) || c.status !== 'pendente') return s;
      const antigo = c.kg;
      c.kg = kg;
      pushTx(s, 'CONTESTACAO',
        `Peso da coleta corrigido de ${antigo} kg para ${kg} kg após contestação`,
        0, { coletaId: c.id });
      return s;
    }

    /* ------------------------------------------- compromissos do mês ------ */
    /**
     * Abre um mês: cria os compromissos que as famílias vão comprovar.
     *
     * ── O QUE FALTAVA ────────────────────────────────────────────────────
     * Compromisso só nascia no cadastro da família. Depois disso não havia como
     * definir o mês seguinte — o piloto rodaria UM mês e travaria, e a operação
     * teria de editar código para continuar. Como o ciclo é mensal, isto é a
     * tarefa mais repetida do projeto e precisava ser em lote.
     *
     * Duas regras:
     *  · NÃO DUPLICA. Mesmo tipo no mesmo mês para a mesma família é ignorado —
     *    senão um segundo clique dobraria o bônus daquele mês.
     *  · só cria para família com consentimento vigente; sem ele o dado não
     *    pode ser tratado, e criar linha que não sobe travaria a fila.
     */
    case 'ABRIR_MES': {
      const mes = String(action.mes || '').trim();
      const tipos = (action.tipos || []).map(t => String(t).trim()).filter(Boolean);
      if (!mes || !tipos.length) return s;

      const alvo = action.familiaIds?.length
        ? s.familias.filter(f => action.familiaIds.includes(f.id))
        : s.familias;

      let criados = 0;
      for (const f of alvo) {
        if (!consentimentoAtivo(f)) continue;
        for (const base of tipos) {
          /* o rótulo leva o número de crianças, como no cadastro, para a família
             reconhecer na tela dela do que se trata */
          const tipo = f.criancas > 1 ? `${base} (${f.criancas} crianças)` : base;
          const jaTem = (f.condicoes || []).some(c => c.mes === mes && c.tipo === tipo);
          if (jaTem) continue;
          f.condicoes.push({ id: novoId(), mes, tipo, status: 'pendente' });
          criados++;
        }
      }
      if (criados > 0) {
        pushTx(s, 'PROPOSTA',
          `Mês de ${mes} aberto: ${criados} compromisso(s) criados para ${alvo.length} família(s)`,
          0, { mes });
      }
      return s;
    }

    /**
     * Apaga um compromisso — SÓ enquanto pendente.
     *
     * Depois de comprovado, validado ou liberado, ele é histórico: apagar
     * removeria a prova que a família enviou e, no caso de liberado, contradiria
     * um repasse que já aconteceu. Erro de digitação se corrige antes da
     * comprovação; depois dela, o caminho é a operação explicar, não sumir.
     */
    case 'REMOVER_COMPROMISSO': {
      for (const f of s.familias) {
        const c = (f.condicoes || []).find(c => c.id === action.condicaoId);
        if (!c) continue;
        if (c.status !== 'pendente') return s;
        f.condicoes = f.condicoes.filter(x => x.id !== action.condicaoId);
        return s;
      }
      return s;
    }

    /* ------------------------------------------------------ meta ---------- */
    /**
     * Meta de poupança da família.
     *
     * ── COMO ISTO FOI CONSTRUÍDO, E POR QUÊ ──────────────────────────────
     * Eu tinha recomendado não fazer, por risco de o projeto dizer a uma família
     * de baixa renda como gastar. A decisão foi fazer, e ela é legítima: guardar
     * para um objetivo é algo que as pessoas querem e é difícil sem ferramenta.
     * Então a ferramenta existe, e as travas contra o paternalismo estão no
     * desenho, não no discurso:
     *
     *  · QUEM DEFINE É A FAMÍLIA, no app dela. A operação não cria meta para
     *    ninguém, e não há meta sugerida pelo projeto como "a correta".
     *  · NÃO BLOQUEIA O SAQUE, e não há aviso de "tem certeza? sua meta…". O
     *    dinheiro é dela; meta que dificulta o acesso é tutela.
     *  · SEM PONTO, SEM SEQUÊNCIA, SEM ESTRELA por guardar. O progresso é fato
     *    (quanto falta), não recompensa — recompensar poupança é o mesmo que
     *    repreender quem gastou.
     *  · NÃO SOBE PARA A NUVEM. "Guardar para o remédio da minha filha" é dado
     *    de saúde; a meta fica no aparelho, como o PIN.
     *  · dá para apagar a qualquer momento, sem pergunta de confirmação moral.
     */
    case 'DEFINIR_META': {
      const f = s.familias.find(f => f.id === action.familiaId);
      const valor = Number(action.valor || 0);
      const nome = String(action.nome || '').trim();
      if (f && nome && valor > 0) {
        f.meta = { nome, valor: Number(valor.toFixed(2)), criadoEm: new Date().toISOString() };
      }
      return s;
    }

    case 'REMOVER_META': {
      const f = s.familias.find(f => f.id === action.familiaId);
      if (f) f.meta = null;
      return s;
    }

    /* --------------------------------------------------- cadastro -------- */
    /**
     * Cadastra uma família nova.
     *
     * Faltava por completo: as famílias só existiam na seed, então não havia
     * como o piloto crescer de dentro do app. O consentimento entra na MESMA
     * ação de propósito — a policy do banco recusa família sem consentimento
     * ativo, e uma tela que deixasse cadastrar primeiro e pedir autorização
     * depois criaria um registro que não pode subir e uma fila travada.
     *
     * `resp` (nome da pessoa) fica só neste aparelho; para a nuvem vai o código.
     */
    case 'NOVA_FAMILIA': {
      const nome = String(action.resp || '').trim();
      const criancas = Number(action.criancas || 0);
      if (!nome || criancas < 1) return s;

      const id = novoId();
      const usados = new Set(s.familias.map(f => f.codigo));
      let n = s.familias.length + 1;
      let codigo = action.codigo?.trim();
      while (!codigo || usados.has(codigo)) {
        codigo = `BOI-${String(n).padStart(3, '0')}`;
        n++;
      }

      const familia = {
        id, resp: nome, criancas, codigo, saldo: 0,
        carteira: null, pin: null, extrato: [],
        condicoes: (action.condicoes || []).map(tipo => ({
          id: novoId(), mes: action.mes || 'Julho', tipo, status: 'pendente',
        })),
        consentimentos: action.termoHash ? [{
          id: novoId(),
          versaoTermo: action.versaoTermo || VERSAO_TERMO,
          finalidades: FINALIDADES_PADRAO,
          forma: action.forma || 'presencial-assinado',
          termoHash: action.termoHash,
          coletadoPor: action.coletadoPor || null,
          coletadoEm: new Date().toISOString(),
          validadeMeses: VALIDADE_MESES,
          revogadoEm: null,
          renovadoDe: null,
        }] : [],
        celular: action.celular || '',
      };
      s.familias.push(familia);

      /* o registro público usa o CÓDIGO, nunca o nome — esta transação vai para
         a base compartilhada e é lida por quem tem papel no projeto */
      pushTx(s, 'CONSENTIMENTO',
        `Família ${codigo} cadastrada com ${criancas} criança(s) e consentimento ${action.forma || 'presencial-assinado'} registrado`,
        0, { familiaId: id });
      return s;
    }

    /* ------------------------------------------------- consentimento ----- */
    /* Registro do consentimento do responsável (LGPD art. 8º: específico,
       informado e DEMONSTRÁVEL). Nada de família vai para a nuvem sem isto —
       ver policies em supabase/migracoes/02. Aqui não guardo assinatura
       digitalizada nem documento: guardo a forma e o hash do termo exato. */
    case 'REGISTRAR_CONSENTIMENTO': {
      const f = s.familias.find(f => f.id === action.familiaId);
      /* renovar é permitido: cria registro NOVO apontando para o anterior, sem
         alterar o antigo — o histórico de prazos tem de continuar legível. */
      const anterior = consentimentoMaisRecente(f);
      if (f && !consentimentoAtivo(f)) {
        const validade = action.validadeMeses || VALIDADE_MESES;
        f.consentimentos = [...(f.consentimentos || []), {
          id: novoId(),
          versaoTermo: action.versaoTermo || VERSAO_TERMO,
          finalidades: action.finalidades || FINALIDADES_PADRAO,
          forma: action.forma || 'presencial-assinado',
          termoHash: action.termoHash || '',
          coletadoPor: action.coletadoPor || null,
          coletadoEm: new Date().toISOString(),
          validadeMeses: validade,
          revogadoEm: null,
          renovadoDe: anterior?.id ?? null,
        }];
        const renovacao = anterior ? 'renovado' : 'registrado';
        pushTx(s, 'CONSENTIMENTO',
          `Consentimento ${renovacao} para a família de ${f.resp} (${action.forma || 'presencial-assinado'}), termo ${action.versaoTermo || VERSAO_TERMO}, válido por ${validade} meses`,
          0, { familiaId: f.id });
      }
      return s;
    }

    /* Revogar é direito do titular, e tem de ser tão fácil quanto conceder.
       Revogado, o dado da família para de subir e sai da leitura na nuvem. */
    case 'REVOGAR_CONSENTIMENTO': {
      const f = s.familias.find(f => f.id === action.familiaId);
      const c = (f?.consentimentos || []).find(c => !c.revogadoEm);
      if (c) {
        c.revogadoEm = new Date().toISOString();
        c.revogadoMotivo = action.motivo || '';
        pushTx(s, 'CONSENTIMENTO',
          `Consentimento REVOGADO pela família de ${f.resp}, dados deixam de ser compartilhados`,
          0, { familiaId: f.id });
      }
      return s;
    }

    case 'CRIAR_CARTEIRA': {
      const f = s.familias.find(f => f.id === action.id);
      if (f && !f.carteira) {
        const provider = action.provider || PROVIDER_CARTEIRA;
        f.carteira = { end: solAddr('familia-' + f.id + '-' + Date.now()), provider, rede: REDE, criadaEm: new Date().toISOString().slice(0, 10), celular: action.celular || '' };
        pushTx(s, 'CARTEIRA', `Carteira ${provider} (${REDE}) conectada para família de ${f.resp}, sem dados pessoais on-chain`, 0);
        // liberação retroativa: propostas reservadas desta família voltam à fila de assinatura
        for (const p of s.propostas.filter(p => p.status === 'reservada' && p.familiaId === f.id)) {
          if (disponivelCofre(s) >= p.valor) {
            p.status = 'aguardando';
            const c = f.condicoes.find(c => c.id === p.condicaoId);
            if (c) c.status = 'aguardando-assinaturas';
            pushTx(s, 'PROPOSTA', `Proposta #${p.id} reativada (retroativa): ${fmt(p.valor)} para ${f.resp}, conta conectada`, 0, { propostaId: p.id });
          }
        }
      }
      return s;
    }

    case 'ENVIAR_COMPROVACAO': {
      const f = s.familias.find(f => f.id === action.familiaId);
      const c = f?.condicoes.find(c => c.id === action.condicaoId);
      if (c && c.status === 'pendente') {
        c.status = 'comprovada'; // só o hash chega aqui; o arquivo fica no aparelho da família
        if (action.evidHash) { c.evidHash = action.evidHash; c.arquivo = action.arquivo || ''; }
      }
      return s;
    }

    case 'VALIDAR_CONDICAO': {
      const f = s.familias.find(f => f.id === action.familiaId);
      const c = f?.condicoes.find(c => c.id === action.condicaoId);
      if (f && c && c.status === 'comprovada') {
        const valor = BONUS_POR_CRIANCA * f.criancas;
        const p = { id: novoId(), familiaId: f.id, condicaoId: c.id, valor, assinaturas: [], status: 'aguardando', signature: null };
        if (f.carteira && disponivelCofre(s) >= valor) {
          c.status = 'aguardando-assinaturas';
          s.propostas.push(p);
          const evid = c.evidHash ? `evidência sha256:${c.evidHash.slice(0, 12)}…` : 'hash off-chain';
          pushTx(s, 'PROPOSTA', `Proposta #${p.id} criada: ${fmt(valor)} para ${f.resp}, ${c.tipo} validada pela equipe de território (${evid})`, 0, { propostaId: p.id });
        } else {
          c.status = 'validada-aguardando';
          p.status = 'reservada';
          s.propostas.push(p);
          pushTx(s, 'RESERVA', `Comprovação de ${f.resp} validada, ${fmt(valor)} reservado (${!f.carteira ? `sem conta ${PROVIDER_CARTEIRA}` : 'cofre sem saldo livre'}); liberação retroativa garantida`, 0, { propostaId: p.id });
        }
      }
      return s;
    }

    case 'ASSINAR_PROPOSTA': {
      const p = s.propostas.find(p => p.id === action.propostaId);
      const quem = normalizarSignatario(action.signatario);
      if (p && p.status === 'aguardando' && !p.assinaturas.includes(quem)) {
        p.assinaturas.push(quem);
        const sig = signatarioPor(quem);
        pushTx(s, 'ASSINATURA', `${sig?.nome || quem} assinou a proposta #${p.id} (${p.assinaturas.length} de ${s.cofre.limiar} necessárias)`, 0, { propostaId: p.id, signatario: quem });
        if (p.assinaturas.length >= s.cofre.limiar) executarProposta(s, p);
      }
      return s;
    }

    case 'SACAR_PIX': {
      const f = s.familias.find(f => f.id === action.id);
      const v = Math.min(action.valor, f?.saldo ?? 0);
      if (f && v > 0) {
        f.saldo -= v;
        f.extrato.push({ ts: Date.now(), desc: 'Retirada pelo Pix', valor: -v });
        pushTx(s, 'SAQUE', `Conversão de ${MOEDA} para BRL via Pix, ${fmt(v)} para a família de ${f.resp} (ponte ${PROVIDER_CARTEIRA})`, v);
      }
      return s;
    }

    default:
      return state;
  }
}

/* seed e reducer são exportados para os testes exercitarem as regras de
   negócio sem subir a UI (ver testes/fluxo.mjs) */
export { seed as estadoInicial, reducer };

/* --------------------------------------------------------------- provider ---- */
const Ctx = createContext(null);

/** Versionamento para a sincronização multi-aparelho: cada ação incrementa v. */
function reducerRaiz(state, action) {
  if (action.type === 'SUBSTITUIR_ESTADO') return action.estado;
  const s = reducer(state, action);
  if (s !== state) s.v = (state?.v || 0) + 1;
  return s;
}

export function StoreProvider({ children }) {
  const [state, dispatch] = useReducer(reducerRaiz, null, () => {
    try {
      const saved = localStorage.getItem(KEY);
      if (saved) {
        const s = JSON.parse(saved);
        if (s && s.cofre && s.transacoes) return normalizarSignatariosDoEstado(s); // ignora estados de versões antigas
      }
    } catch (e) { /* segue com o seed */ }
    return seed();
  });
  useEffect(() => {
    try { localStorage.setItem(KEY, JSON.stringify(state)); } catch (e) { /* sem persistência */ }
  }, [state]);

  /* ------------------------------------------------------------------------
     Sincronização multi-aparelho — tabelas por entidade, registro append-only.

     Local-first de propósito: o app já renderizou com o estado local antes de
     qualquer rede acontecer. Sem public/supabase.json, nada disto roda e o app
     é 100% offline. Ver docs/SUPABASE.md e src/lib/sincronizacao.js.
  ------------------------------------------------------------------------ */
  const [nuvemAtiva, setNuvemAtiva] = useState(false);
  const [fila, setFila] = useState(0);
  /* recusadas pelo servidor: nao voltam a ser tentadas (o banco nunca vai
     aceitar), entao alguem TEM de ver. Silencio aqui seria pior que fila
     parada -- ver escoarFila em sincronizacao.js. */
  const [recusadas, setRecusadas] = useState(() => sinc.tamanhoRecusadas());
  const anteriorRef = useRef(state);
  const stateRef = useRef(state);
  stateRef.current = state;

  /* 1. configura e traz o que já existe na nuvem */
  useEffect(() => {
    let vivo = true;
    (async () => {
      if (!(await nuvem.configurar())) return;
      if (!vivo) return;
      /* SESSÃO, não só configuração. Sem sessão o PostgREST responde 200 com
         lista vazia (anon não tem policy desde a migração 02), o merge adotava
         esse vazio e o trabalho de campo era apagado. Ver remotoUtilizavel(). */
      if (!nuvem.ativo()) { setNuvemAtiva(false); return; }
      setNuvemAtiva(true);
      try {
        const remoto = await nuvem.carregar();
        if (vivo && sinc.nuvemDifere(stateRef.current, remoto)) {
          const mesclado = sinc.mesclar(stateRef.current, remoto);
          anteriorRef.current = mesclado; // não reenviar o que veio de lá
          dispatch({ type: 'SUBSTITUIR_ESTADO', estado: mesclado });
        }
      } catch (e) { /* offline no boot: segue local, a fila resolve depois */ }
    })();
    return () => { vivo = false; };
  }, []);

  /* 1b. Contestação da família: sobe e busca resposta SEM SESSÃO.
        É a única coisa que atravessa a rede no aparelho da família — que não tem
        conta, por desenho. Sem isto, reclamar de um peso errado ficava preso no
        celular de quem reclamou, e canal que não sai do aparelho não é canal.
        Ver migracao-04 e enviarContestacao()/lerContestacao() em nuvem.js. */
  useEffect(() => {
    let vivo = true;
    const bater = async () => {
      if (!(await nuvem.configurar())) return;
      const cts = stateRef.current.contestacoes || [];
      for (const c of cts) {
        if (!c.chaveLeitura) continue;
        if (!c.resposta) {
          /* deposita (idempotente pelo id) e depois pergunta pela resposta */
          try { await nuvem.enviarContestacao(c); } catch { /* tenta no próximo tique */ }
          const r = await nuvem.lerContestacao(c.chaveLeitura);
          if (vivo && r?.resposta) {
            dispatch({
              type: 'CONTESTACAO_RESPONDIDA_REMOTO',
              id: c.id, resposta: r.resposta, status: r.status, respondidoEm: r.respondido_em,
            });
          }
        }
      }
    };
    bater();
    const id = setInterval(bater, 15000);
    return () => { vivo = false; clearInterval(id); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state.contestacoes?.length]);

  /* 2. cada mudança local vira delta na fila e tenta subir (otimista) */
  useEffect(() => {
    if (!nuvemAtiva) return;
    const antes = anteriorRef.current;
    anteriorRef.current = state;
    if (antes === state) return;

    const ops = sinc.calcularDeltas(antes, state);
    if (!ops.length) return;
    sinc.enfileirar(ops);
    setFila(sinc.tamanhoFila());
    sinc.escoarFila().then(r => { setFila(r.restantes); setRecusadas(sinc.tamanhoRecusadas()); });
  }, [state, nuvemAtiva]);

  /* 3. de tempo em tempo: reenvia o que ficou preso e busca o que os outros
        aparelhos fizeram. Só substitui quando a fila está vazia, para não
        descartar trabalho local ainda não enviado. */
  useEffect(() => {
    if (!nuvemAtiva) return;
    const bater = async () => {
      const r = await sinc.escoarFila();
      setFila(r.restantes);
      setRecusadas(sinc.tamanhoRecusadas());
      if (r.restantes > 0) return;
      try {
        // sempre baixa e compara por impressão digital: contar transações não
        // servia, porque coleta nova não gera transação (ver sincronizacao.js)
        const remoto = await nuvem.carregar();

        /* Reparo do vínculo coleta↔família.
           As coletas que subiram ANTES da migração 06 estão na nuvem com
           familia_id nulo, e nada as reenviaria: o delta só dispara quando muda
           status ou signature. `mesclar` preserva o vínculo local (então este
           aparelho não perde), mas um segundo aparelho puxaria nulo para sempre.
           Aqui, quem tem o vínculo o devolve à nuvem — uma vez por coleta. */
        const faltando = (remoto?.coletas || []).filter(r => {
          if (r.familiaId) return false;
          const local = stateRef.current.coletas.find(c => c.id === r.id);
          return Boolean(local?.familiaId);
        });
        if (faltando.length) {
          sinc.enfileirar(faltando.map(r => ({
            tipo: 'coleta',
            coleta: stateRef.current.coletas.find(c => c.id === r.id),
          })));
          setFila(sinc.tamanhoFila());
        }

        if (sinc.nuvemDifere(stateRef.current, remoto)) {
          const mesclado = sinc.mesclar(stateRef.current, remoto);
          anteriorRef.current = mesclado;
          dispatch({ type: 'SUBSTITUIR_ESTADO', estado: mesclado });
        }
      } catch (e) { /* segue local */ }
    };
    const id = setInterval(bater, 8000);
    return () => clearInterval(id);
  }, [nuvemAtiva]);

  return (
    <Ctx.Provider value={{ state, dispatch, sincronizado: nuvemAtiva, pendentes: fila, recusadas, listaRecusadas: sinc.recusadas }}>
      {children}
    </Ctx.Provider>
  );
}

export const useStore = () => useContext(Ctx);
