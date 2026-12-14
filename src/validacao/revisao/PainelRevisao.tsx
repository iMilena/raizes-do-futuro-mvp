/* ---------------------------------------------------------------------------
   Painel de revisão da coordenação.

   Público diferente do app de campo: aqui é notebook, mesa, tempo para ler. Por
   isso a tela mostra NÚMERO e TEXTO, e não ícone gigante: quem revisa precisa
   dos detalhes que sustentaram a sinalização, e vai copiar esses detalhes para
   uma conversa com a coletora.

   A foto: por padrão ela fica no aparelho de quem coletou, e a coordenação
   recebe a evidência (a distância entre as fotos, os minutos, os metros, os
   quilos) e o nome do que o sistema viu. Com o envio de fotos ligado
   (VITE_ENVIAR_FOTOS=sim, só depois que o termo de consentimento cobrir isso),
   cada cartão ganha "ver foto": a foto é baixada só quando alguém pede, fica
   só na memória desta aba e não vira link que dê para repassar.
--------------------------------------------------------------------------- */
import React, { useCallback, useEffect, useMemo, useState } from 'react';
/* O componente carrega o próprio estilo: ele é montado em dois lugares (a página
   revisao.html e uma aba do painel da operação), e deixar a importação a cargo de
   quem monta é garantir que um dos dois esqueça. */
import './estilos/revisao.css';
import { BancoLocal } from '../armazenamento/bd.js';
import type { RegistroGuardado } from '../armazenamento/bd.js';
import { verificarAssinatura } from '../identidade/chave-dispositivo.js';
import { salConfigurado } from '../identidade/pseudonimo.js';
import { montarLotes } from '../ancoragem/lote-diario.js';
import { AncoradoraMock } from '../ancoragem/ancoradora-mock.js';
import { decidir, ErroDecisao, montarFilaRevisao, resumoRevisao } from './decisoes.js';
import {
  limparDemonstracao, O_QUE_O_EXEMPLO_MOSTRA, semearDemonstracao, temDemonstracao,
} from './dados-de-demonstracao.js';
import type { FiltroRevisao, ItemRevisao } from './decisoes.js';
import { ROTULOS_MATERIAL } from '../campo/material.js';
import { TelaCabecalho } from '../../painel/ui/TelaCabecalho.jsx';
import type { RegistroEvidencia } from '../dominio/tipos.js';
import { baixarEvidencias, baixarFoto, enviarRevisao, lerConfigNuvem } from '../nuvem/supabase.js';
import type { ConfigNuvem } from '../nuvem/supabase.js';
import { exportarColetas } from '../exportacao/exportar-coletas.js';
import { salvarArquivo } from '../exportacao/foto-para-treino.js';
import { juntarEvidenciasDaBase } from '../nuvem/conferencia.js';
import * as auth from '../../lib/auth.js';
import type { Sessao } from '../../lib/auth.js';

/** Como está a ligação com a base compartilhada, em palavras para a tela. */
type EstadoBase =
  | { tipo: 'sem-projeto' }
  | { tipo: 'sem-sessao' }
  | { tipo: 'sem-permissao' }
  | { tipo: 'carregando' }
  | { tipo: 'ok'; total: number; quando: string }
  | { tipo: 'erro'; mensagem: string };

const PODE_REVISAR = new Set(['validador', 'gestor']);

const AUTOR_PADRAO = 'coordenacao';

/* Os detectores devolvem os detalhes com nomes de código (camelCase). Quem
   revisa lê frases: cada nome conhecido ganha o seu rótulo, e um nome novo,
   ainda sem rótulo, vira palavras soltas em vez de aparecer colado. */
