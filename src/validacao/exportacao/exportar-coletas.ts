/* ---------------------------------------------------------------------------
   Exportação das coletas, para testar e retreinar a IA.

   Dois usos. No celular, com o envio de fotos desligado (o padrão), é o único
   caminho pelo qual as fotos reais saem do aparelho. No painel da coordenação,
   com o envio ligado, o mesmo ZIP é montado com as fotos que chegaram à base
   (opção `lerFoto`). Sai um ZIP:

     boipeba/<material>/<data>_<hora>_<id>.jpg   as fotos, já na pasta que o
                                                 treino lê (modelo/dados/boipeba)
     planilhas/coletas-<ponto>-<data>.csv        uma linha por coleta
     LEIA-ME.txt                                 o que é, e o que não fazer

   A pasta de cada foto é o material que ficou valendo (`classeFinal`), não o
   que a IA sugeriu: quem estava com o material na mão é o rótulo. As fotos que
   o catador corrigiu são as mais valiosas para o retreino, e a planilha diz
   quais são.

   O nome do arquivo carrega o começo do id do registro. É ele que liga a foto à
   linha da planilha, e é estável: exportar duas vezes gera o mesmo nome, então
   juntar exportações na mesma pasta não duplica foto. A divisão de treino e
   teste do modelo é por hash do nome, e por isso também fica estável.

   O que NÃO vai: pseudônimo do coletor, geohash e chave do aparelho. Nada disso
   ajuda a avaliar a IA nem a calibrar peso, e cada um é um passo a mais na
   direção de identificar alguém.

   As fotos passam por `prepararFoto` antes de entrar, e no navegador isso
   reduz e regrava o JPEG (ver foto-para-treino.ts). Regravar tira os metadados
   EXIF, inclusive a coordenada exata que a câmera pode ter gravado: o resto do
   módulo guarda posição com precisão de 150 m de propósito, e a foto não pode
   ser a porta dos fundos.
--------------------------------------------------------------------------- */
import type { BancoLocal, RegistroGuardado } from '../armazenamento/bd.js';
import { DIAS_RETENCAO_PADRAO } from '../armazenamento/retencao.js';
import { CLASSES_MATERIAL } from '../dominio/tipos.js';
import type { ClasseMaterial } from '../dominio/tipos.js';
import { montarZip } from './zip.js';
import type { EntradaZip } from './zip.js';

/** Recebe a foto guardada e devolve o JPEG que vai no ZIP. Lança se não conseguir ler. */
export type PrepararFoto = (_foto: Blob) => Promise<Blob>;

export interface OpcoesExportacao {
  prepararFoto: PrepararFoto;
  agora?: () => Date;
  /** Fuso para data e hora da planilha. Padrão: o do aparelho. */
  fusoHorario?: string;
  /** Chamado a cada foto, para a tela mostrar progresso. */
  aoProgredir?: (_feitas: number, _total: number) => void;
  /**
   * De onde vem a foto de cada coleta. Padrão: o banco do aparelho. O painel da
   * coordenação passa a leitura do armazenamento da base. `undefined` ou
   * `null` quer dizer "não tem foto"; lançar interrompe a exportação.
   */
  lerFoto?: (_id: string) => Promise<Blob | null | undefined>;
  /** Por que falta a foto, como a planilha e o LEIA-ME dizem. Padrão: o prazo do aparelho. */
  semFoto?: { planilha: string; leiaMe: string };
}

export interface ResumoExportacao {
  coletas: number;
  fotos: number;
  /** Coletas cuja foto já foi apagada pelo prazo de retenção. */
  semFoto: number;
  /** Fotos que existiam mas não puderam ser lidas. */
  fotosIlegiveis: number;
  /** Coletas em que o catador mudou o material que a IA sugeriu. */
  corrigidas: number;
  porMaterial: Record<ClasseMaterial, number>;
}

export interface Exportacao {
  arquivo: Blob;
  nomeArquivo: string;
  resumo: ResumoExportacao;
}

/** Pasta raiz das fotos no ZIP. Igual a `afinamento.diretorio_fotos` do treino. */
export const PASTA_FOTOS = 'boipeba';

const COLUNAS = [
  'id', 'data', 'hora', 'ponto_coleta',
  'material_sugerido_ia', 'confianca_ia_pct', 'material_final', 'corrigido_pelo_catador',
  'peso_kg', 'ocupacao_quadro_pct', 'versao_modelo', 'alertas', 'revisao', 'foto',
] as const;

