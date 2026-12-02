/* ---------------------------------------------------------------------------
   Acompanhamento do projeto (/acompanhamento/).

   Quadro de melhorias, ideias e próximas etapas, com responsáveis, comentários
   e feedbacks de mentores. Os dados ficam nas tabelas acomp_* do Supabase
   (supabase/migracoes/07-acompanhamento.sql): qualquer pessoa lê, quem entra
   com o link enviado por e-mail escreve, e o banco carimba a autoria.

   Configuração: VITE_SUPABASE_URL e VITE_SUPABASE_ANON_KEY no ambiente de
   build (Vercel). Sem elas a página explica o que falta. Ver ACOMPANHAMENTO.md.
--------------------------------------------------------------------------- */
import { createClient } from '@supabase/supabase-js';
import '@fontsource-variable/fraunces';
import '@fontsource-variable/manrope';
import '@fontsource/jetbrains-mono/400.css';
import './acompanhamento.css';
import { HISTORICO } from './historico.js';

/* ======================= dados fixos ======================= */
const HIST = HISTORICO.map(([data, area, fase, entrega, mais, menos]) => ({ data, area, fase, entrega, mais, menos }));
const STATUS = [['ideia', 'Ideia', '#a78bfa'], ['planejado', 'Planejado', '#7aa2f7'], ['andamento', 'Em andamento', '#e8a33d'], ['feito', 'Feito', '#3fb37f']];
const ST = Object.fromEntries(STATUS.map(([k, r, c]) => [k, { r, c }]));
const TIPOS = ['Melhoria', 'Funcionalidade', 'Pesquisa', 'Ponto de atenção'];
const AREAS = [['Site e conteúdo', '#3fb37f'], ['Painel', '#2f9e8f'], ['App da família', '#e8a33d'], ['Validação e IA', '#9b7be0'], ['Blockchain e cofre', '#5b8def'], ['Segurança e privacidade', '#e06a5a'], ['Dados e sincronização', '#c9a227'], ['Qualidade e testes', '#7fa84a'], ['Infraestrutura', '#7d8f88'], ['Impacto e negócio', '#d1739c']];
const COR = Object.fromEntries(AREAS);
const FASES = ['Fundação do MVP', 'Porta de entrada', 'Validação com IA e novo painel', 'Site novo', 'Trilíngue e independente', 'Para todos os territórios'];
const MES = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'];

/* ======================= utilidades ======================= */
const $ = (id) => document.getElementById(id);
const el = (tag, cls, txt) => { const n = document.createElement(tag); if (cls) n.className = cls; if (txt != null) n.textContent = txt; return n; };
const fmt = (n) => Number(n).toLocaleString('pt-BR');
const diaCurto = (s) => { if (!s) return ''; const [y, m, d] = String(s).slice(0, 10).split('-'); return `${+d} ${MES[+m - 1]}${y !== String(new Date().getFullYear()) ? ' ' + y : ''}`; };
const hojeISO = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
const relativo = (iso) => {
  const t = Date.parse(iso); if (isNaN(t)) return '';
  const s = (Date.now() - t) / 1000;
  if (s < 60) return 'agora'; if (s < 3600) return `há ${Math.floor(s / 60)} min`; if (s < 86400) return `há ${Math.floor(s / 3600)} h`;
  if (s < 86400 * 7) return `há ${Math.floor(s / 86400)} d`; return diaCurto(new Date(t).toISOString());
};
const tipoClasse = (t) => t === 'Ponto de atenção' ? 'Atenção' : t;
const CORES_AV = ['#7fd99a', '#f3b267', '#8fb7ff', '#c9a3ff', '#ff9b8a', '#e8d27a'];
const corAvatar = (id) => { let h = 0; for (const c of String(id || '')) h = (h * 31 + c.charCodeAt(0)) >>> 0; return CORES_AV[h % CORES_AV.length]; };
const iniciais = (n) => (n || '?').trim().split(/\s+/).map((p) => p[0]).slice(0, 2).join('').toUpperCase();
function preencher(sel, itens, primeiro) { sel.replaceChildren(...(primeiro ? [new Option(primeiro, '')] : []), ...itens.map((v) => Array.isArray(v) ? new Option(v[1], v[0]) : new Option(v))); }

/* ======================= conexão ======================= */
const URL_SB = import.meta.env.VITE_SUPABASE_URL;
const CHAVE_SB = import.meta.env.VITE_SUPABASE_ANON_KEY;
const sb = URL_SB && CHAVE_SB ? createClient(URL_SB, CHAVE_SB, { auth: { persistSession: true, detectSessionInUrl: true, storageKey: 'raizes-acompanhamento' } }) : null;

/* ======================= estado ======================= */
let sessao = null, meuNome = '', podeEscrever = false;
let ITENS = [], FEEDBACKS = [], PESSOAS = [];
let aberto = null; // id do item na gaveta, ou 'novo'
let canalComents = null;

const meuId = () => sessao?.user?.id || null;
const daLinha = (r) => ({
  id: r.id, titulo: r.titulo, status: ST[r.status] ? r.status : 'ideia', tipo: TIPOS.includes(r.tipo) ? r.tipo : 'Melhoria',
  area: COR[r.area] ? r.area : '', responsavelId: r.responsavel_id || '', prazo: r.prazo || '', descricao: r.descricao || '',
  ordem: r.ordem || 0, origem: r.origem, concluidoEm: r.concluido_em, criadoEm: r.criado_em, criadoPorNome: r.criado_por_nome,
  atualizadoEm: r.atualizado_em, atualizadoPorNome: r.atualizado_por_nome,
  nComentarios: Array.isArray(r.acomp_comentarios) && r.acomp_comentarios[0] ? r.acomp_comentarios[0].count : 0,
});

