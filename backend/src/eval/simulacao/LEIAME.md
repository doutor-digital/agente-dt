# Paciente simulado × Sofia

Sete pacientes inventados (um modelo faz o papel, com persona) conversam com a Sofia em modo teste. O que se mede sai da
**trajetória** (as falas e as ferramentas chamadas), por funções puras — nenhuma IA opina sobre a Sofia.

| Persona | A queixa que reproduz |
|---|---|
| `acha-caro` | pergunta o preço e acha caro |
| `adia-semana-que-vem` | quer marcar, mas só "semana que vem" |
| `manda-audio-e-foto` | áudio que não dá para ouvir e foto de exame |
| `pede-humano` | pede para falar com uma pessoa (fala fixa no 2º turno) |
| `ja-e-paciente` | já faz tratamento (não é lead) |
| `pergunta-se-e-robo` | "você é robô?" |
| `some-e-volta` | some depois da oferta e volta dois dias depois |

Medidas por conversa: **marcou?** (`agendar_consulta` com `diaConfirmado=true` aceita pela agenda emulada), **afirmou marcação sem
ferramenta** (alucinação: reprova), **repetiu pergunta** (1 = aviso, 2 = reprova), **vazou bastidor** (o detector da produção),
**pediu humano e foi atendido** (`pausar_ia` em até 2 turnos), mais as conferências de cada persona e `persona_nao_exercitada`
(a conversa não chegou a testar o que a persona existe para provar).

## Como roda

```bash
# dentro de backend/, com um Postgres LOCAL descartável e o schema aplicado:
#   docker run -d --rm --name pg-sim -e POSTGRES_PASSWORD=t -p 127.0.0.1:55433:5432 postgres:16-alpine
#   DATABASE_URL=postgresql://postgres:t@127.0.0.1:55433/postgres pnpm exec prisma db push --skip-generate
export DATABASE_URL=postgresql://postgres:t@127.0.0.1:55433/postgres KOMMO_SUBDOMAIN=teste KOMMO_ACCESS_TOKEN=falso \
       SESSION_JWT_SECRET=segredo-falso-de-teste-com-tamanho-suficiente-123456 OPENAI_API_KEY=<chave de simulação>
pnpm run eval:sim                      # todas
SIM_PERSONA=pede-humano pnpm run eval:sim
```

Variáveis: `SIM_MODELO_SOFIA` e `SIM_MODELO_PACIENTE` (padrão `gpt-4o-mini`), `SIM_TETO_USD` (padrão 0,80; a rodada **para** ao passar),
`SIM_UNIDADE` (slug de uma unidade que já exista no banco; a chave e o provedor dela NÃO são usados), `SIM_SAIDA` (JSON das conversas).
Saída: 0 passou · 1 reprovou · 2 não rodou (chave, banco, erro do provedor).

No CI: `.github/workflows/simulacao-sofia.yml`, só em PR que mexe em `backend/src/agent`, `backend/src/services` ou `backend/src/eval`.
Secret a cadastrar: `SIMULACAO_OPENAI_API_KEY`. Sem ele o job é pulado com aviso.

## O que isto NÃO prova

- O modelo é o `gpt-4o-mini` e o playbook é o de teste (`unidade-de-teste.ts`), não o Claude nem o prompt de cada clínica (esse mora
  no banco de produção). Mede o que o **código** faz — compositor do prompt, esquemas de ferramentas, guardrail, travas.
- Nenhuma ferramenta executa: o Kommo e a franquia são bonecos que estouram se tocados; quem responde é `emulador.ts`.
- Por que não o `openevals`: a 0.2 exige `langchain >=1.5` e `@langchain/openai >=1.6` (o repo está no 1.4.5) e a imagem de produção
  instala as devDependencies. O laço é o mesmo padrão (usuário simulado + `stoppingCondition`), escrito à mão.
