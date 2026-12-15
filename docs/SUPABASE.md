# Dados compartilhados entre aparelhos (Supabase) ☁️

Por padrão o app guarda tudo no navegador de cada pessoa. Isso serve para demonstrar, mas **não serve para operar**: o coletor registra no celular e a equipe de território, no notebook, não vê nada.

## Por que o desenho mudou

A primeira versão salvava o estado inteiro do app como um único JSON numa linha (`create table estado`), versionado por um contador. Dois problemas impediam uso real:

**Um aparelho apagava o trabalho do outro.** O coletor registra uma coleta enquanto a equipe de território valida outra. Ambos leram a mesma versão, ambos gravam o estado completo, e quem gravar por último sobrescreve — a coleta do primeiro simplesmente desaparece. Não é caso raro: é o dia normal de dois usuários.

**O registro auditável ficava dentro do blob.** Uma gravação atrasada podia apagar transações já registradas. Um histórico que pode ser sobrescrito não é histórico — e é justamente ele que sustenta a proposta do projeto.

## O modelo atual

Está em [`supabase/schema.sql`](../supabase/schema.sql). Quatro decisões carregam o peso:

**Uma tabela por entidade.** Cada ação é um `INSERT` ou um `UPDATE` numa linha específica. Dois aparelhos mexendo em coisas diferentes nunca colidem.

**`transacoes` é append-only, garantido no banco.** As policies concedem apenas `INSERT` e `SELECT`. Sem `UPDATE`, sem `DELETE` — nem para quem tem a chave. Reescrever o histórico quebraria a cadeia de signatures, então é proibido no Postgres, não só no aplicativo.

**Saldo não é campo, é soma.** Dinheiro vive em `movimentos` (caixas) e `extrato` (famílias), ambos imutáveis, e o saldo sai de uma `view` que soma. Elimina a corrida clássica de "ler saldo, subtrair, gravar" — que, com dinheiro de família, é a última coisa que você quer ter.

**Assinatura é linha, não contador.** `assinaturas` tem chave primária `(proposta_id, signatario)`. Dois signatários assinando ao mesmo tempo não conflitam; o mesmo signatário assinar duas vezes é impossível. O 2-de-3 fica correto por construção, sem código de aplicação para errar.

## Como ligar

1. Conta gratuita em https://supabase.com → **New project** (região São Paulo)
2. **SQL Editor** → cole o conteúdo de `supabase/schema.sql` → Run
3. **Project Settings → API** → copie a *URL* e a chave *anon public*
4. Crie `public/supabase.json`:

```json
{ "url": "https://SEUPROJETO.supabase.co", "anonKey": "SUA_ANON_KEY" }
```

Sem esse arquivo, o app funciona 100% local — a sincronização é opcional por design, para a demo nunca depender de rede.

> `public/supabase.json` vai para o navegador de todo visitante. A chave `anon` é pública por natureza: a proteção real vem das policies, nunca de esconder a chave.

## LGPD — o que não pode entrar aqui

Vocês tratam saúde e escolaridade de criança. Por isso o esquema foi desenhado para não conter nada que precise de proteção — mesmo agora que o acesso é autenticado, essa disciplina continua valendo:

- `familias.codigo` é **pseudônimo** (`BOI-014`), não nome. O mapeamento código → pessoa fica fora deste banco, no cadastro da equipe de território.
- Comprovantes existem só como **hash SHA-256**. O arquivo nunca sai do aparelho da família (ver `src/evidencia.js`).
- Não há CPF, endereço, data de nascimento, nome de criança ou diagnóstico em nenhuma coluna.

Se em algum momento um nome for gravado aqui, isso deixa de ser verdade e passa a ser incidente de dados. Vale tratar como regra dura, não como recomendação.

## Autorização por papel e consentimento

