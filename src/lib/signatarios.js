/* ---------------------------------------------------------------------------
   Ids dos signatários do cofre (2-de-3): territorio, verificacao, comunidade.

   Os dois primeiros tinham outros ids antes da migração 09. O mapa abaixo fica
   só para traduzir o que já estava salvo antes dela (estado no navegador, fila
   de envio pendente): a base passou a recusar os ids antigos, e uma assinatura
   presa na fila de um aparelho não pode entupir a sincronização. Nada novo nasce
   com eles.
--------------------------------------------------------------------------- */
const IDS_ANTERIORES = { viva: 'territorio', detrash: 'verificacao' };

/** Devolve o id atual de um signatário, traduzindo um id anterior à migração 09. */
export const normalizarSignatario = id => IDS_ANTERIORES[id] || id;
