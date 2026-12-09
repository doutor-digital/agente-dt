# Token da Meta fora do `cfg` e do log de falha

**Medido em 08/12 (só leitura, nenhum valor impresso).** O nó «Config» põe `tokenAds` dentro de `cfg`, e `cfg` viaja em todo item. O n8n guarda o item no histórico de execuções
(`EXECUTIONS_DATA_MAX_AGE=336` h = 14 dias): hoje **3.224 execuções** guardadas têm o token em texto puro, em 17 dos 18 fluxos com execução guardada (Imperatriz 241 de 241; Bebedouro tem token vazio).
Segundo caminho: o nó «Log — falha na Kommo» grava `JSON.stringify($json)` e o `$json` de um nó que falhou carrega o item inteiro. `ctwa_logs` tem **1 linha de 235.907** com token: id 230136 (07/12, Trauma). Nenhuma outra chave de token existe na tabela.

**Conserto (patch sobre a exportação viva, 21 fluxos; Trauma incluso).** `tirar-token-do-cfg.mjs`:
1. `tokenAds` sai do `cfg` (Config). 2. O nó «Resolver anuncio (Graph API)» lê a mesma expressão de `$env` direto (`access_token = $env.META_ADS_TOKEN_<UNIDADE> || $env.META_ADS_TOKEN || ''`), sem passar por item.
   Ele valida que o Config e o Graph têm exatamente o desenho esperado; senão recusa. `$env` em expressão já funciona aqui (`N8N_BLOCK_ENV_ACCESS_IN_NODE=false`, e o Config já lê `$env`).
3. Qualquer outro nó que leia `cfg.tokenAds` (o nó de reserva do `reserva-ads.mjs`) passa a ler `$env`. 4. O log de falha passa por um replacer que derruba chave com nome de token/segredo (ancorado: «secretaria» e «tokenizer» não são pegos).
Diff do Imperatriz (3 nós mudam, nenhum outro; as conexões não mudam; vale igual para os 21):

```
Config                 -  tokenAds: $env.META_ADS_TOKEN_IMPERATRIZ || $env.META_ADS_TOKEN || '',
                       +  // tokenAds NÃO fica no cfg: ... O nó do Graph lê o $env direto.
Resolver anuncio (Graph API)  access_token
                       -  ={{ $json.cfg.tokenAds }}
                       +  ={{ $env.META_ADS_TOKEN_IMPERATRIZ || $env.META_ADS_TOKEN || '' }}
Log — falha na Kommo   -  JSON.stringify($json)
                       +  JSON.stringify($json, (k, v) => (/^(token|tokenads|...)$|(^|_)(token|secret)(_|$)/i.test(k) ? undefined : v))
```

Sem quebrar: o valor que o Graph recebe é o mesmo de antes (teste avalia as duas expressões com o mesmo `$env`). O token também sai do texto do log por valor (`EAA…` vira `[token]`). Medido: 0 de 241 execuções do Imperatriz têm `access_token=` na URL, então o Graph não vaza o token pela URL de erro. O que ficou **fora**: `cfg.alertaUrl` (URL de webhook de alerta) continua no `cfg`.

## O que o João precisa fazer (nada disso foi feito)
1. Exportar os 21 fluxos com `GET $N8N_API_URL/workflows/<id>` para uma pasta só (precisa de `updatedAt`; é o backup/rollback). **Não use `ops/unidades/*.json` nem `build-unidades.mjs`: têm o «Avaliar busca» antigo e desfariam o conserto de 25/11.**
2. Gerar sem enviar: `node n8n/rastreio-campanhas/ops/tirar-token-do-cfg.mjs --entrada ~/rastreio-exp --saida ~/rastreio-sem-token`.
3. Aplicar **fluxo por fluxo**: `--so 4T4HALkkLJtcNAY1 --put` (Imperatriz) → provar → o resto. Petrópolis, Timbó e Taubaté estão PARADOS: só com `--put --incluir-parados` (ou à mão), conferindo as inscrições do app na Meta antes e depois. O `reserva-ads.mjs` aceita o fluxo já limpo; se ele for aplicado DEPOIS deste, rode este de novo (o nó de reserva volta a ler `cfg.tokenAds`).
4. Provar: no 1º evento depois do PUT, `select count(*) from execution_data d join execution_entity e on e.id=d."executionId" where e."workflowId"='<id>' and e."startedAt">'<hora do PUT>' and d.data ~ 'EAA[A-Za-z0-9]{40,}'` (banco `n8n_queue`) deve dar 0, e o nome da campanha continua chegando em `ctwa_logs`.
5. **Girar o token do Trauma na Meta é OBRIGATÓRIO** (texto puro em `ctwa_logs`, e o SQL não limpa backup nem WAL) e, por prudência, os que estiveram no histórico de execuções (os 17 fluxos acima): o histórico antigo só some em até 14 dias, a menos que o João apague as execuções (decisão dele).
6. Rodar `limpar-token-do-log.sql` (contagem antes = 1, depois = 0; aborta se achar mais de 5): `docker exec -i $(docker ps --format "{{.Names}}" | grep ^postgres_postgres) psql -U postgres -d n8n_rastreio -v ON_ERROR_STOP=1 < limpar-token-do-log.sql`.

Teste: `node --test 'n8n/rastreio-campanhas/ops/test-*.mjs'` (Node 22).
