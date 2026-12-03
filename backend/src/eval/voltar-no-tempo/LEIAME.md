# Voltar no tempo (parte 1: LER)

> **O repositório `doutor-digital/agente-dt` é PÚBLICO.** Fala de paciente (dump, relatório, caso dourado) **nunca** entra nele. O dump fica em `~/.vnt-tmp` (0700) e é
> apagado depois; o caso dourado fica em `~/.vnt-casos` (0700, arquivos 0600) ou em `VNT_CASOS_DIR`, e o CLI **recusa** uma pasta dentro do repositório.
> **Nunca commitar fala real.** Para uma conversa entrar no `BANCO` (`eval/banco.ts`, versionado), a fala é **reescrita à mão** a partir do padrão da queixa.

Transforma uma conversa que deu reclamação num caso de teste. Esta parte só **lê**: pega o histórico de checkpoints da thread da Sofia,
acha o checkpoint **logo antes** da resposta escolhida, mostra o que a produção entregou, as ferramentas do turno e as conferências de código de hoje sobre
essa resposta (`marcou_sem_marcar`, `horario_inventado`), confere que a leitura bate com o que o paciente recebeu e, se quiser, guarda o caso no banco dourado.

**NÃO chama modelo.** Repetir o turno com o código de hoje (resposta antiga × nova) é o PR seguinte (`feat/voltar-no-tempo-repetir` guarda o rascunho;
o desenho está no corpo do PR). Por isso o relatório diz «nenhuma falha» só sobre a resposta de ONTEM — não prova que o código de hoje acertaria.

## Garantias (cada uma tem teste em `../voltar-no-tempo.test.ts`)

| O CLI NUNCA… | Como é garantido |
|---|---|
| grava no checkpoint real | a fonte é `SaverSomenteLeitura` (`put`/`putWrites`/`deleteThread` estouram e contam; o CLI imprime «escritas tentadas: N (esperado: 0)» e sai com 1 se N>0); o `PostgresSaver` nunca chama `setup()`; a conexão nasce com `default_transaction_read_only=on` e o CLI confere (ou aceita réplica) antes de ler |
| executa ferramenta | não há grafo, nó `tools` nem modelo: só se lê o que está no histórico |
| fala com Kommo, franquia, Chatwoot, Kapso ou a rede | o caminho é leitura de arquivo (`--dump`) ou de um Postgres somente leitura. Teste dinâmico: o CLI inteiro roda num processo com `fetch`, `http`, `https`, `net`, `tls` e `dns` armadilhados, e a armadilha não dispara |
| manda mensagem a paciente | não há caminho de envio; o resultado é texto no relatório |

**O que esta garantia NÃO diz** (corrige a frase antiga «não importam Kommo, franquia…»): carregar o relatório carrega módulos pesados.
`relatorio.ts` importa `eval/checks.ts` (as conferências), que importa `agent/guardrail` → … → `kommo.service`, `spine.service`, `chatwoot-lead`,
`alerta-whatsapp`, Prisma e axios (262 módulos, medido pelo sênior); `historico.ts` → `agent/state.ts` carrega Prisma e `lib/env`. E o CLI importa
`kommo.service` de propósito, só com `--enviada-arquivo`, para aplicar o `downgradeEmoji` da produção na sanidade. Esses módulos são **carregados e nunca chamados**.
O que garante isso é o teste dinâmico (rede armadilhada em todo o caminho, inclusive com `--enviada-arquivo`); o teste estático anda pelo fechamento transitivo
de imports com UMA aresta cortada (`eval/checks.ts`) e confere que nenhum módulo de cliente externo nem `axios` aparece do lado de cá — e, sem o corte, que
o teste enxerga o Kommo e o axios (senão ele não estaria olhando fundo).

**A armadilha de rede NÃO pega o Prisma.** O motor do Prisma é um binário em Rust: ele abre o próprio socket e não passa por `fetch`, `http`, `net`, `tls` nem `dns` do Node.
Por isso o teste dinâmico não prova que o Prisma não conectaria; o que impede isso é que o Prisma é **carregado e nunca chamado** (nenhum caminho do CLI faz uma consulta), e que a
`DATABASE_URL` do teste aponta para `127.0.0.1:1` (porta que ninguém ouve). A leitura de verdade passa pelo `PostgresSaver` (driver `pg`, em Node), com a conexão somente leitura.

## Como usar (dentro de `backend/`, Node 22)

Os módulos de conferência importam `lib/env.ts`: sem ambiente real, exporte os valores falsos da simulação:

```bash
export DATABASE_URL=postgresql://falso:falso@127.0.0.1:1/falso KOMMO_SUBDOMAIN=teste KOMMO_ACCESS_TOKEN=falso \
       OPENAI_API_KEY=falso SESSION_JWT_SECRET=segredo-falso-de-teste-com-tamanho-suficiente-123456
```