const ROTULOS_DETALHE: Record<string, string> = {
  distanciaHamming: 'diferença entre as fotos (Hamming)',
  limiar: 'limite',
  registroParecido: 'registro parecido',
  pesoDoOutroKg: 'peso do outro registro (kg)',
  minutosDeDiferenca: 'minutos de diferença',
  metrosDeDistancia: 'metros de distância',
  diferencaDePeso: 'diferença de peso',
  mesmoColetor: 'mesmo coletor',
  minutosDesdeAColetaAnterior: 'minutos desde a coleta anterior',
  pesoKg: 'peso (kg)',
  kgPorMinuto: 'kg por minuto',
  metrosPercorridos: 'metros percorridos',
  kmPorHora: 'km por hora',
  registroAnterior: 'registro anterior',
  ocupacaoDaFoto: 'ocupação da foto',
  kgPorQuadroCheio: 'kg por quadro cheio',
  faixaEsperada: 'faixa esperada',
  confianca: 'confiança',
  minimoExigido: 'mínimo exigido',
};

function rotuloDetalhe(chave: string): string {
  return ROTULOS_DETALHE[chave] ?? chave.replace(/([a-z])([A-Z])/g, '$1 $2').toLowerCase();
}

function valorDetalhe(valor: unknown): string {
  if (valor === true) return 'sim';
  if (valor === false) return 'não';
  return String(valor);
}

function horaCurta(iso: string): string {
  return new Date(iso).toLocaleString('pt-BR', {
    day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit',
  });
}

export interface PropsPainelRevisao {
  /**
   * Montado dentro do painel da operação?
   *
   * O painel já escreve "Conferência" na barra de cima, e repetir um título logo
   * abaixo gasta a primeira dobra da tela com redundância. Na página própria
   * (revisao.html) não há barra nenhuma, e aí o título é necessário.
   */
  embutido?: boolean;
}

