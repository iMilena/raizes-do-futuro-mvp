/* ---------------------------------------------------------------------------
   O que só o navegador sabe fazer na exportação: regravar a foto e entregar o
   arquivo para a pessoa.

   Regravar a foto faz duas coisas de uma vez:

   · tira o EXIF. A câmera do celular pode gravar a coordenada exata dentro do
     JPEG, e o módulo inteiro guarda posição com precisão de 150 m de propósito.
     Desenhar a imagem num canvas e codificar de novo produz um JPEG sem
     metadado nenhum.
   · reduz o tamanho. O modelo enxerga 224 px; 1024 px no lado maior sobram para
     recorte e aumento de dados no treino, e uma foto de 3 MB vira uns 200 kB.
     Cem coletas cabem num envio por WhatsApp em 3G.

   `createImageBitmap` já aplica a rotação do EXIF, então a foto não sai deitada.
--------------------------------------------------------------------------- */

export const LADO_MAIOR_PX = 1024;
export const QUALIDADE_JPEG = 0.9;

export async function prepararFotoParaTreino(foto: Blob): Promise<Blob> {
  const bitmap = await createImageBitmap(foto);
  try {
    const escala = Math.min(1, LADO_MAIOR_PX / Math.max(bitmap.width, bitmap.height));
    const largura = Math.max(1, Math.round(bitmap.width * escala));
    const altura = Math.max(1, Math.round(bitmap.height * escala));

    if (typeof OffscreenCanvas !== 'undefined') {
      const tela = new OffscreenCanvas(largura, altura);
      const ctx = tela.getContext('2d');
      if (!ctx) throw new Error('canvas indisponível');
      ctx.drawImage(bitmap, 0, 0, largura, altura);
      return await tela.convertToBlob({ type: 'image/jpeg', quality: QUALIDADE_JPEG });
    }

    // Safari antigo não tem OffscreenCanvas.
    const tela = document.createElement('canvas');
    tela.width = largura;
    tela.height = altura;
    const ctx = tela.getContext('2d');
    if (!ctx) throw new Error('canvas indisponível');
    ctx.drawImage(bitmap, 0, 0, largura, altura);
    return await new Promise<Blob>((resolver, rejeitar) => {
      tela.toBlob(
        b => (b ? resolver(b) : rejeitar(new Error('não foi possível gerar o JPEG'))),
        'image/jpeg', QUALIDADE_JPEG);
    });
  } finally {
    bitmap.close();
  }
}

/* ------------------------------------------------------------- entregar --- */

/** O aparelho oferece a folha de compartilhar (WhatsApp, Drive, e-mail) com arquivo? */
export function podeCompartilharArquivo(): boolean {
  try {
    const teste = new File([''], 'teste.zip', { type: 'application/zip' });
    return typeof navigator.canShare === 'function' && navigator.canShare({ files: [teste] });
  } catch {
    return false;
  }
}

export type ResultadoEntrega = 'compartilhado' | 'salvo' | 'cancelado';

/** Abre a folha de compartilhar do celular. Se ela falhar, salva no aparelho. */
export async function compartilharArquivo(arquivo: Blob, nome: string): Promise<ResultadoEntrega> {
  const comoArquivo = new File([arquivo], nome, { type: 'application/zip' });
  try {
    await navigator.share({ files: [comoArquivo], title: nome });
    return 'compartilhado';
  } catch (erro) {
    // Fechar a folha sem escolher nada não é erro: a pessoa desistiu.
    if (erro instanceof DOMException && erro.name === 'AbortError') return 'cancelado';
    salvarArquivo(arquivo, nome);
    return 'salvo';
  }
}

/** Baixa o arquivo. No Android cai na pasta Downloads. */
export function salvarArquivo(arquivo: Blob, nome: string): ResultadoEntrega {
  const url = URL.createObjectURL(arquivo);
  const link = document.createElement('a');
  link.href = url;
  link.download = nome;
  document.body.appendChild(link);
  link.click();
  link.remove();
  // O download começa de forma assíncrona; revogar na hora cancela em alguns navegadores.
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
  return 'salvo';
}
