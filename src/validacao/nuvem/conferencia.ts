/* ---------------------------------------------------------------------------
   Traz para o painel de conferência o que os celulares enviaram.

   O painel já sabe mostrar registros do banco local do navegador (é assim que o
   exemplo de demonstração aparece). Então, em vez de uma segunda tela para a
   nuvem, as coletas da base entram nesse mesmo banco, e a tela não muda.

   Regra de quem manda em cada parte do registro:
     · o CONTEÚDO (o que foi coletado) é o que o celular assinou, e não muda
     · a DECISÃO da conferência e o carimbo do servidor vêm da base, que é onde a
       decisão é gravada. Decisão local que a base não tem não existe: o painel
       só grava localmente depois que a base aceitou.

   Registros vindos da base entram SEM fila (`enfileirar: false`): o painel não
   reenvia o que acabou de baixar.
--------------------------------------------------------------------------- */
import type { BancoLocal } from '../armazenamento/bd.js';
import { dataLoteDe } from '../ancoragem/lote-diario.js';
import type { RegistroEvidencia } from '../dominio/tipos.js';

export interface ResultadoJuncao {
  novos: number;
  atualizados: number;
  total: number;
}

export async function juntarEvidenciasDaBase(
  banco: BancoLocal,
  vindos: RegistroEvidencia[],
): Promise<ResultadoJuncao> {
  let novos = 0;
  let atualizados = 0;

  for (const registro of vindos) {
    const id = registro.conteudo.id;
    const local = await banco.lerRegistro(id);

    if (!local) {
      await banco.salvarRegistro({
        id,
        dataLote: dataLoteDe(registro.conteudo.timestampDispositivo),
        timestamp: registro.conteudo.timestampDispositivo,
        registro,
      }, undefined, { enfileirar: false });
      novos++;
      continue;
    }

    /* A base sem decisão não apaga decisão local: ela pode ter sido tomada
       neste navegador antes de alguém entrar, e apagar seria perder o trabalho
       de quem revisou. */
    const revisao = registro.revisao ?? local.registro.revisao;
    const mudou =
      JSON.stringify(local.registro.revisao) !== JSON.stringify(revisao)
      || local.registro.timestampServidor !== registro.timestampServidor;
    if (mudou) {
      await banco.atualizarRegistro({
        ...local,
        registro: { ...local.registro, revisao, timestampServidor: registro.timestampServidor },
      });
      atualizados++;
    }
  }

  return { novos, atualizados, total: vindos.length };
}
