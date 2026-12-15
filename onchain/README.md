# Cofre real na Solana devnet 🔗

Implanta a versão **real e verificável** do Fundo Infância na Solana devnet, usando apenas programas oficiais da rede (SPL Token):

- Token **cRED** (1 cRED = R$ 1,00, 2 casas decimais)
- **Cofre multisig 2-de-3 nativo** — equipe de território, verificação ambiental e Representante Comunitário
- Depósito de R$ 645,00 no cofre
- **Liberação real de R$ 60,00** para a família de Maria, assinada por 2 dos 3 signatários

Sem Rust, sem Anchor, sem carteira de navegador — um único comando.

## Como rodar (nesta pasta)

Pré-requisito: Node 18+ e internet.

```bash
npm install
node implantar-devnet.mjs
```

O script imprime todos os endereços e os links do Solana Explorer (devnet). Ele também copia `dados/enderecos.json` para `../public/dados/onchain.json` — depois disso:

```bash
cd ..
npm run build   # ou npm run dev
```

A aba **🔗 Cofre Multisig** do app passa a exibir o painel "cofre real na devnet" automaticamente, com saldos lidos ao vivo da rede.

## Se o airdrop falhar

A devnet limita airdrops por IP. O script tenta 5 vezes; se não conseguir:
1. Copie o endereço do "pagador" que o script imprime
2. Peça 2 SOL em https://faucet.solana.com
3. Rode o script de novo (ele reaproveita as mesmas chaves de `./chaves`)

## Chaves dos signatários

Os três signatários do cofre são identificados pela função: `territorio` (equipe de território), `verificacao` (verificação ambiental) e `comunidade` (representante comunitário). As chaves ficam em `./chaves/signatario-territorio.json`, `signatario-verificacao.json` e `signatario-comunidade.json`.

Um cofre implantado antes desses nomes tem as chaves com o nome antigo da organização. Para continuar usando o mesmo cofre, renomeie os dois arquivos para os nomes acima: a chave é a mesma, só o nome do arquivo muda. Sem isso, `implantar-devnet.mjs` gera chaves novas (e um cofre novo) e `liberar-bonus.mjs` avisa que não achou a chave.

## Segurança

As chaves em `./chaves` são exclusivamente de teste (devnet — sem valor real). Mesmo assim, não use essas chaves para nada além da demo. Em produção: chaves dos signatários em dispositivos separados de cada organização e cofre no padrão Squads.

## O que mostrar à banca

- Link do **multisig** no explorer: prova de que o cofre exige 2-de-3
- Link da **transação de liberação**: prova da transferência assinada pela equipe de território + verificação ambiental
- No app, painel verde na aba Cofre Multisig com saldos ao vivo