/* ======================= visões e abas ======================= */
const VISOES = ['quadro', 'lista', 'evolucao', 'feedbacks', 'equipe'];
function irPara(v, empurrar) {
  if (!VISOES.includes(v)) v = 'quadro';
  document.querySelectorAll('.aba').forEach((a) => a.setAttribute('aria-selected', String(a.dataset.v === v)));
  VISOES.forEach((x) => { $('v-' + x).hidden = x !== v; });
  if (empurrar && location.hash !== '#' + v) history.replaceState(null, '', '#' + v);
  if (v === 'evolucao') desenharGrafico();
}
document.querySelectorAll('.aba').forEach((a) => a.addEventListener('click', () => irPara(a.dataset.v, true)));
addEventListener('hashchange', () => irPara(location.hash.slice(1)));

/* ======================= filtros ======================= */
preencher($('q-tipo'), TIPOS, 'Todos os tipos');
preencher($('q-area'), AREAS.map(([a]) => a), 'Todas as áreas');
preencher($('l-status'), STATUS.map(([k, r]) => [k, r]), 'Todos os status');
preencher($('l-tipo'), TIPOS, 'Todos os tipos');
preencher($('l-area'), AREAS.map(([a]) => a), 'Todas as áreas');
['q-busca', 'q-tipo', 'q-area', 'q-resp'].forEach((id) => $(id).addEventListener('input', desenharQuadro));
['l-busca', 'l-status', 'l-tipo', 'l-area', 'l-resp'].forEach((id) => $(id).addEventListener('input', desenharLista));
const pessoa = (id) => PESSOAS.find((p) => p.id === id);
const nomeResp = (it) => (it.responsavelId && pessoa(it.responsavelId)?.nome) || '';
const SEM = '__sem__';
const casa = (it, busca, tipo, area, status, resp) => {
  if (resp === SEM && nomeResp(it)) return false;
  if (resp && resp !== SEM && it.responsavelId !== resp) return false;
  if (tipo && it.tipo !== tipo) return false;
  if (area && it.area !== area) return false;
  if (status && it.status !== status) return false;
  if (busca) { const q = busca.toLowerCase(); if (!(`${it.titulo} ${it.descricao} ${nomeResp(it)}`.toLowerCase().includes(q))) return false; }
  return true;
};

/* ======================= quadro ======================= */
const ICO_COMENT = '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6"><path d="M2 3h12v8H6l-3 2.5V11H2z"/></svg>';
const ICO_CAL = '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6"><rect x="2" y="3" width="12" height="11" rx="1.5"/><path d="M2 7h12M5.5 1.5v3M10.5 1.5v3"/></svg>';
function cartao(it) {
  const b = el('button', 'cartao'); b.type = 'button'; b.dataset.id = it.id;
  b.draggable = podeEscrever;
  const topo = el('div', 'cartao-topo');
  topo.append(el('span', 'tipo ' + tipoClasse(it.tipo), it.tipo));
  if (it.area) { const a = el('span', 'area'); const i = el('i'); i.style.background = COR[it.area]; a.append(i, it.area); topo.append(a); }
  b.append(topo, el('h4', null, it.titulo));
  if (it.descricao) b.append(el('p', null, it.descricao));
  const pe = el('div', 'cartao-pe');
  const nr = nomeResp(it);
  if (nr) { const s = el('span', 'resp-cartao'); const av = el('span', 'avatar', iniciais(nr)); av.style.background = corAvatar(it.responsavelId); s.append(av, nr); pe.append(s); }
  if (it.prazo) { const s = el('span', it.status !== 'feito' && it.prazo < hojeISO() ? 'atrasado' : ''); s.innerHTML = ICO_CAL; s.append(diaCurto(it.prazo)); pe.append(s); }
  if (it.nComentarios) { const s = el('span'); s.innerHTML = ICO_COMENT; s.append(String(it.nComentarios)); pe.append(s); }
  if (it.status === 'feito' && it.concluidoEm) pe.append(el('span', null, 'feito em ' + diaCurto(it.concluidoEm)));
  if (pe.childNodes.length) b.append(pe);
  b.addEventListener('click', () => abrirItem(it.id));
  b.addEventListener('dragstart', (e) => { e.dataTransfer.setData('text/plain', it.id); e.dataTransfer.effectAllowed = 'move'; b.classList.add('arrastando'); });
  b.addEventListener('dragend', () => b.classList.remove('arrastando'));
  return b;
}
function desenharQuadro() {
  const busca = $('q-busca').value.trim(), tipo = $('q-tipo').value, area = $('q-area').value, resp = $('q-resp').value;
  $('quadro').replaceChildren(...STATUS.map(([k, rot, cor]) => {
    const itens = ITENS.filter((it) => it.status === k && casa(it, busca, tipo, area, '', resp))
      .sort((a, b) => k === 'feito' ? String(b.concluidoEm || b.atualizadoEm).localeCompare(String(a.concluidoEm || a.atualizadoEm)) : a.ordem - b.ordem || String(b.atualizadoEm).localeCompare(String(a.atualizadoEm)));
    const col = el('div', 'coluna'); col.dataset.status = k;
    const cab = el('div', 'col-cab'); const i = el('i'); i.style.background = cor;
    cab.append(i, el('b', null, rot), el('span', 'n num', String(itens.length)));
    if (podeEscrever) {
      const add = el('button'); add.type = 'button'; add.setAttribute('aria-label', 'Novo item em ' + rot); add.title = 'Novo item em ' + rot;
      add.innerHTML = '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="2"><path d="M8 3v10M3 8h10"/></svg>';
      add.addEventListener('click', () => abrirNovo({ status: k }));
      cab.append(add);
    }
    col.append(cab);
    if (itens.length) itens.forEach((it) => col.append(cartao(it)));
    else col.append(el('div', 'col-vazia', ITENS.length ? 'Nada aqui' : 'Nenhum item ainda'));
    col.addEventListener('dragover', (e) => { if (!podeEscrever) return; e.preventDefault(); col.classList.add('alvo'); });
    col.addEventListener('dragleave', (e) => { if (!col.contains(e.relatedTarget)) col.classList.remove('alvo'); });
    col.addEventListener('drop', (e) => { e.preventDefault(); col.classList.remove('alvo'); const id = e.dataTransfer.getData('text/plain'); if (id) moverStatus(id, k); });
    return col;
  }));
}
async function moverStatus(id, status) {
  const it = ITENS.find((x) => x.id === id); if (!it || it.status === status) return;
  const antes = it.status;
  it.status = status; desenharTudo();
  const { error } = await sb.from('acomp_itens').update({ status }).eq('id', id);
  if (error) { it.status = antes; desenharTudo(); faixa('Não foi possível mover o cartão. Tente de novo.'); }
}

