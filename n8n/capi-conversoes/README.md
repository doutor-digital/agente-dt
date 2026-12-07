# CAPI · funil TRATAMENTO (v3)

Os fluxos "DD · CTWA → Meta CAPI · Conversões (<unidade>)" **não têm gerador no repositório**: vivem só no n8n. Por isso o conserto é um
**patch sobre a exportação viva** de cada fluxo (`aplicar.mjs`), com teste que roda o código real dos nós. Nada vai ao n8n sem `--put`, e quem aplica é o João.

## O problema

A SDR às vezes leva o cartão de COMPARECEU direto para EM TRATAMENTO, que é **outro funil** (TRATAMENTO). Na v2, "Classificar etapa" só conhece a
`cfg.cadeia` do funil COMERCIAL: o status de EM TRATAMENTO não está nela, **nenhum item sai** e o "Montar evento" nem chega a ver o lead. O fechamento fica
sem Purchase. Semana 30/11–06/12, 17 unidades: 56 pacientes abriram tratamento; 16 com clique de anúncio; 2 deles pularam o GANHO (Parauapebas, Cerquilho).

## O que muda (4 nós por fluxo)

| Nó | Mudança |
|---|---|
| Config | bloco `tratamento` (funil TRATAMENTO da unidade, só a etapa EM TRATAMENTO, `maxIdadeDias` 21) |
| Classificar etapa | `classificar-etapa.v3.js`: no funil TRATAMENTO, EM TRATAMENTO emite a cadeia até o Purchase, só para cartão criado há ≤ 21 dias |
| Montar evento | o filtro de funil aceita o funil TRATAMENTO da unidade (sem o bloco `tratamento` continua exatamente o da v2; `pipeline_id` indefinido nunca passa) |
| Registrar descarte | Purchase descartado por falta de clique também **reserva** o `event_id` (status `descartado`), ver abaixo |

**A ALTA (status 142 do funil TRATAMENTO) NÃO emite, de propósito.** Ex-paciente vai para a ALTA sem passar pelo GANHO justamente para não gerar Purchase
(`franquia-move.ts`, `alta.controller.ts`). Com a ALTA na cadeia, ex-paciente com cartão novo de anúncio viraria um Purchase falso de R$ 3.500. Na v2 esse 142 cai na
cadeia do GANHO e é descartado como `unidade_fora_do_mapa`: 432 descartes de Purchase / 102 leads em 30 dias nos funis TRATAMENTO das 17 unidades, todos teriam saído.

**Descarte que reserva.** Venda sem clique é descartada (`sem_ctwa_clid`) e o descarte não reservava nada. Se o paciente clicar num anúncio **depois**, o rastreio grava o
`ctwa_clid` no cartão, o webhook volta e sai um Purchase atribuído a um clique posterior à venda. Medido: 3 casos em 30 dias (2 dentro do escopo; Imperatriz, lead 30114439:
venda descartada em 24/11, clique em 30/11 12:35, Purchase em 30/11 12:41), e **nenhum** caso de recuperação legítima (clique antes da venda e vínculo atrasado). O "Reservar envio" só
devolve a linha de quem está `falhou`, `simulado` ou `reservado` há mais de 1 h, então `descartado` trava para sempre. Só Purchase é reservado: Lead/AddToCart/etc. com o clique novo continuam legítimos.
O SQL foi executado contra um Postgres local descartável com as mesmas tabelas (descarte + reserva, repetição sem duplicar, outro evento só descarta, `Reservar envio` não devolve `descartado`).
O backend não muda: o painel de métricas (`meta-eventos.ts`) ignora status desconhecido na contagem, e `metaEventosDoLead` lista a linha com status `descartado` em `eventos` (a venda também continua em `naoSairam`, com o motivo `sem_ctwa_clid`). `capi_envios` (banco `n8n_rastreio`) só tem PK e `UNIQUE (event_id)`, sem CHECK nem trigger (lido em 07/12), então o status novo é aceito; a estrutura esperada e a execução do SQL estão em `teste-descarte.sh`. O patch **recusa** fluxo cujo "Reservar envio" não seja idêntico ao de `reservar-envio.v2.sql` (o descarte que reserva depende dele).

## Testar

