/* Teste de ponta a ponta no navegador real (Edge headless via CDP, sem dependências novas) */
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const EDGE = process.env.EDGE;
const PORTA = 9333;
const ALVO = process.env.ALVO ?? 'http://localhost:5173';

let falhas = 0, total = 0;
const ok = (cond, msg) => {
  total++;
  if (cond) console.log('  \u2713 ' + msg);
  else { falhas++; console.log('  \u2717 FALHOU: ' + msg); }
};
const secao = t => console.log('\n' + t);
const espera = ms => new Promise(r => setTimeout(r, ms));
const ruidoExtensao = t => /chrome-extension|ethereum|MetaMask/i.test(String(t));

const perfil = mkdtempSync(join(tmpdir(), 'edge-e2e-'));
const edge = spawn(EDGE, [
  '--headless=new', `--remote-debugging-port=${PORTA}`, `--user-data-dir=${perfil}`,
  '--no-first-run', '--no-default-browser-check', '--disable-gpu', '--disable-extensions',
  '--window-size=1280,1400', 'about:blank',
], { stdio: 'ignore' });

/* ---------- cliente CDP mínimo ---------- */
let ws, prox = 1;
const pendentes = new Map();
const erros = [];

async function conectar() {
  for (let i = 0; i < 60; i++) {
    try {
      const alvos = await (await fetch(`http://127.0.0.1:${PORTA}/json/list`)).json();
      const pagina = alvos.find(t => t.type === 'page' && t.webSocketDebuggerUrl);
      if (pagina) return pagina.webSocketDebuggerUrl;
    } catch { /* ainda subindo */ }
    await espera(300);
  }
  throw new Error('Edge não respondeu na porta de depuração');
}

function cdp(method, params = {}) {
  const id = prox++;
  ws.send(JSON.stringify({ id, method, params }));
  return new Promise((res, rej) => {
    pendentes.set(id, { res, rej });
    setTimeout(() => { if (pendentes.delete(id)) rej(new Error('timeout em ' + method)); }, 20000);
  });
}

async function ev(expr) {
  const r = await cdp('Runtime.evaluate', {
    expression: `(() => { ${expr} })()`, returnByValue: true, awaitPromise: true,
  });
  if (r.exceptionDetails) throw new Error('erro na página: ' + (r.exceptionDetails.exception?.description || r.exceptionDetails.text));
  return r.result.value;
}

/* ---------- helpers injetados na página ---------- */
const HELPERS = `
window.__t = {
  txt: () => document.body.innerText,
  /* Sem sensibilidade a caixa, DE PROPÓSITO.
     \`innerText\` devolve o texto JÁ TRANSFORMADO pelo CSS: um
     \`text-transform:uppercase\` num rótulo faz "já liberado às famílias" virar
     "JÁ LIBERADO ÀS FAMÍLIAS" e derruba a asserção sem que nada tenha
     quebrado na tela. Aconteceu duas vezes — e caixa é apresentação, não
     conteúdo: quem verifica "este texto está visível" não deve ser refém da
     decisão tipográfica de quem desenha. Nas asserções NEGATIVAS (ausência de
     jargão) ignorar a caixa só aumenta o rigor. */
  tem: s => document.body.innerText.toLowerCase().includes(String(s).toLowerCase()),
  /* Cadastro, Família (operação) e App da Família viraram subabas de
     "Famílias e carteiras". Clica no menu, espera a faixa de subabas aparecer
     e clica na pedida. Devolve true quando conseguiu. */
  abrirSubaba: async rot => {
    if (__t.clicar('nav.pn-journey button', 'Famílias e carteiras') !== true) return false;
    for (let i = 0; i < 40; i++) {
      if (document.querySelector('.pn-subabas')) return __t.clicar('.pn-subabas button', rot);
      await new Promise(r => setTimeout(r, 50));
    }
    return false;
  },
  abrirAppFamilia: () => __t.abrirSubaba('App da Família'),
  clicar: (sel, txt) => {
    const els = [...document.querySelectorAll(sel)];
    const el = txt ? els.find(e => e.innerText.trim().includes(txt)) : els[0];
    if (!el) return false;
    if (el.disabled) return 'desabilitado';
    el.click(); return true;
  },
  preencher: (sel, v, i = 0) => {
    const el = document.querySelectorAll(sel)[i];
    if (!el) return false;
    const proto = el.tagName === 'SELECT' ? HTMLSelectElement.prototype : HTMLInputElement.prototype;
    Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, String(v));
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
    return true;
  },
  pin: (v = '1234') => {
    const eds = [...document.querySelectorAll('.pin input')];
    eds.forEach((el, i) => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(el, v[i]);
      el.dispatchEvent(new Event('input', { bubbles: true }));
    });
    return eds.length;
  },
  conta: sel => document.querySelectorAll(sel).length,
};
`;

/** Estado da demo limpo, mas com o tour já marcado como visto (como um usuário que voltou). */
/**
 * Espera o app REALMENTE montar, em vez de dormir um tempo fixo.
 *
 * Existe porque uma asserção do tipo `conta('.tour') === 0` passa também com a
 * página em branco: espera curta demais e o teste fica verde por vacuidade,
 * escondendo que nada renderizou. Um caso desses só apareceu quando a asserção
 * seguinte procurou texto e falhou.
 */
async function esperarApp(seletor = '.pn-app, .fam-tela, .rastreio-tela', tentativas = 40) {
  for (let i = 0; i < tentativas; i++) {
    const n = await ev(`return document.querySelectorAll(${JSON.stringify(seletor)}).length`);
    if (n > 0) return true;
    await espera(150);
  }
  return false;
}

async function irPara(url, limparStorage = true) {
  await cdp('Page.navigate', { url });
  await espera(500);
  if (limparStorage) {
    await ev("localStorage.clear(); localStorage.setItem('raizes-tour-v1','visto'); return 1;");
    await cdp('Page.reload', {});
    await espera(600);
  }
  await ev(HELPERS + ' return 1;');
  await esperarApp();
  await espera(250);
}

/** Primeira visita de verdade: nada no localStorage, nem o estado nem o tour. */
async function irParaPrimeiraVisita(url) {
  await cdp('Page.navigate', { url });
  await espera(500);
  await ev('localStorage.clear(); return 1;');
  await cdp('Page.reload', {});
  await espera(600);
  await ev(HELPERS + ' return 1;');
  await esperarApp();
  await espera(250);
}