/* ======================= lista ======================= */
function desenharLista() {
  const busca = $('l-busca').value.trim(), st = $('l-status').value, tipo = $('l-tipo').value, area = $('l-area').value, resp = $('l-resp').value;
  const ordemSt = { andamento: 0, planejado: 1, ideia: 2, feito: 3 };
  const itens = ITENS.filter((it) => casa(it, busca, tipo, area, st, resp)).sort((a, b) => ordemSt[a.status] - ordemSt[b.status] || String(b.atualizadoEm).localeCompare(String(a.atualizadoEm)));
  $('l-conta').textContent = `${itens.length} ${itens.length === 1 ? 'item' : 'itens'}`;
  const corpo = $('l-corpo');
  if (!itens.length) { const tr = el('tr'); const td = el('td', null, ITENS.length ? 'Nenhum item com esses filtros.' : 'Nenhum item ainda.'); td.colSpan = 7; td.style.color = 'var(--ink-3)'; tr.append(td); corpo.replaceChildren(tr); return; }
  corpo.replaceChildren(...itens.map((it) => {
    const tr = el('tr'); tr.tabIndex = 0;
    tr.addEventListener('click', () => abrirItem(it.id));
    tr.addEventListener('keydown', (e) => { if (e.key === 'Enter') abrirItem(it.id); });
    tr.append(el('td', 't', it.titulo));
    const ts = el('td'); const s = el('span', 'status'); const i = el('i'); i.style.background = ST[it.status].c; s.append(i, ST[it.status].r); ts.append(s); tr.append(ts);
    const tt = el('td'); tt.append(el('span', 'tipo ' + tipoClasse(it.tipo), it.tipo)); tr.append(tt);
    const ta = el('td'); if (it.area) { const a = el('span', 'area'); const b = el('i'); b.style.background = COR[it.area]; a.append(b, it.area); ta.append(a); } tr.append(ta);
    tr.append(el('td', null, nomeResp(it) || '—'));
    tr.append(el('td', 'd', it.prazo ? diaCurto(it.prazo) : '—'));
    tr.append(el('td', 'd', relativo(it.atualizadoEm)));
    return tr;
  }));
}

/* ======================= resumo ======================= */
function desenharResumo() {
  const n = (s) => ITENS.filter((it) => it.status === s).length;
  $('k-ideia').textContent = fmt(n('ideia')); $('k-plan').textContent = fmt(n('planejado'));
  $('k-and').textContent = fmt(n('andamento')); $('k-feito').textContent = fmt(n('feito'));
  $('k-entregas').textContent = fmt(HIST.length); $('k-fb').textContent = fmt(FEEDBACKS.length);
  const abertos = FEEDBACKS.filter((f) => !f.item_id).length;
  $('cont-fb').textContent = abertos; $('cont-fb').hidden = !abertos;
}
function desenharTudo() { desenharResumo(); desenharQuadro(); desenharLista(); desenharEquipe(); desenharMural(); }