export async function exportarColetas(
  banco: BancoLocal,
  opcoes: OpcoesExportacao,
): Promise<Exportacao> {
  const agora = (opcoes.agora ?? (() => new Date()))();
  const formatar = formatadores(opcoes.fusoHorario);

  /* Demonstração fica de fora: é encenação montada para a tela de conferência,
     e uma foto de exemplo no meio do retreino ensinaria o modelo a reconhecer
     o exemplo. */
  const semFoto = opcoes.semFoto ?? {
    planilha: `apagada (prazo de ${DIAS_RETENCAO_PADRAO} dias)`,
    leiaMe: `apagada pelo prazo de ${DIAS_RETENCAO_PADRAO} dias`,
  };
  const lerFoto = opcoes.lerFoto ?? (async (id: string) => (await banco.lerFoto(id))?.arquivo);

  const registros = (await banco.listarRegistros())
    .filter(r => !r.demonstracao)
    .sort((a, b) => a.timestamp.localeCompare(b.timestamp));

  const resumo: ResumoExportacao = {
    coletas: registros.length, fotos: 0, semFoto: 0, fotosIlegiveis: 0, corrigidas: 0,
    porMaterial: Object.fromEntries(CLASSES_MATERIAL.map(c => [c, 0])) as Record<ClasseMaterial, number>,
  };

  const entradas: EntradaZip[] = [];
  const linhas: string[][] = [];

  for (const [i, guardado] of registros.entries()) {
    const { conteudo, sinalizacoes, revisao } = guardado.registro;
    const { classificacao } = conteudo;
    const quando = new Date(conteudo.timestampDispositivo);
    const { data, hora } = formatar(quando);
    /* Sem modelo carregado, quem escolheu foi a pessoa e não houve sugestão: as
       colunas da IA ficam vazias, em vez de parecer que a IA acertou. */
    const semIa = classificacao.versaoModelo === 'sem-modelo';

    resumo.porMaterial[classificacao.classeFinal]++;
    if (classificacao.corrigidoPorHumano) resumo.corrigidas++;

    const situacaoFoto = await incluirFoto(lerFoto, guardado, quando, data, hora, opcoes, entradas);
    if (situacaoFoto === 'apagada') resumo.semFoto++;
    else if (situacaoFoto === 'ilegivel') resumo.fotosIlegiveis++;
    else resumo.fotos++;

    linhas.push([
      conteudo.id,
      data,
      hora,
      conteudo.pontoColetaId,
      semIa ? '' : classificacao.classeSugerida,
      semIa ? '' : decimal(classificacao.confianca * 100, 1),
      classificacao.classeFinal,
      semIa ? '' : classificacao.corrigidoPorHumano ? 'sim' : 'não',
      decimal(conteudo.pesoKg, 2),
      conteudo.ocupacaoQuadro === null ? '' : decimal(conteudo.ocupacaoQuadro * 100, 1),
      classificacao.versaoModelo,
      sinalizacoes.map(s => s.codigo).join(', '),
      revisao ? revisao.decisao : (sinalizacoes.length > 0 ? 'aguardando' : ''),
      situacaoFoto === 'apagada'
        ? semFoto.planilha
        : situacaoFoto === 'ilegivel' ? 'não pôde ser lida' : situacaoFoto,
    ]);

    opcoes.aoProgredir?.(i + 1, registros.length);
  }

  const ponto = registros.at(-1)?.registro.conteudo.pontoColetaId ?? 'aparelho';
  const carimbo = `${formatar(agora).data}_${formatar(agora).hora.replace(':', '')}`;
  const nomePlanilha = `planilhas/coletas-${seguro(ponto)}-${carimbo}.csv`;

  entradas.push(
    texto(nomePlanilha, planilha(linhas), agora),
    texto('LEIA-ME.txt', leiaMe(resumo, nomePlanilha, agora, formatar, semFoto.leiaMe), agora),
  );

  return {
    arquivo: montarZip(entradas),
    nomeArquivo: `coletas-${seguro(ponto)}-${carimbo}.zip`,
    resumo,
  };
}

/* ------------------------------------------------------------------ foto --- */

