# Acompanhamento do projeto

Quadro em `/acompanhamento/` onde a equipe e os mentores registram melhorias,
ideias, próximas etapas, responsáveis, comentários e feedbacks.

- **Ler:** qualquer pessoa com o endereço, sem login.
- **Escrever:** quem entra com o link enviado por e-mail. No primeiro acesso a
  pessoa escolhe como quer aparecer, e o banco carimba esse nome em tudo o que
  ela cria, edita, comenta ou envia.
- **Dados:** tabelas `acomp_*` no Supabase do projeto. Elas não usam `papeis`:
  estar logado basta para escrever aqui, e continua não dando acesso nenhum às
  tabelas da operação.

O quadro é público. Não registre nele dado de família, criança ou coletor.

## Colocar no ar (uma vez)

1. **Banco.** No SQL Editor do Supabase, rode
   `supabase/migracoes/07-acompanhamento.sql`. Ela cria as tabelas, as regras
   de acesso, a atualização em tempo real e os itens de partida (só se o quadro
   estiver vazio). Pode rodar de novo sem estragar nada.
2. **Login por e-mail.** Em *Authentication → Sign In / Providers*, deixe o
   provedor **Email** ligado com **Allow new users to sign up** ativo, senão os
   mentores não conseguem entrar. Em *Authentication → URL Configuration*,
   adicione em **Redirect URLs**:
   - `https://raizes-do-futuro-mvp.vercel.app/acompanhamento/`
   - `https://*-imilena.vercel.app/acompanhamento/` (prévias da Vercel)
   - `http://localhost:5173/acompanhamento/` (desenvolvimento)
3. **Vercel.** Em *Settings → Environment Variables*, crie para Production e
   Preview:
   - `VITE_SUPABASE_URL` = a URL do projeto (Settings → API)
   - `VITE_SUPABASE_ANON_KEY` = a chave `anon` pública (Settings → API)

   Depois, faça um novo deploy. São valores públicos por natureza (vão no
   JavaScript da página); quem protege os dados são as regras da migração 07.
   Sem eles, a página mostra o que falta em vez do quadro.

Para rodar localmente, ponha as mesmas duas variáveis num `.env.local` e use
`npm run dev`; o quadro fica em `http://localhost:5173/acompanhamento/`.

## O que fica onde

| Arquivo | Papel |
| --- | --- |
| `acompanhamento/index.html` | a página (entrada própria no build do Vite) |
| `src/acompanhamento/app.js` | quadro, lista, evolução, feedbacks, equipe e login |
| `src/acompanhamento/acompanhamento.css` | estilos, tema claro e escuro |
| `src/acompanhamento/historico.js` | histórico do repositório até 2/12/2026, para a aba Evolução |
| `supabase/migracoes/07-acompanhamento.sql` | tabelas, regras de acesso e itens de partida |