/* ======================= responsáveis ======================= */
const NOVO = '__novo__';
let respAnterior = '';
function opcoesResp() {
  const ord = [...PESSOAS].sort((a, b) => a.nome.localeCompare(b.nome, 'pt-BR'));
  ['q-resp', 'l-resp'].forEach((id) => {
    const sel = $(id), v = sel.value;
    sel.replaceChildren(new Option('Todos os responsáveis', ''), new Option('Sem responsável', SEM), ...ord.map((p) => new Option(p.nome, p.id)));
    sel.value = [...sel.options].some((o) => o.value === v) ? v : '';
  });
  const g = $('g-resp'), gv = g.value;
  g.replaceChildren(new Option('Sem responsável', ''), ...ord.map((p) => new Option(p.papel ? `${p.nome} · ${p.papel}` : p.nome, p.id)), ...(podeEscrever ? [new Option('+ Cadastrar nova pessoa…', NOVO)] : []));
  if ([...g.options].some((o) => o.value === gv)) g.value = gv;
}
function desenharEquipe() {
  const box = $('pessoas');
  if (!PESSOAS.length) { const v = el('div', 'vazio'); v.append(el('b', null, 'Ninguém cadastrado ainda'), 'Cadastre as pessoas da equipe para escolher o responsável de cada item sem digitar o nome toda vez.'); box.replaceChildren(v); return; }
  const ord = [...PESSOAS].sort((a, b) => a.nome.localeCompare(b.nome, 'pt-BR'));
  box.replaceChildren(...ord.map((p) => {
    const card = el('article', 'pessoa');
    const cab = el('div', 'pessoa-cab'); const av = el('span', 'avatar', iniciais(p.nome)); av.style.background = corAvatar(p.id);
    const txt = el('div'); txt.append(el('b', null, p.nome), el('small', null, p.papel || 'Sem papel definido'));
    cab.append(av, txt); card.append(cab);
    const meus = ITENS.filter((it) => it.responsavelId === p.id);
    const nums = el('div', 'pessoa-nums');
    STATUS.forEach(([k, r, c]) => { const n = meus.filter((it) => it.status === k).length; if (n) { const s = el('span'); const i = el('i'); i.style.background = c; s.append(i, `${n} ${r.toLowerCase()}`); nums.append(s); } });
    if (!meus.length) nums.append(el('span', null, 'Nenhum item'));
    card.append(nums);
    const abertos = meus.filter((it) => it.status !== 'feito').slice(0, 5);
    if (abertos.length) { const ul = el('ul'); abertos.forEach((it) => { const li = el('li'); const b = el('button', null, '→ ' + it.titulo); b.type = 'button'; b.addEventListener('click', () => abrirItem(it.id)); li.append(b); ul.append(li); }); card.append(ul); }
    if (podeEscrever) {
      const acoes = el('div', 'pessoa-acoes');
      const ed = el('button', 'btn', 'Editar'); ed.type = 'button';
      const ap = el('button', 'btn btn-leve', 'Remover'); ap.type = 'button';
      ed.addEventListener('click', () => editarPessoa(card, p));
      ap.addEventListener('click', () => {
        const conf = el('div', 'confirmar'); conf.append(meus.length ? `Remover? ${meus.length} ${meus.length === 1 ? 'item fica' : 'itens ficam'} sem responsável.` : 'Remover esta pessoa?');
        const sim = el('button', 'btn btn-perigo', 'Remover'); sim.type = 'button'; const nao = el('button', 'btn btn-leve', 'Cancelar'); nao.type = 'button';
        sim.addEventListener('click', async () => { const { error } = await sb.from('acomp_pessoas').delete().eq('id', p.id); if (error) faixa('Não foi possível remover agora. Tente de novo.'); else await recarregar(['pessoas', 'itens']); });
        nao.addEventListener('click', () => conf.replaceWith(acoes));
        conf.append(sim, nao); acoes.replaceWith(conf);
      });
      acoes.append(ed, ap); card.append(acoes);
    }
    return card;
  }));
}
function editarPessoa(card, p) {
  const f = el('div', 'editar');
  const n = el('div', 'campo'); const ln = el('label', null, 'Nome'); const inN = el('input'); inN.value = p.nome; inN.maxLength = 60; inN.id = 'ed-n-' + p.id; ln.htmlFor = inN.id; n.append(ln, inN);
  const pp = el('div', 'campo'); const lp = el('label', null, 'Papel'); const inP = el('input'); inP.value = p.papel || ''; inP.maxLength = 60; inP.setAttribute('list', 'eq-papeis'); inP.id = 'ed-p-' + p.id; lp.htmlFor = inP.id; pp.append(lp, inP);
  const ac = el('div', 'pessoa-acoes'); const sv = el('button', 'btn btn-p', 'Salvar'); sv.type = 'button'; const cc = el('button', 'btn btn-leve', 'Cancelar'); cc.type = 'button';
  ac.append(sv, cc); f.append(n, pp, ac);
  card.replaceChildren(f); inN.focus();
  cc.addEventListener('click', desenharEquipe);
  sv.addEventListener('click', async () => {
    const nome = inN.value.trim(); if (!nome) { inN.focus(); return; }
    sv.disabled = true;
    const { error } = await sb.from('acomp_pessoas').update({ nome, papel: inP.value.trim() }).eq('id', p.id);
    if (error) { faixa(error.code === '23505' ? `${nome} já está cadastrada.` : 'Não foi possível salvar a pessoa agora.'); sv.disabled = false; }
    else await recarregar(['pessoas']);
  });
}
async function cadastrarPessoa(nome, papel) {
  const { data, error } = await sb.from('acomp_pessoas').insert({ nome, papel }).select('id').single();
  if (error) throw error;
  await recarregar(['pessoas']);
  return data.id;
}
$('eq-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const m = $('eq-msg'); const msg = (t, x) => { m.className = 'msg ' + t; m.textContent = x; m.hidden = !x; };
  const nome = $('eq-nome').value.trim();
  if (!nome) { msg('erro', 'Escreva o nome da pessoa.'); $('eq-nome').focus(); return; }
  if (!podeEscrever) { msg('info', textoSemAcesso()); return; }
  if (PESSOAS.some((p) => p.nome.toLowerCase() === nome.toLowerCase())) { msg('erro', `${nome} já está cadastrada.`); return; }
  $('eq-salvar').disabled = true;
  try { await cadastrarPessoa(nome, $('eq-papel').value.trim()); $('eq-nome').value = ''; $('eq-papel').value = ''; msg('ok', `${nome} cadastrada.`); $('eq-nome').focus(); }
  catch (err) { msg('erro', err?.code === '23505' ? `${nome} já está cadastrada.` : 'Não foi possível cadastrar agora. Tente de novo.'); }
  finally { $('eq-salvar').disabled = false; }
});
$('g-resp').addEventListener('change', () => {
  if ($('g-resp').value === NOVO) { $('g-novo-resp').hidden = false; $('g-nr-nome').value = ''; $('g-nr-papel').value = ''; $('g-nr-nome').focus(); }
  else { $('g-novo-resp').hidden = true; respAnterior = $('g-resp').value; }
});
$('g-nr-cancelar').addEventListener('click', () => { $('g-novo-resp').hidden = true; $('g-resp').value = respAnterior; });
$('g-nr-salvar').addEventListener('click', async () => {
  const nome = $('g-nr-nome').value.trim(); if (!nome) { $('g-nr-nome').focus(); return; }
  const existente = PESSOAS.find((p) => p.nome.toLowerCase() === nome.toLowerCase());
  $('g-nr-salvar').disabled = true;
  try {
    const id = existente ? existente.id : await cadastrarPessoa(nome, $('g-nr-papel').value.trim());
    opcoesResp(); $('g-resp').value = id; respAnterior = id; $('g-novo-resp').hidden = true;
  } catch { gMsg('erro', 'Não foi possível cadastrar a pessoa agora.'); }
  finally { $('g-nr-salvar').disabled = false; }
});

