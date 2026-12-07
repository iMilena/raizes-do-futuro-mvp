# Design system do Raízes do Futuro

Como o projeto usa cor, letra, espaço, forma e logo, e as regras para qualquer
tela nova ou alterada seguir o mesmo padrão.

Tudo aqui vale para o site, o painel, o app da família, o app de campo e a
revisão. Se uma regra deste documento e o código discordarem, o código está
errado.

## Onde mora

| O quê | Onde | Para quê |
| --- | --- | --- |
| **A referência visual** | [Página do design system](https://claude.ai/artifact/4vv1UAtTVQUjJMZvQczQjo) | Ver as cores, a letra, a logo e os componentes de exemplo. É onde a equipe aprova mudanças de marca. |
| **Os valores no código** | [`src/marca/variaveis.css`](../src/marca/variaveis.css) | A única fonte de cor, letra, espaço, raio e sombra do código. |
| **As fontes** | [`src/marca/fontes.js`](../src/marca/fontes.js) | Geist e Geist Mono, servidas pelo próprio domínio. |
| **A fonte no canvas** | [`src/marca/canvas.js`](../src/marca/canvas.js) | `fonteCanvas(tamanho, peso)` para desenhos em `<canvas>`, que não leem variável CSS. |

A página e o `variaveis.css` andam juntos. Cada valor com nome da página (um
*token*: uma cor, um tamanho, um raio) é uma variável CSS no código, e **todo token da página existe no
código com o prefixo `--rf-`**. `texto` na página é `--rf-texto` no código,
`raio-medio` é `--rf-raio-medio`. O prefixo evita colisão com os nomes antigos
(`--texto`, `--line`, `--verde`…) enquanto eles não saem (ver
[Migração](#migração)).

As três entradas do app (`src/main.jsx`, `src/validacao/campo/main.tsx` e
`src/validacao/revisao/main.tsx`) importam `src/marca/index.js` antes de
qualquer folha de estilo, então os tokens e as fontes estão disponíveis em
qualquer CSS ou componente do projeto, sem importar nada.

## As três regras

1. **As cores saem da logo.** Verde-floresta, verde-folha, terracota, sol e
   creme. Nenhuma outra cor de marca. **Terracota não entra na interface**: só
   na logo, em ilustrações e no lado "infância" dos gráficos. A única cor de
   ação é o verde.
2. **Uma família de letra.** Geist para tudo; Geist Mono só para hash, endereço
   de carteira e código de lote. Única exceção: na capa do site, a palavra
   "RAÍZES" e o nome "Raízes do Futuro" no topo, em Fraunces (`--rf-fonte-capa`).
3. **Todo valor vem de um token.** Nenhuma cor, tamanho de letra, peso, espaço,
   raio ou sombra escrito à mão no CSS ou no JSX. Precisa de um valor que não
   existe? Ele entra primeiro na página do design system, depois em
   `src/marca/variaveis.css`, depois na tela.

## Como usar no código

```css
/* Certo: só tokens de papel */
.cartao {
  background: var(--rf-superficie);
  border: 1px solid var(--rf-linha);
  border-radius: var(--rf-raio-grande);
  padding: var(--rf-espaco-6);
  color: var(--rf-texto);
  font-family: var(--rf-fonte);
}
.cartao .rotulo {
  font-size: var(--rf-tamanho-rotulo);
  font-weight: var(--rf-peso-medio);
  color: var(--rf-texto-suave);
}

/* Errado: valor à mão, cor fora da marca, peso fora da escala, caixa-alta */
.cartao { background: #fff; color: #1c2a23; border-radius: 14px; }
.cartao .rotulo { font: 800 11px Manrope; text-transform: uppercase; color: #c45b28; }
```

- Use os tokens de **papel** (`--rf-fundo`, `--rf-texto`, `--rf-acao`…): eles
  trocam sozinhos entre claro e escuro. Os `--rf-marca-*` são fixos e só
  aparecem direto em logo, ilustração e gráfico.
- Em estilo inline no JSX, o mesmo vale: `style={{ color: 'var(--rf-texto)' }}`,
  nunca `'#16241c'`.
- Em SVG, atributo de apresentação não aceita `var()`. Use `style`:
  `<text style={{ fontFamily: 'var(--rf-fonte)' }}>`.
- Em `<canvas>`, use `fonteCanvas()` de `src/marca/canvas.js`.
- `<button>`, `<input>`, `<select>` e `<textarea>` **não herdam a fonte** da
  página. Todo controle de formulário leva `font: inherit` (ou
  `font-family: inherit`), senão aparece em Arial.

## Tokens

### Cores de papel (use estas)

| Token | Claro | Escuro | Uso |
| --- | --- | --- | --- |
| `--rf-fundo` | `#fbf8f1` | `#0b1f16` | Fundo da página |
| `--rf-fundo-alt` | `#f2eee3` | `#183526` | Faixas alternadas, áreas de apoio, selo de meta |
| `--rf-superficie` | `#ffffff` | `#12291e` | Cartões, painéis, diálogos, campos |
| `--rf-texto` | `#16241c` | `#f2efe6` | Texto principal |
| `--rf-texto-suave` | `#4b5b51` | `#b3c2b8` | Apoio, legendas, rótulos |
| `--rf-linha` | `#e4dfd2` | `#234332` | Divisórias e contorno de cartão (decorativa) |
| `--rf-linha-controle` | `#76847a` | `#6f9079` | Borda de campo, caixa de seleção, botão secundário |
| `--rf-acao` | `#2a603d` | `#8fc985` | Botão principal, link, item ativo |
| `--rf-acao-hover` | `#224f32` | `#a6d69d` | Ação ao passar o mouse ou pressionar |
| `--rf-acao-texto` | `#ffffff` | `#0b1f16` | Texto e ícone sobre `--rf-acao` |
| `--rf-acao-suave` | `#e4eee1` | `#1c3a29` | Fundo de item selecionado |
| `--rf-foco` | `#2a603d` | `#8fc985` | Anel de foco do teclado |
| `--rf-estado-sucesso` | `#2f7a4f` | `#6fcf8e` | Concluído, válido |
| `--rf-estado-atencao` | `#8a5b08` | `#f0a94f` | Pendente, aguardando revisão |
| `--rf-estado-erro` | `#b3263a` | `#f2848f` | Erro, recusa |
| `--rf-grafico-renda` | `#2a603d` | `#8fc985` | Gráfico: parte das famílias |
| `--rf-grafico-infancia` | `#c45b28` | `#e58a5c` | Gráfico: parte do Fundo Infância |
| `--rf-grafico-operacao` | `#6b7a70` | `#9fb0a5` | Gráfico: parte da operação |

Toda combinação de texto e fundo acima foi medida: 4,5:1 ou mais nos dois
temas. Cor de estado nunca aparece sozinha: sempre com ícone ou palavra
("Válido", "Aguardando revisão", "Recusado"). Fatia de gráfico sempre com
rótulo ao lado.

### Cores da marca (fixas)

`--rf-marca-floresta` `#2a603d` · `--rf-marca-folha` `#5c9951` ·
`--rf-marca-terracota` `#c45b28` · `--rf-marca-sol` `#fccb5c` ·
`--rf-marca-creme` `#fbf8f1` · `--rf-marca-branco` `#ffffff` ·
`--rf-marca-tinta` `#16241c` · `--rf-marca-noite` `#0b1f16`

Só em logo, ilustração e gráfico. Verde-folha e sol nunca são cor de texto
sobre fundo claro (não passam no contraste).

### Tipografia

| Token | Valor |
| --- | --- |
| `--rf-fonte` | Geist |
| `--rf-fonte-mono` | Geist Mono (só hash, carteira, código de lote) |
| `--rf-fonte-capa` | Fraunces: só na capa do site (Explorar), na palavra "RAÍZES" (peso 300) e no nome "Raízes do Futuro" do topo (peso 400). Não usar em mais nada. |
| `--rf-peso-normal` / `-medio` / `-forte` | 400 / 500 / 600: os únicos pesos |

| Estilo | Token de tamanho | Tamanho | Peso | Uso |
| --- | --- | --- | --- | --- |
| capa | `--rf-tamanho-capa` | 64 | 600 | Título da capa do site, um por página |
| titulo-1 | `--rf-tamanho-titulo-1` | 48 | 600 | Título de seção do site |
| titulo-2 | `--rf-tamanho-titulo-2` | 32 | 600 | Título de tela (painel, app) |
| titulo-3 | `--rf-tamanho-titulo-3` | 24 | 600 | Título de cartão, diálogo, bloco |
| subtitulo | `--rf-tamanho-subtitulo` | 20 | 400 | Abertura sob um título |
| corpo-campo | `--rf-tamanho-corpo-campo` | 18 | 500 | Texto base do app de campo |
| corpo | `--rf-tamanho-corpo` | 16 | 400 | Texto corrido |
| corpo-pequeno | `--rf-tamanho-corpo-pequeno` | 14 | 400 | Tabelas, formulários, apoio |
| rotulo | `--rf-tamanho-rotulo` | 14 | 500 | Botões, rótulos de cartão e seção |
| legenda | `--rf-tamanho-legenda` | 12 | 500 | Legenda de gráfico e foto (o mínimo) |
| numero | `--rf-tamanho-numero` | 32 | 600 | Números de destaque |

- Títulos levam espaçamento entre letras levemente negativo (`-0.01em` a
  `-0.03em`, do menor para o maior); texto corrido, nenhum.
- Números sempre com `font-variant-numeric: tabular-nums`.
- **Sem itálico** (a Geist não tem; ênfase é peso 500). **Sem caixa-alta** em
  lugar nenhum: botões, rótulos e selos são escritos normalmente.
- O `variaveis.css` já corrige o padrão do navegador: `<b>`, `<strong>`, `<th>` e
  títulos saem em 600 (não 700); `<em>` e `<i>` saem retos, em 500.

### Espaço, forma, profundidade e toque

| Grupo | Tokens |
| --- | --- |
| Espaço | `--rf-espaco-1` 4 · `-2` 8 · `-3` 12 · `-4` 16 · `-6` 24 · `-8` 32 · `-12` 48 · `-16` 64 |
| Raio | `--rf-raio-pequeno` 4 (campos, selos) · `--rf-raio-medio` 6 (botões, cartões do painel) · `--rf-raio-grande` 8 (cartões do site, diálogos) · `--rf-raio-pilula` (só filtros) |
| Sombra | `--rf-sombra-flutuante` (diálogos, menus) · `--rf-sombra-cartao` (só cartão sendo arrastado) · `--rf-brilho-botao` (filete de 1px no botão principal) |
| Toque | `--rf-alvo-toque` 48px (mínimo de qualquer botão) · `--rf-alvo-toque-campo` 72px (app de campo) |

Cartões são planos: borda de 1px em `--rf-linha`, sem sombra, em qualquer tema.

## Temas

- **Claro** é o padrão.
- **Escuro** quando: o painel estampa `data-theme="dark"` no `<html>` (escolha
  da pessoa); ninguém escolheu (`data-theme` ausente) e o sistema operacional
  está em modo escuro; ou um trecho da página tem a classe `.rf-escuro`.
- `.rf-claro` força o claro num trecho de uma página escura.
- O **app de campo é só claro**: `campo.html` fixa `data-theme="light"`, porque
  a tela é lida no sol.

Ao escrever CSS, não teste o tema: use os tokens de papel e o tema vem junto.
Antes de abrir um PR, olhe a tela nos dois temas.

## Logo

- **Horizontal** (símbolo + nome em Geist 600, cor `--rf-texto`) é a padrão:
  topo e rodapé de toda página. Use o componente
  [`Marca`](../src/landing/components/Marca.jsx), não um `<img>` solto.
- **Só o símbolo** em espaço curto (ícone, favicon, avatar). Mínimo de 24px.
- **Vertical** (`logo-vertical`, com o nome embaixo) só em apresentação e
  impressos, sempre sobre creme ou branco.
- Não recolorir, não pôr sombra, contorno, placa ou círculo em volta, não
  esticar. O `public/imagens/logo.png` tem fundo cinza opaco e não deve ser
  usado em tela nova.
- Ainda não há versão em SVG: não use o símbolo maior que 480px.

## Ícones e texto

- Ícones de traço do próprio projeto (`src/painel/ui/Icones.jsx`,
  `src/landing/icons/Icons.jsx`): sem preenchimento, pontas arredondadas,
  `currentColor`. **Nenhum emoji na interface.**
- Português do Brasil, frases curtas, voz ativa, "você". Botões com verbo no
  infinitivo ("Investir no projeto"). Metas sempre marcadas como metas. No app
  de campo, nenhum jargão ("foto", "material", "peso", "guardado").

O resto das regras de logo, voz e componentes (botão, cartão) está na
[página do design system](https://claude.ai/artifact/4vv1UAtTVQUjJMZvQczQjo).

## Antes de abrir um PR que mexe em tela

- [ ] Nenhuma cor, tamanho, peso, raio ou sombra nova escrita à mão.
- [ ] Nenhum código novo usa os nomes antigos (`--verde`, `--line`, `--f-body`,
      `--rf-color-*`…): só `--rf-*` da marca.
- [ ] A tela foi vista no tema claro e no escuro (no painel).
- [ ] Botões têm pelo menos `--rf-alvo-toque` de altura (72px no app de campo).
- [ ] Todo elemento clicável tem foco visível: contorno de 2px em `--rf-foco`,
      afastado 2px.
- [ ] Sem itálico, sem caixa-alta, sem emoji, sem terracota em botão ou selo.
- [ ] `npm run lint`, `npm run checar-tipos`, `npm run test:validacao`,
      `npm run build` e `npm test` sem falha nova.

### Rodando os testes de navegador

`npm test` e `npm run fumaca:telas` usam o servidor em `http://localhost:5173`
e, se já houver **qualquer** servidor nessa porta, usam ele, mesmo que seja
de outra pasta do computador. Para ter certeza de que está testando esta
pasta, suba o servidor numa porta livre e aponte os testes para ela:

```bash
npx vite --port 5180 --strictPort        # num terminal
# no outro (PowerShell: $env:ALVO = "http://localhost:5180")
ALVO=http://localhost:5180 EDGE="C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe" node testes/navegador.mjs
ALVO=http://localhost:5180 npm run fumaca:telas
```

## Migração

O projeto foi feito em etapas, e cada redesign deixou o seu sistema de estilo.
Eles continuam no código até cada área ser migrada:

| Sistema antigo | Arquivo | Usado em |
| --- | --- | --- |
| "ilha" | `src/estilos/styles.css` (`--verde`, `--texto`, `--fonte`…) | Painel antigo, página da família, rastreio |
| Painel | `src/styles/tokens.css` (`--accent`, `--t1`, `--fd`…) | Painel novo, revisão |
| Site | `src/estilos/site.css` (`--mint`, `--text`, `--f-body`…, sob `.rf-site`) | Landing, contato, explorar, app da família |
| Login | `src/landing/styles/variables.css` (`--rf-color-*`, `--rf-font-*`) | Tela de login |
| Campo e revisão | `--verde`, `--tinta`… dentro de `campo.css` e `revisao.css` | App de campo, revisão |

**Feito (etapa 1):** fontes e pesos. Todas as telas usam só Geist e Geist Mono,
nos pesos 400, 500 e 600, sem itálico (fora a palavra "RAÍZES" e o nome no topo da
capa, em Fraunces). As variáveis de fonte dos sistemas
antigos (`--fd`, `--f-body`, `--fonte`, `--rf-font-family`…) agora apontam
para `--rf-fonte` e `--rf-fonte-mono`. As cores ainda não mudaram.

**Próximas etapas**, uma área por PR, cada uma com fotos de antes e depois:
site, login, app de campo e revisão, painel. Em cada área: trocar os nomes
antigos pelos tokens `--rf-*`, apagar as cores escritas à mão e aplicar a
escala de tamanhos. Quando uma área termina, o bloco de variáveis antigas dela
é apagado.

Correspondência dos nomes antigos para os novos (o que não tem par sai):

| Antigo | Novo |
| --- | --- |
| `--ink`, `--areia`, `--bg0` | `--rf-fundo` |
| `--tide`, `--areia-fundo` | `--rf-fundo-alt` |
| `--abyss`, `--deep`, `--branco`, `--bg1`, `--bg2` | `--rf-superficie` |
| `--t1`, `--texto`, `--tinta`, `--text`, `--rf-color-text` | `--rf-texto` |
| `--t2`, `--t3`, `--t4`, `--cinza`, `--muted`, `--suave` | `--rf-texto-suave` |
| `--line`, `--borda`, `--rf-color-border` | `--rf-linha` |
| `--line-2`, `--line-3`, `--borda-forte` | `--rf-linha-controle` |
| `--accent`, `--verde`, `--green`, `--rf-color-primary`, `--mint` (no escuro) | `--rf-acao` |
| `--accent-h`, `--verde-escuro`, `--mint-h` | `--rf-acao-hover` |
| `--accent-on` | `--rf-acao-texto` |
| `--accent-soft`, `--verde-claro` | `--rf-acao-suave` |
| `--ok` | `--rf-estado-sucesso` |
| `--warn`, `--atencao`, `--alerta` (styles.css) | `--rf-estado-atencao` |
| `--crit`, `--alerta` (campo.css) | `--rf-estado-erro` |
| `--c-renda`, `--c-inf`, `--c-op` | `--rf-grafico-renda`, `-infancia`, `-operacao` |
| `--rs`, `--rm`, `--rl`, `--raio`, `--raio-g` | `--rf-raio-pequeno`, `-medio`, `-grande` |
| `--alvo` (campo) | `--rf-alvo-toque-campo` |
| `--azul*`, `--roxo`, `--ouro`, `--gold`, `--dawn`, `--clay`, `--terracota` | sem par: saem da interface |
