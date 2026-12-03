/* ---------------------------------------------------------------------------
   Conserto de uma vez só, para aparelhos que usaram a versão sem nuvem.

   Até o envio à base compartilhada existir, o app de campo usava um transporte
   em memória que respondia "recebido" para tudo. Resultado: no celular, coletas
   aparecem como "enviadas" sem nunca terem saído dele. Quando o envio real
   chega, essas coletas precisam voltar para a fila, senão nunca sobem.

   Devolver tudo para "pendente" é seguro porque o servidor é idempotente: o id
   nasce no aparelho, e reenviar o que a base já tem não grava de novo (ver
   supabase/migracoes/07-evidencias-coleta.sql e transporte.ts). Errar para o
   lado de reenviar custa uma requisição; errar para o lado de não reenviar
   perde a coleta de alguém.

   Roda uma vez por aparelho, marcada no localStorage. Se o storage não existir
   (modo privado), roda a cada abertura, o que é só redundante.
--------------------------------------------------------------------------- */
import type { BancoLocal } from '../armazenamento/bd.js';

export const MARCA_REENVIO = 'raizes-validacao:reenvio-transporte-real-v1';

export async function devolverAFilaOQueNuncaSubiu(
  banco: BancoLocal,
  armazem: Pick<Storage, 'getItem' | 'setItem'> | null = guardarSeguro(),
): Promise<number> {
  if (armazem?.getItem(MARCA_REENVIO)) return 0;

  const marcados = await banco.itensDaFila('enviado');
  if (marcados.length > 0) {
    await banco.atualizarItensFila(marcados.map(item => ({
      ...item, situacao: 'pendente' as const, tentativas: 0, ultimoErro: null,
    })));
  }
  try { armazem?.setItem(MARCA_REENVIO, new Date().toISOString()); } catch { /* sem storage */ }
  return marcados.length;
}

function guardarSeguro(): Pick<Storage, 'getItem' | 'setItem'> | null {
  try { return globalThis.localStorage ?? null; } catch { return null; }
}