/* ======================= gaveta do item ======================= */
preencher($('g-tipo'), TIPOS);
preencher($('g-area'), AREAS.map(([a]) => a), 'Sem área');
$('g-status').replaceChildren(...STATUS.flatMap(([k, r, c]) => {
  const inp = el('input'); inp.type = 'radio'; inp.name = 'g-status'; inp.id = 'gs-' + k; inp.value = k;
  const lab = el('label'); lab.htmlFor = 'gs-' + k; const i = el('i'); i.style.background = c; lab.append(i, r);
  return [inp, lab];
}));
const gMsg = (tipo, t) => { const m = $('g-msg'); m.className = 'msg ' + tipo; m.textContent = t; m.hidden = !t; };
function abrirGaveta() {
  $('gaveta').classList.add('aberta'); $('gaveta').setAttribute('aria-hidden', 'false'); $('veu').classList.add('aberto');
  setTimeout(() => $('g-titulo').focus(), 60);
}
function fecharGaveta() {
  $('gaveta').classList.remove('aberta'); $('gaveta').setAttribute('aria-hidden', 'true'); $('veu').classList.remove('aberto');
  aberto = null; if (canalComents) { sb.removeChannel(canalComents); canalComents = null; }
  $('g-confirmar').hidden = true;
}
function preencherGaveta(it) {
  $('g-titulo').value = it.titulo || '';
  document.querySelectorAll('input[name="g-status"]').forEach((r) => { r.checked = r.value === (it.status || 'ideia'); });
  $('g-tipo').value = it.tipo || 'Melhoria';
  $('g-area').value = it.area || '';
  opcoesResp(); $('g-resp').value = (it.responsavelId && pessoa(it.responsavelId)) ? it.responsavelId : ''; respAnterior = $('g-resp').value; $('g-novo-resp').hidden = true;
  $('g-prazo').value = it.prazo || '';
  $('g-desc').value = it.descricao || '';
  gMsg('', '');
  ['g-titulo', 'g-tipo', 'g-area', 'g-resp', 'g-prazo', 'g-desc'].forEach((id) => { $(id).disabled = !podeEscrever; });
  document.querySelectorAll('input[name="g-status"]').forEach((r) => { r.disabled = !podeEscrever; });
  $('g-salvar').hidden = !podeEscrever; $('g-apagar').hidden = !podeEscrever || aberto === 'novo';
  $('g-cancelar').textContent = podeEscrever ? 'Cancelar' : 'Fechar';
}
function abrirNovo(base = {}) {
  if (!podeEscrever) { pedirEntrada(); return; }
  aberto = 'novo';
  $('g-titulo-rot').textContent = 'Novo item';
  preencherGaveta({ status: 'ideia', tipo: 'Melhoria', ...base });
  $('g-meta').textContent = ''; $('g-coments').hidden = true;
  abrirGaveta();
}
function abrirItem(id) {
  const it = ITENS.find((x) => x.id === id); if (!it) return;
  aberto = id;
  $('g-titulo-rot').textContent = ST[it.status].r;
  preencherGaveta(it);
  const partes = [];
  if (it.criadoEm) partes.push(`Criado ${relativo(it.criadoEm)} por ${it.criadoPorNome || 'Equipe Raízes'}`);
  if (it.atualizadoPorNome && it.atualizadoEm !== it.criadoEm) partes.push(`atualizado ${relativo(it.atualizadoEm)} por ${it.atualizadoPorNome}`);
  if (it.origem === 'feedback') partes.push('veio de um feedback');
  $('g-meta').textContent = partes.join(' · ');
  $('g-coments').hidden = false;
  $('g-coment').disabled = !podeEscrever; $('g-comentar').disabled = !podeEscrever;
  $('g-coment').placeholder = podeEscrever ? 'Escreva um comentário' : 'Entre para comentar';
  ouvirComentarios(id);
  abrirGaveta();
}
$('g-fechar').addEventListener('click', fecharGaveta);
$('g-cancelar').addEventListener('click', fecharGaveta);
$('veu').addEventListener('click', fecharGaveta);
addEventListener('keydown', (e) => { if (e.key === 'Escape' && $('gaveta').classList.contains('aberta')) fecharGaveta(); });
$('novo').addEventListener('click', () => abrirNovo());
$('g-form').addEventListener('submit', (e) => e.preventDefault());

$('g-salvar').addEventListener('click', async () => {
  const titulo = $('g-titulo').value.trim();
  if (!titulo) { gMsg('erro', 'Dê um título ao item.'); $('g-titulo').focus(); return; }
  const status = document.querySelector('input[name="g-status"]:checked')?.value || 'ideia';
  const resp = $('g-resp').value;
  const dados = { titulo, status, tipo: $('g-tipo').value, area: $('g-area').value, responsavel_id: resp && resp !== NOVO ? resp : null, prazo: $('g-prazo').value || null, descricao: $('g-desc').value.trim() };
  $('g-salvar').disabled = true;
  let error;
  if (aberto === 'novo') {
    const ordem = Math.max(0, ...ITENS.filter((x) => x.status === status).map((x) => x.ordem)) + 1;
    ({ error } = await sb.from('acomp_itens').insert({ ...dados, ordem }));
  } else {
    ({ error } = await sb.from('acomp_itens').update(dados).eq('id', aberto));
  }
  $('g-salvar').disabled = false;
  if (error) { gMsg('erro', 'Não foi possível salvar agora. O que você escreveu continua aqui; tente de novo.'); return; }
  fecharGaveta(); recarregar(['itens']);
});
$('g-apagar').addEventListener('click', () => { $('g-confirmar').hidden = false; $('g-apagar').hidden = true; });
$('g-nao').addEventListener('click', () => { $('g-confirmar').hidden = true; $('g-apagar').hidden = false; });
$('g-sim').addEventListener('click', async () => {
  const { error } = await sb.from('acomp_itens').delete().eq('id', aberto);
  if (error) { gMsg('erro', 'Não foi possível apagar agora. Tente de novo.'); $('g-confirmar').hidden = true; $('g-apagar').hidden = false; return; }
  fecharGaveta(); recarregar(['itens']);
});

