import { useStore, fmt, trunc, tipoTx } from '../estado/store.jsx';
import { useIdioma } from '../lib/i18n.jsx';
import { useDemo, useDestaque } from '../componentes/demo.jsx';
import { Icon } from '../painel/ui/Icones.jsx';
import { MES as D, PROVAS_RECENTES, TOTAIS } from '../painel/demo/setembro.js';
import './visao-geral.css';

/* ---------------------------------------------------------------------------
   Visão geral: o relatório do mês.

   Os números do mês (quilos, receita, divisão) vêm de
   `painel/demo/setembro.js`, que é DEMONSTRAÇÃO até a equipe decidir a base.
   A tela diz isso no (?) ao lado do título. A fila de hoje e as provas
   na cadeia, ao contrário, leem o store: é o que já existe de verdade no
   painel.
--------------------------------------------------------------------------- */

const brl = (v) => 'R$ ' + v.toLocaleString('pt-BR', { minimumFractionDigits: v % 1 ? 2 : 0, maximumFractionDigits: 2 });
const kg = (v) => v.toLocaleString('pt-BR');

function Kpi({ rotulo, valor, unidade, delta, fonte, chave }) {
  return (
    <div className={`pn-card vg-kpi${chave ? ' key' : ''}`}>
      <div className="vg-cap">{rotulo}</div>
      <div className="v">
        {valor}
        {unidade && <small>{unidade}</small>}
      </div>
      {delta && <div className="d">{delta}</div>}
      <div className="src mode-pr">
        <Icon name="shield" className="sm" />
        {fonte}
      </div>
    </div>
  );
}

/* ------------------------------------------------- divisão do dinheiro -- */
/**
 * Para onde foi cada real: duas barras na mesma escala. Em cima, o que entrou
 * no cofre (e de onde veio); embaixo, como o contrato dividiu na entrada.
 *
 * Substitui um diagrama de fluxo (Sankey) que começava em quilos e terminava
 * em reais: a largura das faixas cinza não queria dizer nada, e o nó do cofre,
 * sozinho no meio, não acrescentava informação. As duas barras somam o mesmo
 * total, então o olho compara direto.
 *
 * Cada bloco mostra a sua fatia (%) e tem `data-tip` (a camada de dicas do
 * shell mostra o detalhe); a legenda embaixo dá nome e valor. Quando o bloco
 * leva a uma tela, é um botão: clique ou Enter abre a etapa.
 */
function DivisaoDoMes({ irPara, t }) {
  const T = D.receita;
  const detalheInfancia = `25% · ${brl(D.bonusLiberado)} ${t('liberados')}, ${brl(D.reservado)} ${t('reservados')}`;
  const linhas = [
    {
      rotulo: t('Receita do mês'),
      nota: t('De onde veio'),
      partes: [
        { nome: t('Empresas (ESG)'), valor: D.esg, cor: 'orig-1', go: 'mercado', tip: `<b>${t('Relatórios para empresas')}</b>${t('Evidência validada vendida como relatório ESG')}: ${brl(D.esg)}` },
        { nome: t('Turismo'), valor: D.turismo, cor: 'orig-2', go: 'mercado', tip: `<b>${t('Peças para turistas')}</b>${t('Material validado transformado em peças')}: ${brl(D.turismo)}` },
      ],
    },
    {
      rotulo: t('Divisão automática no contrato'),
      nota: t('Cofre 2-de-3, antes de qualquer decisão humana'),
      partes: [
        { nome: t('Renda das famílias'), valor: D.renda, cor: 'renda', go: 'carteira', tip: `<b>${t('Renda das famílias')}: ${brl(D.renda)}</b>${t('60% · incondicional · 30 famílias')}` },
        { nome: t('Fundo Infância'), valor: D.infancia, cor: 'inf', go: 'validacao', tip: `<b>${t('Fundo Infância')}: ${brl(D.infancia)}</b>${detalheInfancia}` },
        { nome: t('Operação'), valor: D.operacao, cor: 'op', go: 'fundo', tip: `<b>${t('Operação')}: ${brl(D.operacao)}</b>${t('15% · validação, logística, infraestrutura')}` },
      ],
    },
  ];

  const clicavel = (go) => ({
    role: 'button',
    tabIndex: 0,
    onClick: () => irPara(go),
    onKeyDown: (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        irPara(go);
      }
    },
  });

  return (
    <div className="vg-div" role="group" aria-label={`${t('Para onde foi cada real de setembro')}: ${brl(T)}`}>
      {linhas.map((linha) => (
        <div className="vg-div-linha" key={linha.rotulo}>
          <div className="vg-div-cab">
            <span>
              {linha.rotulo}
              <small>{linha.nota}</small>
            </span>
            <b>{brl(T)}</b>
          </div>
          <div className="vg-div-barra">
            {linha.partes.map((p) => {
              const pct = Math.round((p.valor / T) * 100);
              return (
                <div
                  key={p.nome}
                  className="band vg-div-seg"
                  style={{ flexGrow: p.valor, background: `var(--c-${p.cor})`, color: `var(--c-${p.cor}-on)` }}
                  data-tip={p.tip}
                  aria-label={`${p.nome}: ${brl(p.valor)} (${pct}%)`}
                  {...clicavel(p.go)}
                >
                  <span aria-hidden="true">{pct}%</span>
                </div>
              );
            })}
          </div>
          <ul className="vg-div-leg">
            {linha.partes.map((p) => (
              <li key={p.nome}>
                <i style={{ background: `var(--c-${p.cor})` }} aria-hidden="true" />
                {p.nome}
                <b>{brl(p.valor)}</b>
              </li>
            ))}
          </ul>
        </div>
      ))}
    </div>
  );
}