> **NUNCA cole o relatório (nem o `--listar`, nem o JSON) em PR, issue, chat ou log.** Ele imprime o id do lead e da thread, os checkpoints e os argumentos e resultados das ferramentas
> do turno (que trazem o nome do cadastro do paciente). A anonimização do relatório é a mesma, de melhor esforço, e o relatório não passa pelo detector que barra o caso dourado.
> Os ids e datas dos exemplos abaixo são inventados; não coloque id real de lead em exemplo, teste, commit ou descrição de PR.

**1. Ler a thread.** O dump tem **fala de paciente**: **não vai para `/tmp`** (legível por qualquer usuário da máquina). Use uma pasta só sua (0700) no home
e apague os arquivos depois, um por um:

```bash
D=$HOME/.vnt-tmp; install -d -m 700 "$D"; umask 077
T=unit-doutor-hernia-exemplo-lead-1234567
SQL=$(pnpm exec tsx src/eval/voltar-no-tempo.ts --thread $T --exportar-sql)
~/bin/vps-ler-banco.sh agente "$SQL" > "$D/thread.json"          # BEGIN READ ONLY; um comando só
pnpm exec tsx src/eval/voltar-no-tempo.ts --thread $T --dump "$D/thread.json" --listar            # as respostas (anonimizadas)
pnpm exec tsx src/eval/voltar-no-tempo.ts --thread $T --dump "$D/thread.json" --resposta 3         # a 3ª a partir do fim
pnpm exec tsx src/eval/voltar-no-tempo.ts --unidade doutor-hernia-exemplo --lead 1234567 --dump "$D/thread.json" --em 2026-01-15T10:00:00Z
#   --json   relatório em JSON (o contador de escritas vai para o stderr)
# ao terminar: rm "$D/thread.json" "$D/enviada.txt"; rmdir "$D"
```

Sem `--dump` o CLI lê o Postgres de `VNT_DATABASE_URL` (ou `DATABASE_URL`) e **se recusa** se a conexão aceitar escrita.

**2. Sanidade da leitura.** O texto que o paciente recebeu está no passo «📤 PATCH "Resposta IA"» do rastro (`payload.sentText`):

```bash
~/bin/vps-ler-banco.sh agente "select payload->>'sentText' from execution_steps where trace_id='<trace>' and payload->>'sentText' is not null order by sequence desc limit 1" > "$D/enviada.txt"
pnpm exec tsx src/eval/voltar-no-tempo.ts --thread $T --dump "$D/thread.json" --resposta 3 --enviada-arquivo "$D/enviada.txt"
# → «sanidade: a resposta lida do checkpoint BATE com a que foi enviada ao paciente»
```

O grafo grava a `decision` ANTES da saída; a produção ainda passa por `semTravessao` (webhook/salesbot) e `downgradeEmoji` (PATCH no Kommo). O relatório aplica os dois.

**3. Guardar como caso dourado** (fora do repositório).

```bash
pnpm exec tsx src/eval/voltar-no-tempo.ts --thread $T --dump "$D/thread.json" --resposta 3 \
  --salvar-caso --motivo marcou-sem-marcar --porque "clínica reclamou que a Sofia disse que marcou e não marcou" \
  --nao-contem "Está marcado para amanhã"
```

Os argumentos de `--salvar-caso` (motivo, `--porque`, slug que vira nome de arquivo, regra para o motivo `outro`, pasta fora do repositório) são conferidos **antes** de ler a thread;
o caso que já existe, o dado pessoal que sobrou e a pasta proibida falham **antes** de o relatório ser impresso. Grava `~/.vnt-casos/<id>.json` (ou `$VNT_CASOS_DIR`; pasta 0700, arquivo 0600;
não regrava um que já existe — pode ter sido revisado à mão —; `--sobrescrever` libera) no formato `Caso` do banco (id, titulo, unidade, porque, historico, espera) + `origem`
(unidade e **hash** da thread — o id do lead do Kommo não vai no arquivo —, checkpoints, data). Com `--json` o aviso «caso salvo» vai para o stderr e o stdout continua sendo JSON puro.
O `pnpm run eval` (`--casos-locais`), o Promptfoo (`VNT_CASOS=1`, via `promptfoo/casos.mjs` e `promptfoo-sofia.ts`) leem essa pasta junto com o `BANCO` **só quando você pede**:
sem a opção, rodar o eval não carrega fala de paciente por acidente. **Quem roda assim manda essas falas (anonimizadas) ao provedor do modelo.** Os testes do repositório nunca leem o `~/.vnt-casos` de quem os roda.
O CLI recusa gravar dentro de **qualquer** repositório git (este, o checkout principal visto de um worktree, outro): sobe do caminho real até achar um `.git`.
Motivos: `marcou-sem-marcar` (liga `semMarcacaoSemFerramenta`), `horario-inventado` (liga `semHorarioInventado`), `outro`.