/* comentários do item */
async function carregarComentarios(id) {
  const lista = $('g-lista-coments');
  const { data, error } = await sb.from('acomp_comentarios').select('*').eq('item_id', id).order('criado_em');
  if (aberto !== id) return;
  if (error) { lista.replaceChildren(el('span', 'meta-item', 'Não foi possível carregar os comentários.')); return; }
  if (!data.length) { lista.replaceChildren(el('span', 'meta-item', 'Nenhum comentário ainda.')); return; }
  lista.replaceChildren(...data.map((c) => {
    const linha = el('div', 'coment');
    const nome = c.autor === meuId() ? 'Você' : (c.autor_nome || 'Alguém da equipe');
    const av = el('span', 'avatar', iniciais(c.autor_nome || nome)); av.style.background = corAvatar(c.autor);
    const bolha = el('div', 'bolha'); bolha.append(el('small', null, `${nome} · ${relativo(c.criado_em)}`), el('p', null, c.texto));
    linha.append(av, bolha); return linha;
  }));
}
function ouvirComentarios(id) {
  $('g-lista-coments').replaceChildren(el('span', 'meta-item', 'Carregando comentários…'));
  carregarComentarios(id);
  if (canalComents) sb.removeChannel(canalComents);
  canalComents = sb.channel('coments-' + id)
    .on('postgres_changes', { event: '*', schema: 'public', table: 'acomp_comentarios', filter: `item_id=eq.${id}` }, () => carregarComentarios(id))
    .subscribe();
}
$('g-comentar').addEventListener('click', async () => {
  const t = $('g-coment').value.trim(); if (!t || !aberto || aberto === 'novo') return;
  const id = aberto; $('g-comentar').disabled = true;
  const { error } = await sb.from('acomp_comentarios').insert({ item_id: id, texto: t.slice(0, 1500) });
  $('g-comentar').disabled = false;
  if (error) { gMsg('erro', 'Não foi possível comentar agora. Tente de novo.'); return; }
  $('g-coment').value = ''; carregarComentarios(id); recarregar(['itens']);
});

/* ======================= feedbacks ======================= */
const fbMsg = (tipo, t) => { const m = $('fb-msg'); m.className = 'msg ' + tipo; m.textContent = t; m.hidden = !t; };
$('fb-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const t = $('fb-texto').value.trim();
  if (t.length < 3) { fbMsg('erro', 'Escreva o seu comentário antes de enviar.'); $('fb-texto').focus(); return; }
  if (!podeEscrever) { pedirEntrada(); return; }
  $('fb-enviar').disabled = true;
  const { error } = await sb.from('acomp_feedbacks').insert({ tipo: $('fb-tipo').value, texto: t.slice(0, 1500) });
  $('fb-enviar').disabled = false;
  if (error) { fbMsg('erro', 'Não foi possível enviar agora. Seu texto continua no campo.'); return; }
  $('fb-texto').value = ''; fbMsg('ok', 'Feedback enviado. Obrigado!'); recarregar(['feedbacks']);
});
function desenharMural() {
  const mural = $('mural');
  if (!FEEDBACKS.length) { const v = el('div', 'vazio'); v.append(el('b', null, 'Nenhum feedback ainda'), 'Os comentários dos mentores aparecem aqui assim que forem enviados.'); mural.replaceChildren(v); return; }
  mural.replaceChildren(...FEEDBACKS.map((f) => {
    const n = el('article', 'nota');
    const cab = el('div', 'nota-cab');
    const nome = f.autor === meuId() ? 'Você' : (f.autor_nome || 'Alguém');
    const av = el('span', 'avatar', iniciais(f.autor_nome || nome)); av.style.background = corAvatar(f.autor);
    const cls = { 'Ponto de atenção': 'Atenção', Sugestão: 'Melhoria', Elogio: 'Pesquisa' }[f.tipo] || '';
    cab.append(av, el('span', 'quem', nome), el('span', 'tipo ' + cls, f.tipo), el('span', 'quando', relativo(f.criado_em)));
    n.append(cab, el('p', null, f.texto));
    const acoes = el('div', 'nota-acoes');
    const item = f.item_id && ITENS.find((x) => x.id === f.item_id);
    if (item) { const v = el('button', 'btn btn-leve virou', `Virou item: ${item.titulo} →`); v.type = 'button'; v.addEventListener('click', () => abrirItem(item.id)); acoes.append(v); }
    else if (podeEscrever) { const b = el('button', 'btn', 'Transformar em item'); b.type = 'button'; b.addEventListener('click', () => transformar(f, b)); acoes.append(b); }
    if (podeEscrever && f.autor === meuId()) {
      const a = el('button', 'btn btn-leve', 'Apagar'); a.type = 'button';
      a.addEventListener('click', async () => { const { error } = await sb.from('acomp_feedbacks').delete().eq('id', f.id); if (error) faixa('Não foi possível apagar o feedback.'); else recarregar(['feedbacks']); });
      acoes.append(a);
    }
    if (acoes.childNodes.length) n.append(acoes);
    return n;
  }));
}
async function transformar(f, botao) {
  botao.disabled = true;
  const titulo = f.texto.split('\n')[0].slice(0, 110) + (f.texto.length > 110 ? '…' : '');
  const { data, error } = await sb.from('acomp_itens').insert({ titulo, status: 'ideia', tipo: f.tipo === 'Ponto de atenção' ? 'Ponto de atenção' : 'Melhoria', descricao: `Feedback de ${f.autor_nome || 'alguém'}:\n${f.texto}`, origem: 'feedback' }).select('id').single();
  if (!error) await sb.from('acomp_feedbacks').update({ item_id: data.id }).eq('id', f.id);
  if (error) { faixa('Não foi possível criar o item agora. Tente de novo.'); botao.disabled = false; return; }
  recarregar(['itens', 'feedbacks']);
}