/* =========================================================== execução ==== */
try {
  const wsUrl = await conectar();
  ws = new WebSocket(wsUrl);
  ws.onmessage = e => {
    const m = JSON.parse(e.data);
    if (m.id && pendentes.has(m.id)) {
      const { res, rej } = pendentes.get(m.id);
      pendentes.delete(m.id);
      m.error ? rej(new Error(m.error.message)) : res(m.result);
      return;
    }
    if (m.method === 'Runtime.exceptionThrown') {
      const d = m.params.exceptionDetails;
      const t = String(d.exception?.description || d.text);
      if (!ruidoExtensao(t)) erros.push('EXCEÇÃO: ' + t.slice(0, 300));
    }
    if (m.method === 'Runtime.consoleAPICalled' && ['error', 'warning'].includes(m.params.type)) {
      const txt = m.params.args.map(a => a.value ?? a.description ?? '').join(' ');
      if (txt.trim() && !ruidoExtensao(txt)) erros.push(m.params.type.toUpperCase() + ': ' + txt.slice(0, 300));
    }
  };
  await new Promise((r, j) => { ws.onopen = r; ws.onerror = j; });
  await cdp('Runtime.enable');
  await cdp('Page.enable');

  /* Esta suíte testa o app LOCAL-FIRST, em isolamento: bloqueia o
     public/supabase.json para o estado vir sempre da seed e as asserções serem
     determinísticas. A sincronização com a nuvem é coberta pelas suítes `nuvem`
     (garantias do esquema) e `aparelhos` (dois aparelhos, um offline) — misturar
     as duas coisas aqui tornaria o resultado dependente de dado compartilhado. */
  await cdp('Network.enable');
  await cdp('Network.setBlockedURLs', { urls: ['*supabase.json*', '*supabase.co*'] });

  /* Largura EXPLÍCITA, e não a que o navegador resolver dar.
     Descoberta ao investigar uma falha: o Edge headless ignora `--window-size`
     aqui e a janela ficava com 500px, ou seja, esta suíte sempre rodou em layout
     de CELULAR — e o layout de desktop nunca foi exercitado, apesar de as
     asserções assumirem desktop (o botão de ajuda no cabeçalho, por exemplo).
     Isso passou despercebido até uma regra de media query esconder um elemento
     que o teste procurava. As larguras de celular ficam com `npm test -- telas`,
     que emula 412px e confere vazamento horizontal. */
  await cdp('Emulation.setDeviceMetricsOverride', {
    width: 1280, height: 1400, deviceScaleFactor: 1, mobile: false,
  });

  /* ---------- 0. tour de primeira visita ---------- */
  secao('0. Tour de primeira visita do painel');
  await irParaPrimeiraVisita(ALVO + '/#/painel');
  ok(await ev('return __t.conta(".tour") === 1'), 'tour abre sozinho na primeira visita');
  ok(await ev('return __t.tem("Bem-vindo ao Raízes do Futuro")'), 'passo 1 dá boas-vindas e explica o ciclo');
  ok(await ev('return __t.tem("1 de 11")'), 'contador mostra 1 de 11');
  ok(await ev('return __t.conta(".tour-pontos i") === 11'), '11 pontos de progresso');
  ok(await ev('return __t.tem("Pular por agora") && __t.tem("Não mostrar de novo")'), 'oferece pular e não mostrar de novo');
  ok(await ev('return __t.conta(".tour-alvo") === 0'), 'passo de boas-vindas não destaca aba');
  ok(await ev('return __t.conta(".tour button.acao.sec") === 0'), 'sem botão Voltar no primeiro passo');

  // percorre os 11 passos conferindo que cada um troca de aba e destaca a aba descrita
  const passosTour = [];
  for (let n = 0; n < 11; n++) {
    const info = await ev(`
      const t = document.querySelector('.tour');
      const alvo = document.querySelector('nav.pn-journey button.tour-alvo');
      const ativa = document.querySelector('nav.pn-journey button[aria-current="page"]');
      return { titulo: t.querySelector('b').innerText, contador: t.querySelector('.tour-contador').innerText,
               alvo: alvo ? alvo.innerText.trim() : null, ativa: ativa ? ativa.innerText.trim() : null,
               botao: [...t.querySelectorAll('button.acao')].pop().innerText };
    `);
    passosTour.push(info);
    // clicar por texto: de "2 de 11" em diante existe também o botão "Voltar", que é o primeiro do container
    if (n < 10) { await ev('return __t.clicar(".tour-botoes button.acao", "Avançar")'); await espera(420); }
  }
  console.log('    passos: ' + passosTour.map(p => `${p.contador} ${p.titulo}${p.alvo ? ' →[' + p.alvo + ']' : ''}`).join(' | '));
  ok(passosTour.length === 11, '11 passos percorridos');
  ok(passosTour.map(p => p.titulo).join('|').includes('Cofre 2-de-3'), 'cobre a tela do Cofre 2-de-3');
  ok(passosTour.filter(p => p.alvo).length === 9, `destaca uma tela em 9 passos (${passosTour.filter(p => p.alvo).length})`);
  ok(passosTour.every(p => !p.alvo || p.alvo === p.ativa), 'a aba destacada é sempre a que está aberta');
  ok(passosTour[10].botao.includes('Começar a explorar'), 'último passo tem botão de conclusão');

  await ev('return __t.clicar(".tour-botoes button.acao", "Começar a explorar")');
  await espera(400);
  ok(await ev('return __t.conta(".tour") === 0'), 'concluir fecha o tour');
  ok(await ev(`return localStorage.getItem('raizes-tour-v1') === 'visto'`), 'concluir marca como visto');
  await cdp('Page.reload', {});
  await espera(1200);
  await ev(HELPERS + ' return 1;');
  ok(await esperarApp(), 'app remontou depois do reload');
  ok(await ev('return __t.conta(".tour") === 0'), 'não reabre depois de concluído');

  const diagTour = await ev(`
    const b = document.querySelector('.pn-tbtn');
    return { existe: !!b, display: b ? getComputedStyle(b).display : null,
             texto: b ? b.innerText : null, largura: window.innerWidth,
             classesBody: document.body.className, hash: location.hash };
  `);
  ok(await ev('return __t.tem("Como funciona")'),
    `botão "Como funciona" no topo${diagTour.existe ? '' : ' — ' + JSON.stringify(diagTour)}`);
  if (!diagTour.existe || diagTour.display === 'none') console.log('    diag: ' + JSON.stringify(diagTour));
  await ev('return __t.clicar(".pn-tbtn")');
  await espera(400);
  ok(await ev('return __t.conta(".tour") === 1 && __t.tem("1 de 11")'), 'reabre pelo botão, do começo');

  // navegação: avançar, voltar e clicar num ponto
  await ev('return __t.clicar(".tour-botoes button.acao", "Avançar")');
  await espera(350);
  ok(await ev('return __t.tem("2 de 11")'), 'Avançar vai ao passo 2');
  await ev('return __t.clicar(".tour-botoes button.acao.sec", "Voltar")');
  await espera(350);
  ok(await ev('return __t.tem("1 de 11")'), 'Voltar retorna ao passo 1');
  await ev('return document.querySelectorAll(".tour-pontos i")[7].click(), 1;');
  await espera(400);
  ok(await ev('return __t.tem("8 de 11")'), 'clicar num ponto salta para o passo');
  const abaNoPasso6 = await ev('const b = document.querySelector("nav.pn-journey button[aria-current=page]"); return b.innerText.trim();');
  ok(/Cofre 2-de-3/.test(abaNoPasso6), `salto também troca a tela (${abaNoPasso6})`);

  // teclado
  await ev('return document.dispatchEvent(new KeyboardEvent("keydown",{key:"ArrowRight",bubbles:true})) || window.dispatchEvent(new KeyboardEvent("keydown",{key:"ArrowRight"})), 1;');
  await espera(350);
  ok(await ev('return __t.tem("9 de 11")'), 'seta direita avança');
  await ev('return window.dispatchEvent(new KeyboardEvent("keydown",{key:"ArrowLeft"})), 1;');
  await espera(350);
  ok(await ev('return __t.tem("8 de 11")'), 'seta esquerda volta');
  await ev('return window.dispatchEvent(new KeyboardEvent("keydown",{key:"Escape"})), 1;');
  await espera(350);
  ok(await ev('return __t.conta(".tour") === 0'), 'Escape fecha o tour');

  // "pular por agora" não persiste; "não mostrar de novo" persiste
  await ev(`localStorage.removeItem('raizes-tour-v1'); return 1;`);
  await cdp('Page.reload', {});
  await espera(1200);
  await ev(HELPERS + ' return 1;');
  ok(await ev('return __t.conta(".tour") === 1'), 'volta a abrir sozinho se o registro for apagado');
  await ev('return __t.clicar(".tour-nunca", "Pular por agora")');
  await espera(350);
  ok(await ev('return __t.conta(".tour") === 0'), '"Pular por agora" fecha');
  ok(await ev(`return localStorage.getItem('raizes-tour-v1') === null`), '"Pular por agora" NÃO marca como visto');
  await cdp('Page.reload', {});
  await espera(1200);
  await ev(HELPERS + ' return 1;');
  ok(await ev('return __t.conta(".tour") === 1'), 'por isso reabre na visita seguinte');
  await ev('return __t.clicar(".tour-nunca", "Não mostrar de novo")');
  await espera(350);
  ok(await ev(`return localStorage.getItem('raizes-tour-v1') === 'visto'`), '"Não mostrar de novo" marca como visto');

  // o tour não atrapalha a demo nem aparece no app da família
  await ev(`localStorage.removeItem('raizes-tour-v1'); return 1;`);
  await cdp('Page.reload', {});
  await espera(1200);
  await ev(HELPERS + ' return 1;');
  ok(await ev('return __t.conta(".tour") === 1'), 'tour aberto antes de iniciar a demo');
  await ev('return __t.clicar(".pn-btn", "Ver o ciclo completo")');
  await espera(900);
  ok(await ev('return __t.conta(".tour") === 0'), 'iniciar a demo guiada fecha o tour');
  ok(await ev('return __t.conta(".demo-narrador") === 1'), 'narrador da demo assume a tela');
  await ev('return __t.clicar(".demo-parar")');
  await espera(400);

  await irParaPrimeiraVisita(ALVO + '/#/familia');
  ok(await ev('return __t.conta(".fam-tela.standalone") === 1'), 'rota da família carrega');
  ok(await ev('return __t.conta(".tour") === 0'), 'tour do painel NÃO aparece no app da família');

  /* ---------- 1. carga inicial e dashboard ---------- */
  secao('1. Carga inicial · Dashboard');
  await irPara(ALVO + '/#/painel');
  ok(await ev('return __t.conta(".tour") === 0'), 'visitante que já viu o tour entra direto no painel');
  ok(await ev('return __t.tem("Para onde foi cada real de setembro")'), 'Dashboard renderiza');
  ok(await ev('return __t.tem("Raízes do Futuro")'), 'cabeçalho presente');
  ok(await ev('return !__t.tem("Boipeba")'), 'cabeçalho não amarra o projeto a um lugar');
  ok(await ev('return __t.tem("Solana")'), 'menciona Solana');
  /* O donut virou barra horizontal: comparar fatias de pizza é mais difícil
     do que comparar comprimentos, e a legenda ao lado obrigava a ir e voltar
     entre cor e nome. O que se afirma continua sendo o mesmo: há um gráfico de
     quilos por semana e um de receita por fonte, cada um com mais de uma
     série. */
  ok(await ev('return __t.conta(".pn-flow .vg-div-seg") === 5'), 'divisão do dinheiro: origem (2 blocos) e destino (3 blocos)');
  ok(await ev('return __t.conta(".vg-bars .vg-bar") === 8'), 'barras: uma por semana, agosto e setembro');
  ok(await ev('return __t.conta(".vg-kpi") === 4'), 'quatro indicadores, cada um com a sua fonte');
  ok(await ev('return __t.tem("Ver o ciclo completo")'), 'botão do modo demo presente');
  ok(await ev('return __t.conta("nav.pn-journey button") === 8'), '8 telas no menu (Cadastro e App da Família viram subabas)');

  /* ---------- 2. cofre multisig ---------- */
  secao('2. Cofre multisig — assinaturas 2-de-3');
  ok(await ev('return __t.clicar("nav.pn-journey button", "Cofre 2-de-3")'), 'abre a aba do cofre');
  await espera(350);
  ok(await ev('return __t.tem("Ninguém mexe no dinheiro sozinho")'), 'título novo do cofre');
  ok(await ev('return /proposta #\\d+/.test(__t.txt())'), 'proposta de exemplo da seed aparece');
  ok(await ev('return __t.conta(".pn-signatario") === 3'), '3 signatários listados');
  ok(await ev('return __t.tem("Equipe de território") && __t.tem("Verificação ambiental") && __t.tem("Representante Comunitário")'), 'os 3 nomes corretos');
  ok(await ev('return __t.conta(".pn-signatario.assinou") === 1'), '1 assinatura já coletada na seed');
  ok(await ev('return __t.tem("1 de 2 assinaturas")'), 'contador mostra 1 de 2');
  ok(await ev('return __t.tem("Assinar como Verificação ambiental")'), 'botão "Assinar como [nome]" presente');
  ok(await ev('return __t.conta(".pn-avatar") === 3'), 'os 3 signatários têm avatar/chip');

  await ev('return __t.clicar(".pn-signatario button", "Assinar como Verificação ambiental")');
  await espera(700);
  ok(await ev('return __t.tem("cofre executou a transferência")'), 'ao atingir 2/3 executa com animação');
  ok(await ev('return __t.conta(".pn-proposta.executando") === 1'), 'card recebe a classe de execução');
  ok(await ev('return __t.tem("já liberado às famílias")'), 'KPI de liberado presente');

  /* ---------- 3. explorador de transações ---------- */
  secao('3. Explorador de transações estilo Solana');
  ok(await ev('return __t.tem("Explorador de transações")'), 'seção do explorador');
  ok(await ev('return __t.conta(".pn-tx") > 5'), 'lista de transações renderizada');
  ok(await ev('return __t.tem("LIBERAÇÃO") && __t.tem("PROPOSTA") && __t.tem("ASSINATURA")'), 'tipos PROPOSTA/ASSINATURA/LIBERAÇÃO visíveis');
  ok(await ev('return __t.conta(".pn-tx-slot b") > 5'), 'cada transação mostra o slot');
  ok(await ev('return /[1-9A-HJ-NP-Za-km-z]{10}…[1-9A-HJ-NP-Za-km-z]{10}/.test(__t.txt())'), 'signature truncada em base58');
  ok(!(await ev('return /0x[0-9a-f]{16}/.test(__t.txt())')), 'nenhum hash no formato 0x antigo');

  await ev('return __t.clicar(".pn-tx")');
  await espera(400);
  ok(await ev('return __t.conta(".modal") === 1'), 'clique abre o modal de detalhes');
  ok(await ev('const t = __t.txt().toLowerCase(); return t.includes("signature") && t.includes("transação anterior")'),
    'modal mostra signature e a anterior (cadeia)');
  ok(await ev('return __t.tem("Taxa") && __t.tem("SOL")'), 'modal mostra a taxa em SOL');
  ok(await ev('return __t.tem("Finalizada")'), 'modal mostra status finalizada');
  /* A signature saiu do parágrafo selecionável e virou chip com botão de
     copiar. O texto completo continua em tela: é o que esta linha mede. */
  const sigs = await ev('return [...document.querySelectorAll(".pn-bloco-det .pn-hashchip > span")].map(e => e.innerText.trim().length)');
  ok(sigs.length >= 2 && sigs.every(n => n === 88), `signatures completas com 88 chars (${sigs.join(', ')})`);
  await ev('return __t.clicar(".modal-x")');
  await espera(300);
  ok(await ev('return __t.conta(".modal") === 0'), 'modal fecha');
  await ev('return __t.clicar(".pn-filtro", "RECEITA")');
  await espera(300);
  ok(await ev('return __t.conta(".pn-filtro.on") === 1'), 'filtro por tipo funciona');

  /* ---------- 4. mercado e split animado ---------- */
  secao('4. Mercado — animação do split 60/25/15');
  await ev('return __t.clicar("nav.pn-journey button", "Mercado")');
  await espera(350);
  ok(await ev('return __t.tem("Nenhuma venda nesta sessão")'), 'estado vazio orientado antes da 1ª venda');
  await ev('return __t.clicar(".pn-prod button", "Comprar")');
  await espera(300);
  ok(await ev('return __t.conta(".pn-split-anim") === 1'), 'animação do split aparece após a venda');
  ok(await ev('return __t.conta(".pn-split-linha") === 3'), '3 barras (60/25/15)');
  ok(await ev('return __t.tem("Renda direta") && __t.tem("Fundo Infância") && __t.tem("Operação")'), 'os 3 destinos rotulados');
  /* O NÚMERO NÃO PODE DEPENDER DA ANIMAÇÃO.
     requestAnimationFrame não roda em aba de segundo plano, janela encoberta ou
     economia de bateria. Enquanto o contador só avançava por quadro, ele ficava
     preso no valor inicial — R$ 0,00 aqui, e o saldo ANTIGO na tela da família
     depois de um saque. Foi esta suíte que pegou: falhou num momento em que a
     janela estava encoberta, e a leitura fácil seria "teste instável".

     A afirmação antiga era "os contadores animam", que é ENFEITE e depende do
     ambiente — afirmar enfeite é o que tornava a suíte instável. O que se afirma
     agora é o valor, e ele vale com ou sem quadros. Quando o ambiente não
     entrega quadros, estas mesmas linhas passam a ser a prova do caminho de
     fallback. */
  await ev('window.__q = 0; requestAnimationFrame(function () { window.__q++; }); return true');
  await espera(200);
  const temQuadros = await ev('return window.__q > 0');
  const v1 = await ev('return document.querySelectorAll(".pn-split-valor")[0].innerText');
  await espera(900);
  const v2 = await ev('return document.querySelectorAll(".pn-split-valor")[0].innerText');
  if (temQuadros) {
    ok(v1 !== v2, `contadores animam ("${v1}" → "${v2}")`);
  } else {
    console.log('    · sem quadros de animação neste ambiente — o movimento não é');
    console.log('      observável, e as afirmações abaixo passam a cobrir o fallback');
    console.log('      que garante o valor certo sem rAF (ui.jsx, Mercado.jsx).');
  }
  await espera(900);
  ok(await ev('return __t.tem("Divisão executada por código, no instante da venda")'), 'animação conclui');
  /* A tela não pode atribuir o split a um contrato: ele é código do app. O que é
     garantido on-chain é a liberação do fundo (2-de-3), na aba Cofre. */
  ok(await ev('return !__t.tem("Divisão executada pelo contrato")'), 'não atribui o split a um contrato inexistente');
  ok(await ev('return document.querySelectorAll(".pn-split-valor")[0].innerText.includes("48,00")'), '60% de R$ 80 = R$ 48,00');

  /* O fallback sem rAF é exercido de propósito na seção 16, no fim da suíte:
     provar isso exige uma venda nova, e uma venda a mais aqui mexe na renda que
     as seções seguintes conferem (foi o que aconteceu — quebrou o saldo da
     família na seção 8). */

  /* ---------- 5. coleta e validação ---------- */
  secao('5. Coletor → Validação');
  await ev('return __t.clicar("nav.pn-journey button", "Coleta")');
  await espera(300);
  await ev('return __t.preencher(".pn-card input", "Seu Zé", 0)');
  await ev('return __t.preencher(".pn-card input[type=number]", "31")');
  await ev('return __t.preencher(".pn-card input", "Praia de Moreré", 2)');
  await espera(200);
  ok(await ev('return __t.clicar(".pn-card .pn-btn", "Enviar para validação") === true'), 'formulário habilita e envia');
  await espera(400);
  ok(await ev('return __t.tem("Coleta de 31 kg enviada")'), 'toast "Coleta enviada ✔"');
  ok(await ev('return __t.tem("Seu Zé")'), 'coleta aparece na tabela');

  await ev('return __t.clicar("nav.pn-journey button", "Validação")');
  await espera(350);
  ok(await ev('return __t.tem("31 kg")'), 'coleta pendente listada para validação');
  await ev('return __t.clicar(".pn-item-validar button", "Validar pelos critérios de verificação")');
  await espera(500);
  ok(await ev('return __t.tem("Transação registrada no slot")'), 'toast global "Transação registrada no slot N"');
  await ev('return __t.clicar(".pn-btn", "Consolidar coletas validadas")');
  await espera(450);
  ok(await ev('return __t.tem("Relatório de Circularidade emitido")'), 'relatório emitido com toast');

  /* ---------- 6. comprovação → proposta ---------- */
  secao('6. Comprovação da família → proposta no cofre');
  // o seed não deixa nenhuma comprovação pendente de validação: a família envia uma agora
  await ev('return __t.abrirSubaba("Família (operação)")');
  await espera(400);
  ok(await ev('return __t.clicar(".pn-card .pn-btn", "Enviar comprovação") === true'), 'família envia a comprovação pela visão da operação');
  await espera(450);
  ok(await ev('return __t.tem("em validação")'), 'condição passa a "em validação"');

  await ev('return __t.clicar("nav.pn-journey button", "Validação")');
  await espera(400);
  ok(await ev('return /Consulta pediátrica|Frequência escolar/.test(__t.txt())'), 'comprovação aparece para validação');
  ok(await ev('return __t.tem("Livre no cofre para novas propostas")'), 'mostra saldo livre do cofre');
  await ev('return __t.clicar(".pn-item-validar button", "criar proposta no cofre")');
  await espera(500);
  ok(await ev('return __t.tem("Proposta criada no cofre")'), 'toast: proposta criada');
  await ev('return __t.clicar("nav.pn-journey button", "Cofre 2-de-3")');
  await espera(400);
  ok(await ev('return __t.conta(".pn-proposta") >= 1'), 'nova proposta aparece no cofre');
  ok(await ev('return __t.tem("0 de 2 assinaturas")'), 'nasce com 0 de 2 assinaturas');

  /* ---------- 7. app da família ---------- */
  secao('7. App da Família — entrada, saldo, compromissos, extrato');
  // seção autocontida: estado limpo, para a família ainda ter um compromisso pendente
  await irPara(ALVO + '/#/painel');
  const cliqueAba = await ev('return __t.abrirAppFamilia()');
  await espera(500);
  ok(cliqueAba === true, 'abre a aba do App da Família');
  ok(await ev('return __t.conta(".moldura-celular") === 1'), 'renderiza numa única moldura de celular');
  /* O Tuca era um emoji de caranguejo. Virou ícone de traço, então o que se
     afirma agora é o símbolo do sprite, e não um caractere que muda de desenho
     conforme o aparelho. */
  ok(await ev(`return __t.conta(".mascote-bicho") >= 1
    && !!document.querySelector('.mascote-bicho use[href="#i-caranguejo"]')`),
  'mascote caranguejo presente');
  ok(await ev('return __t.txt().toLowerCase().includes("escolha sua família")'), 'mascote orienta a entrada');
  ok(await ev('return __t.txt().toLowerCase().includes("quem é você")'), 'seleção de família na entrada');

  // entra como a primeira família (que já tem conta)
  const famAlvo = await ev(`
    const s = JSON.parse(localStorage.getItem('raizes-mvp-v2'));
    const f = s.familias.find(x => x.carteira);
    return { id: f.id, nome: f.resp, saldo: f.saldo };
  `);
  await ev(`return __t.preencher(".fam-entrada select", ${famAlvo.id})`);
  await espera(300);

  /* ---- PIN de verdade ----
     A família da seed não tem PIN: no primeiro acesso ela CRIA um (dois campos,
     com confirmação), e depois ele é conferido. Antes o teste digitava qualquer
     coisa porque a tela aceitava qualquer coisa. */
  ok(await ev('return __t.txt().toLowerCase().includes("escolha seu pin")'), 'primeiro acesso pede para CRIAR o PIN');
  ok(await ev('return __t.conta(".fam-entrada input[type=password]") === 2'), 'com campo de confirmação');

  // PIN fácil é recusado — é o primeiro palpite de qualquer pessoa
  await ev('return __t.preencher(".fam-entrada input[type=password]", "1111", 0)');
  await ev('return __t.preencher(".fam-entrada input[type=password]", "1111", 1)');
  await espera(200);
  await ev('return __t.clicar(".fam-entrada button.acao", "Criar meu PIN")');
  await espera(350);
  ok(await ev('return __t.txt().toLowerCase().includes("menos fácil de adivinhar")'), 'recusa PIN óbvio (1111)');

  // confirmação diferente é recusada
  await ev('return __t.preencher(".fam-entrada input[type=password]", "8317", 0)');
  await ev('return __t.preencher(".fam-entrada input[type=password]", "8318", 1)');
  await espera(200);
  await ev('return __t.clicar(".fam-entrada button.acao", "Criar meu PIN")');
  await espera(350);
  ok(await ev('return __t.txt().toLowerCase().includes("não são iguais")'), 'recusa quando a confirmação não bate');

  // cria de verdade
  await ev('return __t.preencher(".fam-entrada input[type=password]", "8317", 0)');
  await ev('return __t.preencher(".fam-entrada input[type=password]", "8317", 1)');
  await espera(200);
  ok(await ev('return __t.clicar(".fam-entrada button.acao", "Criar meu PIN") === true'), 'cria o PIN e entra');
  await espera(600);

  const pinGuardado = await ev(`
    const s = JSON.parse(localStorage.getItem('raizes-mvp-v2'));
    const f = s.familias.find(x => x.id === ${famAlvo.id});
    return { temHash: !!f.pin?.hash, tamanho: f.pin?.hash?.length || 0,
             emClaro: JSON.stringify(f.pin).includes('8317') };
  `);
  ok(pinGuardado.temHash && pinGuardado.tamanho === 64, `guarda SHA-256 do PIN (${pinGuardado.tamanho} chars)`);
  ok(!pinGuardado.emClaro, 'e nunca o PIN em claro');
  ok(await ev('return __t.tem("Você tem")'), 'Entrar habilita com família + PIN');

  ok(await ev('return __t.tem("Você tem")'), 'saldo apresentado em linguagem simples');
  ok(await ev('return __t.conta(".saldo-numero") === 1'), 'saldo em destaque');
  ok(await ev('return __t.tem("disponível para retirar agora")'), 'deixa claro que o dinheiro é retirável');
  ok(await ev('return __t.tem("Retirar dinheiro")'), 'botão principal de retirada');
  ok(await ev('return __t.tem("Compromissos do mês")'), 'seção de compromissos');
  ok(await ev('return __t.conta(".compromisso") >= 1'), 'compromissos como cards');
  ok(await ev('return __t.tem("Enviar foto do comprovante")'), 'botão de envio de foto');
  ok(await ev('return __t.tem("Extrato")'), 'seção de extrato');
  ok(await ev('return __t.tem("Falar com a equipe do Raízes")'), 'botão flutuante de ajuda');
  ok(await ev('return __t.tem("Bônus de julho")'), 'extrato em linguagem simples ("Bônus de julho — vacinação em dia")');
  ok(await ev('return !__t.tem("Fundo Infância")'), 'extrato não usa o jargão do programa');

  // "Decaf" fica de fora da lista: é o nome do aplicativo que a família usa (como o nome de um banco),
  // não jargão cripto — e a escolha por ele é explícita no onboarding
  const jargao = await ev(`
    const el = document.querySelector('.fam-tela');
    const t = (el ? el.innerText : '').toLowerCase();
    return ['wallet','token','blockchain','seed phrase','on-chain','hash','multisig','base58',
            'signature','solana','cred','brz','cripto','carteira','slot','ledger','smart contract']
      .filter(p => t.includes(p));
  `);
  ok(jargao.length === 0, `zero jargão cripto dentro de .fam-tela${jargao.length ? ' — encontrado: ' + jargao.join(', ') : ''}`);

  /* o saldo agora soma DUAS origens: bônus (condicional) e renda do trabalho
     (incondicional, que o app escondia). Conferir um valor fixo aqui voltaria a
     tratar as duas como a mesma coisa — a asserção passa a ser a separação. */
  const saldoTxt = await ev('return document.querySelector(".saldo-numero").innerText');
  const origem = await ev(`
    const s = JSON.parse(localStorage.getItem('raizes-mvp-v2'));
    const f = s.familias.find(x => x.id === ${famAlvo.id});
    const renda = f.extrato.filter(e => e.tipo === 'renda').reduce((a, e) => a + e.valor, 0);
    const bonus = f.extrato.filter(e => e.tipo !== 'renda' && e.valor > 0).reduce((a, e) => a + e.valor, 0);
    return { renda, bonus, saldo: f.saldo };
  `);
  ok(/R\$/.test(saldoTxt) && origem.saldo > 0, `saldo em reais destacado (${saldoTxt})`);
  ok(origem.renda > 0, `a renda do próprio trabalho aparece na conta (${origem.renda})`);
  ok(origem.bonus > 0, `e o bônus também (${origem.bonus})`);
  ok(Math.abs(origem.renda + origem.bonus - origem.saldo) < 0.011, 'e a soma das duas origens é o saldo');
  ok(await ev('return __t.tem("do seu trabalho") && __t.tem("sempre seu")'),
    'a tela separa o que é do trabalho (incondicional) do que é bônus');
  ok(await ev('return __t.tem("trabalho") && __t.conta(".tag-origem.trabalho") >= 1'),
    'e o extrato etiqueta cada linha pela origem');

  // o botão abre um seletor de arquivo de verdade (evidencia.js calcula SHA-256
  // no aparelho); aqui simulamos a escolha da foto
  await ev('return __t.clicar(".compromisso button", "Enviar foto do comprovante")');
  await espera(400);
  const comprovante = await ev(`
    return (async () => {
      const input = document.querySelector('input[type=file]');
      if (!input) return 'sem-input';
      const dt = new DataTransfer();
      dt.items.add(new File([new Uint8Array([7, 7, 7, 42])], 'carteirinha.jpg', { type: 'image/jpeg' }));
      input.files = dt.files;
      input.dispatchEvent(new Event('change', { bubbles: true }));
      return 'ok';
    })();
  `);
  ok(comprovante === 'ok', 'seletor de arquivo presente para a foto do comprovante');
  await espera(900);
  ok(await ev('return __t.tem("Comprovante protegido e enviado")'), 'calcula o hash e confirma o envio');
  ok(await ev('return __t.tem("em análise")'), 'badge muda para "em análise"');
  ok(await ev('return __t.tem("comprovante protegido · código")'), 'mostra o código da evidência sem expor a foto');
  const evid = await ev(`
    const s = JSON.parse(localStorage.getItem('raizes-mvp-v2'));
    const c = s.familias.flatMap(f => f.condicoes).find(x => x.evidHash);
    return c ? { hash: c.evidHash, arquivo: c.arquivo } : null;
  `);
  ok(evid && /^[0-9a-f]{64}$/.test(evid.hash), `guarda SHA-256 real de 64 hex (${evid?.hash?.slice(0, 16)}…)`);
  ok(evid && evid.arquivo === 'carteirinha.jpg', 'guarda o nome do arquivo, não o conteúdo');

  /* ---------- 8. retirada em 2 toques ---------- */
  secao('8. Retirada em 2 toques (valor → confirmar → comprovante com QR)');
  ok(await ev('return __t.clicar(".saldo-card button.acao", "Retirar dinheiro") === true'), 'toque 1: abre a retirada');
  await espera(400);
  ok(await ev('return __t.conta(".input-valor") === 1'), 'campo de valor aparece');
  ok(await ev('return __t.txt().toLowerCase().includes("quanto você quer retirar")'), 'pergunta o valor em linguagem simples');
  ok(await ev('return __t.conta(".atalhos-valor button") === 3'), 'atalhos de valor (25% / 50% / Tudo)');
  await ev('return __t.clicar(".atalhos-valor button", "Tudo")');
  await espera(300);
  ok(await ev('return __t.conta(".valor-confirma") === 1'), 'mostra o valor escolhido para confirmação');
  ok(await ev('return __t.clicar("button.acao", "Confirmar Pix") === true'), 'toque 2: confirma');
  await espera(600);
  ok(await ev('return __t.tem("Pix enviado!")'), 'comprovante simulado aparece');
  ok(await ev('return __t.conta(".qr") === 1'), 'comprovante traz QR code');
  ok(await ev('return __t.conta(".qr rect") > 40'), 'QR desenhado em SVG puro');
  ok(await ev('return __t.tem("sem custo para a família")'), 'comprovante deixa claro que não há taxa');
  await ev('return __t.clicar(".recibo button.acao", "Voltar")');
  await espera(500);
  const saldoDepois = await ev('const n = document.querySelector(".saldo-numero"); return n ? n.innerText : "(sem saldo em tela)";');
  /* "Tudo" tem de esvaziar de verdade. O atalho usava Math.floor e deixava
     centavos presos (R$ 0,14 no primeiro teste com renda rateada por quilo) —
     a pessoa toca em Tudo, ve que sobrou dinheiro e conclui que o app comeu um
     trocado. Nao ha nada mais caro que isso na confianca de quem recebe pouco. */
  ok(/R\$\s?0,00/.test(saldoDepois), `saldo zerado após a retirada, sem centavo preso (${saldoDepois})`);
  ok(await ev('return __t.tem("Retirada pelo Pix")'), 'extrato registra a retirada em linguagem simples');

  /* ---------- 9. ajuda ---------- */
  secao('9. Ajuda — equipe do Raízes (WhatsApp simulado)');
  ok(await ev('return __t.clicar(".fab-ajuda") === true'), 'botão flutuante abre a conversa');
  await espera(400);
  ok(await ev('return __t.conta(".zap") === 1'), 'conversa simulada aparece');
  ok(await ev('return __t.tem("Equipe do Raízes, atendimento")'), 'identifica o atendimento');
  ok(await ev('return __t.conta(".zap-msg.digitando") === 1'), 'mostra o agente digitando');
  await espera(1700);
  ok(await ev('return __t.conta(".zap-msg.digitando") === 0'), 'resposta chega e o "digitando" sai');
  ok(await ev('return __t.tem("Enviar foto do comprovante")'), 'agente orienta o próximo passo');
  await ev('return __t.clicar("button.acao", "Fechar conversa")');
  await espera(300);
  ok(await ev('return __t.conta(".zap") === 0'), 'conversa fecha');

  /* ---------- 10. onboarding gamificado ---------- */
  secao('10. Onboarding gamificado (família sem conta)');
  await irPara(ALVO + '/#/painel');
  await ev('return __t.abrirAppFamilia()');
  await espera(400);
  const semConta = await ev(`
    const s = JSON.parse(localStorage.getItem('raizes-mvp-v2'));
    const f = s.familias.find(x => !x.carteira);
    return { id: f.id, nome: f.resp };
  `);
  await ev(`return __t.preencher(".fam-entrada select", ${semConta.id})`);
  await espera(300);
  /* esta família também não tem PIN ainda: cria na entrada, como a de cima */
  await ev('return __t.preencher(".fam-entrada input[type=password]", "5274", 0)');
  await ev('return __t.preencher(".fam-entrada input[type=password]", "5274", 1)');
  await espera(250);
  await ev('return __t.clicar(".fam-entrada button.acao", "Criar meu PIN")');
  await espera(700);

  ok(await ev('return __t.conta(".fam-onb") === 1'), `família sem conta (${semConta.nome}) cai no onboarding`);
  ok(await ev('return __t.tem("Missão 1 de 4")'), 'barra de progresso indica missão 1 de 4');
  ok(await ev('return __t.conta(".progresso-fill") === 1'), 'barra de progresso presente');
  ok(await ev('return __t.conta(".missao-passo") === 4'), '4 missões na trilha');
  ok(await ev('return __t.tem("Escolher onde guardar") && __t.tem("Meu PIN") && __t.tem("Meus compromissos") && __t.tem("Como retirar")'), 'as 4 missões sequenciais');
  ok(await ev('return __t.conta(".balao") === 1'), 'mascote com balão de fala');
  ok(await ev('return __t.tem("caranguejo do mangue")'), 'mascote se apresenta como caranguejo do mangue');
  ok(await ev('return __t.tem("cofre digital que ninguém pode desviar")'), 'explica o conceito em 1 frase');

  // missão 1: escolher onde guardar (Decaf ou conta que já tem)
  ok(await ev('return __t.conta(".btn-conexao") === 2'), 'oferece as 2 opções de onde guardar');
  ok(await ev('return __t.tem("Conectar com Decaf") && __t.tem("recomendado")'), 'Decaf marcada como recomendada');
  ok(await ev('return __t.tem("Já tenho uma conta digital")'), 'segunda opção sem jargão cripto');
  ok(await ev('return __t.clicar(".fam-onb button.acao", "Missão cumprida") === "desabilitado"'), 'não avança sem escolher');
  await ev('return __t.clicar(".btn-conexao", "Conectar com Decaf")');
  await espera(300);
  ok(await ev('return __t.conta(".btn-conexao.sel") === 1'), 'opção escolhida fica destacada');
  ok(await ev('return __t.clicar(".fam-onb button.acao", "Missão cumprida") === true'), 'missão 1 conclui');
  await espera(300);
  ok(await ev('return __t.conta(".medalha-voa") === 1'), 'estrela ao concluir a missão');
  await espera(900);
  ok(await ev('return __t.tem("Missão 2 de 4")'), 'avança para a missão 2');
  ok(await ev('return __t.conta(".missao-passo.feita") === 1'), 'missão 1 marcada como feita');

  // missão 2: PIN
  /* A missão 2 deixou de PEDIR um PIN: a família já criou o dela na entrada, e
     agora ele é conferido de verdade. Pedir outro aqui daria dois segredos para
     a mesma conta. A missão passou a explicar como o PIN funciona. */
  ok(await ev('return __t.tem("já está guardado neste celular")'), 'missão 2 confirma o PIN que já existe');
  ok(await ev('return __t.pin() === 0'), 'e não pede um segundo PIN');
  ok(await ev('return __t.tem("Ninguém do projeto consegue ver")'), 'explica que ninguém do projeto vê o PIN');
  ok(await ev('return __t.tem("destrava pessoalmente")'), 'e como funciona a recuperação (presencial)');
  await espera(300);
  ok(await ev('return __t.clicar(".fam-onb button.acao", "meu PIN está pronto") === true'), 'missão 2 conclui');
  await espera(1200);
  ok(await ev('return __t.tem("Missão 3 de 4")'), 'avança para a missão 3');
  ok(await ev('return __t.conta(".lista-compromissos li") >= 2'), 'missão 3 lista os compromissos');
  ok(await ev('return __t.tem("guardado para você")'), 'missão 3 reforça que o bônus não se perde');

  await ev('return __t.clicar(".fam-onb button.acao", "Entendi")');
  await espera(1200);
  ok(await ev('return __t.tem("Missão 4 de 4")'), 'avança para a missão 4');
  ok(await ev('return __t.conta(".passo-a-passo > div") === 3'), 'missão 4 mostra o passo a passo do saque');

  ok(await ev('return __t.clicar(".fam-onb button.acao", "Criar minha conta") === true'), 'missão 4 cria a conta');
  await espera(900);
  ok(await ev('return __t.tem("Família Raízes do Futuro")'), 'badge final concedido');
  ok(await ev('return __t.conta(".badge-medalha") === 1'), 'medalha 🏅 exibida');
  ok(await ev('return __t.conta(".confete span") > 20'), 'confete em CSS puro');
  ok(await ev('return __t.tem("Conta da família criada")'), 'toast de conta criada');
  ok(await ev('return __t.tem("Concluído")'), 'barra de progresso chega a 100%');
  const contaCriada = await ev(`
    const s = JSON.parse(localStorage.getItem('raizes-mvp-v2'));
    const f = s.familias.find(x => x.id === ${semConta.id});
    return { tem: !!f.carteira, provider: f.carteira?.provider, rede: f.carteira?.rede, chars: f.carteira?.end.length };
  `);
  ok(contaCriada.tem && contaCriada.provider === 'Decaf' && contaCriada.rede === 'Solana' && contaCriada.chars === 44,
    `conta criada de fato (provider ${contaCriada.provider}, rede ${contaCriada.rede}, endereço de ${contaCriada.chars} chars)`);

  await ev('return __t.clicar(".fam-onb button.acao", "Abrir minha conta")');
  await espera(600);
  ok(await ev('return __t.tem("Você tem")'), 'abre a conta ao final');
  /* esta família passa a ter renda no extrato assim que uma venda usa o material
     dela, então o extrato "vazio" só vale quando ela ainda não coletou nada */
  const extratoNovo = await ev(`
    const s = JSON.parse(localStorage.getItem('raizes-mvp-v2'));
    const f = s.familias.find(x => x.id === ${semConta.id});
    return { linhas: f.extrato.length, renda: f.extrato.filter(e => e.tipo === 'renda').length };
  `);
  ok(extratoNovo.linhas === 0
    ? await ev('return __t.tem("Nada por aqui ainda")')
    : extratoNovo.renda > 0,
  `extrato novo: vazio orientado, ou já com a renda do trabalho dela (${extratoNovo.linhas} linhas)`);

  /* ---------- 11. rota #/familia ---------- */
  secao('11. Rota própria #/familia (mobile-first)');
  await irPara(ALVO + '/#/familia', false);
  await espera(500);
  ok(await ev('return __t.conta(".fam-tela.standalone") === 1'), 'renderiza em modo standalone');
  ok(await ev('return __t.conta("nav.pn-journey") === 0'), 'sem as abas do painel');
  ok(await ev('return __t.conta("header.top") === 0'), 'sem o cabeçalho do painel');
  ok(await ev('return __t.tem("Voltar ao painel")'), 'link de volta ao painel');
  ok(await ev('return __t.conta(".mascote-bicho") >= 1'), 'mascote presente na rota própria');
  ok(await ev('return __t.conta(".moldura-celular") === 0'), 'na rota própria não há moldura (é o próprio celular)');
  /* O link de volta tem de LEVAR ao painel, não só existir.
     Com a landing na raiz, a asserção antiga ("hash = #/" devolve o painel)
     deixou de descrever a verdade — e o link do app da família estava indo para
     a página de apresentação com o rótulo "Voltar ao painel do projeto". Agora
     o teste clica no link de verdade, que é o que a família faria. */
  await ev('return __t.clicar(".voltar-painel")');
  await espera(700);
  ok(await ev('return __t.conta("nav.pn-journey") === 1'), 'o link "Voltar ao painel" abre o painel, não a landing');
  ok(await ev('return location.hash.indexOf("painel") > -1'), 'e deixa a rota do painel na barra de endereço');

  /* A raiz abre o mapa ("Explorar a ilha"), carregado sob demanda com o
     Leaflet. Espera o mapa montar em vez de um tempo fixo: em máquina lenta,
     600 ms não bastavam e a asserção lia a tela no meio da troca. */
  await ev('window.location.hash = "#/"; return 1;');
  await ev('return new Promise(r => { const t0 = Date.now(); (function f(){ if (document.querySelector(".ex") || Date.now() - t0 > 8000) r(1); else setTimeout(f, 100); })(); })');
  ok(await ev('return __t.conta("nav.pn-journey") === 0 && __t.conta(".ex") === 1'), 'a raiz não é mais o painel (abre o mapa)');

  /* ---------- 12. modo demo guiado ---------- */
  secao('12. Modo demo guiado (▶ Ver o ciclo completo)');
  await irPara(ALVO + '/#/painel');
  await espera(300);
  await ev('return __t.clicar(".pn-btn", "Ver o ciclo completo")');
  await espera(900);
  ok(await ev('return __t.conta(".demo-narrador") === 1'), 'card narrador aparece');
  ok(await ev('return __t.tem("Passo 1 de 13")'), 'narrador mostra passo atual e total');
  ok(await ev('return __t.conta(".demo-foco") >= 1'), 'elemento ativo destacado');

  const marcos = [];
  let terminou = false;
  for (let i = 0; i < 60; i++) {
    await espera(1200);
    const abaAtiva = await ev('const b = document.querySelector("nav.pn-journey button[aria-current=page]"); return b ? b.innerText.trim() : "";');
    const passo = await ev('const b = document.querySelector(".demo-narrador-topo b"); return b ? b.innerText.trim() : "";');
    if (passo && !marcos.some(m => m.passo === passo)) marcos.push({ passo, aba: abaAtiva });
    if (!(await ev('return __t.conta(".demo-narrador") === 1'))) { terminou = true; break; }
  }
  console.log('    passos: ' + marcos.map(m => `${m.passo} [${m.aba}]`).join(' → '));
  ok(marcos.length >= 10, `demo executou ${marcos.length} passos narrados (>= 10)`);
  ok(new Set(marcos.map(m => m.aba)).size >= 5, `trocou de aba automaticamente (${new Set(marcos.map(m => m.aba)).size} abas)`);
  ok(marcos.some(m => /Multisig 1/.test(m.passo)) && marcos.some(m => /Multisig 2/.test(m.passo)), 'passou pelas 2 assinaturas do multisig');
  ok(marcos.some(m => /Retirada pelo Pix/.test(m.passo)), 'passou pelo saque Pix');
  ok(marcos.some(m => /Divisão automática/.test(m.passo)), 'passou pelo split 60/25/15');
  ok(terminou, 'demo termina sozinha e o narrador desaparece');

  await espera(600);
  const fim = await ev(`
    const s = JSON.parse(localStorage.getItem('raizes-mvp-v2'));
    return { tx: s.transacoes.length, exec: s.propostas.filter(p => p.status === 'executada').length,
             liberado: s.caixas.fundoLiberado, saldo1: s.familias[0].saldo, slot: s.slot };
  `);
  console.log('    estado final: ' + JSON.stringify(fim));
  ok(fim.tx > 10, `demo gerou ${fim.tx} transações`);
  ok(fim.exec >= 1, 'demo executou ao menos 1 proposta multisig');
  ok(fim.liberado >= 60, 'demo liberou bônus para a família');
  ok(fim.saldo1 === 0, 'demo terminou com o saque feito');

  /* ---------- 13. resetar demo ---------- */
  secao('13. Resetar demo com os campos novos');
  await ev('window.confirm = () => true; return 1;');
  /* os controles de simulação moram num painel retrátil no rodapé, para a tela
     principal não parecer uma demo. <details> fechado não renderiza texto, então
     o teste abre o painel antes — como a pessoa faria. */
  ok(await ev('return __t.conta("footer .painel-config") === 1'), 'controles de simulação em painel retrátil');
  ok(await ev('return !__t.tem("Resetar demo")'), 'e ficam fora da tela enquanto fechado');
  await ev('return document.querySelector("footer .painel-config").open = true, 1;');
  await espera(250);
  ok(await ev('return __t.tem("Resetar demo") && __t.tem("Modo gravação")'), 'painel aberto revela reset e gravação');
  await ev('return __t.clicar("footer button.acao", "Resetar demo")');
  await espera(700);
  const pos = await ev(`
    const s = JSON.parse(localStorage.getItem('raizes-mvp-v2'));
    const ag = s.propostas.filter(p => p.status === 'aguardando');
    return { tx: s.transacoes.length, props: s.propostas.length, aguardando: ag.length,
             assin: ag.length ? ag[0].assinaturas.length : -1,
             slot: s.slot, cofre: !!s.cofre, prov: s.familias[0].carteira.provider };
  `);
  ok(pos.tx > 5 && pos.props >= 1, `reset volta à seed (${pos.tx} tx, ${pos.props} propostas)`);
  ok(pos.aguardando === 1 && pos.assin === 1, 'seed traz 1 proposta multisig com 1 assinatura já coletada');
  ok(pos.cofre && typeof pos.slot === 'number' && pos.prov === 'Decaf', 'reset preserva cofre, slot e provider Decaf');
  ok(await ev('return __t.tem("Para onde foi cada real de setembro")'), 'app segue funcional após o reset');

  /* ---------- 14. estado antigo/inválido ---------- */
  secao('14. Estado antigo no localStorage não quebra o app');
  await ev(`localStorage.setItem('raizes-mvp-v2', JSON.stringify({ ledger: [], coletas: [], nextId: 1 })); return 1;`);
  await cdp('Page.reload', {});
  await espera(2200);
  await ev(HELPERS + ' return 1;');
  ok(await ev('return __t.tem("Para onde foi cada real de setembro")'), 'estado inválido é descartado e a seed é recriada');
  ok(await ev('return __t.conta(".pn-flow .vg-div-seg") === 5 && __t.conta(".vg-bars .vg-bar") === 8'), 'gráficos voltam a renderizar');

  /* ---------- 14a. ancoragem do relatório na Solana devnet ---------- */
  secao('14a. Ancoragem do relatório na Solana devnet');
  await irPara(ALVO + '/#/painel');
  await ev('return __t.clicar("nav.pn-journey button", "Validação")');
  await espera(900);
  ok(await ev('return __t.tem("não ancorado")'), 'relatório da seed aparece como não ancorado');
  /* O rótulo e o hash deixaram de morar na mesma linha de texto: agora são a
     chave e o valor de uma linha de ledger. Afirma-se cada um. */
  ok(await ev('return __t.tem("SHA-256") && /[0-9a-f]{12}…[0-9a-f]{12}/.test(__t.txt())'),
    'mostra o SHA-256 real do relatório');

  ok(await ev('return __t.clicar(".pn-ancoragem .pn-btn", "Ancorar na") === true'), 'abre o passo a passo');
  await espera(500);
  ok(await ev('return __t.conta(".modal") === 1'), 'modal de ancoragem abre');
  ok(await ev('return __t.conta(".modal .pn-hashchip") === 2'), 'oferece hash e comando para copiar');
  ok(await ev('return __t.tem("chave privada não entra no navegador")'), 'explica por que há etapa humana');
  const cmd = await ev('return document.querySelectorAll(".modal .pn-hashchip > span")[1].innerText');
  ok(/^node ancorar-relatorio\.mjs [0-9a-f]{64} ".+"$/.test(cmd), `comando pronto e correto (${cmd.slice(0, 42)}…)`);
  const hashApp = await ev('return document.querySelectorAll(".modal .pn-hashchip > span")[0].innerText.trim()');
  ok(/^[0-9a-f]{64}$/.test(hashApp), 'hash com 64 hexadecimais');

  // assinatura inválida é recusada antes de sujar o estado
  await ev('return __t.preencher(".modal input", "isso-nao-e-assinatura")');
  await espera(300);
  ok(await ev('return __t.tem("não parece uma assinatura Solana")'), 'recusa assinatura mal formada');
  ok(await ev('return __t.clicar(".modal .pn-btn", "Registrar ancoragem") === "desabilitado"'), 'botão bloqueado enquanto inválida');

  // a assinatura de verdade, da transação que ancoramos na devnet
  const SIG_REAL = '32236oNENMrvKmfp5e62Asi7Uxf7DabAiJynAeLc5JE6hVDWmEeRUYMJjGspJgt9UadUVKiUVzgKicc1F9LqDN6w';
  await ev(`return __t.preencher(".modal input", ${JSON.stringify(SIG_REAL)})`);
  await espera(400);
  ok(await ev('return __t.tem("conferir no explorer")'), 'oferece conferir antes de registrar');
  ok(await ev('return __t.clicar(".modal .pn-btn", "Registrar ancoragem") === true'), 'registra a ancoragem');
  await espera(700);

  ok(await ev('return __t.tem("ancorado na Solana devnet")'), 'selo de ancorado aparece');
  ok(await ev('return __t.tem("registro real")'), 'marcado como registro real, distinto do simulado');
  const linkAncora = await ev(`return [...document.querySelectorAll('a[href*="explorer.solana.com"]')].map(a => a.href)[0] || null;`);
  ok(typeof linkAncora === 'string' && linkAncora.includes(SIG_REAL), 'link aponta para a transação real no explorer');

  const guardado = await ev(`
    const s = JSON.parse(localStorage.getItem('raizes-mvp-v2'));
    const r = s.relatorios.find(x => x.ancoragem);
    const tx = s.transacoes.filter(t => t.tipo === 'ANCORAGEM');
    return r ? { rede: r.ancoragem.rede, hash: r.ancoragem.hash, txId: r.ancoragem.txId, txs: tx.length, real: tx[0]?.real } : null;
  `);
  ok(guardado?.rede === 'Solana devnet' && guardado.txId === SIG_REAL, 'guarda rede e assinatura corretas');
  ok(guardado?.hash === hashApp, 'o hash guardado é o mesmo que o app exibiu');
  ok(guardado?.txs === 1 && guardado.real === true, 'gera transação ANCORAGEM marcada como real');

  await ev('return __t.clicar("nav.pn-journey button", "Cofre 2-de-3")');
  await espera(600);
  ok(await ev('return __t.tem("ANCORAGEM")'), 'a ancoragem aparece no explorador de transações');

  /* ---------- 14b. QR de rastreio do produto ---------- */
  secao('14b. QR de rastreio do produto (jornada da peça)');
  await irPara(ALVO + '/#/painel');
  await ev('return __t.clicar("nav.pn-journey button", "Mercado")');
  await espera(600);

  // a luminária da seed já foi vendida, então tem código e QR de verdade
  ok(await ev('return __t.clicar(".pn-prod .pn-link", "rastrear origem") === true'),
    'abre o rastreio da peça já vendida');
  await espera(600);
  const codigo = await ev('const e = document.querySelector(".pn-etiqueta"); return e ? e.innerText.trim() : null;');
  ok(/^RF-[2-9A-HJ-NP-Z]{4}$/.test(codigo || ''), `código curto sem caracteres ambíguos (${codigo})`);
  ok(await ev('return __t.conta(".pn-rastreio-qr svg.qr") === 1'), 'QR renderizado como SVG');
  ok(await ev('return __t.tem("Este QR é de verdade")'), 'afirma o que o QR realmente faz');

  // prova independente: o QR da tela decodifica para a URL pública
  const carregouDec = await ev(`
    return new Promise(res => {
      if (typeof jsQR === 'function') return res('ja');
      const s = document.createElement('script');
      s.src = 'https://cdn.jsdelivr.net/npm/jsqr@1.4.0/dist/jsQR.js';
      s.onload = () => res('ok'); s.onerror = () => res('erro');
      document.head.appendChild(s);
    });
  `);
  if (carregouDec === 'erro') {
    console.log('  ⏭️  sem internet: pulada a decodificação independente do QR');
  } else {
    const lido = await ev(`
      return (async () => {
        const svg = document.querySelector('.pn-rastreio-qr svg.qr');
        const xml = new XMLSerializer().serializeToString(svg);
        const img = new Image();
        img.src = 'data:image/svg+xml;base64,' + btoa(unescape(encodeURIComponent(xml)));
        await img.decode();
        const L = 400;
        const cv = document.createElement('canvas'); cv.width = cv.height = L;
        const cx = cv.getContext('2d');
        cx.fillStyle = '#fff'; cx.fillRect(0, 0, L, L);
        cx.imageSmoothingEnabled = false;
        cx.drawImage(img, 0, 0, L, L);
        const d = cx.getImageData(0, 0, L, L);
        const r = jsQR(d.data, d.width, d.height);
        return r ? r.data : null;
      })();
    `);
    ok(typeof lido === 'string' && lido.includes('#/rastreio/' + codigo),
      `QR da tela decodifica para a URL de rastreio (${lido})`);
    ok(typeof lido === 'string' && lido.startsWith('http'), 'a URL no QR é absoluta (abre do celular)');
  }
  await ev('return __t.clicar(".modal-x")');
  await espera(300);

  // comprar outra peça gera um código próprio
  await ev('return __t.clicar(".pn-prod button", "Comprar")');
  await espera(600);
  const codigos = await ev(`
    const s = JSON.parse(localStorage.getItem('raizes-mvp-v2'));
    const p = s.vendas.filter(v => v.tipo === 'produto' && v.rastreio);
    return { total: p.length, unicos: new Set(p.map(v => v.rastreio)).size, origem: p[p.length - 1].origem };
  `);
  ok(codigos.total >= 2 && codigos.unicos === codigos.total, `cada peça recebe código próprio (${codigos.total} peças, ${codigos.unicos} códigos)`);
  ok(Array.isArray(codigos.origem) && codigos.origem.length > 0, 'a venda guarda as coletas de origem');

  // a página pública do turista
  await ev(`window.location.hash = '#/rastreio/' + ${JSON.stringify(codigo)}; return 1;`);
  await espera(900);
  await ev(HELPERS + ' return 1;');
  ok(await ev('return __t.conta(".rastreio-tela") === 1'), 'página pública de rastreio abre');
  ok(await ev('return __t.conta("nav.pn-journey") === 0'), 'sem painel da operação (é página de turista)');
  ok(await ev(`return __t.tem(${JSON.stringify(codigo)})`), 'mostra o código da peça');
  ok(await ev('return __t.tem("A jornada deste material")'), 'apresenta a jornada');
  ok(await ev('return __t.tem("Verificado")'), 'diz quem verificou');
  ok(await ev('return __t.tem("Para onde foi o seu dinheiro")'), 'mostra para onde foi o dinheiro');
  ok(await ev('return __t.conta(".divisao-linha") === 3'), 'divisão em 3 destinos (60/25/15)');
  ok(await ev('return __t.tem("R$ 48,00")'), '60% de R$ 80 = R$ 48,00 para quem coletou');
  ok(await ev('return __t.tem("R$ 20,00")'), '25% de R$ 80 = R$ 20,00 para o Fundo Infância');
  ok(await ev('return __t.tem("de um bônus mensal")'), 'traduz o valor em impacto para uma criança');
  ok(await ev('return /slot \\d+/.test(__t.txt())'), 'conecta com o registro da transação (slot)');

  // a página é pública: nada de família ou criança nela
  const vazou = await ev(`
    const t = document.body.innerText;
    return ['Maria de Lourdes','José Raimundo','Ana Cláudia','Vacinação','pediátrica','Matrícula','PIN']
      .filter(p => t.includes(p));
  `);
  ok(vazou.length === 0, `página pública não expõe família nem criança${vazou.length ? ' — achou: ' + vazou.join(', ') : ''}`);

  await ev(`window.location.hash = '#/rastreio/RF-ZZZZ'; return 1;`);
  await espera(700);
  await ev(HELPERS + ' return 1;');
  ok(await ev('return __t.tem("não encontrado")'), 'código inválido mostra estado vazio orientado');
  await ev(`window.location.hash = '#/'; return 1;`);
  await espera(600);

  /* ---------- 14b2. cadastro de família ---------- */
  secao('14b2. Cadastro de família (com consentimento no mesmo formulário)');
  await irPara(ALVO + '/#/painel');
  ok(await ev('return __t.abrirSubaba("Cadastro")'), 'abre a aba de Cadastro');
  await espera(600);
  await ev(HELPERS + ' return 1;');

  const antesFam = await ev(`return JSON.parse(localStorage.getItem('raizes-mvp-v2')).familias.length`);
  ok(await ev('return __t.tem("Cadastro de famílias")'), 'formulário de cadastro presente');
  ok(await ev('return /BOI-\\d{3}/.test(__t.txt())'), 'mostra o código pseudônimo que irá para a base');
  ok(await ev('return __t.tem("nome fica só neste aparelho")'), 'diz que o nome não sai do aparelho (LGPD)');
  ok(await ev('return __t.tem("Consentimento do responsável")'), 'consentimento é passo do MESMO formulário');

  /* não deve salvar sem consentimento marcado — a policy do banco recusaria e a
     fila de sincronização travaria atrás dessa linha */
  ok(await ev('return __t.clicar(".pn-btn", "Cadastrar família") === "desabilitado"'),
    'botão bloqueado antes de marcar o consentimento');

  await ev('return __t.preencher("#cad-resp", "Joana Teste da Silva")');
  await ev('return __t.preencher("#cad-criancas", "3")');
  await espera(300);
  await ev(HELPERS + ' return 1;');
  ok(await ev('return __t.tem("R$ 90,00")'), 'calcula o bônus potencial (3 × R$ 30)');
  ok(await ev('return __t.clicar(".pn-btn", "Cadastrar família") === "desabilitado"'),
    'ainda bloqueado: falta a confirmação do consentimento');

  /* alvo por id, nao posicional: a versao anterior pegava "o ultimo checkbox
     .opcao-aviso da tela" e quebrou no minuto em que o bloco de abrir o mes
     acrescentou checkboxes depois dele */
  await ev(`document.querySelector('#cad-aceito').click(); return 1;`);
  await espera(400);
  ok(await ev('return __t.clicar(".pn-btn", "Cadastrar família") === true'),
    'com o consentimento confirmado, salva');
  await espera(800);
  await ev(HELPERS + ' return 1;');

  const nova = await ev(`
    const s = JSON.parse(localStorage.getItem('raizes-mvp-v2'));
    const f = s.familias[s.familias.length - 1];
    const c = (f.consentimentos || [])[0];
    return { total: s.familias.length, resp: f.resp, criancas: f.criancas, codigo: f.codigo,
             condicoes: f.condicoes.length, saldo: f.saldo, temPin: !!f.pin, temCarteira: !!f.carteira,
             consentimento: c ? { forma: c.forma, hash: (c.termoHash || '').length, validade: c.validadeMeses } : null };
  `);
  ok(nova.total === antesFam + 1, `família criada (${antesFam} → ${nova.total})`);
  ok(nova.resp === 'Joana Teste da Silva' && nova.criancas === 3, 'com nome e número de crianças');
  ok(/^BOI-\d{3}$/.test(nova.codigo), `com código pseudônimo (${nova.codigo})`);
  ok(nova.consentimento && nova.consentimento.hash === 64,
    'e com consentimento registrado, com SHA-256 do termo');
  ok(nova.consentimento.validade === 24, 'validade de 24 meses aplicada');
  ok(nova.condicoes >= 1, `compromissos do mês criados (${nova.condicoes})`);
  ok(!nova.temCarteira && !nova.temPin, 'nasce SEM conta e SEM PIN — quem faz isso é a família');
  ok(nova.saldo === 0, 'e com saldo zero');
  ok(await ev('return __t.tem("cadastrada como")'), 'a tela confirma o cadastro com o próximo passo');
  ok(await ev(`return __t.tem("Joana Teste da Silva")`), 'e a família aparece na lista do piloto');

  /* ---- abrir o mês seguinte (o ciclo era de um mês só) ---- */
  ok(await ev('return __t.tem("Compromissos de cada mês")'), 'bloco para abrir o mês seguinte existe');
  ok(await ev('return __t.conta("#mes-abrir") === 1'), 'com seletor de mês');
  ok(await ev('return __t.conta(".pn-ficha") >= 1'), 'e escolha de quais famílias');

  /* A prévia é a nota que começa com "Vai criar". Pegá-la pela posição quebrava
     assim que outra nota aparecesse antes dela na tela, e é o que acontece
     depois de cadastrar uma família. */
  const previaAntes = await ev(`
    const n = [...document.querySelectorAll('.pn-note')].find(e => e.innerText.includes('Vai criar'));
    return n ? n.innerText : "";
  `);
  ok(/Vai criar \d+ compromisso/.test(previaAntes), `mostra a prévia antes de clicar (${previaAntes.slice(0, 60)}…)`);

  const antesCond = await ev(`
    const s = JSON.parse(localStorage.getItem('raizes-mvp-v2'));
    return s.familias.flatMap(f => f.condicoes).filter(c => c.mes === 'Agosto').length;
  `);
  await ev('return __t.preencher("#mes-abrir", "Agosto")');
  await espera(400);
  ok(await ev('return __t.clicar(".pn-card .pn-btn", "Abrir Agosto") === true'), 'abre o mês de Agosto');
  await espera(800);
  await ev(HELPERS + ' return 1;');

  const depoisCond = await ev(`
    const s = JSON.parse(localStorage.getItem('raizes-mvp-v2'));
    const ago = s.familias.flatMap(f => f.condicoes).filter(c => c.mes === 'Agosto');
    return { total: ago.length, pendentes: ago.filter(c => c.status === 'pendente').length };
  `);
  ok(depoisCond.total > antesCond, `compromissos de Agosto criados (${antesCond} → ${depoisCond.total})`);
  ok(depoisCond.pendentes === depoisCond.total, 'todos pendentes, esperando a comprovação da família');

  /* clicar de novo não pode dobrar o bônus do mês */
  await ev('return __t.clicar(".pn-card .pn-btn", "Abrir Agosto")');
  await espera(700);
  const semDuplicar = await ev(`
    const s = JSON.parse(localStorage.getItem('raizes-mvp-v2'));
    return s.familias.flatMap(f => f.condicoes).filter(c => c.mes === 'Agosto').length;
  `);
  ok(semDuplicar === depoisCond.total, 'abrir o mesmo mês de novo não duplica (não dobra o bônus)');
  ok(await ev('return __t.tem("já existem") || __t.conta(".pn-card .pn-btn:disabled") >= 1'),
    'e a tela avisa/bloqueia em vez de fingir que criou');

  ok(await ev('return __t.tem("Compromissos já definidos")'), 'lista os compromissos definidos por mês');
  ok(await ev('return __t.clicar(".pn-btn", "remover") === true'), 'compromisso pendente pode ser removido');
  await espera(500);

  /* a família nova tem de aparecer nas outras abas na hora */
  await ev('return __t.abrirAppFamilia()');
  await espera(700);
  await ev(HELPERS + ' return 1;');
  ok(await ev('return __t.tem("Joana Teste da Silva")'), 'aparece no seletor do App da Família');

  /* e o nome dela NUNCA pode ir para a nuvem */
  const opsNome = await ev(`
    const f = JSON.parse(localStorage.getItem('raizes-fila-sync') || '[]');
    return JSON.stringify(f).includes('Joana Teste da Silva');
  `);
  ok(opsNome === false, 'o nome não entra na fila de sincronização (só o código)');

  /* ---------- 14b3. meta de poupança ---------- */
  secao('14b3. Meta de poupança (definida pela família, sem tutela)');
  await irPara(ALVO + '/#/painel');
  await ev('return __t.abrirAppFamilia()');
  await espera(600);
  await ev(HELPERS + ' return 1;');

  const famMeta = await ev(`
    const s = JSON.parse(localStorage.getItem('raizes-mvp-v2'));
    const f = s.familias.find(x => x.carteira && x.saldo > 0);
    return { id: f.id, saldo: f.saldo };
  `);
  await ev(`return __t.preencher(".fam-entrada select", ${famMeta.id})`);
  await espera(400);
  await ev('return __t.preencher(".fam-entrada input[type=password]", "5501", 0)');
  await ev('return __t.preencher(".fam-entrada input[type=password]", "5501", 1)');
  await espera(300);
  await ev('return __t.clicar(".fam-entrada button.acao")');
  await espera(900);
  await ev(HELPERS + ' return 1;');

  ok(await ev('return __t.conta(".meta-convite") === 1'), 'oferece criar meta, sem meta pré-definida pelo projeto');
  ok(await ev('return __t.tem("Quer guardar para alguma coisa")'), 'e pergunta em vez de propor um objetivo');
  ok(await ev('return __t.clicar(".meta-convite") === true'), 'abre o formulário da meta');
  await espera(400);
  await ev(HELPERS + ' return 1;');
  ok(await ev('return __t.tem("não bloqueia")'), 'diz explicitamente que a meta NÃO bloqueia o dinheiro');

  await ev('return __t.preencher("#meta-nome", "consertar o telhado")');
  await ev('return __t.preencher("#meta-valor", "1500")');
  await espera(300);
  ok(await ev('return __t.clicar(".meta-card button.acao", "Guardar meta") === true'), 'salva a meta');
  await espera(700);
  await ev(HELPERS + ' return 1;');

  ok(await ev('return __t.tem("consertar o telhado")'), 'a meta aparece com as palavras da família');
  ok(await ev('return __t.tem("faltam")'), 'mostra quanto falta (fato, não cobrança)');
  ok(await ev('return __t.conta(".meta-card .progresso-fill") === 1'), 'com barra de progresso');

  /* nada de pontuação, medalha ou sequência por guardar */
  const premio = await ev(`
    const c = document.querySelector('.meta-card');
    const t = c.innerText;
    return { estrela: /⭐|🌟|🏆|🥇/.test(t), pontos: /ponto|n[íi]vel|sequ[êe]ncia|streak/i.test(t) };
  `);
  ok(!premio.estrela && !premio.pontos, 'nenhum troféu, ponto ou sequência por poupar');

  /* A TRAVA: o saque não é bloqueado nem questionado por causa da meta */
  ok(await ev('return __t.clicar(".saldo-card button.acao", "Retirar dinheiro") === true'),
    'com meta ativa, o botão de retirar continua liberado');
  await espera(500);
  await ev(HELPERS + ' return 1;');
  ok(await ev('return __t.clicar(".atalhos-valor button", "Tudo") === true'), 'e o atalho "Tudo" continua disponível');
  await espera(300);
  const avisoMeta = await ev('return /sua meta|tem certeza|voc[êe] est[áa] guardando/i.test(document.body.innerText)');
  ok(avisoMeta === false, 'e NÃO existe aviso do tipo "tem certeza? sua meta…"');
  ok(await ev('return __t.clicar("button.acao", "Confirmar Pix") === true'), 'o Pix sai normalmente');
  await espera(800);
  await ev(HELPERS + ' return 1;');
  const depoisMeta = await ev(`
    const s = JSON.parse(localStorage.getItem('raizes-mvp-v2'));
    const f = s.familias.find(x => x.id === ${famMeta.id});
    return { saldo: f.saldo, temMeta: !!f.meta };
  `);
  ok(depoisMeta.saldo === 0, 'o saque saiu inteiro, sem a meta reter nada');
  ok(depoisMeta.temMeta === true, 'e a meta continua lá — lembrete, não castigo');

  /* a meta é dela: apagar é um toque, sem confirmação moral */
  await ev('return __t.clicar(".recibo button.acao", "Voltar")');
  await espera(500);
  await ev(HELPERS + ' return 1;');
  ok(await ev('return __t.clicar(".meta-apagar") === true'), 'apagar a meta é um toque');
  await espera(400);
  ok(await ev(`
    const s = JSON.parse(localStorage.getItem('raizes-mvp-v2'));
    return !s.familias.find(x => x.id === ${famMeta.id}).meta;
  `), 'e ela é apagada de verdade');

  /* ---------- 14b4. a família confere e contesta ---------- */
  secao('14b4. Suas entregas e "isso está errado"');
  await irPara(ALVO + '/#/painel');
  await ev('return __t.abrirAppFamilia()');
  await espera(600);
  await ev(HELPERS + ' return 1;');

  /* Registra uma entrega NOVA pelo formulário do coletor, vinculada à família.
     A coleta da seed já está validada, e peso validado não é editável (ele já
     entrou em relatório) — para exercitar a correção, a entrega precisa estar
     pendente, como estaria no dia em que a família reclama. */
  const famAlvoC = await ev(`
    const s = JSON.parse(localStorage.getItem('raizes-mvp-v2'));
    const f = s.familias.find(x => x.carteira);
    return { id: f.id, nome: f.resp };
  `);
  await ev('return __t.clicar("nav.pn-journey button", "Coleta")');
  await espera(600);
  await ev(HELPERS + ' return 1;');
  await ev('return __t.preencher(".pn-card input", "Dona Nilza", 0)');
  await ev('return __t.preencher(".pn-card input[type=number]", "60")');
  await ev('return __t.preencher(".pn-card input", "Praia de Cueira", 2)');
  ok(await ev('return __t.conta("#col-familia") === 1'),
    'o formulário do coletor permite vincular a família (sem isso a renda não chega a ninguém)');
  await ev(`return __t.preencher("#col-familia", ${famAlvoC.id})`);
  await espera(300);
  await ev('return __t.clicar(".pn-card .pn-btn", "Enviar para validação")');
  await espera(900);

  const famC = await ev(`
    const s = JSON.parse(localStorage.getItem('raizes-mvp-v2'));
    const c = [...s.coletas].reverse().find(c => c.familiaId === ${famAlvoC.id} && c.status === 'pendente');
    return { id: ${famAlvoC.id}, coletaId: c ? c.id : null, kg: c ? c.kg : null };
  `);
  famC.nome = famAlvoC.nome;
  ok(famC.coletaId !== null, `a entrega nova ficou vinculada à família (${famC.kg} kg, pendente)`);

  await ev('return __t.abrirAppFamilia()');
  await espera(700);
  await ev(HELPERS + ' return 1;');
  await ev(`return __t.preencher(".fam-entrada select", ${famC.id})`);
  await espera(400);
  await ev('return __t.preencher(".fam-entrada input[type=password]", "7412", 0)');
  await ev('return __t.preencher(".fam-entrada input[type=password]", "7412", 1)');
  await espera(300);
  await ev('return __t.clicar(".fam-entrada button.acao")');
  await espera(900);
  await ev(HELPERS + ' return 1;');

  /* item 1: ela vê o registro que produziu o dinheiro dela */
  ok(await ev('return __t.tem("Suas entregas")'), 'a família vê as próprias entregas');
  ok(await ev('return __t.conta(".entrega") >= 1'), `com ao menos uma entrega listada`);
  ok(await ev(`return __t.tem("${famC.kg} kg")`), `mostra o peso que foi lançado (${famC.kg} kg)`);
  ok(await ev('return __t.tem("você entregou") && __t.tem("já conferidos")'), 'com total entregue e total conferido');
  ok(await ev('return __t.tem("Confira o peso")'), 'e convida explicitamente a conferir');

  /* item 2: ela pode discordar */
  ok(await ev('return __t.conta(".entrega .btn-contestar") >= 1'), 'cada entrega tem "Isso está errado?"');
  ok(await ev('return __t.clicar(".entrega .btn-contestar") === true'), 'abre o formulário de contestação');
  await espera(400);
  await ev(HELPERS + ' return 1;');
  ok(await ev('return __t.tem("O peso está errado")'), 'oferece motivos prontos (não exige escrever)');
  ok(await ev('return __t.tem("Quem lê é a equipe")'), 'diz QUEM vai ler antes de ela escrever');
  ok(await ev('return __t.clicar(".contest-form button.acao", "Avisar") === "desabilitado"'),
    'não envia sem escolher o motivo');

  await ev('return document.querySelector(".contest-opcao input").click(), 1;');
  await espera(300);
  ok(await ev('return __t.clicar(".contest-form button.acao", "Avisar") === true'), 'com motivo escolhido, envia');
  await espera(700);
  await ev(HELPERS + ' return 1;');
  ok(await ev('return __t.tem("Você avisou que isso está errado")'), 'a família vê que o aviso foi registrado');

  const ctBase = await ev(`
    const s = JSON.parse(localStorage.getItem('raizes-mvp-v2'));
    const c = s.contestacoes[0];
    return { total: s.contestacoes.length, status: c.status, alvo: c.alvoId, motivo: c.motivo, temResposta: !!c.resposta };
  `);
  ok(ctBase.total === 1 && ctBase.status === 'aberta', 'a contestação existe e está aberta');
  ok(ctBase.alvo === famC.coletaId, 'ligada exatamente à entrega contestada');
  ok(!ctBase.temResposta, 'e ainda sem resposta');

  /* o outro lado do circuito: a operação vê e responde */
  await ev('return __t.clicar("nav.pn-journey button", "Validação")');
  await espera(800);
  await ev(HELPERS + ' return 1;');
  ok(await ev('return __t.tem("Contestações das famílias")'), 'a operação vê as contestações');
  ok(await ev('return __t.tem("1 aberta")'), 'com a contagem de abertas');
  ok(await ev(`return __t.tem("${famC.nome}")`), 'identificando a família (no painel da operação, com nome)');
  ok(await ev('return __t.conta(".pn-corrigir-peso") === 1'),
    'e oferece corrigir o peso ali mesmo, porque a coleta ainda não foi validada');

  await ev('return __t.preencher(".pn-contest input[type=number]", "62")');
  await espera(250);
  ok(await ev('return __t.clicar(".pn-corrigir-peso .pn-btn", "corrigir") === true'), 'corrige o peso');
  await espera(600);
  const pesoNovo = await ev(`
    const s = JSON.parse(localStorage.getItem('raizes-mvp-v2'));
    return s.coletas.find(c => c.id === ${famC.coletaId}).kg;
  `);
  ok(Number(pesoNovo) === 62, `o peso foi corrigido de verdade (${famC.kg} → ${pesoNovo})`);

  await ev(HELPERS + ' return 1;');
  await ev('return __t.preencher(".pn-contest input[type=text], .pn-contest input:not([type])", "Conferimos e corrigimos para 62 kg.")');
  await espera(250);
  ok(await ev('return __t.clicar(".pn-contest .pn-btn", "Responder e resolver") === true'), 'responde e resolve');
  await espera(700);

  /* e a família vê a resposta no app dela */
  await ev('return __t.abrirAppFamilia()');
  await espera(700);
  await ev(HELPERS + ' return 1;');
  await ev(`return __t.preencher(".fam-entrada select", ${famC.id})`);
  await espera(400);
  await ev('return __t.preencher(".fam-entrada input[type=password]", "7412", 0)');
  await espera(300);
  await ev('return __t.clicar(".fam-entrada button.acao")');
  await espera(900);
  await ev(HELPERS + ' return 1;');
  ok(await ev('return __t.tem("Resposta da equipe do Raízes")'), 'a família recebe a resposta no app dela');
  ok(await ev('return __t.tem("62 kg")'), 'com o conteúdo da resposta');
  ok(await ev('return __t.tem("marcado como resolvido")'), 'e o circuito fecha marcado como resolvido');

  /* ---------- 14c. voz do Tuca ---------- */
  secao('14c. Voz da Tuca (leitura em voz alta, opcional)');
  await irPara(ALVO + '/#/painel');
  await ev('return __t.abrirAppFamilia()');
  await espera(600);
  await ev(HELPERS + ' return 1;');

  const vozes = await ev('return (window.speechSynthesis?.getVoices() || []).filter(v => /^pt/i.test(v.lang)).length');
  console.log(`    vozes pt disponíveis neste ambiente: ${vozes}`);

  /* NUNCA fala sozinha: som que começa sem pedir assusta e gasta bateria.
     Esta é a asserção que importa, e vale mesmo sem voz instalada. */
  const falouSozinha = await ev(`
    window.__falas = [];
    if (window.speechSynthesis) {
      const orig = window.speechSynthesis.speak.bind(window.speechSynthesis);
      window.speechSynthesis.speak = u => { window.__falas.push(u.text); return orig(u); };
    }
    return 1;
  `);
  void falouSozinha;
  await ev(`window.location.hash = '#/familia'; return 1;`);
  await espera(1200);
  await ev(HELPERS + ' return 1;');
  ok(await ev('return (window.__falas || []).length === 0'), 'a Tuca NÃO fala sozinha na primeira visita');
  ok(await ev(`return localStorage.getItem('raizes-voz-v1') === null`), 'e não deixa preferência de som gravada');

  if (vozes > 0) {
    ok(await ev('return __t.conta(".balao-voz") >= 1'), 'botão de ouvir aparece quando há voz pt-BR');
    ok(await ev('return __t.clicar(".balao-voz") === true'), 'ligar a voz funciona');
    await espera(700);
    ok(await ev(`return localStorage.getItem('raizes-voz-v1') === 'sim'`), 'a escolha fica lembrada no aparelho');
    ok(await ev('return (window.__falas || []).length >= 1'), 'e a Tuca lê o balão ao ser ligada');
    const dito = await ev('return (window.__falas || [])[0] || ""');
    ok(!/[\u{1F300}-\u{1FAFF}]/u.test(dito), `o texto falado não tem emoji ("${dito.slice(0, 40)}…")`);
    ok(!/R\$/.test(dito), 'e não fala "R$" cru (viraria "erre cifrão")');
    ok(await ev('return __t.clicar(".balao-voz") === true'), 'desligar também funciona');
    await espera(300);
    ok(await ev(`return localStorage.getItem('raizes-voz-v1') === null`), 'desligar apaga a preferência');
  } else {
    ok(await ev('return __t.conta(".balao-voz") === 0'),
      'sem voz pt-BR instalada, o botão nem aparece (não promete áudio que não existe)');
  }

  /* ---------- 14d. idioma ---------- */
  secao('14d. Português, inglês e espanhol');
  await irPara(ALVO + '/#/painel');
  ok(await ev('return __t.conta(".sel-idioma button") === 3'), 'seletor PT/EN/ES no cabeçalho');
  ok(await ev('return document.documentElement.lang === "pt-BR"'), 'português é o padrão');
  ok(await ev('return __t.tem("Para onde foi cada real de setembro")'), 'Dashboard em português');

  ok(await ev('return __t.clicar(".sel-idioma button", "EN") === true'), 'troca para inglês');
  await espera(400);
  ok(await ev('return document.documentElement.lang === "en"'), 'atributo lang do documento acompanha');
  ok(await ev('return __t.tem("Where every real of September went")'), 'Dashboard traduzido');
  /* os grupos do menu usam text-transform:uppercase, e innerText devolve o texto
     TRANSFORMADO — comparar com a caixa original falha sem nada estar errado */
  ok(await ev('const s = __t.txt().toLowerCase(); return s.includes("overview") && s.includes("governance")'), 'menu traduzido');
  ok(await ev('return __t.tem("2-of-3 Vault") && __t.tem("Families and wallets")'), 'telas do menu traduzidas');
  ok(await ev('return !__t.tem("Para onde foi cada real de setembro")'), 'e o português sai da tela');

  /* o painel inteiro tem os três idiomas: uma tela de dentro, e não só a
     Visão geral, também abre traduzida e sem o antigo aviso de "só português" */
  await ev('return __t.clicar("nav.pn-journey button", "2-of-3 Vault")');
  await espera(500);
  await ev(HELPERS + ' return 1;');
  console.log('    largura da janela: ' + await ev('return window.innerWidth'));
  ok(await ev('return __t.tem("No one touches the money alone.")'),
    'tela de dentro do painel também abre em inglês');
  ok(await ev('return !__t.tem("available in Portuguese only")'),
    'e sem aviso de "só em português"');

  ok(await ev(`return localStorage.getItem('raizes-idioma-v1') === 'en'`), 'idioma escolhido é lembrado');
  await cdp('Page.reload', {});
  await espera(700);
  await ev(HELPERS + ' return 1;');
  await esperarApp();
  ok(await ev('return document.documentElement.lang === "en"'), 'e sobrevive ao recarregar');

  /* a página do turista é a que mais importa em inglês */
  const rastreioCod = await ev(`
    const s = JSON.parse(localStorage.getItem('raizes-mvp-v2'));
    return (s.vendas.find(v => v.rastreio) || {}).rastreio || null;
  `);
  await ev(`window.location.hash = '#/rastreio/${rastreioCod}'; return 1;`);
  await espera(900);
  await ev(HELPERS + ' return 1;');
  ok(await ev('return __t.tem("The story of this piece")'), 'página do turista em inglês');
  ok(await ev('return __t.tem("Where your money went")'), 'a divisão do dinheiro traduzida');
  ok(await ev('return __t.tem("Children’s Fund")'), 'o Fundo Infância traduzido');
  ok(await ev('return __t.conta(".rastreio-topo .sel-idioma button") === 3'),
    'e o seletor está NA PÁGINA (quem vem do QR não passa pelo painel)');
  ok(await ev('return __t.clicar(".rastreio-topo .sel-idioma button", "ES") === true'), 'troca para espanhol');
  await espera(400);
  ok(await ev('return document.documentElement.lang === "es"'), 'atributo lang vira es');
  ok(await ev('return __t.tem("La historia de esta pieza")'), 'página do turista em espanhol');

  /* por último, de propósito: as seções seguintes leem a tela em português */
  ok(await ev('return __t.clicar(".rastreio-topo .sel-idioma button", "PT") === true'), 'turista brasileiro volta ao português');
  await espera(400);
  ok(await ev('return __t.tem("A história desta peça")'), 'e a página volta em português');

  await ev(`localStorage.removeItem('raizes-idioma-v1'); window.location.hash = '#/'; return 1;`);
  await espera(500);

  /* ---------- 15. console ---------- */
  secao('15. Erros e avisos do console (app, sem extensões)');
  if (erros.length) erros.slice(0, 12).forEach(e => console.log('    ' + e));
  ok(erros.length === 0, `nenhum erro/aviso do app no console (${erros.length})`);

  /* ---------- 16. o número sem animação ----------
     Por último de propósito: prova exige uma venda nova, e venda mexe na renda
     que as seções anteriores conferem.

     requestAnimationFrame não roda em aba de segundo plano, janela encoberta ou
     economia de bateria. Enquanto os contadores só avançavam por quadro, ficavam
     presos no valor de partida: R$ 0,00 nas barras do split, e na tela da família
     o saldo ANTIGO depois de um saque — a pessoa sacaria e continuaria vendo o
     dinheiro na conta. Aqui os quadros são desligados de propósito. */
  secao('16. O número não depende da animação (rAF desligado)');
  /* '#/' era o painel quando esta seção foi escrita; hoje é a landing, e o
     clique em "Mercado" caía no vazio — as três asserções liam "(sem barra)". */
  await ev(`localStorage.removeItem('raizes-idioma-v1'); window.location.hash = '#/painel'; return 1;`);
  await espera(600);
  await ev('return __t.clicar("nav.pn-journey button", "Mercado")');
  await espera(350);
  await ev('window.__raf = window.requestAnimationFrame; window.requestAnimationFrame = function () { return 0; }; return true');
  await ev('return __t.clicar(".pn-prod button", "Comprar")');
  await espera(500);
  const semQuadro1 = await ev('const n = document.querySelectorAll(".pn-split-valor")[0]; return n ? n.innerText : "(sem barra)"');
  await espera(1800);
  const semQuadro2 = await ev('const n = document.querySelectorAll(".pn-split-valor")[0]; return n ? n.innerText : "(sem barra)"');
  ok(/R\$\s?0,00/.test(semQuadro1), `sem quadros a contagem nem começa (${semQuadro1})`);
  ok(/[1-9]/.test(semQuadro2), `e o valor certo aparece de todo jeito (${semQuadro2})`);
  ok(await ev('return __t.tem("Divisão executada por código, no instante da venda")'),
    'a divisão se conclui sem um único quadro de animação');
  await ev('window.requestAnimationFrame = window.__raf; return true');

} catch (e) {
  console.log('\n💥 ERRO NO TESTE: ' + e.message);
  falhas++;
} finally {
  try { ws?.close(); } catch { /* ignora */ }
  edge.kill();
  await espera(400);
  try { rmSync(perfil, { recursive: true, force: true }); } catch { /* ignora */ }
}

console.log('\n' + '='.repeat(56));
console.log(falhas === 0 ? `✅ ${total} verificações no navegador, todas passaram` : `❌ ${falhas} de ${total} falharam`);
process.exit(falhas === 0 ? 0 : 1);