/* ------------------------------------------------------------- barras -- */
const AVISO_EXEMPLO =
  'O ciclo ainda não começou. Os números seguem as metas da primeira fase; quando a operação começar, cada um virá de uma prova registrada.';

function Barras({ t }) {
  const max = 400;
  return (
    <div className="vg-bars" role="img" aria-label={t('Quilos validados por semana, de agosto a setembro')}>
      {[100, 200, 300, 400].map((v) => (
        <div key={v} className="gl" style={{ bottom: `calc((100% - 28px) * ${v / max} + 28px)` }}>
          <span>{v}</span>
        </div>
      ))}
      {D.semanas.map((w, i) => (
        <div
          key={w[0]}
          className={`vg-bar${i < 4 ? ' agosto' : ''}`}
          data-tip={`<b>${w[1]} kg ${t('validados')}</b>${t('semana de')} ${w[0]} · ${i < 4 ? t('agosto') : t('setembro')}`}
        >
          <span className="col"><i style={{ height: `${(w[1] / max) * 100}%` }} /></span>
          <small>{w[0]}</small>
        </div>
      ))}
    </div>
  );
}

/* ------------------------------------------------- fila e provas (store) -- */
function FilaDeHoje({ irPara, t }) {
  const { state } = useStore();
  const hoje = new Date().toISOString().slice(0, 10);
  const coletasPend = state.coletas.filter((c) => c.status === 'pendente').length;
  const coletasHoje = state.coletas.filter((c) => c.data === hoje);
  const condicoes = state.familias.flatMap((f) => f.condicoes || []);
  const condPend = condicoes.filter((c) => c.status === 'pendente' || c.status === 'validada-aguardando').length;
  const propostas = state.propostas.filter((p) => p.status === 'aguardando');
  const linhas = [
    [coletasPend, `${coletasPend} ${t('coleta(s) aguardando validação')}`, t('Validação da equipe de território'), 'validacao', coletasPend ? ['warn', t('Validar')] : ['ok', t('Em dia')]],
    [condPend, `${condPend} ${t('comprovação(ões) de crianças')}`, t('Validação presencial'), 'validacao', condPend ? ['info', t('Validar')] : ['ok', t('Em dia')]],
    [
      propostas.length,
      propostas.length ? `${t('Proposta no cofre aguardando assinatura')}` : t('Nenhuma proposta no cofre'),
      propostas.length ? `${propostas[0].assinaturas.length} ${t('de 2 assinaturas')} · ${fmt(propostas[0].valor)}` : t('Cofre 2-de-3'),
      'fundo',
      propostas.length ? ['warn', t('Assinar')] : ['ok', t('Em dia')],
    ],
    [coletasHoje.length, `${coletasHoje.length} ${t('coleta(s) registrada(s) hoje')}`, t('Todas com foto e peso'), 'coleta', ['ok', t('Em dia')]],
  ];
  return (
    <div className="pn-card pad mode-op">
      <h2 className="vg-t">{t('Fila de hoje')}</h2>
      <p className="vg-sub">{t('O que depende de uma pessoa da equipe.')}</p>
      <div className="vg-list">
        {linhas.map(([, tit, sub, go, [tom, chip]]) => (
          <button key={tit} type="button" className="vg-det" onClick={() => irPara(go)}>
            <span>
              {tit}
              <small>{sub}</small>
            </span>
            <span className={`vg-chip st-${tom}`}>
              <i />
              {chip}
            </span>
          </button>
        ))}
      </div>
    </div>
  );
}

