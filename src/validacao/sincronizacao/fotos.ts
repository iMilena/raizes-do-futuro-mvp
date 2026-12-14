/* ---------------------------------------------------------------------------
   Envio das fotos das coletas para o armazenamento privado da base.

   Só roda com o envio de fotos ligado (`enviarFotos` no supabase.json, que o
   build escreve quando a hospedagem define VITE_ENVIAR_FOTOS=sim). Ligar é
   decisão de consentimento, não de engenharia: o termo assinado pelas famílias
   precisa cobrir a foto saindo do celular ANTES de alguém ligar.

   Três regras:

   1. Só sobe a foto de coleta cujo REGISTRO já está na base (situação
      'enviado' na fila). A policy do armazenamento exige isso: é o registro que
      diz de quem é a coleta, e o armazenamento confere que quem manda a foto é
      quem mandou o registro.

   2. Nunca sobe o arquivo original. Sobe a cópia regravada por `preparar`
      (no navegador, 1024 px e JPEG novo, sem EXIF): a câmera pode ter gravado a
      coordenada exata dentro do arquivo, e o resto do módulo guarda posição com
      precisão de 150 m de propósito.

   3. Falha passageira (sem rede, sessão vencida) para a rodada e tenta na
      próxima. Recusa por regra deixa a foto para depois, sem parar as outras.

   A cópia do aparelho continua com o prazo dela (retencao.ts), enviada ou não.
--------------------------------------------------------------------------- */
import type { BancoLocal } from '../armazenamento/bd.js';
import type { ConfigSupabase, ResultadoEnvioFoto } from '../nuvem/supabase.js';
import { enviarFoto as enviarFotoPadrao } from '../nuvem/supabase.js';
import { ErroTransporte } from './transporte.js';

export interface OpcoesEnvioFotos {
  /** Regrava a foto para envio. Lança se não conseguir ler. */
  preparar: (_foto: Blob) => Promise<Blob>;
  enviar?: (_cfg: ConfigSupabase, _id: string, _jpeg: Blob) => Promise<ResultadoEnvioFoto>;
  /** Quantas fotos por rodada. Em 3G, cada uma leva uns segundos. */
  limite?: number;
  agora?: () => Date;
}

export interface ResultadoEnvioFotos {
  enviadas: number;
  /** Recusadas por regra ou ilegíveis nesta rodada. Ficam para a próxima. */
  recusadas: number;
  /** Fotos que continuam esperando, inclusive as de coleta que ainda não subiu. */
  restantes: number;
  erro?: string;
}

export async function enviarFotosPendentes(
  banco: BancoLocal,
  cfg: ConfigSupabase,
  opcoes: OpcoesEnvioFotos,
): Promise<ResultadoEnvioFotos> {
  const enviar = opcoes.enviar ?? enviarFotoPadrao;
  const limite = opcoes.limite ?? 20;
  const agora = opcoes.agora ?? (() => new Date());

  const naBase = new Set((await banco.itensDaFila('enviado')).map(i => i.id));
  const esperando = await banco.fotosNaoEnviadas();
  const prontas = esperando.filter(id => naBase.has(id)).slice(0, limite);

  let enviadas = 0;
  let recusadas = 0;
  let erro: string | undefined;

  for (const id of prontas) {
    const foto = await banco.lerFoto(id);
    if (!foto) continue; // o prazo apagou entre a listagem e agora

    let jpeg: Blob;
    try {
      jpeg = await opcoes.preparar(foto.arquivo);
    } catch (e) {
      // Sem a cópia limpa, não sobe nada: o original pode ter GPS.
      console.warn('[fotos] não deu para preparar a foto', id, e);
      recusadas++;
      continue;
    }

    let resultado: ResultadoEnvioFoto;
    try {
      resultado = await enviar(cfg, id, jpeg);
    } catch (e) {
      if (e instanceof ErroTransporte) { erro = e.message; break; }
      throw e;
    }

    if (resultado.situacao === 'recusada') {
      console.warn('[fotos]', id, resultado.motivo);
      recusadas++;
      continue;
    }
    await banco.marcarFotoEnviada(id, agora().toISOString());
    enviadas++;
  }

  return { enviadas, recusadas, restantes: esperando.length - enviadas, ...(erro ? { erro } : {}) };
}