async function incluirFoto(
  lerFoto: NonNullable<OpcoesExportacao['lerFoto']>,
  guardado: RegistroGuardado,
  quando: Date,
  data: string,
  hora: string,
  opcoes: OpcoesExportacao,
  entradas: EntradaZip[],
): Promise<string | 'apagada' | 'ilegivel'> {
  const foto = await lerFoto(guardado.id);
  if (!foto) return 'apagada';

  let preparada: Blob;
  try {
    preparada = await opcoes.prepararFoto(foto);
  } catch (erro) {
    /* Não cai para a foto original: ela pode trazer GPS no EXIF, e é
       justamente isso que a preparação tira. Melhor faltar uma foto. */
    console.warn('[exportação] foto ilegível', guardado.id, erro);
    return 'ilegivel';
  }

  const classe = guardado.registro.conteudo.classificacao.classeFinal;
  const nome = `${PASTA_FOTOS}/${classe}/${data}_${hora.replace(':', '')}_${guardado.id.slice(0, 8)}.jpg`;
  entradas.push({ nome, dados: new Uint8Array(await preparada.arrayBuffer()), modificadoEm: quando });
  return nome;
}

/* -------------------------------------------------------------- planilha --- */

/* Ponto e vírgula, vírgula decimal e BOM: é o que faz o Excel em português
   abrir a planilha certa com dois cliques. Para ler em Python:
   pandas.read_csv(caminho, sep=';', decimal=','). */
function planilha(linhas: string[][]): string {
  const celula = (valor: string) =>
    /[;"\n\r]/.test(valor) ? `"${valor.replace(/"/g, '""')}"` : valor;
  return '﻿' + [COLUNAS as readonly string[], ...linhas]
    .map(linha => linha.map(celula).join(';'))
    .join('\r\n') + '\r\n';
}

function decimal(valor: number, casas: number): string {
  return valor.toFixed(casas).replace('.', ',');
}

/* ---------------------------------------------------------------- leia-me --- */

function leiaMe(
  resumo: ResumoExportacao,
  nomePlanilha: string,
  agora: Date,
  formatar: ReturnType<typeof formatadores>,
  motivoSemFoto: string,
): string {
  const { data, hora } = formatar(agora);
  const porMaterial = CLASSES_MATERIAL
    .map(c => `  ${c.padEnd(9)} ${resumo.porMaterial[c]}`)
    .join('\n');

  return `Exportação de coletas · Raízes do Futuro
Gerada em ${data} às ${hora}

Coletas: ${resumo.coletas}
Fotos incluídas: ${resumo.fotos}
Coletas sem foto (${motivoSemFoto}): ${resumo.semFoto}
Fotos que não puderam ser lidas: ${resumo.fotosIlegiveis}
Coletas em que o catador corrigiu a IA: ${resumo.corrigidas}

Por material:
${porMaterial}


O QUE TEM AQUI

${PASTA_FOTOS}/<material>/   as fotos, separadas pelo material que o catador
                         confirmou. O nome começa com data e hora, e termina com
                         o começo do id da coleta, que é a primeira coluna da
                         planilha.

${nomePlanilha}
                         uma linha por coleta: o que a IA sugeriu, com qual
                         confiança, o que ficou valendo, o peso da balança e os
                         alertas antifraude. Abre no Excel com dois cliques.


COMO USAR NO RETREINO DA IA

Descompacte dentro de modelo/dados/ do repositório. As fotos caem em
modelo/dados/${PASTA_FOTOS}/<material>/, que é onde o treino procura. Exportações
de aparelhos e dias diferentes podem ser descompactadas na mesma pasta: a mesma
coleta sempre gera o mesmo nome de arquivo, então nada duplica.

Depois, siga "Retreinar com as fotos de Boipeba" em modelo/README.md.


CUIDADO

As fotos podem mostrar pessoas, casas e lugares. São para treinar e avaliar a
IA, e só isso: não publique, não poste em grupo e não use em material de
divulgação. A localização exata que a câmera grava foi removida das fotos,
e a planilha não traz nome nem identificação do coletor.

Guarde o ZIP numa pasta com acesso restrito, e apague quando o retreino
terminar.
`;
}

/* ----------------------------------------------------------------- apoio --- */

function texto(nome: string, conteudo: string, modificadoEm: Date): EntradaZip {
  return { nome, dados: new TextEncoder().encode(conteudo), modificadoEm };
}

function seguro(valor: string): string {
  return valor.normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^\w-]+/g, '-');
}

function formatadores(fusoHorario?: string) {
  const formato = new Intl.DateTimeFormat('en-CA', {
    timeZone: fusoHorario,
    year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  });
  return (quando: Date) => {
    const p = Object.fromEntries(formato.formatToParts(quando).map(x => [x.type, x.value]));
    return { data: `${p['year']}-${p['month']}-${p['day']}`, hora: `${p['hour']}:${p['minute']}` };
  };
}
