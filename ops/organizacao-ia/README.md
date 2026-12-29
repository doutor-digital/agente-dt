# Organização do cartão pela IA — Salto e Tatuí

A IA lê a conversa de cada lead na Kommo e organiza o cartão: ★ Qualificação, ⌂ Cidade, ✎ Queixa, ⚕ Região da dor e **uma** mudança de etapa.
Os avisos à Meta saem pelo fluxo que já existe (a Kommo muda campo/etapa → webhook → n8n «DD · CTWA → Meta CAPI · Conversões» → Meta). **Esta automação não fala com a Meta.**
Nasce **desligada** (chave por unidade) e **só roda depois que o João carregar os parâmetros da Dra. Luana**. Então 1 dia **em seco**; só com o ok do João liga.

Código: `backend/src/lib/organizacao-ia-{regras,config,leitura,worker}.ts`. Diário: tabela `organizacao_ia_registros` (migration aditiva). n8n: `n8n/organizacao-ia/`.

## Como decide

A IA (Haiku 5.5) só **extrai fatos** com a frase do paciente: cidade onde mora, dor tratada, quer avaliar, diz que marcou, situação («vou pensar», «sem dinheiro»…). Cada fato sem frase literal na conversa vira «não sei». **Quem decide é o código** (`organizacao-ia-regras.ts`; valores de `parametros.json`):

| Regra | Resultado |
|---|---|
| Quente = cidade da lista da unidade (configurável) **e** dor que a clínica trata **e** intenção de marcar (perguntou dia/horário, aceitou horário, pediu endereço, mandou dados, disse que quer marcar). Preço sozinho não conta. Conversa por parente: vale, olhando o paciente | ★ Quente |
| Falta um dos três (cidade não dita fica Morno até aparecer) | Morno |
| Só o anúncio/cumprimento, ou não é caso (outra cidade que não vai, sem interesse, engano, outra patologia, sem dinheiro, só plano) | Frio |
| «Vou pensar», «vou me organizar», «vou ver com a família», ou deu data | EM ESPERA + «Retomar em» (a data dita; sem data, `dias_retomar_padrao`: hoje `null` = não preenche) + ⊘ Motivo da espera |
| Sem dinheiro agora e «vou me organizar» | EM ESPERA «Financeiro agora não» |
| Sem dinheiro e encerrou / só aceita plano de saúde (24 h calado) | Frio + PERDIDO «Sem condições financeira» / «Plano de Saúde» |
| Só o anúncio, clínica falou, 24 h depois da 1ª mensagem | PERDIDO «Não interagiu» |
| Conversou e parou há 3 dias (e o paciente não falou por último) | Frio + PERDIDO «Não deu continuidade ao atendimento» |
| A conversa diz que marcou e a franquia não tem consulta por vir | CONFERIR NA FRANQUIA |
| Avaliou e não fechou: «decidindo agora» / deu data | EM NEGOCIAÇÃO / EM ESPERA + «Retomar em» |

**Nunca:** apagar cartão, mandar mensagem, religar robô/salesbot, tocar em AGENDADO, NÃO COMPARECEU, GANHO e TRATAMENTO (vêm do CRM). Todo PERDIDO sai pelo **mesmo fecho do `parados`** (etiqueta `NO_FOLLOW_UP` antes do status, motivo no cartão, loss reason, trava da perda automática, nota): Quente nunca é perdido por robô e a régua de PERDIDO não manda mensagem.
Se a clínica **nunca respondeu** o paciente, não é «não interagiu» (é fila de atendimento): não move.

## Quando roda

- **Durante o dia** (07:00–21:00 local), de 10 em 10 min: leads com mensagem nas últimas 8 h e conversa **parada há 30 min**.
- **Varredura final** (uma por dia): `pipeline_intents.organizacao_ia.hora_varredura_final`, senão **fim da agenda da clínica + 30 min** (hoje a agenda de Salto e Tatuí é seg–sex 08:00–18:00 → 18:30). Pega o que escapou e o que depende de tempo (24 h, 3 dias) nos cartões abertos de entrada, qualificação e COMPARECEU. Teto 3× o do dia.
- Conversa **sem mensagem nova não volta à IA**: os fatos ficam no diário e só a conta (que depende do relógio) é refeita; plano igual ao anterior não gera linha nova.

## Parâmetros por unidade: onde o João só troca valores

**Nenhum valor de regra está fixo no código de produção.** Todos moram no arquivo **`ops/organizacao-ia/parametros.json`** (um bloco por unidade, cada chave explicada no próprio arquivo) e vão para `units.pipeline_intents.organizacao_ia` (JSON no banco: muda por SQL, sem deploy).
O arquivo do repositório traz as **RESPOSTAS da Dra. Luana** (PDF de 28/12) com `"parametros_confirmados": true`. Carregar no banco continua sendo um passo à parte. **Enquanto for `false` (ou faltar qualquer chave, ou houver valor inválido) a automação não roda — nem em seco: não lê conversa, não chama a IA, não registra nada** (provado por teste; o log avisa de 6 em 6 h «aguardando os parâmetros da Dra. Luana»). As sugestões do código só valem em teste automatizado.