Migração: [`supabase/migracoes/02-auth-papeis-consentimento.sql`](../supabase/migracoes/02-auth-papeis-consentimento.sql). Ela troca as policies `piloto_tudo` (`using (true)`, ou seja, leitura pública) por três regras.

**1. Quem não entrou não lê nada.** Nenhuma policy responde ao papel `anon`. Quem abre o site sem sessão continua com o app inteiro funcionando — ele é local-first e nunca dependeu da nuvem. Esse é o modo da demonstração: nada é lido, nada é enviado.

**2. Papel decide o que pode.** `coletor` registra coleta e não valida (a policy exige `status = 'pendente'` no insert dele). `validador` e `gestor` validam, criam proposta e cadastram. Sem linha em `papeis`, estar autenticado não dá acesso a nada.

**3. Consentimento é pré-requisito de banco.** Não existe família na nuvem sem consentimento ativo — a policy `fam_criar` recusa. Revogar faz a família, as condições e o extrato dela saírem da leitura no mesmo instante. É o direito de revogação implementado como regra, não como processo manual.

### A assinatura 2-de-3 passou a ser verdadeira

Antes, quem tivesse a chave anônima produzia as três assinaturas: o multisig era desenho de tela. Agora `papeis.signatario` amarra cada pessoa a **uma** organização e a policy recusa assinar por outra. Duas organizações distintas passaram a ser realmente necessárias.

### Consentimento: o que é guardado

O registro guarda **a forma** (presencial assinado, presencial verbal, WhatsApp, formulário) e o **SHA-256 do texto exato** apresentado — nunca foto de documento nem assinatura digitalizada. O texto do termo mora em `src/estado/store.jsx` (`TEXTO_TERMO`), versionado junto com o app: um termo que existisse só no banco poderia ser trocado depois sem ninguém notar, e aí o hash não provaria nada.

`consentimentos` é append-only exceto a revogação — o único `UPDATE` permitido, porque é direito do titular. Não há policy de `DELETE`: o registro da revogação é parte da prova.

### Os dois passos manuais

Nenhum código pode fazer isso por você, e é assim que deve ser:

1. **Crie os usuários da operação** em *Authentication → Users → Add user*, marcando **Auto Confirm User** (sem isso não há sessão até o e-mail ser confirmado).
2. **Dê papel a cada um**, com o UUID da mesma tela:

```sql
insert into papeis (user_id, papel, nome, organizacao, signatario) values
  ('<uuid-1>', 'gestor',    'Nome da pessoa', 'Equipe de território',  'territorio'),
  ('<uuid-2>', 'validador', 'Nome da pessoa', 'Verificação ambiental', 'verificacao'),
  ('<uuid-3>', 'coletor',   'Nome da pessoa', 'Comunidade',            null);
```

Signatários diferentes de propósito: com o mesmo `signatario` em duas linhas, o 2-de-3 volta a poder ser cumprido por uma organização só.