```bash
PATH=~/.nvm/versions/node/v22.23.5/bin:$PATH node --test n8n/capi-conversoes/test.mjs
# SQL do descarte e do Reservar envio num Postgres DESCARTÁVEL (nunca o de produção; roda em BEGIN...ROLLBACK):
docker run -d --name pgtest -e POSTGRES_PASSWORD=x -p 127.0.0.1:54329:5432 postgres:16-alpine
PGPASSWORD=x n8n/capi-conversoes/teste-descarte.sh "-h 127.0.0.1 -p 54329 -U postgres"
```

## Antes de aplicar: o que dispararia de uma vez (só leitura, 07/12)

Cartões em EM TRATAMENTO, criados há ≤ 21 dias, com clique e **sem** `ganho-<lead>` em `capi_envios`: **5** (de 70 em EM TRATAMENTO nas 17 unidades; 22 com clique, 17 já têm Purchase).
Parauapebas (30436107) e Cerquilho (8206880) batem **por nome** com tratamento criado em 04/12 na franquia: fechamento real que pulou o GANHO. Os 3 do **Bebedouro** (8042467, 8525651, 8696273)
**não estão confirmados**: a unidade não tem API da franquia, e o histórico do Kommo (lido em 07/12) não prova tratamento fechado: 8042467 (Cristina) tem a tag «Pagou antecipado», mas em 01/12 pediu o **estorno do pagamento**
(nota «solicitar o estorno», paciente irritada) e no mesmo dia o cartão foi para EM TRATAMENTO; 8525651 (Aparecida) foi de AGENDADO para EM TRATAMENTO em 01/12 e ainda em 04 e 07/12 confirma horário
(parece avaliação, não tratamento); 8696273 (Ivany) foi de EM QUALIFICAÇÃO direto para EM TRATAMENTO 14 h depois de criado, sem AGENDADO e sem nota. Os três têm `price` 0. Seriam até 3 Purchase de R$ 3.500 sem prova de venda.
**Antes de aplicar no Bebedouro, confirmar com a clínica** quem de fato fechou tratamento; os outros 16 fluxos não dependem disso (cada fluxo é aplicado por unidade). Refazer a conta no dia de aplicar.

## Aplicar (só o João)

0. **Bebedouro fica de fora até a clínica confirmar** os 3 cartões acima: use `--excluir bebedouro` nos comandos dos passos 2 e 3 (ou tire `bTg2pTeRjmWfXjVa` da pasta). Os outros 16 não dependem disso.
1. Exportar **somente os 17 fluxos CAPI** (ids abaixo) com `GET $N8N_API_URL/workflows/<id>` para `~/capi-exp/` (pasta só do CAPI; o rastreio usa outra). O arquivo precisa ter `updatedAt`. Essa pasta é o backup e o rollback.
2. Gerar, sem enviar nada: `node n8n/capi-conversoes/aplicar.mjs --entrada ~/capi-exp --saida ~/capi-novo`. Recusa qualquer fluxo fora dos 17 e qualquer nó que não seja idêntico ao esperado. É idempotente.
3. Aplicar: o mesmo comando com `--put` (exige `N8N_API_URL` e `N8N_API_KEY` e usa `n8n/lib-n8n-put.mjs`, do PR do rastreio: **mescle aquele antes**). Ele exige `updatedAt`, confere que ninguém editou o fluxo
   depois da exportação, recusa fluxo parado (o PUT o reativaria; `--incluir-parados` só depois de ler a seção do PUT no PR do rastreio) e confere o `active` depois de cada PUT.
4. **Rollback**: `node n8n/capi-conversoes/aplicar.mjs --reverter --entrada ~/capi-novo-exportado-de-novo --saida ~/capi-volta [--put]` desfaz os 4 nós (inclusive o filtro do Montar evento e o descarte).
   Ida e volta sobre os 17 fluxos vivos devolve o JSON idêntico ao original (conferido). **O banco não volta sozinho**: as linhas `descartado` já gravadas em `capi_envios` continuam travando o
   `ganho-<lead>` delas. Para o v2 voltar a se comportar como antes, o João roda (escrita em produção, só dele): `delete from capi_envios where status = 'descartado';` — antes, `select count(*) ... where status='descartado'` para ver o tamanho.

## Provar depois (código mesclado não é código provado)