/* ======================= evolução (histórico do código) ======================= */
const ms = (s) => Date.UTC(+s.slice(0, 4), +s.slice(5, 7) - 1, +s.slice(8, 10));
const dias = [...new Set(HIST.map((h) => h.data))].sort();
let soma = 0;
const SERIE = dias.map((d) => { const n = HIST.filter((h) => h.data === d).length; soma += n; return { d, n, t: soma, x: ms(d) }; });
const RES_FASES = FASES.map((nome, i) => { const hs = HIST.filter((h) => h.fase === nome); const ds = hs.map((h) => h.data).sort(); return { i, nome, n: hs.length, ini: ds[0], fim: ds[ds.length - 1] }; });
$('fases').replaceChildren(...RES_FASES.map((f) => {
  const li = el('li'); const meio = el('div');
  meio.append(el('b', null, f.nome), el('small', null, f.ini === f.fim ? diaCurto(f.ini) : `${diaCurto(f.ini)} a ${diaCurto(f.fim)}`));
  li.append(el('span', 'i', String(f.i + 1).padStart(2, '0')), meio, el('span', 'n', fmt(f.n))); return li;
}));
const porArea = AREAS.map(([a, c]) => [a, c, HIST.filter((h) => h.area === a).length]).filter((x) => x[2]).sort((a, b) => b[2] - a[2]);
$('areas-barras').replaceChildren(...porArea.map(([a, c, n]) => {
  const r = el('div', 'ab'); const tr = el('div', 'trilho'); const i = el('i'); i.style.width = (n / porArea[0][2] * 100) + '%'; i.style.background = c; tr.append(i);
  r.append(el('span', null, a), tr, el('b', null, String(n))); return r;
}));
$('hist').replaceChildren(...HIST.map((h, i) => ({ ...h, i })).sort((a, b) => b.data.localeCompare(a.data) || b.i - a.i).map((h) => {
  const tr = el('tr'); tr.style.cursor = 'default';
  const ta = el('td'); const a = el('span', 'area'); const b = el('i'); b.style.background = COR[h.area]; a.append(b); ta.append(a);
  tr.append(el('td', 'd', diaCurto(h.data)), ta, el('td', null, h.entrega)); return tr;
}));
const NS = 'http://www.w3.org/2000/svg';
const sv = (t, at) => { const n = document.createElementNS(NS, t); for (const k in at) n.setAttribute(k, at[k]); return n; };
function desenharGrafico() {
  const g = $('grafico'); if (!g.clientWidth) return;
  const W = g.clientWidth, H = W < 560 ? 230 : 280, m = { t: 22, r: 12, b: 26, l: 30 };
  const x0 = Date.UTC(2026, 6, 20), x1 = Date.UTC(2026, 11, 8), max = 110;
  const X = (v) => m.l + (v - x0) / (x1 - x0) * (W - m.l - m.r), Y = (v) => H - m.b - v / max * (H - m.t - m.b);
  const cs = getComputedStyle(document.documentElement);
  const brand = cs.getPropertyValue('--brand').trim(), linha = cs.getPropertyValue('--line').trim(), acc = cs.getPropertyValue('--accent').trim(), sup = cs.getPropertyValue('--surface').trim();
  g.replaceChildren();
  const svg = sv('svg', { viewBox: `0 0 ${W} ${H}`, 'aria-hidden': 'true' });
  [0, 25, 50, 75, 100].forEach((v) => { svg.append(sv('line', { x1: m.l, x2: W - m.r, y1: Y(v), y2: Y(v), stroke: linha })); const t = sv('text', { x: m.l - 7, y: Y(v) + 4, 'text-anchor': 'end' }); t.textContent = v; svg.append(t); });
  for (let mm = 6; mm <= 11; mm++) { const t = sv('text', { x: X(Date.UTC(2026, mm, 1)), y: H - 7 }); t.textContent = MES[mm]; svg.append(t); }
  RES_FASES.forEach((f) => { const a = X(ms(f.ini) - 5e7), b = X(ms(f.fim) + 5e7); svg.append(sv('rect', { x: a, y: m.t - 4, width: Math.max(3, b - a), height: H - m.b - m.t + 4, fill: acc, 'fill-opacity': 0.12 })); const n = sv('text', { x: (a + b) / 2, y: m.t - 8, 'text-anchor': 'middle' }); n.textContent = String(f.i + 1).padStart(2, '0'); n.style.fill = acc; svg.append(n); });
  const pts = [[X(x0), Y(0)]]; SERIE.forEach((p, i) => { pts.push([X(p.x), Y(i ? SERIE[i - 1].t : 0)], [X(p.x), Y(p.t)]); }); pts.push([X(x1), Y(soma)]);
  const d = 'M' + pts.map((p) => p.map((v) => v.toFixed(1)).join(',')).join('L');
  svg.append(sv('path', { d: d + `L${X(x1).toFixed(1)},${Y(0)}Z`, fill: brand, 'fill-opacity': 0.12 }));
  svg.append(sv('path', { d, fill: 'none', stroke: brand, 'stroke-width': 2.2, 'stroke-linejoin': 'round' }));
  SERIE.forEach((p) => svg.append(sv('circle', { cx: X(p.x), cy: Y(p.t), r: 3, fill: sup, stroke: brand, 'stroke-width': 1.6 })));
  const u = SERIE[SERIE.length - 1];
  svg.append(sv('circle', { cx: X(u.x), cy: Y(u.t), r: 5, fill: brand }));
  const tu = sv('text', { x: X(u.x) - 10, y: Y(u.t) + 4, 'text-anchor': 'end', class: 'rot' }); tu.textContent = `${u.t} entregas`; svg.append(tu);
  const alvo = sv('rect', { x: m.l, y: 0, width: W - m.l - m.r, height: H - m.b, fill: 'transparent' }); svg.append(alvo);
  const marca = sv('circle', { r: 6, fill: 'none', stroke: acc, 'stroke-width': 2, visibility: 'hidden' }); svg.append(marca);
  g.append(svg);
  const dica = el('div', 'dica'); dica.hidden = true; g.append(dica);
  const mostrar = (ev) => {
    const r = svg.getBoundingClientRect(); const px = (ev.clientX - r.left) * (W / r.width);
    let p = SERIE[0]; SERIE.forEach((q) => { if (Math.abs(X(q.x) - px) < Math.abs(X(p.x) - px)) p = q; });
    const f = RES_FASES.find((q) => q.ini <= p.d && p.d <= q.fim);
    dica.replaceChildren(el('b', null, `${diaCurto(p.d)} · ${p.n} ${p.n === 1 ? 'entrega' : 'entregas'}`), el('span', null, `${p.t} no total${f ? ' · ' + f.nome : ''}`));
    dica.hidden = false; marca.setAttribute('cx', X(p.x)); marca.setAttribute('cy', Y(p.t)); marca.setAttribute('visibility', 'visible');
    dica.style.left = Math.max(0, Math.min(X(p.x) - dica.offsetWidth / 2, g.clientWidth - dica.offsetWidth)) + 'px';
    dica.style.top = Math.max(0, Y(p.t) - dica.offsetHeight - 12) + 'px';
  };
  alvo.addEventListener('pointermove', mostrar); alvo.addEventListener('pointerdown', mostrar);
  alvo.addEventListener('pointerleave', () => { dica.hidden = true; marca.setAttribute('visibility', 'hidden'); });
}
let larg = 0;
new ResizeObserver(() => { const w = $('grafico').clientWidth; if (w && Math.abs(w - larg) > 4) { larg = w; desenharGrafico(); } }).observe($('grafico'));
matchMedia('(prefers-color-scheme: dark)').addEventListener('change', desenharGrafico);

