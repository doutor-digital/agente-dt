# Voltar no tempo

Transforma uma conversa que deu reclamação num caso de teste: pega o checkpoint da thread da Sofia **logo antes** da resposta ruim,
repete o turno com o código de hoje, mostra a resposta antiga × a nova (e as ferramentas antes × depois) e, se quiser, guarda o caso
no banco dourado para nunca mais regredir.

## Garantias (cada uma tem teste em `../voltar-no-tempo.test.ts`)

| A re-execução NUNCA… | Como é garantido |
|---|---|
| grava no checkpoint real | a fonte é `SaverSomenteLeitura` (`put`/`putWrites`/`deleteThread` estouram e contam); o `PostgresSaver` não chama `setup()`; a conexão nasce com `default_transaction_read_only=on`; o turno repetido roda num `MemorySaver` novo (`replay-…`) |
| executa ferramenta | o nó `tools` da repetição só recebe nome e argumentos; quem responde é `resolverFerramenta` (resultado gravado no histórico, o emulador da simulação, ou «SEM_DADO_GRAVADO»). Não há cliente de Kommo/franquia/Chatwoot/Kapso ao alcance |
| fala HTTP com Kommo, franquia, Chatwoot ou Kapso | (cinto de segurança, melhor esforço; a garantia principal é a linha acima) `instalarGuardaDeRede`: no CLI só `api.openai.com`, `api.anthropic.com` e `generativelanguage.googleapis.com` passam; qualquer outro host estoura (fetch, http, https, axios). Teste: o modelo pede TODAS as ferramentas de escrita e nenhuma chamada de rede sai |
| manda mensagem a paciente | não há caminho de envio; o resultado é texto no relatório |
| usa a chave de uma clínica | o modelo usa `OPENAI_API_KEY` do ambiente (ou `VNT_ANTHROPIC_API_KEY` com `--provedor anthropic`), como a simulação |
| roda contra banco que aceita escrita | o CLI confere `default_transaction_read_only=on` (ou réplica) no banco da `DATABASE_URL` (onde está a unidade) antes de abrir a unidade e se recusa se não achar; com o modelo, os checkpoints têm de vir desse mesmo banco (ou de `--dump`) |

Ferramenta de LEITURA (`consultar_*`, `buscar_*`) que o modelo pedir de novo com os mesmos argumentos recebe o resultado que a ferramenta
devolveu **na época** (a ToolMessage do histórico). Pedido diferente do que havia: «SEM_DADO_GRAVADO» (o relatório marca `[sem-dado]`) — nunca
se inventa horário de agenda. Escrita sem registro: texto «simulado» (`[emulado]`).

## Como usar (dentro de `backend/`, Node 22)

Os módulos de conferência importam `lib/env.ts`: sem ambiente real, exporte os valores falsos da simulação:

```bash
export DATABASE_URL=postgresql://falso:falso@127.0.0.1:1/falso KOMMO_SUBDOMAIN=teste KOMMO_ACCESS_TOKEN=falso \
       OPENAI_API_KEY=falso SESSION_JWT_SECRET=segredo-falso-de-teste-com-tamanho-suficiente-123456
```

**1. Ler a thread, sem banco nem chave (`--sem-modelo`).** Pelo SSH de leitura da operação:

```bash
T=unit-doutor-hernia-bebedouro-lead-8645753
SQL=$(pnpm exec tsx src/eval/voltar-no-tempo.ts --thread $T --exportar-sql)
~/bin/vps-ler-banco.sh agente "$SQL" > /tmp/thread.json          # BEGIN READ ONLY; um comando só
pnpm exec tsx src/eval/voltar-no-tempo.ts --thread $T --dump /tmp/thread.json --listar          # as respostas (anonimizadas)
pnpm exec tsx src/eval/voltar-no-tempo.ts --thread $T --dump /tmp/thread.json --resposta 3 --sem-modelo
pnpm exec tsx src/eval/voltar-no-tempo.ts --unidade doutor-hernia-bebedouro --lead 8645753 --dump /tmp/thread.json --em 2026-12-02T19:33:00Z --sem-modelo
```

Sem modelo o relatório traz a resposta antiga, as ferramentas do turno e as conferências de código de hoje (`marcou_sem_marcar`,
`horario_inventado`) — o dump tem fala de paciente: apague-o depois.

