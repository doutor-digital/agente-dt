# Reserva de token no rastreio (nome da campanha vazio)

Conserta cartão com `⌂ ID do anúncio` preenchido e campanha, conjunto e anúncio **vazios**. Medido em 25/11–07/12: 267 cartões
(Bebedouro 110, Imperatriz 69, Açailândia 37, Balsas 28, Boituva 19, Porto 3, Rio Verde 1). Lista dos 267: `~/Kommo-Integracao/_replicacao/campanha-vazia-0712.csv`.

**Causa.** O nó "Resolver anuncio (Graph API)" consulta o anúncio com o token **da própria unidade**. Anúncio da campanha da rede (conta de
anúncios da Araguaína) volta `400 … missing permissions`; o token do Bebedouro está com a sessão invalidada desde 27/11. O fluxo grava só o ID do
anúncio e termina em "sucesso", por isso o log de falhas fica em 0.

**Conserto.** Um nó novo entre o Graph e o "Normalizar atribuicao": só age no item que voltou com erro **e** é anúncio; tenta `META_ADS_TOKEN_REDE`,
`META_ADS_TOKEN_ARAGUAINA` e `META_ADS_TOKEN` (lidos de `$env` dentro do nó, nunca no `cfg`), com o token no header e nunca na URL. Se nenhum servir, devolve o item como hoje.

