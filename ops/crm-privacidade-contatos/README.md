# Privacidade de contatos no Atende (Chatwoot 4.19.1-ce, conta com várias unidades)

**Defeito (medido em 09/12/2026 com o login de treino, papel `agent`, membro só da caixa 5):** a busca global, a lista `/contacts`, o autocompletar de «nova conversa» e o filtro mostram **pacientes de todas as unidades** (nome, telefone, e-mail). O Chatwoot já filtra *conversa* e *mensagem* por caixa, mas *contato* é por conta.

**Medido de novo numa instalação descartável (`testar.sh`, 23 pontos que vazam)**, e é pior que a busca: o agente de uma unidade também consegue, **por id**, abrir, **alterar** (`PATCH /contacts/:id`), ler as **notas privadas** e **mesclar** (`/actions/contact_merge`, que apaga o contato) contatos de outra unidade, e abrir conversa para eles.

## O que muda
O agente (papel `agent`, não administrador) só encontra e abre contatos que **tenham conversa numa caixa da qual ele é membro** (ou que estejam ligados a uma caixa dele, `contact_inbox`: o «Novo contato» criado já com a caixa; um pouco além do pedido literal, mas dentro da mesma unidade). Administrador, token de bot e jobs/webhooks (sem usuário logado) não são limitados.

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

**Exceção deliberada:** contato **recém-criado e sem nenhuma conversa** abre **por id** durante 10 min (`CHATWOOT_CONTATOS_ORFAO_MINUTOS`), porque «Novo contato» e «Nova conversa» criam o contato antes da conversa. Nunca aparece em lista nem na busca, e nunca serve para mesclar. Contato importado antigo sem conversa **não** abre.

## Como entra no ar (sem imagem nova)
Mesmo desenho do initializer de português de 13/11: arquivo em `/root`, montado **somente leitura** em `/app/config/initializers/zz_contatos_por_caixa.rb` do serviço `chatwoot_rails` (o sidekiq não precisa).

```bash
bash ops/crm-privacidade-contatos/testar.sh                       # no PC: prova (Docker). Sem o conserto reproduz o defeito; com ele passa.
bash ops/crm-privacidade-contatos/aplicar-na-vps-joao.sh          # só confere (padrão)
bash ops/crm-privacidade-contatos/aplicar-na-vps-joao.sh --executar
```
O `--executar` recusa imagem que não seja `v4.19.1-ce`, testa o arquivo num contêiner descartável **sem rede e sem banco** (precisa imprimir os 8 ganchos aplicados) e só então monta (`--update-order start-first`). Em 04/12 o rails não tinha healthcheck e a troca deu ~1 min de 502: fazer fora do horário de pico.

**Persistência:** se alguém recriar o serviço por `docker stack deploy` com o `/root/stack-chatwoot.yml` antigo, o mount some **sem aviso** e a proteção cai. Acrescente ao yml (`volumes: - /root/chatwoot-contatos-por-caixa.rb:/app/config/initializers/zz_contatos_por_caixa.rb:ro`). O `--conferir` mostra se o yml tem.

## Chave e como desligar (nasce LIGADO)
- `CHATWOOT_CONTATOS_POR_CAIXA` (padrão ligado; `0`, `false`, `off`, `nao` desligam): `bash ops/crm-privacidade-contatos/aplicar-na-vps-joao.sh --desligar` / `--religar`.
- Tirar de vez: `--desfazer` (desmonta; o Chatwoot volta a ser o de fábrica).
- No log do rails: `[contatos-por-caixa] LIGADO em 8 pontos`. Se aparecer `NÃO APLICADO`, a privacidade **não** está ativa (o Chatwoot sobe do mesmo jeito, de propósito, mas com barulho).
- Se o Chatwoot for atualizado, o arquivo avisa (`Chatwoot X, testado em 4.19.1`) e `aplicar!` recusa por inteiro (sem aplicar pela metade) se algum método embrulhado deixou de existir; nesse caso o Chatwoot sobe igual, **sem** a proteção, e o log diz `NÃO APLICADO`. Troca de imagem por `docker service update --image` não passa pela trava do script: depois de qualquer troca, conferir a linha `LIGADO em 8 pontos`. Refazer `testar.sh` com `IMG=<nova>` antes.

