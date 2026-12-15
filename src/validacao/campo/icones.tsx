/* ---------------------------------------------------------------------------
   Ícones do app de campo, no traço da identidade (manual de marca, versão 1).

   Formas geométricas simples, sem enfeite: um traço só, cantos arredondados,
   nenhuma cor própria. O ícone herda a cor do texto (`currentColor`), e quem
   decide a cor é o CSS, com a paleta da marca.

   Substituem os emojis. Emoji muda de desenho de um celular para outro (a
   "garrafa" de um aparelho era um frasco de sabonete, o "vidro" uma garrafa de
   champanhe estourando), e não conversa com a marca.
--------------------------------------------------------------------------- */
import React from 'react';
import type { ClasseMaterial } from '../dominio/tipos.js';
import { ICONES_MATERIAL, type NomeIconeMaterial } from './material.js';

interface PropsIcone {
  /** Lado do ícone, em px. */
  tamanho?: number;
  className?: string;
}

function Svg({ tamanho = 32, className, children }: PropsIcone & { children: React.ReactNode }) {
  return (
    <svg
      width={tamanho}
      height={tamanho}
      viewBox="0 0 32 32"
      fill="none"
      stroke="currentColor"
      strokeWidth={2.2}
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
      aria-hidden="true"
      focusable="false"
    >
      {children}
    </svg>
  );
}

/* --------------------------------------------------------------- materiais --- */

const DESENHOS: Record<NomeIconeMaterial, React.ReactNode> = {
  /* garrafa PET: tampa, gargalo curto, corpo reto com rótulo */
  garrafa: (
    <>
      <rect x="13" y="3" width="6" height="3.5" rx="1" />
      <path d="M13.5 6.5v2.5c-2.6 1.3-4 3.4-4 6V26a3 3 0 0 0 3 3h7a3 3 0 0 0 3-3V15c0-2.6-1.4-4.7-4-6V6.5" />
      <path d="M9.5 17h13M9.5 22h13" />
    </>
  ),
  /* lata de alumínio: cilindro com aro e o anel de abrir */
  lata: (
    <>
      <path d="M9 7.5c0-1.4 3.1-2.5 7-2.5s7 1.1 7 2.5V25c0 1.4-3.1 2.5-7 2.5S9 26.4 9 25Z" />
      <path d="M9 7.5c0 1.4 3.1 2.5 7 2.5s7-1.1 7-2.5" />
      <path d="M9 22.5c0 1.4 3.1 2.5 7 2.5s7-1.1 7-2.5" />
      <path d="M15 6.6h3.2" />
    </>
  ),
  /* garrafa de vidro: gargalo longo, ombro arredondado */
  vidro: (
    <>
      <path d="M14 3h4" />
      <path d="M14.5 3v7.2c-3 1.4-5 3.8-5 6.8v9a3 3 0 0 0 3 3h7a3 3 0 0 0 3-3v-9c0-3-2-5.4-5-6.8V3" />
      <path d="M12.5 19.5c0-1.5.8-2.8 2-3.5" />
    </>
  ),
  /* caixa de papelão: frente, tampa e a fita */
  caixa: (
    <>
      <path d="M4.5 11 16 5.5 27.5 11v12.5L16 29 4.5 23.5Z" />
      <path d="M4.5 11 16 16.5 27.5 11M16 16.5V29" />
      <path d="m10.2 8.3 11.5 5.5" />
    </>
  ),
  /* outros: saco amarrado */
  saco: (
    <>
      <path d="M12.5 4.5c1.2 1 2.4 1.5 3.5 1.5s2.3-.5 3.5-1.5L18.5 9h-5Z" />
      <path d="M13.5 9C8.5 11.5 6 16 6 21c0 4 2.5 7 6 7h8c3.5 0 6-3 6-7 0-5-2.5-9.5-7.5-12" />
      <path d="M12 9h8" />
    </>
  ),
};

export function IconeMaterial({ classe, ...props }: PropsIcone & { classe: ClasseMaterial }) {
  return <Svg {...props}>{DESENHOS[ICONES_MATERIAL[classe]]}</Svg>;
}

/* ------------------------------------------------------------------ outros --- */

export function IconeCamera(props: PropsIcone) {
  return (
    <Svg {...props}>
      <path d="M4 11a3 3 0 0 1 3-3h3.2l2-3h7.6l2 3H25a3 3 0 0 1 3 3v12a3 3 0 0 1-3 3H7a3 3 0 0 1-3-3Z" />
      <circle cx="16" cy="16.5" r="5" />
    </Svg>
  );
}

export function IconeConfere(props: PropsIcone) {
  return (
    <Svg {...props}>
      <path d="m7 16.5 6 6L25 10" />
    </Svg>
  );
}

/** Ponto de atenção: um círculo com "!", sem cor de alarme. */
export function IconeAtencao(props: PropsIcone) {
  return (
    <Svg {...props}>
      <circle cx="16" cy="16" r="12" />
      <path d="M16 9.5v8" />
      <path d="M16 22.3v.2" />
    </Svg>
  );
}