**Correção de 08/12 (medida nos serviços do n8n).** A 1ª versão (#617) dependia de `META_ADS_TOKEN_REDE`, que **não existe** em nenhum dos 3 serviços, e de `META_ADS_TOKEN`, que
responde 401 «session has been invalidated»: o nó teria rodado sem resolver nenhum anúncio. Testando cada `META_ADS_TOKEN*` contra os ids `…0119`, **só `META_ADS_TOKEN_ARAGUAINA`**
lê (conta de anúncios 322310479981163, campanhas «CAMPEÕES DA REDE» e «LEADS» das outras unidades). Por isso ele entrou na lista de reserva: **não precisa criar env nem reiniciar o n8n**.
Na semana 01–08/12, 20 de 46 ids sem nome resolvem assim (100% dos de Imperatriz, Açailândia e Balsas); Bebedouro (token vencido, sem env própria), Boituva (`…0016`) e Rio Verde (`…0604`) **não**.

O fluxo de rastreio já divergiu do gerador (`build-unidades.mjs`), por isso é um **patch sobre a exportação viva**. Regerar uma unidade com o
gerador e dar PUT apaga o conserto: rode o patch de novo depois.

## Testar

```bash
PATH=~/.nvm/versions/node/v22.23.5/bin:$PATH node --test n8n/rastreio-campanhas/ops/test-reserva-ads.mjs
```

## Aplicar (só o João)

0. (opcional, recomendado) `--so <id>` limita a geração e o `--put` a **um** fluxo da pasta (um dos 17): aplique uma unidade primeiro, confira, e rode de novo sem `--so` para o resto.
1. Exportar **somente os 17 fluxos da lista abaixo**, com `GET $N8N_API_URL/workflows/<id>`, para `~/rastreio-exp/` (pasta só do rastreio; a do CAPI é outra).
   O arquivo precisa ter `updatedAt`: o de `producao/` do repositório não tem e é recusado. Guarde essa pasta, ela é o backup e o rollback.
2. Gerar, sem enviar nada: `node n8n/rastreio-campanhas/ops/reserva-ads.mjs --entrada ~/rastreio-exp --saida ~/rastreio-novo`.
   Recusa qualquer id fora da lista (Caxias, Petrópolis, Trauma, Magalhães e fluxo novo) e qualquer fluxo que não case as âncoras. É idempotente.
3. (Não é mais necessário desde 08/12.) `META_ADS_TOKEN_ARAGUAINA` já existe nos 3 serviços. Só crie `META_ADS_TOKEN_REDE` se um dia quiser um token dedicado à rede
   (`docker service update --env-add ...` faz **rolling restart** dos 3 serviços: fora do horário de pico).
4. `--put` (exige `N8N_API_URL` e `N8N_API_KEY`). Antes do 1º PUT: exige `updatedAt` na exportação, confere que o fluxo não foi editado no n8n
   depois dela e anota o `active` de cada um. Fluxo **parado** é recusado por padrão (o PUT reativa o fluxo e, com o nó nativo de WhatsApp, registra/apaga a
   inscrição de webhook do app na Meta, README do rastreio §10.3/10.4): aplique esses à mão, ou use `--put --incluir-parados` depois de conferir `GET /<app>/subscriptions`;
   então o fluxo é parado de novo (`/deactivate`, conferido). O que estava ativo e ficou parado, e PUT com erro HTTP, viram erro com o estado do fluxo, nunca silêncio.
   Hoje (07/12) os 21 fluxos estão ativos, então o caminho normal não envolve parados.

**Um fluxo primeiro.** Os 17 usam o nó nativo `WhatsApp Trigger` (um `webhookId` por unidade). O PUT mantém o `webhookId`, então a URL de callback não muda, mas aplicar o
patch tem de ser em dois tempos: primeiro **uma** unidade (exporte só ela para uma pasta à parte), conferir `GET /<app>/subscriptions` antes e depois e um clique real
chegando em `ctwa_logs`; só então o resto. O watchdog (`ops/ctwa-webhook-watchdog.sh`) repõe a inscrição em até 2 min se ela sumir. O `--put` avisa as `settings` que a API pública
não aceita (`binaryMode`, `callerPolicy`...): elas voltam ao padrão, confira depois.

## Preencher os cartões que já ficaram em branco

O nó só vale para o clique seguinte. Para os cartões de 01/12 em diante (Imperatriz 41, Açailândia 19, Balsas 13 em 08/12), `preencher-campanha-vazia.mjs`. **Padrão = seco**: só GET, conta e lista o que escreveria.
Escolhe o anúncio pelo ID que está **no cartão** (não pelo log: num clique #2 o cartão guarda o anúncio do 1º clique), só preenche campo vazio (campanha, conjunto e anúncio; as UTMs ficam fora porque o fluxo as tira da URL/`url_tags` do criativo), relê o cartão antes de cada PATCH, um cartão por vez, e só nas 3 unidades.

```bash
D=~/Kommo-Integracao/_replicacao  # token_<unidade>.txt
node n8n/rastreio-campanhas/ops/preencher-campanha-vazia.mjs --unidade balsas --token-arquivo $D/token_balsas.txt --listar-anuncios   # ids
docker exec -i <worker do n8n> node - "<ids>" < n8n/rastreio-campanhas/ops/resolver-anuncios-no-container.js > anuncios.json         # token da Araguaína não sai do container
node n8n/rastreio-campanhas/ops/preencher-campanha-vazia.mjs --unidade balsas --token-arquivo $D/token_balsas.txt --anuncios anuncios.json   # SECO
# só o João, depois de conferir o seco:  ... --gravar
```

## Provar depois (código mesclado não é código provado)

No próximo clique de anúncio da rede: `select payload->>'campanhaNome', left(payload->>'erroGraph',80) from ctwa_logs where kommo_lead_id = <lead> order by criado_em desc limit 1`
deve trazer o nome da campanha. `erroGraph` ainda preenchido = nenhum token de reserva enxerga o anúncio, ou `this.helpers.httpRequest` não
existe no Code node desta versão do n8n. Os dois casos escrevem `reserva-ads: ...` com `console.log`, mas **isso não foi medido em produção**: com task runners (`N8N_RUNNERS_ENABLED=true`, é o caso aqui) o `console.log` de um Code node só vai ao stdout do worker com `CODE_ENABLE_STDOUT=true`, e essa env **não está definida** nos serviços do n8n hoje. O que fica de certo: o item que sai do nó carrega `reservaErro` quando o nó não rodou, visível na execução do n8n (aba Executions, saída do nó "Resolver anuncio (token reserva)"), desde que a execução seja salva. Para ver o log, defina `CODE_ENABLE_STDOUT=true` nos 3 serviços (outro rolling restart). `$env` dentro de Code node está liberado em produção (medido nos serviços: `N8N_BLOCK_ENV_ACCESS_IN_NODE=false`, e o nó "Config" dos 17 fluxos já lê `$env.META_ADS_TOKEN*`), com runners em modo `internal`. O que **não** está provado é `this.helpers.httpRequest` nesse modo.

## Fluxos permitidos (lista fechada em `FLUXOS_PERMITIDOS`)

Rastreio (17): Araguaína `2bBAZljomcdn72n5`, Açailândia `kyUteT0dasgmOWfd`, Balsas `8CUvdGSlSOlBsCQv`, Bebedouro `s0P0k4LgtE4ZowOn`, Boituva `WVnjX7btih9keQkU`, Canaã `byDObl5viTi7f0Su`, Capivari `KYlwvjE89c1s6zsQ`, Cerquilho `NkP8hCoipc3lrdfT`, Imperatriz `4T4HALkkLJtcNAY1`, Marabá `eoiopbEAkLVYEOrF`, Parauapebas `FMguVfgaBzRj5oih`, Porto Nacional `BNurr5MrqLCe39Tv`, Rio Verde `6AXBn7s68UyLotuR`, Salto `QfBUEjUUSkzRTooz`, Serra `HASTT3Gs5DrHgUyy`, Tatuí `dM2abgE5y4ir2qGR`, Taubaté `F6QHzoMgrUcGxsYt`

Conferido no n8n em 07/12: há 21 fluxos "DD · Rastreio CTWA" (todos ativos nessa data). Os 17 acima e 4 que ficam de fora: Instituto Trauma
(`2p7jyjdK5bu4J3iX`), Magalhães Advocacia (`cZZa95zy5u50SFAt`), Petrópolis (`VeNPwjuOIYgbapdV`) e Timbó (`P4H8290pOc1eoiw5`). Caxias não tem fluxo de rastreio.
O `--put` não presume o estado: guarda o `active` que encontrar (se Porto ou Serra estiverem parados na hora de aplicar, continuam parados).
