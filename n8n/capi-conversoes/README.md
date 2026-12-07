# CAPI · funil TRATAMENTO (v3) e token de reserva do rastreio

Dois consertos de fluxo do n8n. Os fluxos "DD · CTWA → Meta CAPI · Conversões (<unidade>)" **não têm gerador no repositório** — vivem só
no n8n. Os "DD · Rastreio CTWA · <unidade>" têm gerador (`rastreio-campanhas/ops/build-unidades.mjs`), mas o que está no ar já divergiu
dele. Por isso cada pacote é um **patch sobre a exportação viva do fluxo**, com teste que roda o código real dos nós. Nenhum dos dois toca em
produção sem `--put`. Regerar uma unidade com o `build-unidades.mjs` e dar PUT apaga o conserto: rode o patch de novo depois.

| Pacote | O que corrige | Arquivos |
|---|---|---|
| CAPI v3 (este diretório) | Fechamento que pula o GANHO (COMERCIAL → EM TRATAMENTO) não gerava `Purchase` | `classificar-etapa.v3.js`, `aplicar.mjs`, `tratamento-por-unidade.json`, `test.mjs` |
| Reserva de token (rastreio) | Campanha/conjunto/nome do anúncio vazios quando o token da unidade não enxerga o anúncio | `../rastreio-campanhas/ops/reserva-ads.mjs`, `test-reserva-ads.mjs` |

## Testar

```bash
PATH=~/.nvm/versions/node/v22.23.5/bin:$PATH node --test n8n/capi-conversoes/test.mjs n8n/rastreio-campanhas/ops/test-reserva-ads.mjs
```

## Aplicar (só o João)

1. Exportar os fluxos (`GET $N8N_API_URL/workflows/<id>`) para uma pasta, **com backup**; ids abaixo.
2. Gerar os corrigidos, sem enviar nada: `node aplicar.mjs --entrada <pasta> --saida <pasta2>` (CAPI) e
   `node ../rastreio-campanhas/ops/reserva-ads.mjs --entrada <pasta> --saida <pasta2>` (rastreio). Os dois recusam fluxo cujo nó não seja
   **idêntico** ao esperado (fluxo mexido na mão não é sobrescrito) e são idempotentes. Rollback do CAPI: devolver `classificar-etapa.v2.js`
   e tirar o bloco `tratamento` do Config; o backup da exportação original é o rollback geral.
3. Reserva de token — criar a env nos 3 serviços do n8n antes de aplicar, sem imprimir o valor, com o token do usuário que enxerga a conta de
   anúncios da Araguaína: `docker service update --env-add META_ADS_TOKEN_REDE="$TOKEN" n8n_n8n_editor` (e `_worker`, `_webhook`).
   ⚠ Isso faz **rolling restart** dos 3 serviços: fora do horário de pico (webhook em voo pode ser reenviado pela Meta).
4. `--put` (exige `N8N_API_URL` e `N8N_API_KEY`): valida o lote inteiro e confere o `updatedAt` de cada fluxo antes do primeiro PUT
   (fluxo editado no n8n depois da exportação aborta tudo). O PUT não reinicia serviço e o fluxo continua ativo.

## Como provar depois de aplicar (código mesclado não é código provado)

- Rastreio: no próximo clique de anúncio da rede, `select payload->>'campanhaNome' from ctwa_logs where kommo_lead_id = <lead> order by criado_em desc limit 1`
  deve trazer o nome (hoje vem nulo e `erroGraph` preenchido). `erroGraph` ainda preenchido = nenhum token de reserva enxerga o anúncio
  (ou `this.helpers.httpRequest` não existe no Code node desta versão do n8n: nesse caso o nó passa o item adiante sem mudar nada).
- CAPI: o próximo cartão que for de COMPARECEU direto para EM TRATAMENTO, com clique, deve ter `Purchase` em `capi_envios` (`event_id = ganho-<lead>`).
  Medir regravação: `select kommo_lead_id, event_name, count(*) from capi_envios group by 1,2 having count(*) > 1` deve continuar vazio.

## Limites desta correção

- Só cartão **criado há ≤ 21 dias** emite Purchase pelo funil TRATAMENTO (trava contra rajada de paciente antigo mexido pelo sincronizador).
- Não resolve cartão que nunca saiu de COMPARECEU/EM NEGOCIAÇÃO (franquia-move desligado) nem fechamento sem clique de anúncio.

## Ids dos fluxos no n8n (exclui Caxias, Petrópolis, Timbó, Trauma, Magalhães)

- CAPI (17): acailandia `xLQ1eKNn6I3jZd8R`, araguaina `R7kPl7qva6GrEmqT`, balsas `g16n3rS0T09PqZ3k`, bebedouro `bTg2pTeRjmWfXjVa`, boituva `3BI8MByxcsxOSeLa`, canaa `bEceOM7cDGhRQ6zV`, capivari `FuM5NdCzyNGnXaOv`, cerquilho `IVk5TbYiNdkwNAmT`, imperatriz `HRahbOineohLBCpp`, maraba `IvBNXEBS1iur2fJG`, parauapebas `PzFVbZSGPigBQiYj`, porto `QRkwEGwD5euy4sPt`, rioverde `RGufW8sVFyspYQIW`, salto `8F1faiIQ2d8VM0YJ`, serra `jCrcysyy5bIWhXVm`, tatui `GMMp7v9tu4AZhAzP`, taubate `FwIyRcThbe4nTGFJ`
- Rastreio (17): Araguaína `2bBAZljomcdn72n5`, Açailândia `kyUteT0dasgmOWfd`, Balsas `8CUvdGSlSOlBsCQv`, Bebedouro `s0P0k4LgtE4ZowOn`, Boituva `WVnjX7btih9keQkU`, Canaã `byDObl5viTi7f0Su`, Capivari `KYlwvjE89c1s6zsQ`, Cerquilho `NkP8hCoipc3lrdfT`, Imperatriz `4T4HALkkLJtcNAY1`, Marabá `eoiopbEAkLVYEOrF`, Parauapebas `FMguVfgaBzRj5oih`, Porto Nacional `BNurr5MrqLCe39Tv`, Rio Verde `6AXBn7s68UyLotuR`, Salto `QfBUEjUUSkzRTooz`, Serra `HASTT3Gs5DrHgUyy`, Tatuí `dM2abgE5y4ir2qGR`, Taubaté `F6QHzoMgrUcGxsYt`