**2. Repetir com o modelo.** Precisa de um banco **somente leitura** com a unidade (réplica, ou o banco local descartável da simulação
com `ALTER DATABASE … SET default_transaction_read_only = on`) e de uma chave de simulação:

```bash
export DATABASE_URL=<réplica/leitura> OPENAI_API_KEY=<chave de simulação> KOMMO_SUBDOMAIN=x KOMMO_ACCESS_TOKEN=x SESSION_JWT_SECRET=<32+ caracteres>
pnpm exec tsx src/eval/voltar-no-tempo.ts --thread $T --dump /tmp/thread.json --resposta 3 --modelo gpt-4o-mini
#   --desde resposta   repete só a última volta (logo antes da resposta), reaproveitando as ferramentas já executadas no turno
#   --json             relatório em JSON
```

**3. Sanidade do replay.** O texto que o paciente recebeu está no passo «📤 PATCH "Resposta IA"» do rastro (`payload.sentText`):

```bash
~/bin/vps-ler-banco.sh agente "select payload->>'sentText' from execution_steps where trace_id='<trace>' and payload->>'sentText' is not null order by sequence desc limit 1" > /tmp/enviada.txt
pnpm exec tsx src/eval/voltar-no-tempo.ts --thread $T --dump /tmp/thread.json --resposta 3 --sem-modelo --enviada-arquivo /tmp/enviada.txt
# → «sanidade: a resposta lida do checkpoint BATE com a que foi enviada ao paciente»
```

O grafo grava a `decision` ANTES da saída; a produção ainda passa por `semTravessao` e `downgradeEmoji`. O relatório aplica os dois.

**4. Guardar como caso dourado.**

```bash
pnpm exec tsx src/eval/voltar-no-tempo.ts --thread $T --dump /tmp/thread.json --resposta 3 --sem-modelo \
  --salvar-caso --motivo marcou-sem-marcar --porque "clínica reclamou que a Sofia disse que marcou e não marcou" \
  --nao-contem "Está marcado para amanhã"
```

Grava `src/eval/casos-dourados/<id>.json` (não regrava um que já existe — pode ter sido revisado à mão —; `--sobrescrever` libera) no formato `Caso` do banco (id, titulo, unidade, porque, historico, espera) + `origem`
(thread, checkpoints, data). O `pnpm run eval` e o Promptfoo (`promptfoo/casos.mjs`) leem esse diretório junto com o `BANCO`.
Motivos: `marcou-sem-marcar` (liga `semMarcacaoSemFerramenta`), `horario-inventado` (liga `semHorarioInventado`), `outro`.
Nome, telefone, CPF, e-mail e números longos saem em código (`anonimizar.ts`), **mas é melhor esforço: revise o arquivo antes do commit.**

## O que NÃO prova

- Roda o **código de hoje do prompt, das ferramentas (só o esquema) e do guardrail** — NÃO o nó `agent` inteiro da produção. As travas que
  moram dentro dele (reserva-sem-marcar, vocativo, repetição, teto, sinal de alerta…) e o nó `validar` não rodam aqui; o relatório diz
  isso pelas conferências de código (`checks.ts`) aplicadas às duas respostas.
- `--desde turno` repete com a data de HOJE (prompt e agenda): numa resposta com mais de um dia, «amanhã»/«quarta» podem cair noutro dia (o CLI avisa).
- Leitura de agenda sem dado gravado vira `[sem-dado]` e o relatório avisa: um «vou conferir» ali não prova que o erro foi corrigido.
- O prompt sai SEM o `leadId` (como `eval/runner.ts`): não lê o cartão no Kommo, então fatos do cartão e oferta de campanha não entram.
- O modelo é o da simulação (`gpt-4o-mini` por padrão), não o Claude da clínica; para comparar com Claude use `--provedor anthropic` + `VNT_ANTHROPIC_API_KEY`.
- A agenda da época só é reproduzida para os mesmos argumentos; depois disso a Sofia fica sem dado e o relatório marca `[sem-dado]`.
- Por que arquivo e não a tabela `casos_dourados`: o caso é fala de paciente (anonimizada em código) e precisa passar por revisão de PR;
  o arquivo tem o formato do banco, então migrar para tabela depois é um INSERT. Sem migration, sem `prisma generate`.
