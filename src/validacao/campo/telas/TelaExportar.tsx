/* ---------------------------------------------------------------------------
   Exportar as coletas do aparelho, para a coordenação treinar e avaliar a IA.

   Em dois toques, e não em um, por uma exigência do celular: a folha de
   compartilhar só abre logo depois de um toque, e montar o arquivo leva alguns
   segundos. Então o primeiro toque prepara, e o segundo envia ou salva.

   A tela não fica na inicial. A inicial é de quem está com material na mão; esta
   é de quem fecha a semana, e chega por "Minhas coletas" ou pelo aviso de que
   foto vai ser apagada.
--------------------------------------------------------------------------- */
import React from 'react';
import type { ResumoExportacao } from '../../exportacao/exportar-coletas.js';
import { CLASSES_MATERIAL } from '../../dominio/tipos.js';
import { ROTULOS_MATERIAL } from '../material.js';

export type EstadoExportacao =
  | { fase: 'parado' }
  | { fase: 'preparando'; feitas: number; total: number }
  | { fase: 'pronto'; resumo: ResumoExportacao; nomeArquivo: string; entregue: 'compartilhado' | 'salvo' | null }
  | { fase: 'erro'; mensagem: string };

interface Props {
  estado: EstadoExportacao;
  fotosGuardadas: number;
  diasAteApagar: number | null;
  ultimaExportacao: string | null;
  podeCompartilhar: boolean;
  aoPreparar: () => void;
  aoCompartilhar: () => void;
  aoSalvar: () => void;
  aoVoltar: () => void;
}

export default function TelaExportar({
  estado, fotosGuardadas, diasAteApagar, ultimaExportacao, podeCompartilhar,
  aoPreparar, aoCompartilhar, aoSalvar, aoVoltar,
}: Props) {
  return (
    <>
      <div className="campo-corpo">
        <button className="botao-voltar" onClick={aoVoltar}>← Voltar</button>
        <h2 className="campo-pergunta">Exportar coletas</h2>
        <p className="campo-dica">
          Gera um arquivo com as fotos e uma planilha das coletas, para a
          coordenação treinar e conferir a inteligência artificial.
        </p>

        <div className="resumo">
          <div className="resumo-linha">
            <span>Fotos no celular</span>
            <b>{fotosGuardadas}</b>
          </div>
          {diasAteApagar !== null && (
            <div className="resumo-linha">
              <span>Próxima foto apagada</span>
              <b>{diasAteApagar <= 0 ? 'hoje' : diasAteApagar === 1 ? 'amanhã' : `em ${diasAteApagar} dias`}</b>
            </div>
          )}
          <div className="resumo-linha">
            <span>Última exportação</span>
            <b>{ultimaExportacao
              ? new Date(ultimaExportacao).toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' })
              : 'nunca'}</b>
          </div>
        </div>

        {estado.fase === 'pronto' && <ResumoPronto resumo={estado.resumo} />}

        {estado.fase === 'pronto' && estado.entregue === 'salvo' && (
          <p className="campo-dica" role="status">
            Arquivo <b>{estado.nomeArquivo}</b> salvo na pasta Downloads do celular.
          </p>
        )}
        {estado.fase === 'pronto' && estado.entregue === 'compartilhado' && (
          <p className="campo-dica" role="status">Arquivo enviado.</p>
        )}
        {estado.fase === 'erro' && (
          <div className="aviso" role="alert">
            <b>Não deu para gerar o arquivo.</b>
            <span>{estado.mensagem}</span>
          </div>
        )}

        <div className="aviso">
          <b>As fotos podem mostrar pessoas e casas.</b>
          <span>Envie só para a coordenação do projeto. Não poste em grupo nem em rede social.</span>
        </div>
      </div>

      <div className="campo-rodape">
        {estado.fase === 'pronto' ? (
          <>
            {podeCompartilhar && (
              <button className="botao botao-principal" onClick={aoCompartilhar}>
                Enviar (WhatsApp, Drive…)
              </button>
            )}
            <button
              className={'botao ' + (podeCompartilhar ? 'botao-secundario' : 'botao-principal')}
              onClick={aoSalvar}
            >
              Salvar no celular
            </button>
          </>
        ) : (
          <button
            className="botao botao-principal"
            disabled={estado.fase === 'preparando'}
            onClick={aoPreparar}
          >
            {estado.fase === 'preparando'
              ? `Preparando… ${estado.feitas} de ${estado.total}`
              : 'Preparar arquivo'}
          </button>
        )}
      </div>
    </>
  );
}

function ResumoPronto({ resumo }: { resumo: ResumoExportacao }) {
  return (
    <div className="resumo">
      <div className="resumo-linha"><span>Coletas no arquivo</span><b>{resumo.coletas}</b></div>
      <div className="resumo-linha"><span>Com foto</span><b>{resumo.fotos}</b></div>
      <div className="resumo-linha"><span>Material corrigido por você</span><b>{resumo.corrigidas}</b></div>
      {resumo.semFoto > 0 && (
        <div className="resumo-linha"><span>Foto já apagada</span><b>{resumo.semFoto}</b></div>
      )}
      {resumo.fotosIlegiveis > 0 && (
        <div className="resumo-linha"><span>Foto que não abriu</span><b>{resumo.fotosIlegiveis}</b></div>
      )}
      {CLASSES_MATERIAL.filter(c => resumo.porMaterial[c] > 0).map(c => (
        <div className="resumo-linha" key={c}>
          <span>{ROTULOS_MATERIAL[c]}</span><b>{resumo.porMaterial[c]}</b>
        </div>
      ))}
    </div>
  );
}