function ProvasNaCadeia({ t }) {
  const { state } = useStore();
  /* O real primeiro: as últimas transações do store. Sem nenhuma ainda, as
     da demonstração. */
  const reais = [...state.transacoes].reverse().slice(0, 4).map((tx) => [tx.desc || tipoTx(tx.tipo).rot, trunc(tx.signature, 8), `slot ${tx.slot}`]);
  const linhas = reais.length ? reais : PROVAS_RECENTES;
  return (
    <div className="pn-card pad mode-pr">
      <h2 className="vg-t">{t('Últimas provas na cadeia')}</h2>
      <p className="vg-sub">{t('Registros públicos na Solana devnet. Ninguém consegue apagar ou alterar.')}</p>
      <div className="vg-list">
        {linhas.map((r, i) => (
          <div className="vg-det" key={i}>
            <span>
              {r[0]}
              <small className="mono">{r[1]}</small>
            </span>
            <span className="vg-slot">{r[2]}</span>
          </div>
        ))}
      </div>
    </div>
  );
}

/* --------------------------------------------------------------- tela -- */
export default function VisaoGeral({ irPara }) {
  const { t } = useIdioma();
  const { rodando, iniciar, parar } = useDemo();
  const focoFluxo = useDestaque('fluxo');
  const focoGraf = useDestaque('graficos');
  const pctKg = Math.round((D.kg / D.kgAnterior - 1) * 100);

  return (
    <div className="pn-screen vg">
      <header className="vg-head">
        <div className="vg-titulo">
          <h1>{t('Relatório de')} {D.nome}</h1>
          {/* Os números ainda são de exemplo: a explicação fica na dica do (?). */}
          <button
            type="button"
            className="vg-ajuda"
            aria-label={`${t('Dados de exemplo')}. ${t(AVISO_EXEMPLO)}`}
            data-tip={`<b>${t('Dados de exemplo')}</b>${t(AVISO_EXEMPLO)}`}
          >
            <Icon name="help" />
          </button>
        </div>
        {/* O modo guiado: executa a jornada inteira trocando de tela sozinho. */}
        {rodando ? (
          <button type="button" className="pn-btn ghost" onClick={parar}>
            <Icon name="close" className="sm" />
            {t('Parar demonstração')}
          </button>
        ) : (
          <button type="button" className="pn-btn" onClick={iniciar}>
            <Icon name="play" className="sm" />
            {t('Ver o ciclo completo')}
          </button>
        )}
      </header>

      <div className="vg-g4">
        <Kpi rotulo={t('Resíduo validado')} valor={TOTAIS.toneladas} unidade="t" delta={<>{kg(D.kg)} kg {t('em setembro')}, <b className="up">+{pctKg}%</b> {t('sobre agosto')}</>} fonte={t('Validado na verificação ambiental')} />
        <Kpi rotulo={t('Receita do mês')} valor={brl(D.receita)} delta={t('Peças para turistas e relatórios para empresas')} fonte={t('Vendas registradas no Mercado')} />
        <Kpi rotulo={t('Renda para as famílias')} valor={brl(D.renda)} delta={`${TOTAIS.familias} ${t('famílias')} · ${t('60% da receita, sem condições')}`} fonte={t('Pago pelo contrato na Solana')} chave />
        <Kpi rotulo={t('Crianças com bônus')} valor={`${TOTAIS.emDia} ${t('de')} ${TOTAIS.criancas}`} delta={`${Math.round((TOTAIS.emDia / TOTAIS.criancas) * 100)}% ${t('com saúde e escola em dia')}`} fonte={t('Comprovado pela equipe de território')} />
      </div>

      <div className={`pn-card pad pn-flow${focoFluxo ? ' ' + focoFluxo : ''}`}>
        <h2 className="vg-t">{t('Para onde foi cada real de setembro')}</h2>
        <p className="vg-sub">{t('O que entrou no cofre e como o contrato dividiu. Passe o mouse ou toque num bloco para ver o detalhe.')}</p>
        <DivisaoDoMes irPara={irPara} t={t} />
      </div>

      <div className="vg-g21">
        <div className={`pn-card pad vg-graf${focoGraf ? ' ' + focoGraf : ''}`}>
          <h2 className="vg-t">{t('Quilos validados por semana')}</h2>
          <p className="vg-sub">{t('Só entra aqui o que foi validado. Coleta pendente ou recusada fica de fora.')}</p>
          <Barras t={t} />
          <div className="vg-legend" style={{ marginTop: 16 }}>
            <span><b style={{ background: 'var(--c-neutral)' }} />{t('Agosto')}</span>
            <span><b style={{ background: 'var(--c-renda)' }} />{t('Setembro')}</span>
          </div>
        </div>
        <FilaDeHoje irPara={irPara} t={t} />
        <ProvasNaCadeia t={t} />
      </div>

    </div>
  );
}
