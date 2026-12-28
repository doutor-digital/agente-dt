# n8n · Morno deixa de virar aviso de lead quente (Salto e Tatuí)

**Não aplicado.** Preparado para ligar no MESMO dia em que a organização do cartão pela IA for ligada (`ops/organizacao-ia/`): a IA passa a marcar
Quente só com cidade da região + dor tratada + intenção de marcar, e o n8n deixa de mandar Morno à Meta como lead quente.

## O diff (uma linha em cada fluxo, no nó `Config`)

Fluxos vivos lidos em 22/12/2026 (somente leitura, `workflow_entity` do n8n): `8F1faiIQ2d8VM0YJ` «DD · CTWA → Meta CAPI · Conversões (Salto)» e
`GMMp7v9tu4AZhAzP` «… (Tatuí)». Os dois rodam o «Classificar etapa» **v2** (idêntico ao `capi-conversoes/classificar-etapa.v2.js`) e já tratam `cfg.enumMorno != null`.

```diff
# Salto (8F1faiIQ2d8VM0YJ), nó Config
-  enumMorno: 175126,                // opção "Morno" (também gera Lead, desde 2026-10-30)
+  enumMorno: null,                // era 175126: Morno NÃO gera Lead (organização por IA, 22/12/2026); `--reverter` devolve
# Tatuí (GMMp7v9tu4AZhAzP), nó Config
-  enumMorno: 202022,                // opção "Morno" (também gera Lead, desde 2026-10-30)
+  enumMorno: null,                // era 202022: Morno NÃO gera Lead (organização por IA, 22/12/2026); `--reverter` devolve
```

Efeito: `quente = soQuente`. O `LeadSubmitted` (`quente-<lead>`) e o `QualifiedLead` saem só para ★ Qualificação = **Quente**. As etapas (AddToCart, InitiateCheckout, Purchase) e a cadeia por etapa não mudam: lead que chega a AGENDADO continua gerando Lead + AddToCart com qualquer temperatura.
Provado com o código REAL do nó nos dois classificadores (v2 do ar, v3 do repositório): `node --test n8n/organizacao-ia/test.mjs` (4 casos) e rodando o patch sobre os dois fluxos vivos exportados: ida e volta devolve o JSON idêntico.

**O que não se desfaz:** evento já enviado à Meta não volta. Quem foi Morno e já gerou `quente-<id>` continua contado; quem for de Morno a Quente depois não conta duas vezes (mesmo `event_id`, `UNIQUE` em `capi_envios`).

## Como aplicar (só o João; nada vai ao n8n sem `--put`)

```bash
# 1. exportar os DOIS fluxos (GET /api/v1/workflows/<id>) para ~/capi-sq-antes/ — é o backup e o rollback. O arquivo precisa ter `updatedAt`.
# 2. gerar, sem enviar nada, e conferir o diff impresso:
node n8n/organizacao-ia/so-quente.mjs --entrada ~/capi-sq-antes --saida ~/capi-sq-depois
# 3. aplicar (N8N_API_URL e N8N_API_KEY no ambiente; usa n8n/lib-n8n-put.mjs, que exige updatedAt e confere o `active` depois):
node n8n/organizacao-ia/so-quente.mjs --entrada ~/capi-sq-antes --saida ~/capi-sq-depois --put
```

## Como desfazer

```bash
# exportar de novo os dois fluxos para ~/capi-sq-ligado/ e:
node n8n/organizacao-ia/so-quente.mjs --reverter --entrada ~/capi-sq-ligado --saida ~/capi-sq-volta --put
```
O script recusa fluxo de outra unidade, nome trocado, e Config ou «Classificar etapa» diferentes do conhecido (fluxo mexido na mão não é sobrescrito). Aplicar duas vezes é igual a uma.

## Provar depois

`select kommo_lead_id, event_name from capi_envios where unidade in ('salto','tatui') and event_name in ('LeadSubmitted','QualifiedLead') and reservado_em > '<hora do PUT>'` conferido contra a ★ Qualificação do cartão no Kommo: só Quente. E o painel «eventos enviados à Meta» da Salto: a fração que vira «lead quente» cai de ~49% dos cliques (20/12, Quente+Morno) para só os Quentes.
**Tatuí hoje não manda evento nenhum à Meta** (a Meta não entrega as mensagens ao app: outro conserto). O patch dela vale para quando o rastreio voltar.
