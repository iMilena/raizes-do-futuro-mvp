/* ---------------------------------------------------------------------------
   Tela inicial e tela da fila.

   A inicial tem UM botão grande. Não tem menu, não tem aba, não tem histórico
   na primeira dobra. Quem abre este app está com material na mão e quer
   registrar; qualquer outra coisa é obstáculo.

   O contador de pendentes aparece embaixo porque responde à única outra
   pergunta que o catador faz ao app: "o que eu registrei já foi?".
--------------------------------------------------------------------------- */
import React from 'react';
import type { SituacaoFila } from '../../dominio/tipos.js';
import { ROTULOS_MATERIAL } from '../material.js';
import { IconeAtencao, IconeCamera } from '../icones.js';
import type { RegistroGuardado } from '../../armazenamento/bd.js';

interface PropsInicio {
  contagem: Record<SituacaoFila, number>;
  online: boolean;
  sincronizando: boolean;
  aoRegistrar: () => void;
  aoSincronizar: () => void;
  aoVerFila: () => void;
  /** Dias até a foto mais antiga ser apagada, quando isso está perto. */
  diasAteApagar: number | null;
  aoExportar: () => void;
  /** Envio à base: sem projeto configurado, as coletas ficam só no aparelho. */
  /**
   * `fotosAEnviar` é null quando o envio de fotos está desligado, que é o
   * padrão: aí a foto fica só no celular, e a tela não fala de foto.
   */
  conta: { nuvemConfigurada: boolean; nome: string | null; fotosAEnviar: number | null };
  aoEntrar: () => void;
  aoSair: () => void;
}

/** A partir de quantos dias antes do prazo a tela inicial avisa. */
export const DIAS_DE_AVISO = 7;

export function TelaInicio({
  contagem, online, sincronizando, aoRegistrar, aoSincronizar, aoVerFila, diasAteApagar, aoExportar,
  conta, aoEntrar, aoSair,
}: PropsInicio) {
  const pendentes = contagem.pendente + contagem.enviando;
  const podeEnviar = conta.nuvemConfigurada && conta.nome !== null;
  const aEnviar = pendentes + contagem.falhou;

  return (
    <>
      <div className="campo-corpo">
        <h2 className="campo-pergunta">Registrar coleta</h2>
        <p className="campo-dica">
          Funciona sem internet. O aplicativo guarda e envia sozinho depois.
        </p>

        <div className="fila-resumo">
          <div className="fila-caixa">
            <span className="numero">{pendentes}</span>
            <span className="rotulo">a enviar</span>
          </div>
          <div className="fila-caixa">
            <span className="numero">{contagem.enviado}</span>
            <span className="rotulo">enviadas</span>
          </div>
          <div className="fila-caixa">
            <span className="numero">{contagem.falhou}</span>
            <span className="rotulo">a conferir</span>
          </div>
        </div>

        {diasAteApagar !== null && diasAteApagar <= DIAS_DE_AVISO && (
          <div className="aviso" role="status">
            <b className="aviso-titulo">
              <IconeAtencao tamanho={24} />
              {diasAteApagar <= 0
                ? 'Há fotos sendo apagadas hoje.'
                : `Há fotos que serão apagadas em ${diasAteApagar} ${diasAteApagar === 1 ? 'dia' : 'dias'}.`}
            </b>
            <span>Exporte antes, para a coordenação usar no treino da IA.</span>
            <button className="botao-voltar" onClick={aoExportar}>Exportar coletas →</button>
          </div>
        )}

        {conta.nuvemConfigurada && !podeEnviar && (
          <div className="aviso" role="status">
            <b className="aviso-titulo"><IconeAtencao tamanho={24} /> Entre para as coletas chegarem à coordenação.</b>
            <span>Sem entrar, elas ficam guardadas só neste celular. É só uma vez.</span>
            <button className="botao-voltar" onClick={aoEntrar}>Entrar →</button>
          </div>
        )}

        <button className="botao-voltar" onClick={aoVerFila}>Ver minhas coletas →</button>

        {podeEnviar && (
          <p className="campo-conta">
            <span>
              Enviando como <b>{conta.nome}</b>
              {conta.fotosAEnviar !== null && (conta.fotosAEnviar > 0
                ? ` · ${conta.fotosAEnviar} ${conta.fotosAEnviar === 1 ? 'foto' : 'fotos'} a enviar`
                : ' · fotos em dia')}
            </span>
            <button className="botao-voltar" onClick={aoSair}>sair</button>
          </p>
        )}
      </div>

      <div className="campo-rodape">
        <button className="botao botao-principal botao-gigante" onClick={aoRegistrar}>
          <IconeCamera tamanho={44} />
          Nova coleta
        </button>
        {podeEnviar && aEnviar > 0 && (
          <button
            className="botao botao-secundario"
            disabled={!online || sincronizando}
            onClick={aoSincronizar}
          >
            {sincronizando ? 'Enviando…' : online ? `Enviar ${aEnviar} agora` : 'Sem internet agora'}
          </button>
        )}
      </div>
    </>
  );
}

interface PropsFila {
  registros: RegistroGuardado[];
  situacoes: Map<string, SituacaoFila>;
  aoVoltar: () => void;
  aoExportar: () => void;
}

const TEXTO_SITUACAO: Record<SituacaoFila, string> = {
  pendente: 'a enviar',
  enviando: 'enviando',
  enviado: 'enviada ✓',
  falhou: 'a conferir',
};

export function TelaFila({ registros, situacoes, aoVoltar, aoExportar }: PropsFila) {
  return (
    <>
      <div className="campo-corpo">
        <button className="botao-voltar" onClick={aoVoltar}>← Voltar</button>
        <h2 className="campo-pergunta">Minhas coletas</h2>

        {registros.length === 0 && <p className="campo-dica">Nenhuma coleta registrada ainda.</p>}

        <div className="resumo">
          {registros.map(({ id, registro, timestamp }) => (
            <div className="resumo-linha" key={id}>
              <span>
                {new Date(timestamp).toLocaleString('pt-BR', {
                  day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit',
                })}
                {' · '}
                {ROTULOS_MATERIAL[registro.conteudo.classificacao.classeFinal]}
                {registro.sinalizacoes.length > 0 && (
                  <span className="marca-conferir" title="vai passar por conferência">
                    <IconeAtencao tamanho={18} />
                  </span>
                )}
              </span>
              <b>{registro.conteudo.pesoKg} kg</b>
              <span className="campo-dica">{TEXTO_SITUACAO[situacoes.get(id) ?? 'pendente']}</span>
            </div>
          ))}
        </div>
      </div>

      <div className="campo-rodape">
        <button className="botao botao-principal" onClick={aoVoltar}>Voltar</button>
        {registros.length > 0 && (
          <button className="botao botao-secundario" onClick={aoExportar}>
            Exportar para a coordenação
          </button>
        )}
      </div>
    </>
  );
}
