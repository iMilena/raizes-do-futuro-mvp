/* Fonte da marca para desenhos em <canvas>, que não aceita var(--rf-fonte). */

let pilha = null;

function pilhaDaFonte() {
  if (pilha) return pilha;
  const lido =
    typeof document !== 'undefined'
      ? getComputedStyle(document.documentElement).getPropertyValue('--rf-fonte').trim()
      : '';
  pilha = lido || 'sans-serif';
  return pilha;
}

/**
 * Valor pronto para `ctx.font`, com a Geist.
 * @param {number} tamanhoPx
 * @param {400|500|600} [peso=600]
 */
export function fonteCanvas(tamanhoPx, peso = 600) {
  return `${peso} ${tamanhoPx}px ${pilhaDaFonte()}`;
}
