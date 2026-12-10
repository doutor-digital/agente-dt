# Privacidade de contatos no Atende (Chatwoot 4.19.1-ce, conta com várias unidades)

**Defeito (medido em 09/12/2026 com o login de treino, papel `agent`, membro só da caixa 5):** a busca global, a lista `/contacts`, o autocompletar de «nova conversa» e o filtro mostram **pacientes de todas as unidades** (nome, telefone, e-mail). O Chatwoot já filtra *conversa* e *mensagem* por caixa, mas *contato* é por conta.

**Medido de novo numa instalação descartável (`testar.sh`, 41 pontos que vazam)**, e é pior que a busca: o agente de uma unidade também consegue, **por id**, abrir, **alterar** (`PATCH /contacts/:id`), ler as **notas privadas** e **mesclar** (`/actions/contact_merge`, que apaga o contato) contatos de outra unidade, e abrir conversa para eles.

## O que muda
O agente (papel `agent`, não administrador) só encontra e abre contatos que **tenham conversa numa caixa da qual ele é membro** (ou que estejam ligados a uma caixa dele, `contact_inbox`: o «Novo contato» criado já com a caixa; um pouco além do pedido literal, mas dentro da mesma unidade). **Regra do João para os contatos importados («só a unidade dona vê»):** o contato com o atributo `unidade` (os 15.135 de Parauapebas, importados em 08/12, com `kommo_lead_id`) também fica visível para quem é membro de **alguma caixa daquela unidade**, e invisível para o resto. O mapa unidade → caixas vem do env `CHATWOOT_UNIDADE_CAIXAS` (ex.: `parauapebas:2,3,7,8,10`; várias unidades separadas por `;`). **Sem o mapa o atributo não abre nada.** Administrador, token de bot e jobs/webhooks (sem usuário logado) não são limitados.

| Onde o Chatwoot 4.19.1 ignorava a caixa | O que o initializer faz |
|---|---|
| `app/services/search_service.rb:166` `filter_contacts` (busca global, abas Todos e Contatos) | estreita a relação |
| `contacts_controller.rb` `fetch_contacts` / `fetch_contacts_with_has_more` (`/contacts`, `/contacts/search`, `/contacts/active`, `/contacts/filter`) | estreita a relação |
| `contacts/filter_service.rb` `base_relation` (a **contagem** do filtro) | estreita a relação |
| `contacts_controller.rb` `fetch_contact` (show, update, avatar, contactable_inboxes, destroy_custom_attributes) | 404 se não visível |
| `contacts/base_controller.rb` `ensure_contact` (notas, etiquetas, anexos, conversas do contato) | 404 se não visível |
| `actions/contact_merges_controller.rb` `contacts` (mesclar) | estreita a relação |
| `conversations_controller.rb` `contact` (abrir conversa com `contact_id`) | 404 se não visível |
| `companies/contacts_controller.rb` `fetch_contacts` e `create` (só com o recurso «empresas» ligado) | estreita a relação / 404 ao juntar contato que não vê |
| `bulk_actions_controller.rb` `contact_params` (etiquetar contatos em lote por id) | tira da lista os ids que não vê |

`ContactPolicy` devolve `true` para tudo; não mexemos nela (a regra depende da linha, não da ação).

**Exceção deliberada:** contato **recém-criado, sem nenhuma conversa e sem nenhuma caixa (`contact_inbox`)** abre **por id** durante 10 min (`CHATWOOT_CONTATOS_ORFAO_MINUTOS`; `0` desliga a janela; texto torto ou negativo volta a 10), porque «Novo contato» e «Nova conversa» criam o contato antes da conversa. Nunca aparece em lista nem na busca, e nunca serve para mesclar. Contato importado antigo sem conversa só abre pela regra da unidade. (Antes a janela também abria contato que já tinha caixa de outra unidade: corrigido, e há caso no teste.)

## Como entra no ar (sem imagem nova)
Mesmo desenho do initializer de português de 13/11: arquivo em `/root`, montado **somente leitura** em `/app/config/initializers/zz_contatos_por_caixa.rb` do serviço `chatwoot_rails` (o sidekiq não precisa).

```bash
bash ops/crm-privacidade-contatos/testar.sh                       # no PC: prova (Docker). Sem o conserto reproduz o defeito; com ele passa.
bash ops/crm-privacidade-contatos/aplicar-na-vps-joao.sh          # só confere (padrão)
bash ops/crm-privacidade-contatos/aplicar-na-vps-joao.sh --executar
```
O `--executar` recusa imagem que não seja `v4.19.1-ce`, testa o arquivo num contêiner descartável **sem rede e sem banco** (precisa imprimir os 8 ganchos aplicados) e só então monta (`--update-order start-first`) e grava o mapa `CHATWOOT_UNIDADE_CAIXAS` (padrão do script: `parauapebas:2,3,7,8,10`; trocar com `UNIDADE_CAIXAS=...`; conta do CRM com `CONTA_CRM=1`). O 2º argumento só aceita lista fechada (`--confirmo-tokens-de-servico`, e só com `--executar`); outra coisa sai com erro. Em 04/12 o rails não tinha healthcheck e a troca deu ~1 min de 502: fazer fora do horário de pico.