Depois de anonimizar, o CLI roda um **detector independente** (`achadosDeDadoPessoal`: 7+ dígitos, e-mail, data com ano, rua+número, nome da conversa) sobre tudo que vai para o arquivo:
se achar algo, **não grava** (e diz o tipo, nunca o trecho). Mesmo assim, anonimização é melhor esforço: **revise o arquivo e nunca faça commit dele**.

**O relatório e o caso podem discordar.** `marcou_sem_marcar` aqui usa a regra da produção (`agendar_consulta` ou `remarcar_consulta` com «Consulta marcada…»/«Remarcada…», ou uma marcação de turno anterior
que nenhum cancelamento desfez) **menos** a consulta que já estivesse escrita no cartão do Kommo ou no vínculo (o checkpoint não guarda isso: lead com consulta ali e sem ferramenta na thread sai como
alarme falso). Já a regra gravada no caso (`semMarcacaoSemFerramenta`, de `checks.ts`) só enxerga um `agendar_consulta` **no turno repetido**. Por isso, se o relatório NÃO flagrou a regra do motivo,
o CLI avisa no stderr: o caso pode reprovar sempre ao repetir o turno.

**Caso `horario-inventado`:** o caso guarda só as falas (paciente e Sofia). Horário que só aparecia no *resultado* de uma ferramenta de turno anterior («Horários CONFIRMADOS…: 09:00, 10:30»)
**não vai junto**, e ao repetir o turno a conferência pode acusá-lo de inventado. O CLI avisa no stderr quais horários ficaram de fora; o runner do eval (`runner.ts`) usa só as falas do caso
mais o que a agenda simulada devolver. Corrigir isso de verdade pede um campo novo no formato do banco (não é desta fatia).

## O que NÃO prova

- **Não repete o turno.** «nenhuma falha» nas conferências descreve a resposta que a produção JÁ entregou. Se o código de hoje a evitaria, só o PR seguinte responde.
- As conferências são as regex de `checks.ts` (marcou sem marcar, horário que nenhuma fala nem consulta da agenda trouxe). Não cobrem tom, preço, convênio nem as travas que moram no nó `agent`.
- O caso dourado só vale como teste quando alguém roda a simulação com ele (`pnpm run eval`/Promptfoo); salvar o arquivo não prova nada.
- **Anonimização é melhor esforço, e isto AINDA vaza** (cada item abaixo que a conversa tiver passa por cima do código):
  - **cobertos e testados:** telefone (com/sem DDD, zero, 9, parênteses, espaço, traço, +55), CPF (ponto, traço, espaço ou nada), e-mail, CEP com hífen, endereço no padrão «Rua/Av. X, 123»,
    data com ano (nascimento), documento com rótulo («RG 12.345.678-9», «CNH…», «cartão SUS…», 15 dígitos do SUS), números de 7+ dígitos, e os nomes que a conversa revela por:
    ferramenta de cadastro, «meu nome é/:/-», «me chamo», «aqui é (a) X», «sou (a) X», «X aqui», a resposta curta ao «qual o seu nome?», e na fala da Sofia «Oi, X!», «Olá X,», «X, tenho…».
  - **NÃO cobertos:** nome que nunca aparece nesses padrões (apelido, nome de familiar, nome citado no meio da frase, «pode me chamar de Mari»); nome de 1 ou 2 letras («Lu», «Jo»: trocar palavra tão curta estragaria o texto);
    «sou joana» e «aqui é joana» SEM artigo e em minúscula; bairro, complemento, apartamento, nome de rua sem número («Rua Santos Dumont, perto da igreja»); idade, profissão, empresa; telefone por extenso; número com letra no meio; documento sem rótulo e com menos de 7 dígitos; data só com dia e mês
    (fica de propósito: é a data da consulta); nome de pessoa que é também palavra comum (a lista de aberturas de frase pode engolir um nome raro).
  - **sobre-anonimização de propósito:** «Aqui é Rio Verde» (sem artigo) vira nome (as palavras do slug só são cidade no padrão «Perfeito, X»); aberturas de frase fora da lista («Nesse caso,») podem virar `[NOME]`.
    Uma abertura de frase da Sofia fora da lista e sem uso em minúscula na thread («Poxa,», «Compreendo,») vira `[NOME]` e o replay testa um texto um pouco diferente.
    Prefere-se esconder uma palavra a deixar passar uma pessoa.
- Por que o caso dourado é arquivo e não a tabela `casos_dourados`: o formato é o do banco, então migrar para tabela depois é um INSERT, sem migration e sem `prisma generate`.
  O arquivo mora **fora do repositório** (público); numa tabela ele ficaria no banco da produção — decisão para quando houver uma pasta/tabela com acesso controlado e revisão humana.