export default function PainelRevisao({ embutido = false }: PropsPainelRevisao) {
  const [banco, setBanco] = useState<BancoLocal | null>(null);
  const [guardados, setGuardados] = useState<RegistroGuardado[]>([]);
  const [filtro, setFiltro] = useState<FiltroRevisao>('pendentes');
  const [autor, setAutor] = useState(AUTOR_PADRAO);
  const [assinaturas, setAssinaturas] = useState<Map<string, boolean>>(new Map());
  const [erro, setErro] = useState<string | null>(null);
  const [mexendoNoExemplo, setMexendoNoExemplo] = useState(false);
  const [nuvem, setNuvem] = useState<ConfigNuvem | null>(null);
  const [baixandoFotos, setBaixandoFotos] = useState<string | null>(null);
  const [sessao, setSessao] = useState<Sessao | null>(() => auth.atual());
  const [estadoBase, setEstadoBase] = useState<EstadoBase>({ tipo: 'carregando' });
  useEffect(() => auth.aoMudar(setSessao), []);

  /* Revisar na base exige papel de validador ou gestor. Quem coleta, se abrir
     esta tela, vê o que tem no aparelho, como antes. */
  const revisaNaBase = Boolean(nuvem && sessao?.refresh_token && sessao.papel && PODE_REVISAR.has(sessao.papel.papel));

  const ancoradora = useMemo(() => new AncoradoraMock({ rede: 'devnet (simulada)' }), []);
  const [ancoragens, setAncoragens] = useState<Map<string, string>>(new Map());

  const recarregar = useCallback(async (bancoAtual: BancoLocal) => {
    const lista = await bancoAtual.listarRegistros();
    setGuardados(lista);

    /* A assinatura é verificada aqui, na máquina de quem revisa, e não confiada
       do que veio junto: verificação que roda só onde o dado foi produzido não
       verifica nada. */
    const conferidas = new Map<string, boolean>();
    for (const item of lista) {
      conferidas.set(item.id, await verificarAssinatura(item.registro));
    }
    setAssinaturas(conferidas);
  }, []);

  useEffect(() => {
    let vivo = true;
    (async () => {
      const aberto = await BancoLocal.abrir();
      const cfg = await lerConfigNuvem();
      if (!vivo) return;
      setBanco(aberto);
      setNuvem(cfg);
      await recarregar(aberto);
    })();
    return () => { vivo = false; };
  }, [recarregar]);

  /** Puxa da base o que os celulares enviaram e junta no banco desta tela. */
  const atualizarDaBase = useCallback(async () => {
    if (!banco) return;
    if (!nuvem) { setEstadoBase({ tipo: 'sem-projeto' }); return; }
    if (!sessao?.refresh_token) { setEstadoBase({ tipo: 'sem-sessao' }); return; }
    if (!revisaNaBase) { setEstadoBase({ tipo: 'sem-permissao' }); return; }
    setEstadoBase({ tipo: 'carregando' });
    try {
      const vindos = await baixarEvidencias(nuvem);
      const { total } = await juntarEvidenciasDaBase(banco, vindos);
      await recarregar(banco);
      setEstadoBase({ tipo: 'ok', total, quando: new Date().toISOString() });
    } catch (e) {
      setEstadoBase({ tipo: 'erro', mensagem: e instanceof Error ? e.message : String(e) });
    }
  }, [banco, nuvem, sessao, revisaNaBase, recarregar]);

  useEffect(() => { void atualizarDaBase(); }, [atualizarDaBase]);

  // Quem revisa aparece com o nome da sessão, quando há uma.
  useEffect(() => {
    const nome = sessao?.papel?.nome;
    if (nome) setAutor(atual => (atual === AUTOR_PADRAO ? nome : atual));
  }, [sessao]);

  const registros = useMemo(() => guardados.map(g => g.registro), [guardados]);
  const fila = useMemo(() => montarFilaRevisao(registros, filtro), [registros, filtro]);
  const resumo = useMemo(() => resumoRevisao(registros), [registros]);
  const lotes = useMemo(() => montarLotes(registros), [registros]);

  const aplicarDecisao = useCallback(async (
    registro: RegistroEvidencia,
    decisao: 'aprovado' | 'rejeitado',
    justificativa: string,
  ) => {
    if (!banco) return;
    setErro(null);
    try {
      const atualizado = decidir(registro, {
        decisao, autor, justificativa,
        substituindo: registro.revisao !== null,
      });
      const anterior = guardados.find(g => g.id === registro.conteudo.id)!;
      /* Na base primeiro, e só depois na tela: decisão que aparece aqui e não
         chegou à base seria uma decisão que mais ninguém vê. A demonstração
         nunca esteve na base, e fica só local. */
      if (revisaNaBase && nuvem && !anterior.demonstracao && atualizado.revisao) {
        await enviarRevisao(nuvem, registro.conteudo.id, atualizado.revisao);
      }
      await banco.atualizarRegistro({ ...anterior, registro: atualizado });
      await recarregar(banco);
    } catch (e) {
      setErro(e instanceof ErroDecisao || e instanceof Error ? e.message : String(e));
    }
  }, [banco, autor, guardados, recarregar, revisaNaBase, nuvem]);

  /* ------------------------------------------------------- exemplo ---------
     A tela le o banco do aparelho, que numa maquina de demonstracao esta vazio.
     Sem isto, o modulo aparece como "nada esperando conferencia" justamente na
     hora de mostra-lo. O exemplo passa pelos detectores de verdade, entao o que
     aparece na tela e o que o codigo produz. */

  const temExemplo = useMemo(() => temDemonstracao(guardados), [guardados]);

  const carregarExemplo = useCallback(async () => {
    if (!banco) return;
    setMexendoNoExemplo(true);
    try {
      await semearDemonstracao(banco);
      await recarregar(banco);
    } finally {
      setMexendoNoExemplo(false);
    }
  }, [banco, recarregar]);

  const removerExemplo = useCallback(async () => {
    if (!banco) return;
    setMexendoNoExemplo(true);
    try {
      await limparDemonstracao(banco);
      await recarregar(banco);
    } finally {
      setMexendoNoExemplo(false);
    }
  }, [banco, recarregar]);

  /* ------------------------------------------------------- fotos --------- */

  const verFotos = Boolean(revisaNaBase && nuvem?.enviarFotos);

  /** O mesmo ZIP do celular, montado com as fotos que chegaram à base. */
  const baixarFotosParaTreino = useCallback(async () => {
    if (!banco || !nuvem) return;
    setErro(null);
    setBaixandoFotos('preparando…');
    try {
      const pronta = await exportarColetas(banco, {
        // Já chegaram regravadas pelo celular (1024 px, sem EXIF).
        prepararFoto: async foto => foto,
        lerFoto: id => baixarFoto(nuvem, id),
        semFoto: { planilha: 'não está na base', leiaMe: 'a foto não está na base' },
        aoProgredir: (feitas, total) => setBaixandoFotos(`${feitas} de ${total}…`),
      });
      salvarArquivo(pronta.arquivo, pronta.nomeArquivo.replace(/^coletas-/, 'coletas-base-'));
    } catch (e) {
      setErro(`Não deu para montar o arquivo de fotos: ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setBaixandoFotos(null);
    }
  }, [banco, nuvem]);

  const ancorar = useCallback(async (dataLote: string) => {
    const lote = lotes.find(l => l.dataLote === dataLote);
    if (!lote) return;
    const recibo = await ancoradora.ancorar(lote.payload);
    setAncoragens(mapa => new Map(mapa).set(dataLote, recibo.idTransacao));
  }, [lotes, ancoradora]);

  return (
    <div className={'revisao' + (embutido ? ' embutido' : '')}>
      {/* Dentro do painel, esta e a etapa 4 da jornada, e usa o mesmo cabecalho
          das outras oito. Na pagina autonoma (revisao.html) o publico chega
          direto pelo link, sem jornada em volta, e ai vale o titulo simples. */}
      {embutido && (
        <TelaCabecalho area="Operação · Conferência da IA" titulo="A IA sinaliza. Uma pessoa decide.">
          O que a IA apontou e o que uma pessoa precisa decidir. <b>Toda sinalização vira pedido
          de conferência humana, nunca rejeição automática.</b>
        </TelaCabecalho>
      )}

      {!embutido && (
        <header className="revisao-topo">
          <h1>Validação de Coleta</h1>
          <p>Registros que pediram conferência humana</p>
        </header>
      )}

      <LinhaBase estado={estadoBase} aoAtualizar={() => void atualizarDaBase()} />

      {verFotos && (
        <div className="revisao-base">
          <span>
            Fotos das coletas para o retreino da IA, separadas por material. Podem mostrar
            pessoas e casas: guarde em pasta restrita e apague depois do treino.
          </span>
          <button className="botao-pequeno" disabled={baixandoFotos !== null}
            onClick={() => void baixarFotosParaTreino()}>
            {baixandoFotos ?? 'baixar fotos para treinar a IA'}
          </button>
        </div>
      )}

      {!salConfigurado() && (
        <div className="revisao-alerta">
          O sal de pseudonimização está no valor de demonstração. Antes de operar com dados
          reais, defina <code>VITE_SAL_PSEUDONIMO</code>: sem isso, o pseudônimo do coletor
          pode ser revertido por quem tiver a lista de famílias.
        </div>
      )}

      {temExemplo && (
        <div className="revisao-exemplo">
          <div>
            <b>Você está vendo um exemplo.</b> Um dia de coleta no território, plantado para
            demonstração. As sinalizações abaixo não foram escritas à mão: os registros
            passaram pelos mesmos detectores que rodam no celular do catador.
            <ul>
              {O_QUE_O_EXEMPLO_MOSTRA.filter(t => !t.startsWith('coleta normal')).map(t => (
                <li key={t}>{t}</li>
              ))}
            </ul>
            Nada disso entra na fila de sincronização, então não sobe para lugar nenhum.
          </div>
          <button className="botao-pequeno" disabled={mexendoNoExemplo} onClick={() => void removerExemplo()}>
            {mexendoNoExemplo ? 'removendo…' : 'remover exemplo'}
          </button>
        </div>
      )}

      <section className="revisao-numeros">
        {[
          ['a conferir', resumo.pendentes, resumo.graves > 0],
          ['graves', resumo.graves, resumo.graves > 0],
          ['aprovados', resumo.aprovados, false],
          ['rejeitados', resumo.rejeitados, false],
          ['coletas no total', resumo.total, false],
        ].map(([rotulo, valor, destaque]) => (
          <div className={'numero-caixa' + (destaque ? ' destaque' : '')} key={String(rotulo)}>
            <span className="numero">{String(valor)}</span>
            <span className="rotulo">{String(rotulo)}</span>
          </div>
        ))}
      </section>

      {/* Filtro à esquerda, quem assina as decisões à direita: os dois valem
          para a lista inteira logo abaixo. */}
      <div className="revisao-barra">
        <nav className="revisao-filtros" aria-label="Filtrar registros">
          {(['pendentes', 'decididos', 'todos'] as FiltroRevisao[]).map(opcao => (
            <button
              key={opcao}
              type="button"
              className={'filtro' + (filtro === opcao ? ' ativo' : '')}
              aria-pressed={filtro === opcao}
              onClick={() => setFiltro(opcao)}
            >
              {opcao}
            </button>
          ))}
        </nav>
        <label className="revisao-autor">
          quem está revisando
          <input value={autor} onChange={e => setAutor(e.target.value)} />
        </label>
      </div>

      {erro && <div className="revisao-alerta">{erro}</div>}

      <main className="revisao-lista">
        {fila.length === 0 && guardados.length === 0 && (
          <div className="vazio">
            <p>
              <b>Nenhuma coleta neste aparelho ainda.</b><br />
              Os registros chegam do app de campo (<code>campo.html</code>), que o catador usa
              na praia, sem internet.
            </p>
            <div className="vazio-acao">
              <button className="botao-pequeno" disabled={mexendoNoExemplo} onClick={() => void carregarExemplo()}>
                {mexendoNoExemplo ? 'carregando…' : 'Carregar um dia de exemplo'}
              </button>
              <span className="campo-dica">
                O exemplo fica marcado como demonstração e pode ser removido a qualquer momento.
              </span>
            </div>
          </div>
        )}
        {fila.length === 0 && guardados.length > 0 && (
          <p className="vazio">
            {filtro === 'pendentes'
              ? 'Nada esperando conferência. Todas as coletas passaram nas checagens.'
              : 'Nenhum registro neste filtro.'}
          </p>
        )}
        {fila.map(item => (
          <CartaoRevisao
            key={item.registro.conteudo.id}
            item={item}
            assinaturaConfere={assinaturas.get(item.registro.conteudo.id) ?? null}
            aoDecidir={aplicarDecisao}
            verFoto={verFotos && nuvem && !guardados.find(g => g.id === item.registro.conteudo.id)?.demonstracao
              ? () => baixarFoto(nuvem, item.registro.conteudo.id)
              : undefined}
          />
        ))}
      </main>

      <section className="revisao-lotes">
        <h2>Lotes diários</h2>
        <p className="campo-dica">
          Só a raiz de Merkle e os totais vão para a cadeia. Nenhuma foto, nenhum nome,
          nenhuma localização exata, nenhum registro individual.
        </p>
        <div className="rolagem">
        <table>
          <thead>
            <tr>
              <th>dia</th><th>coletas</th><th>peso</th><th>a conferir</th>
              <th>raiz de Merkle</th><th></th>
            </tr>
          </thead>
          <tbody>
            {lotes.map(lote => (
              <tr key={lote.dataLote}>
                <td>{lote.dataLote}</td>
                <td>{lote.payload.quantidadeRegistros}</td>
                <td>{lote.payload.pesoTotalKg} kg</td>
                <td>{lote.payload.quantidadeSinalizados}</td>
                <td><code>{lote.payload.merkleRoot.slice(0, 18)}…</code></td>
                <td>
                  {ancoragens.has(lote.dataLote)
                    ? <span className="ancorado">ancorado {ancoragens.get(lote.dataLote)?.slice(0, 12)}…</span>
                    : <button className="botao-pequeno" onClick={() => void ancorar(lote.dataLote)}>
                        ancorar (simulado)
                      </button>}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        </div>
      </section>
    </div>
  );
}

interface PropsCartao {
  item: ItemRevisao;
  assinaturaConfere: boolean | null;
  aoDecidir: (r: RegistroEvidencia, d: 'aprovado' | 'rejeitado', j: string) => void | Promise<void>;
  /** Presente só com o envio de fotos ligado e papel de quem confere. */
  verFoto?: () => Promise<Blob | null>;
}

function CartaoRevisao({ item, assinaturaConfere, aoDecidir, verFoto }: PropsCartao) {
  const [justificativa, setJustificativa] = useState('');
  const { conteudo, sinalizacoes, revisao } = item.registro;
  const grave = sinalizacoes.some(s => s.gravidade === 'alta');

  return (
    <article className={'cartao' + (grave ? ' grave' : '')}>
      <header>
        <h3>
          {conteudo.pesoKg} kg de {ROTULOS_MATERIAL[conteudo.classificacao.classeFinal]}
        </h3>
        {sinalizacoes.length > 0 && (
          <span className={'gravidade' + (grave ? ' alta' : '')}>{grave ? 'grave' : 'atenção'}</span>
        )}
        <span className="quando">{horaCurta(conteudo.timestampDispositivo)}</span>
      </header>

      <dl className="dados">
        <div><dt>ponto</dt><dd>{conteudo.pontoColetaId}</dd></div>
        <div><dt>área (geohash 7)</dt><dd><code>{conteudo.geohash}</code></dd></div>
        <div><dt>coletor</dt><dd><code>{conteudo.coletorPseudonimo.slice(0, 12)}…</code></dd></div>
        <div>
          <dt>classificação</dt>
          <dd>
            {conteudo.classificacao.classeSugerida} a {Math.round(conteudo.classificacao.confianca * 100)}%
            {conteudo.classificacao.corrigidoPorHumano
              && ` · corrigido para ${conteudo.classificacao.classeFinal}`}
          </dd>
        </div>
        <div><dt>foto (pHash)</dt><dd><code>{conteudo.pHash}</code></dd></div>
        <div>
          <dt>integridade</dt>
          <dd>
            {item.hashConfere ? 'hash confere' : 'HASH NÃO CONFERE'}
            {' · '}
            {assinaturaConfere === null ? 'assinatura não verificada'
              : assinaturaConfere ? 'assinatura confere' : 'ASSINATURA INVÁLIDA'}
          </dd>
        </div>
      </dl>

      {verFoto && <FotoDaColeta baixar={verFoto} />}

      <section className="sinais">
        {sinalizacoes.map(sinal => (
          <div key={sinal.codigo} className={'sinal ' + sinal.gravidade}>
            <b>{sinal.motivo}</b>
            {sinal.detalhes && (
              <ul>
                {Object.entries(sinal.detalhes).map(([chave, valor]) => (
                  <li key={chave}><span>{rotuloDetalhe(chave)}</span>{valorDetalhe(valor)}</li>
                ))}
              </ul>
            )}
          </div>
        ))}
      </section>

      {item.relacionados.length > 0 && (
        <section className="relacionados">
          <h4>Registros comparados</h4>
          {item.relacionados.map(outro => (
            <div key={outro.conteudo.id}>
              {horaCurta(outro.conteudo.timestampDispositivo)} · {outro.conteudo.pesoKg} kg ·{' '}
              {ROTULOS_MATERIAL[outro.conteudo.classificacao.classeFinal]} ·{' '}
              <code>{outro.conteudo.pHash}</code>
            </div>
          ))}
        </section>
      )}

      {revisao && (
        <div className="decisao-anterior">
          já {revisao.decisao} por {revisao.autor} em {horaCurta(revisao.timestamp)}:{' '}
          <i>{revisao.justificativa}</i>
        </div>
      )}

      <footer>
        <textarea
          value={justificativa}
          onChange={e => setJustificativa(e.target.value)}
          placeholder="O que você verificou? (fica registrado com seu nome e vale como prestação de contas)"
          rows={2}
        />
        <div className="acoes">
          <button
            className="botao-aprovar"
            onClick={() => void aoDecidir(item.registro, 'aprovado', justificativa)}
          >
            Aprovar coleta
          </button>
          <button
            className="botao-rejeitar"
            onClick={() => void aoDecidir(item.registro, 'rejeitado', justificativa)}
          >
            Rejeitar coleta
          </button>
        </div>
      </footer>
    </article>
  );
}

/* ---------------------------------------------------------------- foto --- */

type EstadoFoto =
  | { tipo: 'fechada' }
  | { tipo: 'baixando' }
  | { tipo: 'aberta'; url: string }
  | { tipo: 'ausente' }
  | { tipo: 'erro'; mensagem: string };

/** Baixa só quando pedem: a lista pode ter centenas de cartões. */
function FotoDaColeta({ baixar }: { baixar: () => Promise<Blob | null> }) {
  const [estado, setEstado] = useState<EstadoFoto>({ tipo: 'fechada' });

  // A foto mora num endereço de memória desta aba, e ele é liberado ao sair.
  useEffect(() => () => {
    if (estado.tipo === 'aberta') URL.revokeObjectURL(estado.url);
  }, [estado]);

  const abrir = async () => {
    setEstado({ tipo: 'baixando' });
    try {
      const foto = await baixar();
      setEstado(foto ? { tipo: 'aberta', url: URL.createObjectURL(foto) } : { tipo: 'ausente' });
    } catch (e) {
      setEstado({ tipo: 'erro', mensagem: e instanceof Error ? e.message : String(e) });
    }
  };

  if (estado.tipo === 'aberta') {
    return (
      <figure className="foto-coleta">
        <img src={estado.url} alt="Foto da coleta" />
        <button className="botao-pequeno" onClick={() => setEstado({ tipo: 'fechada' })}>fechar foto</button>
      </figure>
    );
  }
  return (
    <div className="foto-coleta">
      <button className="botao-pequeno" disabled={estado.tipo === 'baixando'} onClick={() => void abrir()}>
        {estado.tipo === 'baixando' ? 'baixando a foto…' : 'ver foto'}
      </button>
      {estado.tipo === 'ausente' && (
        <span className="campo-dica">
          A foto desta coleta não está na base: o celular ainda não mandou, ou o prazo de guarda passou.
        </span>
      )}
      {estado.tipo === 'erro' && <span className="campo-dica">{estado.mensagem}</span>}
    </div>
  );
}

/* ---------------------------------------------------------------- base --- */

const TEXTO_BASE: Record<Exclude<EstadoBase['tipo'], 'ok' | 'erro' | 'carregando'>, string> = {
  'sem-projeto': 'Este site não tem a base compartilhada configurada: a tela mostra só o que está neste navegador.',
  'sem-sessao': 'Entre no painel do projeto (#/painel) para ver as coletas que os celulares enviaram.',
  'sem-permissao': 'Seu usuário não tem papel de validador ou gestor: a tela mostra só o que está neste navegador.',
};

function LinhaBase({ estado, aoAtualizar }: { estado: EstadoBase; aoAtualizar: () => void }) {
  if (estado.tipo === 'ok') {
    return (
      <div className="revisao-base">
        <span>
          <b>{estado.total}</b> {estado.total === 1 ? 'coleta recebida' : 'coletas recebidas'} dos
          celulares · atualizado às {new Date(estado.quando).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}
        </span>
        <button className="botao-pequeno" onClick={aoAtualizar}>atualizar</button>
      </div>
    );
  }
  if (estado.tipo === 'carregando') {
    return <div className="revisao-base"><span>Buscando as coletas na base…</span></div>;
  }
  if (estado.tipo === 'erro') {
    return (
      <div className="revisao-alerta">
        Não deu para buscar as coletas na base: {estado.mensagem}{' '}
        <button className="botao-pequeno" onClick={aoAtualizar}>tentar de novo</button>
      </div>
    );
  }
  return <div className="revisao-base"><span>{TEXTO_BASE[estado.tipo]}</span></div>;
}