**Persistência:** se alguém recriar o serviço por `docker stack deploy` com o `/root/stack-chatwoot.yml` antigo, o mount **e o mapa de unidades** somem **sem aviso** (o log ainda diria `LIGADO em 8 pontos`, mas os importados sumiriam para a unidade dona). Acrescente ao yml `volumes: - /root/chatwoot-contatos-por-caixa.rb:/app/config/initializers/zz_contatos_por_caixa.rb:ro` **e** `environment: CHATWOOT_UNIDADE_CAIXAS=parauapebas:2,3,7,8,10`. O `--conferir` conta os dois no yml e avisa quando o serviço está sem mapa; a lista da contagem marca, linha a linha, o que fica visível para a unidade dona e o que some, e avisa se a unidade do mapa não bate com nenhum valor do atributo `unidade` (grafia).

## Chave e como desligar (nasce LIGADO)
- `CHATWOOT_CONTATOS_POR_CAIXA` (padrão ligado; `0`, `false`, `off`, `nao` desligam): `bash ops/crm-privacidade-contatos/aplicar-na-vps-joao.sh --desligar` / `--religar`.
- `CHATWOOT_UNIDADE_CAIXAS`: o mapa da unidade dona. Entrada torta (sem `:`, id não numérico) é ignorada, nunca abre nada. O `--conferir` mostra o mapa em uso.
- Tirar de vez: `--desfazer` (desmonta o arquivo **e tira o mapa** `CHATWOOT_UNIDADE_CAIXAS`; o Chatwoot volta a ser o de fábrica).
- No log do rails: `[contatos-por-caixa] LIGADO em 8 pontos`. Se aparecer `NÃO APLICADO`, a privacidade **não** está ativa (o Chatwoot sobe do mesmo jeito, de propósito, mas com barulho).
- Se o Chatwoot for atualizado, o arquivo avisa (`Chatwoot X, testado em 4.19.1`) e `aplicar!` recusa por inteiro (sem aplicar pela metade) se algum método embrulhado deixou de existir; nesse caso o Chatwoot sobe igual, **sem** a proteção, e o log diz `NÃO APLICADO`. Troca de imagem por `docker service update --image` não passa pela trava do script: depois de qualquer troca, conferir a linha `LIGADO em 8 pontos`. Refazer `testar.sh` com `IMG=<nova>` antes.

