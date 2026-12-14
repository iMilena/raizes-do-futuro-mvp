import { defineConfig, loadEnv } from 'vite';
import { existsSync } from 'node:fs';
import react from '@vitejs/plugin-react';
import { resolve } from 'node:path';

/* Três entradas, três públicos:
     index.html   painel da operação e site institucional (o que já existia)
     campo.html   PWA do catador, do módulo de Validação de Coleta
     revisao.html painel de revisão da coordenação

   São apps separados de propósito. O catador instala só "Coleta" na tela
   inicial, e o bundle que ele baixa em 3G de ilha não carrega o painel, os
   gráficos, o cofre multisig e a tela de revisão junto. */
/* As duas fontes da marca (src/marca/fontes.js), no recorte latino que o
   português e o espanhol usam. Sem isto, o navegador só descobre os arquivos
   depois de baixar e ler o CSS, e o texto da primeira tela (o maior elemento
   pintado, e portanto o LCP) espera essa ida e volta a mais. Com o preload, a
   fonte começa a descer junto com o CSS. Só na página principal: o app de
   campo e a revisão são entradas próprias e carregam a fonte pelo CSS. */
const FONTES_DA_CAPA = [
  /geist-latin-wght-normal-.*\.woff2$/,
  /geist-mono-latin-wght-normal-.*\.woff2$/,
  /fraunces-latin-wght-normal-.*\.woff2$/,
];
function preloadFontesDaCapa() {
  return {
    name: 'preload-fontes-da-capa',
    transformIndexHtml: {
      order: 'post',
      handler(_html, ctx) {
        if (!ctx.bundle || !ctx.filename.endsWith('index.html')) return undefined;
        return Object.keys(ctx.bundle)
          .filter((f) => FONTES_DA_CAPA.some((r) => r.test(f)))
          .map((f) => ({
            tag: 'link',
            attrs: { rel: 'preload', href: '/' + f, as: 'font', type: 'font/woff2', crossorigin: '' },
            injectTo: 'head',
          }));
      },
    },
  };
}

/* A base compartilhada (Supabase) em produção.

   O app lê `supabase.json` do próprio site, e `public/supabase.json` fica fora
   do git (cada ambiente aponta para o seu projeto). Sem este plugin, o build da
   hospedagem nunca teria o arquivo, e o site publicado seria sempre local.

   Então, se a hospedagem define VITE_SUPABASE_URL e VITE_SUPABASE_ANON_KEY, o
   build escreve o arquivo. As duas são públicas por natureza (vão para o
   navegador de qualquer jeito); quem protege os dados são as policies do banco.
   Um public/supabase.json presente tem precedência: é o que se usa na máquina de
   desenvolvimento.

   VITE_ENVIAR_FOTOS=sim liga o envio da foto de cada coleta para o
   armazenamento privado (migração 08). Fica desligado por padrão, e só deve ser
   ligado depois que o termo de consentimento cobrir a foto saindo do celular. */
function supabaseJsonDoAmbiente(env) {
  return {
    name: 'supabase-json-do-ambiente',
    apply: 'build',
    generateBundle() {
      const url = env.VITE_SUPABASE_URL?.trim();
      const anonKey = env.VITE_SUPABASE_ANON_KEY?.trim();
      if (!url || !anonKey) return;
      if (existsSync(resolve(process.cwd(), 'public/supabase.json'))) return;
      const enviarFotos = env.VITE_ENVIAR_FOTOS?.trim().toLowerCase() === 'sim';
      this.emitFile({
        type: 'asset',
        fileName: 'supabase.json',
        source: JSON.stringify({ url, anonKey, enviarFotos }),
      });
    },
  };
}

export default defineConfig(({ mode }) => ({
  plugins: [react(), preloadFontesDaCapa(), supabaseJsonDoAmbiente(loadEnv(mode, process.cwd(), 'VITE_'))],
  build: {
    rollupOptions: {
      input: {
        painel: resolve(process.cwd(), 'index.html'),
        campo: resolve(process.cwd(), 'campo.html'),
        revisao: resolve(process.cwd(), 'revisao.html'),
      },
    },
  },
  optimizeDeps: {
    /* O onnxruntime-web resolve o próprio .wasm relativo ao arquivo JS dele.
       Pré-empacotado, o JS vai parar em node_modules/.vite/deps/ e o .wasm não
       vai junto: o pedido cai no fallback de SPA do servidor, chega HTML onde
       deveria chegar binário, e o console diz "expected magic word 00 61 73 6d,
       found 3c 21 64 6f" (que é "<!do", o começo do index.html).

       As duas entradas são necessárias. O app importa o subcaminho
       `onnxruntime-web/wasm` (o pacote inteiro traz o backend WebGPU e um .wasm
       de 28 MB), e o Vite trata subcaminho como entrada própria de otimização:
       excluir só o nome do pacote não pega. Isso vale para desenvolvimento; no
       build o Rollup emite o .wasm como ativo e o caminho fecha sozinho. */
    exclude: ['onnxruntime-web', 'onnxruntime-web/wasm'],
  },
}));