Para mudar um valor:
1. Edite em `parametros.json`.
2. `bash ops/organizacao-ia/carregar-parametros.sh` — confere tudo (recusa chave faltando/inválida ou não confirmado) e imprime a tabela de valores e o **SQL**. `--mostrar` só imprime a tabela.
3. O João roda o SQL (escrita em produção; vale em até 30 s). Para ver o que está carregado: `parametros-carregados.sql` (só leitura).

| Chave | O que muda | Salto (29/12) | Tatuí (29/12) |
|---|---|---|---|
| `cidades` | região atendida (para o Quente) | Salto, Indaiatuba, Pirapora do Bom Jesus, Monte Mor, Elias Fausto, Porto Feliz, Cabreúva | Tatuí, Araçoiaba da Serra, Capela do Alto |
| `dores_extras` | o que a clínica diz que conta (vai ao pedido da IA como «também trata») | 10 itens, todos de coluna | os mesmos |
| `horas_nao_interagiu` | PERDIDO «Não interagiu» depois da 1ª mensagem | 24 | 24 |
| `dias_nao_deu_continuidade` | PERDIDO de quem conversou e parou | 3 | 3 |
| `horas_encerrado` | silêncio antes de fechar por dinheiro/plano | 24 | 24 |
| `dias_retomar_padrao` / `max_dias_retomar` | «Retomar em» sem data do paciente (`null` = não preenche) / teto da data dele | `null` / 180 | `null` / 180 |
| `hora_varredura_final` | varredura do fim do dia (`null` = fim da agenda + 30 min) | `null` | `null` |
| `nota_no_cartao` | nota curta dizendo o que mudou | true | true |
| `rebaixa_quente` | pode baixar um Quente que a conversa não sustenta | false | false |
| `exige_resposta_da_clinica` | «Não interagiu» só se a clínica respondeu | true | true |
| `sem_dinheiro_voltando` | «vou me organizar»: `espera` ou `nada` | espera | espera |
| `sem_dinheiro_encerrou` | desistiu por dinheiro: `perdido` ou `nada` | perdido | perdido |
| `so_plano_de_saude` | só aceita plano: `perdido` ou `nada` | perdido | perdido |
| `motivo_*` (4) | nomes EXATOS dos motivos de perda | Não interagiu · Não deu continuidade ao atendimento · Sem condições financeira · Plano de Saúde | idem |
| `espera_vai_decidir`, `espera_financeiro` | opções do ⊘ Motivo da espera | Vai decidir · Financeiro agora não | idem |

Não são «regra» e ficam em variável de ambiente (ajuste sem mexer em regra): tamanho da rodada (10 min), conversa parada (30 min, decisão do João), janela do dia (07–21 h), tetos por rodada/dia, modelo.

## Rodar o dia em seco → 20 exemplos → ligar

0. **Primeiro os parâmetros dela** (seção acima). Sem eles nada roda, mesmo com a chave em seco.
1. **Deploy** (a migration `organizacao_ia_registros` roda sozinha: só cria tabela nova, vazia). Nada liga: sem linha em `unit_automacoes` e sem `ORGANIZACAO_IA_SLUGS`, a chave é «desligado».
2. **Seco** (escrita em produção, do João), **só depois do passo 0**: `ops/organizacao-ia/estado-da-chave.sql` (já vem com `'seco'`). Vale em até 30 s. Em seco: lê as conversas, **roda a IA** (centavos) e grava no diário e na tela «Só no papel» o que faria. **Zero escrita no Kommo** (provado por teste: nenhuma chamada de campo, etapa, nota ou fecho). O PERDIDO que a trava da perda automática seguraria já sai do plano em seco (o dia em seco não promete mais do que o ligado faria).
3. **No fim do dia seguinte**: `bash ops/organizacao-ia/exemplos.sh 30 20` (só leitura; nome mascarado, antes → depois, frase do paciente) e `medir.sql`.
4. **Ligar** só com o ok do João: trocar `'seco'` por `'ligado'` no mesmo SQL. Desligar na hora: `'desligado'`.
5. **Antes de ligar, conferir** (não são código): (a) os robôs de retomada do Kommo de Salto e Tatuí seguem **desligados** (a IA põe «Retomar em»; robô ligado com gatilho de data mandaria mensagem); (b) o patch do n8n (`n8n/organizacao-ia/`), no mesmo dia.

## Medir depois de ligar (código mesclado não é código provado)