## O que NÃO cobre (de propósito ou não medido)
- **Quem não é limitado:** administrador da conta (Suzanne, «Conector Claude», «Celular da unidade»). **O `--conferir` e o `--executar` leem o papel do dono de cada `CHATWOOT_API_TOKEN*` do serviço `ddagent_agent`** (`GET /api/v1/profile`, só leitura, o token nunca aparece na tela) e o `--executar` **recusa** se algum não for administrador (para seguir mesmo assim: `--executar --confirmo-tokens-de-servico`). Sem isso a Sofia e os relatórios passariam a ver só as caixas desse usuário.
- **Contatos sem conversa e sem caixa somem para o agente, exceto para a unidade dona.** Medida do que o `--conferir` mostra (só leitura, filtrando `account_id`, sem `contact_inboxes`): **conta 1 = 15.138 contatos sem conversa e sem caixa, dos quais 15.135 têm `unidade`** (ficam visíveis para a unidade dona, via o mapa) e **3 não têm** (somem para não-administrador até conversarem). Com a regra da unidade, os atendentes de Parauapebas continuam vendo os importados, e isso também resolve o «já existe» (422) no «Novo contato» para a equipe dona. **Fato medido:** os atendentes reais (users 3, 4, 5, 6 e 17) são membros das 5 caixas de Parauapebas (2, 3, 7, 8 e 10); hoje **só o user 20 (treino, caixa 5 = Treinamento) é limitado**. A regra passa a valer para as outras unidades quando elas entrarem na conta 1. Caixas 2, 3 e 10 confirmadas em `unit_chatwoot_caixa` (`doutor-hernia-parauapebas`); 7 e 8 informadas pelo coordenador, conferir.
- **O atributo `unidade` é editável por quem vê o contato** (`PATCH /contacts/:id` com `custom_attributes`): um atendente que já enxerga um paciente poderia trocar a `unidade` e entregá-lo a outra unidade, ou limpá-la e escondê-lo da dona. Não travei a edição (mudaria o contrato do campo, que a Sofia e a importação também usam); fica como limite conhecido.
- **Mapa e caixas 7 e 8:** quem atende **qualquer** caixa do mapa ganha a unidade inteira. As caixas 2, 3 e 10 estão confirmadas em `unit_chatwoot_caixa`; 7 e 8 vêm do coordenador e **não estão** nessa tabela: se alguma for compartilhada (teste, geral, outra unidade), os membros dela enxergam todos os importados. Conferir antes de ligar (ou rodar com `UNIDADE_CAIXAS=parauapebas:2,3,10`).
- **A regra é por contato, não por conversa**: paciente que conversou com duas unidades aparece para as duas (nome, notas, atributos, e quem mescla). Restringir nota/atributo por caixa exigiria mexer em mais partes do Chatwoot; não foi feito.
- **A exceção dos 10 min é uma janela global**, não amarrada a quem criou (o Chatwoot não grava o criador do contato): numa importação em lote, os contatos novos ficam abríveis **por id** por qualquer atendente durante 10 min (nunca em lista/busca). Não importar lotes em horário de atendimento, ou baixar `CHATWOOT_CONTATOS_ORFAO_MINUTOS` para `0` durante a importação.
- **Tokens verificados**: só os `CHATWOOT_API_TOKEN*` do serviço `ddagent_agent`. O «Conector Claude», o n8n, os crons de relatório e os `ops/*-joao.sh` usam outros tokens: conferir à mão que o dono é administrador (`GET /api/v1/profile`).
- A lista de **agentes** da conta (nomes da equipe de outras unidades) e as **etiquetas/atributos** da conta continuam visíveis a todos: não são dado de paciente.
- **Integração Shopify** (`integrations/shopify_controller.rb`, pedidos pelo contato) e **ligações** (`contacts/calls_controller.rb`, só edição enterprise): não ligadas na nossa instalação, não cobertas.
- **Tempo real (ActionCable) VAZA, e isso é anterior a este PR e não foi consertado.** `contact.created`, `contact.updated` e `contact.merged` vão para o canal `account_<id>` (`action_cable_listener.rb:152-164`) e todo usuário da conta se inscreve nele (`room_channel.rb:29`): o navegador de um atendente de outra unidade pode receber o contato (nome, telefone) em tempo real, mesmo sem achá-lo na busca. O nosso initializer fecha a leitura por HTTP; este canal precisa de decisão à parte. E-mail/notificações: não medi.
- Criar contato com telefone que já existe em outra unidade ainda responde «já existe» (revela que o número existe, sem dar nome).
- Chamada por token de agente que não é a sessão do navegador (ex.: extensão do Chrome, `tarefas.controller` usa a sessão da própria atendente): fica restrita igual, o que é o desejado.
- **Custo (medido em Postgres 16 local, `testar.sh --desempenho`, 18.000 contatos, 2.800 conversas e `contact_inboxes`, 15,2 mil importados, atendente em 5 de 6 caixas, 3 execuções, `EXPLAIN ANALYZE`):** a primeira versão (`EXISTS` correlacionado) passava a contagem de `/contacts` e do filtro de ~2,6 ms para **542 ms** (custo estimado 382 mil, acima do `jit_above_cost`: o Postgres ligava o JIT, 94 ms só de compilação). Agora os ids das caixas vão como **lista literal** e os contatos como `IN (subconsulta não correlacionada)`: **contagem 11,7 ms (custo 1.203, sem JIT)**, página de `/contacts` 1,0 ms, busca por nome 1,5 ms, abrir por id 1,4 ms. O teste falha se qualquer uma passar de 50 ms. **Não medido no Postgres de produção** (leitura do banco do Chatwoot por ssh está barrada); se o João quiser o número real: `EXPLAIN (ANALYZE) <a contagem>` em transação `READ ONLY`.

## Como provar em produção, depois do deploy (login de treino, user 20, membro só da caixa 5)
1. Log do rails tem `LIGADO em 8 pontos` (`timeout 60 docker service logs --since 10m chatwoot_rails | grep contatos-por-caixa`).
2. Como user 20, «Pesquisar»: um nome real de **outra** unidade (aba Todos e aba Contatos) → **0 resultados**; o telefone dele → 0; um paciente da caixa 5 → aparece.
3. Como user 20, `/contacts`: só contatos da caixa 5 (o total muda); abrir `/app/accounts/1/contacts/<id de outra unidade>` → não encontrado.
4. Como administrador (Suzanne): a mesma busca devolve os dois.
5. Nova conversa de ponta a ponta como user 20: criar contato novo, abrir conversa, enviar → funciona (é a exceção de 10 min).
6. Como user 3, 4, 5, 6 ou 17 (Parauapebas): buscar um lead importado (nome e telefone) → aparece; como user 20 → 0.
7. A Sofia continua respondendo (token de serviço): uma conversa real chega e é respondida depois do deploy.