- O próximo cartão que for de COMPARECEU direto para EM TRATAMENTO, com clique, deve ter `Purchase` em `capi_envios` (`event_id = ganho-<lead>`).
- Cartão que vai para a ALTA **não** gera `Purchase`: `select kommo_lead_id from capi_envios where event_name='Purchase' and reservado_em > <hora do PUT>` conferido contra a etapa.
- Regravação: `select kommo_lead_id, event_name, count(*) from capi_envios group by 1,2 having count(*) > 1` deve continuar vazio.
- Descarte que reserva: `select count(*) from capi_envios where status='descartado'` cresce com venda sem clique, e nenhum `ganho-` `descartado` vira `enviado`.

## Riscos conhecidos (medidos em 07/12) e o que fazer

- **Descarte que reserva trava o `ganho-<lead>` para sempre.** Se um dia o clique for gravado no cartão com atraso, depois da venda já descartada, o Purchase legítimo não sai. Medido em 30 dias: 274 leads com Purchase
  descartado sem clique, 3 enviados depois (Imperatriz, Trauma, Timbó), todos disparados por um clique **posterior** à venda; nenhuma recuperação de vínculo atrasado. Para liberar um lead à mão: `delete from capi_envios where event_id = 'ganho-<lead>' and status = 'descartado';` (o próximo webhook reenvia).
- **EM TRATAMENTO não distingue paciente novo de ex-paciente que volta** (o `franquia-move.ts` leva da ALTA para EM TRATAMENTO quando há sessão marcada). A trava de 21 dias e o clique são os filtros: ex-paciente só gera Purchase se tiver
  um cartão **novo** (≤ 21 dias) **com clique de anúncio**; nos 5 cartões que disparariam hoje isso foi conferido (acima). Medir de novo no dia de aplicar, e uma semana depois comparar os Purchase novos com a franquia.
- **A idade conta do `created_at` do cartão**, não da entrada em EM TRATAMENTO. Fica de fora quem fechou mais de 21 dias depois do cartão: em EM TRATAMENTO, criados há 21-90 dias, 124 têm clique e **64 não têm Purchase**. Não dá para separar esses de paciente antigo mexido pelo
  sincronizador, por isso a trava fica; subir `maxIdadeDias` é decisão do João: `aplicar.mjs ... --max-idade-dias 30` (sem a flag o valor que já está no Config é mantido; qualquer outra edição do bloco é recusada).
- **Dois cartões do mesmo paciente com o mesmo clique** gerariam `ganho-A` e `ganho-B`: nos dados, 0 de 178 cliques têm Purchase em mais de um cartão.
- **O filtro novo do Montar evento** deixa passar o funil TRATAMENTO só para o que o Classificar emite: o caminho do relógio (ViewContent, reenvio) monta `pipeline_id: cfg.pipelineId`, o do COMERCIAL, em "Preparar envios do relogio".

## Limites

- Só cartão **criado há ≤ 21 dias** emite Purchase pelo funil TRATAMENTO (trava contra rajada de paciente antigo mexido pelo sincronizador).
- Não resolve cartão que nunca saiu de COMPARECEU/EM NEGOCIAÇÃO (franquia-move desligado) nem fechamento sem clique de anúncio (40 de 56 na semana).
- Regerar uma unidade por outro caminho e dar PUT apaga o conserto: rode o patch de novo.

## Ids dos fluxos CAPI no n8n (17; exclui Caxias, Petrópolis, Timbó, Trauma, Magalhães)

acailandia `xLQ1eKNn6I3jZd8R`, araguaina `R7kPl7qva6GrEmqT`, balsas `g16n3rS0T09PqZ3k`, bebedouro `bTg2pTeRjmWfXjVa`, boituva `3BI8MByxcsxOSeLa`, canaa `bEceOM7cDGhRQ6zV`, capivari `FuM5NdCzyNGnXaOv`, cerquilho `IVk5TbYiNdkwNAmT`, imperatriz `HRahbOineohLBCpp`, maraba `IvBNXEBS1iur2fJG`, parauapebas `PzFVbZSGPigBQiYj`, porto `QRkwEGwD5euy4sPt`, rioverde `RGufW8sVFyspYQIW`, salto `8F1faiIQ2d8VM0YJ`, serra `jCrcysyy5bIWhXVm`, tatui `GMMp7v9tu4AZhAzP`, taubate `FwIyRcThbe4nTGFJ`