Os três valores possíveis de `signatario` são `territorio` (equipe de território), `verificacao` (verificação ambiental) e `comunidade` (representante comunitário). Uma base criada antes deles precisa da [migração 09](#signatários-do-cofre-com-nomes-de-função-migração-09).

### Verificando que funciona

```bash
npm test -- autorizacao
```

A suíte roda contra o banco de verdade e é escalonada: sem a migração, avisa o que falta; com a migração, confere que anônimo não recebe linha nenhuma — **inclusive nas views de dinheiro**, que é o furo clássico de RLS (view sem `security_invoker` roda com os direitos de quem a criou e devolve linhas que a policy da tabela negaria). Com `SUPABASE_TEST_EMAIL` e `SUPABASE_TEST_SENHA` de um usuário com papel, confere também papel, recusa de assinatura por outra organização e o ciclo completo do consentimento (recusa sem, aceita com, desaparece ao revogar, registro não apagável).

Um detalhe que engana: RLS sem policy devolve **200 com lista vazia**, não 403. O teste afirma "não veio linha", não "veio erro" — confundir os dois é o jeito mais fácil de achar que se está protegido sem estar.

## Signatários do cofre com nomes de função (migração 09)

Migração: [`supabase/migracoes/09-signatarios-neutros.sql`](../supabase/migracoes/09-signatarios-neutros.sql).

Os signatários do cofre passaram a ser identificados pela função, e não pelo nome de uma organização: `territorio`, `verificacao` e `comunidade`. O modelo continua 2-de-3.

A migração troca a regra (CHECK) de `papeis.signatario` e `assinaturas.signatario` e converte as linhas já gravadas com os ids anteriores. Rode no SQL Editor, depois da 02. Ela é idempotente, e numa base nova, criada com o `schema.sql` e a 02 atuais, só recria as mesmas regras. No fim, a consulta de conferência deve voltar vazia.

**Rode antes de publicar o app novo.** O app novo assina com os ids novos, e uma base sem a 09 recusa essas assinaturas (aparecem como recusadas no painel). O caminho contrário é seguro: um celular com o app antigo, ou com assinatura antiga presa na fila, tem os ids traduzidos pelo app ao abrir e ao enviar.

Para conferir: `npm test -- autorizacao` tenta assinar em nome de cada signatário pelo id novo.

## O canal da família, sem conta

Migração: [`supabase/migracoes/04-contestacoes.sql`](../supabase/migracoes/04-contestacoes.sql).

A família **não tem conta** — decisão de desenho. Mas desde a migração 02 a base só responde a quem tem sessão, e isso criou um problema que só aparece em campo: **tudo o que ela faz no celular dela ficava preso no aparelho**, inclusive reclamar de um peso errado. Na demonstração o app da família e o painel rodam no mesmo navegador e parece funcionar. Não funciona.

O aparelho da família ganha exatamente dois direitos:

1. **Depositar** uma contestação (INSERT), sem poder ler nada.
2. **Ler a resposta da própria** contestação, por uma função que exige o **segredo gerado no celular** no momento em que ela reclamou.

Não é `anon` com SELECT liberado — isso seria a base pública de volta. É **capacidade**: quem tem o segredo lê aquela linha, quem não tem não lê nenhuma. O segredo nasce no aparelho, nunca é exibido e só sai nessa chamada.

Um `CHECK` na policy de INSERT impede fabricar reclamação já "resolvida" ou com resposta — o anônimo só consegue criar reclamação **aberta e sem resposta**. Responder exige `validador`/`gestor`. Não há policy de DELETE para ninguém.

### O risco que isto aceita, dito em voz alta

Com INSERT liberado ao anônimo, alguém com a URL pode inserir contestação **falsa**, inclusive no código de outra família, ou encher a tabela. Não há como evitar sem dar credencial à família — e credencial é justamente o que estamos evitando. O que reduz o dano: o CHECK impede forjar uma resolução; contestação **não move dinheiro** (o que ela dispara é conferência humana, e correção de peso só vale antes da validação); e a operação confirma com a família antes de agir.

Contestação falsa gera trabalho. Contestação impossível gera injustiça silenciosa. Escolhemos o trabalho — e `npm test -- autorizacao` verifica cada uma dessas travas contra o banco real.

## Estado da integração

O store usa o esquema por entidade desde o commit da sincronização por entidade: carrega no boot, envia deltas a cada ação e reenvia o que ficou preso na fila. Verificado com dois navegadores simultâneos, um offline durante uma coleta (`npm test -- aparelhos`).

**A nuvem agora exige sessão** (`nuvem.ativo()` só é verdadeiro com projeto configurado *e* sessão aberta). Consequência prática: as suítes `nuvem` e `aparelhos` **pulam** enquanto não existir um usuário de operação para testar — e pular aparece como pular no resumo do `npm test`, não como ✅.

O que ainda não existe: **política de retenção** (por quanto tempo o dado fica, e o que acontece com ele ao fim do piloto). É o próximo item da mesma lista.

## Coletas do app de campo (IA, peso, alertas) 📷

Migração: [`supabase/migracoes/07-evidencias-coleta.sql`](../supabase/migracoes/07-evidencias-coleta.sql).

O app de campo (`campo.html`) registra a coleta no celular, com a sugestão da IA, o peso da balança e os alertas antifraude, tudo assinado pela chave do aparelho. Com esta migração, esses registros sobem para a tabela `evidencias_coleta`, e a aba **Conferência** do painel passa a ver o que chegou de todos os celulares.

**A foto não sobe com o registro.** Ela é o dado pessoal de verdade (pode mostrar pessoa, casa, placa) e fica no aparelho, com prazo de 30 dias. O que sobe é o registro de evidência: material, confiança da IA, peso, pHash da foto, geohash de 150 m, pseudônimo do coletor, assinatura e alertas. As fotos para treinar a IA saem pela exportação do app (ver VALIDACAO.md) ou, com o envio de fotos ligado, pelo armazenamento privado da seção seguinte.

### Quem pode o quê

| papel | grava | lê | decide a conferência |
| --- | --- | --- | --- |
| `coletor` | o que coletou, em nome próprio | só o que ele mesmo enviou | não |
| `validador`, `gestor` | sim | tudo | sim, em nome próprio |
| sem sessão | não | não | não |

Ninguém apaga. Depois de gravado, só mudam as três colunas da decisão (`revisao`, `revisado_por`, `revisado_em`): o `GRANT` de UPDATE é por coluna, então nem o gestor reescreve peso ou material. E as colunas de resumo têm de bater com o JSON assinado (um `CHECK` confere), para ninguém gravar "2 kg" no registro e "200" na coluna que o relatório lê.

As 18 regras foram conferidas num Postgres de verdade, com papéis simulados: grava, não duplica, recusa coluna que não bate, coletor não decide, validador não reescreve peso, ninguém apaga, anônimo não lê.

### Como ligar

1. **Aplique as migrações** no SQL Editor, na ordem: `schema.sql`, depois `migracoes/01` a `07`. Num projeto que já tinha as seis primeiras, basta a `07`.
2. **Crie os usuários** em *Authentication → Users → Add user* (marque **Auto Confirm User**): um por catador, e os da coordenação.
3. **Dê o papel** a cada um, com o UUID da mesma tela:

```sql
insert into papeis (user_id, papel, nome, organizacao, signatario) values
  ('<uuid-do-catador>', 'coletor',   'Nome que aparece no celular', 'Comunidade', null),
  ('<uuid-da-coord>',   'validador', 'Nome de quem confere',        'Equipe de território', 'territorio');
```

4. **Na Vercel**, em *Settings → Environment Variables*, crie `VITE_SUPABASE_URL` (a *Project URL*) e `VITE_SUPABASE_ANON_KEY` (a chave *anon public*), e publique de novo. O build escreve o `supabase.json` do site a partir delas (ver `vite.config.js`); o `public/supabase.json` local continua fora do git.
5. **No celular**, abra `campo.html`, toque em **Entrar** e use o usuário do catador. É uma vez só por aparelho.

Para conferir: `npm test -- migracoes` lista a 07 como aplicada.

### O que muda para quem já usava o app

Antes desta ligação, o app de campo tinha um transporte de teste que respondia "recebido" para tudo, então o celular mostrava coletas "enviadas" que nunca saíram dele. Na primeira sincronização de verdade, essas coletas voltam para a fila e sobem. Reenviar é seguro: a base ignora o id que já tem.

E com o `supabase.json` publicado, o painel da operação também passa a convidar para o login e a sincronizar as outras tabelas (famílias, coletas, cofre), como descrito acima. É o mesmo projeto Supabase para tudo.

## Fotos das coletas na nuvem (desligado por padrão) 🔒

Migração: [`supabase/migracoes/08-fotos-coleta.sql`](../supabase/migracoes/08-fotos-coleta.sql).

Serve para duas coisas: a coordenação ver a foto de cada coleta na Conferência, e as fotos chegarem para o retreino da IA sem ninguém exportar do celular.

**Antes de ligar: o termo.** A foto pode mostrar pessoa, casa, o rosto de quem passava. O termo de consentimento precisa dizer, em palavras simples, que a foto da coleta vai para um armazenamento da coordenação, serve para conferir a coleta e treinar a IA, e é apagada depois do prazo. A migração pode ser aplicada antes (ela só cria o lugar e as regras); o envio só liga com a variável abaixo.

### O que sobe, e quem vê

- Sobe uma **cópia regravada** no celular: 1024 px no lado maior, JPEG novo, **sem EXIF** (a câmera pode gravar a coordenada exata dentro do arquivo). O original nunca sai do aparelho.
- O nome do arquivo é o id da coleta (`<uuid>.jpg`). Nada de nome de pessoa.
- O bucket `fotos-coleta` é **privado**: sem link público. Até 2 MB por foto, só JPEG.

| papel | envia foto | vê foto |
| --- | --- | --- |
| `coletor` | só de coleta que **ele** já registrou na base | nenhuma, nem a dele |
| `validador`, `gestor` | idem | todas |
| sem sessão | não | não |

Ninguém substitui nem apaga pela aplicação: trocar a foto depois de coletada é a fraude que o pHash do registro existe para pegar. No painel, a foto é baixada só quando alguém toca em **ver foto**, fica na memória daquela aba e não vira link para repassar.

As 17 regras foram conferidas num Postgres com o esquema `storage` simulado: coletor envia a da própria coleta e não a de outro, não envia foto de coleta que não está na base, nome fora do padrão é recusado, não escreve fora do bucket, ninguém substitui, coletor e anônimo não leem, validador lê, e a lista de vencidas segura a foto de coleta sinalizada sem decisão.

### Como ligar

1. **Termo de consentimento** cobrindo a foto (acima). Sem isso, pare aqui.
2. **Aplique a `08`** no SQL Editor, depois da `07`.
3. **Na Vercel**, crie `VITE_ENVIAR_FOTOS` com o valor `sim` e publique de novo. O build escreve `"enviarFotos": true` no `supabase.json`. Qualquer outro valor, ou a variável ausente, deixa desligado.
4. No celular, nada muda para o catador: depois de subir os registros, o app sobe as fotos deles, 20 por vez. A tela inicial mostra quantas faltam.

Para conferir: `npm test -- migracoes` lista a 08 como aplicada.

### Prazo e expurgo

A foto na nuvem tem prazo; o registro da coleta, não. O padrão é **90 dias contados da coleta** (o prazo é decisão da política de privacidade; mude com `--dias`). A foto de coleta sinalizada que ainda espera decisão fica até alguém decidir.

Quem apaga é [`scripts/expurgar-fotos.mjs`](../scripts/expurgar-fotos.mjs), na rotina mensal (IMPLANTACAO.md). Ele usa a **chave de serviço**, que passa por cima de todas as regras do banco: ela fica só no terminal de quem roda, nunca em arquivo do repositório nem em variável `VITE_` (que iria para o site).

```bash
SUPABASE_URL=https://xxxx.supabase.co SUPABASE_SERVICE_ROLE_KEY=... node scripts/expurgar-fotos.mjs           # só lista
SUPABASE_URL=https://xxxx.supabase.co SUPABASE_SERVICE_ROLE_KEY=... node scripts/expurgar-fotos.mjs --apagar  # apaga
```

Pedido de exclusão de uma família antes do prazo: apague as fotos dela em *Storage → fotos-coleta* pelo painel do Supabase (o nome do arquivo é o id da coleta, que a Conferência mostra).