/* ======================= login ======================= */
function faixa(t) { $('faixa-txt').textContent = t; $('faixa').hidden = !t; }
function textoSemAcesso() { return 'Entre com o seu e-mail para criar itens, comentar e deixar feedback.'; }
function pedirEntrada() {
  if (sessao && !meuNome) { $('dlg-nome').showModal(); return; }
  $('entrar-msg').hidden = true; $('dlg-entrar').showModal(); setTimeout(() => $('entrar-email').focus(), 30);
}
$('entrar').addEventListener('click', pedirEntrada);
$('entrar-cancelar').addEventListener('click', () => $('dlg-entrar').close());
$('form-entrar').addEventListener('submit', async (e) => {
  e.preventDefault();
  const email = $('entrar-email').value.trim();
  const m = $('entrar-msg'); const msg = (t, x) => { m.className = 'msg ' + t; m.textContent = x; m.hidden = !x; };
  if (!/^\S+@\S+\.\S+$/.test(email)) { msg('erro', 'Confira o e-mail.'); return; }
  $('entrar-enviar').disabled = true;
  const { error } = await sb.auth.signInWithOtp({ email, options: { emailRedirectTo: location.origin + location.pathname } });
  $('entrar-enviar').disabled = false;
  if (error) msg('erro', error.status === 429 ? 'Muitos pedidos seguidos. Espere um minuto e tente de novo.' : 'Não foi possível enviar o link agora. Tente de novo em instantes.');
  else msg('ok', `Link enviado para ${email}. Abra o e-mail neste aparelho para entrar.`);
});
$('form-nome').addEventListener('submit', async (e) => {
  e.preventDefault();
  const nome = $('nome-in').value.trim();
  const m = $('nome-msg');
  if (nome.length < 2) { m.className = 'msg erro'; m.textContent = 'Escreva o seu nome.'; m.hidden = false; return; }
  $('nome-salvar').disabled = true;
  const { data, error } = await sb.auth.updateUser({ data: { nome } });
  $('nome-salvar').disabled = false;
  if (error) { m.className = 'msg erro'; m.textContent = 'Não foi possível salvar agora. Tente de novo.'; m.hidden = false; return; }
  sessao = { ...sessao, user: data.user };
  $('dlg-nome').close(); aplicarSessao();
});
$('sair').addEventListener('click', async () => { await sb.auth.signOut(); });
function aplicarSessao() {
  meuNome = (sessao?.user?.user_metadata?.nome || '').trim();
  podeEscrever = !!sessao && !!meuNome;
  $('entrar').hidden = !!sessao;
  $('conta').hidden = !sessao;
  if (sessao) {
    $('conta-nome').textContent = meuNome || sessao.user.email || '';
    $('conta-av').textContent = iniciais(meuNome || sessao.user.email); $('conta-av').style.background = corAvatar(sessao.user.id);
    if (!meuNome && !$('dlg-nome').open) $('dlg-nome').showModal();
  }
  $('novo').disabled = !podeEscrever;
  $('novo').title = podeEscrever ? '' : 'Entre para criar itens';
  $('eq-salvar').disabled = !podeEscrever;
  faixa(sessao ? '' : 'Você está vendo o quadro. Entre com o seu e-mail para criar itens, comentar e deixar feedback.');
  opcoesResp(); desenharTudo();
}

/* ======================= dados ======================= */
async function recarregar(quais = ['itens', 'pessoas', 'feedbacks']) {
  const tarefas = [];
  if (quais.includes('itens')) tarefas.push(sb.from('acomp_itens').select('*, acomp_comentarios(count)').then(({ data, error }) => { if (!error) ITENS = data.map(daLinha); return error; }));
  if (quais.includes('pessoas')) tarefas.push(sb.from('acomp_pessoas').select('id, nome, papel').then(({ data, error }) => { if (!error) PESSOAS = data; return error; }));
  if (quais.includes('feedbacks')) tarefas.push(sb.from('acomp_feedbacks').select('*').order('criado_em', { ascending: false }).then(({ data, error }) => { if (!error) FEEDBACKS = data; return error; }));
  const erros = (await Promise.all(tarefas)).filter(Boolean);
  if (erros.length) faixa('Não foi possível carregar o quadro. Recarregue a página.');
  opcoesResp(); desenharTudo();
  if (aberto && aberto !== 'novo' && !ITENS.some((x) => x.id === aberto)) fecharGaveta();
}
let espera = {};
function aoMudar(qual) { clearTimeout(espera[qual]); espera[qual] = setTimeout(() => recarregar([qual]), 250); }

/* ======================= início ======================= */
irPara(location.hash.slice(1) || 'quadro');
if (!sb) {
  document.querySelector('main').hidden = true;
  document.querySelector('.resumo').hidden = true;
  $('novo').hidden = true; $('entrar').hidden = true;
  $('config-pendente').hidden = false;
} else {
  desenharTudo();
  sb.auth.getSession().then(({ data }) => { sessao = data.session; aplicarSessao(); });
  sb.auth.onAuthStateChange((_ev, s) => { sessao = s; aplicarSessao(); });
  recarregar();
  sb.channel('acompanhamento')
    .on('postgres_changes', { event: '*', schema: 'public', table: 'acomp_itens' }, () => aoMudar('itens'))
    .on('postgres_changes', { event: '*', schema: 'public', table: 'acomp_pessoas' }, () => { aoMudar('pessoas'); aoMudar('itens'); })
    .on('postgres_changes', { event: '*', schema: 'public', table: 'acomp_feedbacks' }, () => aoMudar('feedbacks'))
    .on('postgres_changes', { event: '*', schema: 'public', table: 'acomp_comentarios' }, () => aoMudar('itens'))
    .subscribe();
}