`medir.sql`: leituras e custo por unidade; **regravação** (mais de 2 gravações do mesmo campo no mesmo cartão em 24 h: esperado 0 linhas, salvo a ★ que subiu para Quente, que não conta no teto — dois escritores na ★ Qualificação, `preenche-campos` e a Sofia, é o risco); falhas ao gravar; distribuição Quente/Morno/Frio; mudanças de etapa por alvo. E no n8n: `capi_envios` com `LeadSubmitted` só para Quente depois do patch; `capi_envios` novos nos cartões movidos = só o esperado; 0 mensagem de saída nos cartões movidos (`provar.sh` da arrumação de 18/12 serve).

## Dois escritores no mesmo campo (a armadilha)

★ Qualificação já tem `preenche-campos` (só campo vazio, espera 6 h) e a Sofia. Aqui: **só preenche vazio; só SOBE para Quente com os três critérios provados; Morno parado fica Morno: só o Frio parado vai a PERDIDO (28/12); nunca rebaixa Quente (chave `rebaixa_quente`, desligada); respeita quem mudou DEPOIS de mim (compara com o que gravei); no máximo 2 gravações por campo e cartão em 24 h (subir para Quente não conta); Frio de quem não respondeu só depois de `horas_nao_interagiu`.** Os outros três campos só preenchem vazio.

## Custo (medido e estimado)

- Medido (Kommo, 15–22/12): **leads com conversa por dia** — Salto 14 a 46 (média 28), Tatuí 7 a 28 (média 15); eventos de chat em 7 dias: Salto 2.194, Tatuí 781.
- Conversa: média 1.300 caracteres no banco do agente (Salto), p90 2.400; na Kommo inclui a equipe e os robôs, então conto ~2.500 tokens de entrada (instrução ~1.100 + conversa ~1.400) e ~250 de saída por leitura.
- Modelo `claude-haiku-5-5` (o mesmo da captura silenciosa): US$ 0,10 / 0,50 por milhão → **≈ US$ 0,00038 por leitura**.
- Leituras por dia: cada lead com mensagem nova, no máximo 3 por cartão. Esperado ~80/dia nas duas unidades → **≈ US$ 0,03/dia (≈ US$ 1/mês)**. Teto de segurança por código: 400 chamadas/dia/unidade → **≤ US$ 0,31/dia (≈ US$ 9/mês)**.
- Fora do modelo: transcrição de áudio (até 3 por conversa, mesma Whisper da perda-ia) — não medida; e chamadas à Kommo: 3 a 6 por conversa lida, teto 25 conversas por rodada de 10 min por unidade.

## Para desfazer

- **Parar:** chave `'desligado'` (30 s). Nada do que ela já gravou volta sozinho: está no diário (`plano` = antes → depois; `aplicado` = o que entrou). Cartão movido por engano volta à mão ou por script a partir do diário.
- **Tabela:** nunca apagada pela automação. `DROP TABLE organizacao_ia_registros;` só se a automação nunca rodou.

## Decisões de 28/12 e ajustes da revisão

- Só o **Frio** parado vai a PERDIDO. Quente e Morno (de qualquer escritor, inclusive o que a própria automação gravou) não são perdidos nem esfriados; Quente só desce com `rebaixa_quente`.
- «marcou» vale por 72 h e cai se a conversa falar em desmarcar/remarcar depois. Unidade sem o CRM da franquia: não move para CONFERIR.
- Relatório no grupo da secretária: chave `organizacao-ia-relatorio` (nasce desligada), grupo em `grupo_relatorio` (Salto preenchido; Tatuí vazio), envio por `ORGANIZACAO_IA_RELATORIO_EVOLUTION_URL` (+ `_HEADER`/`_VALUE`, com queda para `EVOLUTION_ALERT_*`).
- Campo ⌂ Cidade de Tatuí: `node ops/organizacao-ia/campo-cidade-tatui.mjs` (mede) e `... criar` (cria). O código acha o campo pelo nome. Depois de criado, os outros robôs que gravam ⌂ Cidade por nome também passam a gravá-lo em Tatuí.
- Sem data combinada e `dias_retomar_padrao: null` (29/12): EM ESPERA só com o motivo. Dois efeitos de outros robôs: o `parados` leva a PERDIDO, sem régua, o cartão de EM ESPERA quieto há 30 dias que **não** esteja Quente/Morno; a tela «Conferir» lista «Em EM ESPERA sem data para retomar»; e, com a `volta-espera` ligada (Salto e Tatuí estão), o paciente que escreve algo volta a EM QUALIFICAÇÃO. A automação só o leva de novo se ele disser algo novo (quem o tirou de lá à mão é respeitado).
- Quem nunca escreveu nada (só a clínica falou: disparo, resgate, retomada) não é tocado. O prazo do «Não interagiu» conta da última fala do paciente.

## Ponto de atenção: ◷ Data da Consulta

Em Salto o campo é `date_time`; em Tatuí é `date` (conferido em 28/12). Com `date`, vale a meia-noite: no próprio dia da consulta a trava compartilhada (`comConsultaFutura`) já não a conta como futura. Nada foi mudado; conferir antes de ligar em Tatuí.