## O que NÃO cobre (de propósito ou não medido)
- **Quem não é limitado:** administrador da conta (Suzanne, «Conector Claude», «Celular da unidade»). **O `--conferir` e o `--executar` leem o papel do dono de cada `CHATWOOT_API_TOKEN*` do serviço `ddagent_agent`** (`GET /api/v1/profile`, só leitura, o token nunca aparece na tela) e o `--executar` **recusa** se algum não for administrador (para seguir mesmo assim: `--executar --confirmo-tokens-de-servico`). Sem isso a Sofia e os relatórios passariam a ver só as caixas desse usuário.
- **Contatos sem conversa nenhuma somem para o agente**: os ~15,6 mil leads do Kommo de Parauapebas importados em 08/12 (contatos sem conversa e sem caixa) deixam de aparecer na busca e em `/contacts` para quem não é administrador. Aparecem de volta quando o paciente conversar numa caixa. Medir o tamanho do efeito (só leitura, no Postgres do Chatwoot, quem roda é o João): `select count(*) from contacts c where not exists (select 1 from conversations v where v.contact_id=c.id);`. Se o efeito for inaceitável para a equipe de Parauapebas, a saída é dar a esses atendentes o papel de administrador de equipe ou decidir uma regra à parte (ex.: pelo atributo `unidade`); não foi feito.
- **A regra é por contato, não por conversa**: paciente que conversou com duas unidades aparece para as duas (nome, notas, atributos, e quem mescla). Restringir nota/atributo por caixa exigiria mexer em mais partes do Chatwoot; não foi feito.
- **A exceção dos 10 min é uma janela global**, não amarrada a quem criou (o Chatwoot não grava o criador do contato): numa importação em lote, os contatos novos ficam abríveis **por id** por qualquer atendente durante 10 min (nunca em lista/busca). Não importar lotes em horário de atendimento, ou baixar `CHATWOOT_CONTATOS_ORFAO_MINUTOS` para `0` durante a importação.
- **Tokens verificados**: só os `CHATWOOT_API_TOKEN*` do serviço `ddagent_agent`. O «Conector Claude», o n8n, os crons de relatório e os `ops/*-joao.sh` usam outros tokens: conferir à mão que o dono é administrador (`GET /api/v1/profile`).
- A lista de **agentes** da conta (nomes da equipe de outras unidades) e as **etiquetas/atributos** da conta continuam visíveis a todos: não são dado de paciente.
- **Integração Shopify** (`integrations/shopify_controller.rb`, pedidos pelo contato) e **ligações** (`contacts/calls_controller.rb`, só edição enterprise): não ligadas na nossa instalação, não cobertas.
- Tempo real (ActionCable) e e-mail/notificações: não medi se eventos de contato chegam ao navegador de agente de outra unidade.
- Criar contato com telefone que já existe em outra unidade ainda responde «já existe» (revela que o número existe, sem dar nome).
- Chamada por token de agente que não é a sessão do navegador (ex.: extensão do Chrome, `tarefas.controller` usa a sessão da própria atendente): fica restrita igual, o que é o desejado.
- Custo: o filtro é um `EXISTS` por conversa/caixa (índice `conversations.contact_id`). Medido em Postgres local com 18 mil contatos e 2,8 mil conversas: ~10 ms a página, ~1 ms a contagem. Não medido em produção.

## Como provar em produção, depois do deploy (login de treino, user 20, membro só da caixa 5)
1. Log do rails tem `LIGADO em 8 pontos` (`timeout 60 docker service logs --since 10m chatwoot_rails | grep contatos-por-caixa`).
2. Como user 20, «Pesquisar»: um nome real de **outra** unidade (aba Todos e aba Contatos) → **0 resultados**; o telefone dele → 0; um paciente da caixa 5 → aparece.
3. Como user 20, `/contacts`: só contatos da caixa 5 (o total muda); abrir `/app/accounts/1/contacts/<id de outra unidade>` → não encontrado.
4. Como administrador (Suzanne): a mesma busca devolve os dois.
5. Nova conversa de ponta a ponta como user 20: criar contato novo, abrir conversa, enviar → funciona (é a exceção de 10 min).
6. A Sofia continua respondendo (token de serviço): uma conversa real chega e é respondida depois do deploy.
