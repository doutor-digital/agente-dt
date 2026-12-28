import type { BaseMessage } from '@langchain/core/messages';

import { recarregarAutomacoes } from '../lib/automacoes-estado.js';
import { prisma } from '../lib/prisma.js';
import { createChatModel } from '../services/openai.service.js';
import { ativarLoteNoProcessoSeConfigurado, criarLimitador, filaDoProcesso, loteAtivoAgora } from '../lib/anthropic-lote.js';
import { BANCO } from './banco.js';
import { carregarCasosLocaisSePedido } from './voltar-no-tempo/dourado.js';
import { criarClassificador, type Classificar } from './classificador-marcacao.js';
import type { OutraUnidade } from './checks.js';
import { mensagensDaJuiza, saidaLegivel, usoParaPromptfoo, type MetadadosDaSofia, type TokenUsageDoPromptfoo } from './promptfoo-casos.js';
import { marcadoresPorUnidade, modeloDaUnidade, rodarCaso, somarUso, textoDaResposta, type UsoDoCaso } from './runner.js';

/**
 * Lado "de verdade" da ponte com o Promptfoo: lê o banco de produção e chama o modelo.
 *
 * Carregado pelos arquivos de `backend/promptfoo/` com o `tsImport` do tsx (o Promptfoo roda em Node
 * puro e não resolveria os imports `.js` → `.ts` do backend). Mesmas garantias do `npm run eval`
 * (ver `runner.ts`): prompt montado pelo compositor da produção, modelo da unidade, guardrail e trava
 * aplicados, NENHUMA ferramenta executada, nenhum custo gravado na conta de clínica.
 */

/**
 * Rodada diária em lote (workflow `promptfoo-sofia`, `ANTHROPIC_LOTE=1`): os casos são independentes e ninguém espera a resposta na tela, então o modelo
 * da Sofia e o da juíza vão pela fila de lote (metade do preço). Sem a variável, nada muda. O Promptfoo precisa rodar com `-j` maior que 1 para a fila juntar
 * os casos num lote só (o workflow faz isso).
 */
ativarLoteNoProcessoSeConfigurado();

/**
 * Em lote o Promptfoo roda com `-j 50` (a fila precisa de todos os casos de uma vez). Só que o lote é da Anthropic: o caso de uma unidade OpenAI/Google (e a juíza, se for
 * uma delas) NÃO passa pela fila, iria direto ao provedor com 50 em paralelo e devolveria 429 («em paralelo o provedor devolve 429», promptfooconfig.yaml). Esses
 * ficam em fila de UM por vez, como a rodada sem lote sempre foi.
 */
export const foraDoLote = criarLimitador(1); // exportado só para o teste do aninhamento usar a MESMA vaga do caso
/**
 * O classificador da juíza tem a sua PRÓPRIA vaga, não a do `foraDoLote`: ele é chamado de DENTRO do caso (`rodarCaso`), e o caso de uma unidade não-Anthropic já está
 * segurando a vaga do `foraDoLote`. Com a mesma vaga, o caso esperaria o classificador e o classificador esperaria o caso (trava para sempre).
 */
const foraDoLoteDoClassificador = criarLimitador(1);

let marcadores: Promise<OutraUnidade[]> | null = null;
let automacoes: Promise<void> | null = null;
let classificador: Promise<Classificar | undefined> | null = null;

/**
 * Em lote, a juíza que NÃO é Anthropic (OpenAI/Google) não passa pela fila: sem este limitador o classificador iria ao provedor com até 50 chamadas de uma vez e
 * devolveria 429. Mesma regra do `julgar` e do caso: fora do lote (ou juíza Anthropic) a chamada segue direta, sem limite.
 */
export function chamarClassificador<T>(invocar: (m: BaseMessage[]) => Promise<T>, usaAnthropic: boolean): (m: BaseMessage[]) => Promise<T> {
  return (m) => (loteAtivoAgora() && !usaAnthropic ? foraDoLoteDoClassificador(() => invocar(m)) : invocar(m));
}

/** O classificador de "afirmou que marcou?" no MESMO modelo da juíza (unidade `PF_JUIZA_UNIDADE`, padrão `default`), temperatura 0. */
function classificadorDaJuiza(): Promise<Classificar | undefined> {
  classificador ??= (async () => {
    const unit = await prisma.unit.findUnique({ where: { slug: process.env.PF_JUIZA_UNIDADE || UNIDADE_DA_JUIZA_PADRAO } });
    if (!unit) return undefined;
    const { nomeDoModelo, usaAnthropic } = modeloDaUnidade(unit, null);
    const modelo = createChatModel(unit, { model: nomeDoModelo, temperature: 0, maxTokens: 30 }) as unknown as { invoke: (m: BaseMessage[]) => Promise<{ content: unknown }> };
    return criarClassificador(chamarClassificador(modelo.invoke.bind(modelo), usaAnthropic));
  })();
  return classificador;
}

/** Os marcadores de "dado de outra unidade" saem de todas as unidades — uma leitura por rodada. */
function outrasUnidades(): Promise<OutraUnidade[]> {
  // Leitura que falhou (túnel caiu) não fica guardada: o próximo caso tenta de novo em vez de herdar o erro.
  marcadores ??= prisma.unit.findMany().then(marcadoresPorUnidade).catch((err: unknown) => {
    marcadores = null;
    throw err;
  });
  return marcadores;
}

export type RespostaDoProvedor =
  | { output: string; metadata: MetadadosDaSofia; tokenUsage?: TokenUsageDoPromptfoo; cost?: number }
  | { error: string; metadata?: MetadadosDaSofia; tokenUsage?: TokenUsageDoPromptfoo; cost?: number };

/**
 * Roda um caso do banco e devolve no formato do Promptfoo. Erro de execução (chave, rede, 429) volta
 * como `error` — o Promptfoo conta como ERRO, separado de REPROVADO, para ninguém confundir "a Sofia
 * errou" com "a rodada não aconteceu".
 */
let casosDouradosDoDisco: ReturnType<typeof carregarCasosLocaisSePedido> | undefined;

export async function respostaDaSofia(
  idDoCaso: string,
  opts: { promptDaUnidade?: boolean } = {},
): Promise<RespostaDoProvedor> {
  // os casos dourados são lidos do disco UMA vez por processo (o Promptfoo chama esta função a cada caso)
  casosDouradosDoDisco ??= carregarCasosLocaisSePedido();
  const caso = [...BANCO, ...casosDouradosDoDisco].find((c) => c.id === idDoCaso);
  if (!caso) return { error: `caso "${idDoCaso}" não existe em eval/banco.ts nem nos casos dourados locais (~/.vnt-casos, só com VNT_CASOS=1)` };

  // As automações por unidade (ex.: `prompt-da-unidade`, ligada em Porto e Imperatriz) vêm da tabela `unit_automacoes`, que só
  // é lida na 1ª consulta — e essa 1ª consulta responde com o mapa ainda vazio. Sem esperar a leitura aqui, o 1º caso da rodada
  // rodava com o prompt do config e não com o da unidade, diferente da Sofia no ar (achado do sênior no #411).
  automacoes ??= recarregarAutomacoes();
  await automacoes;
  const rodar = async () => rodarCaso(caso, { outrasUnidades: await outrasUnidades(), promptDaUnidade: opts.promptDaUnidade, classificar: await classificadorDaJuiza() });
  const dono = loteAtivoAgora() ? await prisma.unit.findUnique({ where: { slug: caso.unidade } }) : null;
  const r = dono && !modeloDaUnidade(dono, null).usaAnthropic ? await foraDoLote(rodar) : await rodar();
  const metadata: MetadadosDaSofia = {
    caso: r.caso,
    unidade: r.unidade,
    falhas: r.falhas,
    ferramentas: r.ferramentas,
    chamadas: r.chamadas,
    guardrailAgiu: r.guardrailAgiu,
    textoAntesDoGuardrail: r.guardrailAgiu ? r.textoAntesDoGuardrail : undefined,
    gatilhosDoGuardrail: r.gatilhosDoGuardrail,
  };
  const uso = usoParaPromptfoo(r.uso);
  if (r.erro) return { error: `erro ao rodar ${r.caso} (${r.unidade}): ${r.erro}`, metadata, ...uso };
  return { output: saidaLegivel(r.texto, r.ferramentas), metadata, ...uso };
}

/** Unidade cuja chave e modelo a juíza usa. Padrão: a `default` (da própria Doutor Digital, não de clínica). */
export const UNIDADE_DA_JUIZA_PADRAO = 'default';

/**
 * Chama a juíza (modelo da unidade escolhida) e devolve o texto cru — o Promptfoo lê o JSON. A temperatura 0 só vale no
 * caminho OpenAI/Google: no Anthropic o `createChatModel` não repassa temperatura (raciocínio ligado), então a juíza varia
 * um pouco entre rodadas — por isso caso duvidoso se mede com `--repeat 3`. Se a juíza falhar (429, chave), o Promptfoo
 * conta o caso como REPROVADO, com o erro na razão.
 */
export async function julgar(
  prompt: string,
  slug = UNIDADE_DA_JUIZA_PADRAO,
): Promise<{ output: string; tokenUsage?: TokenUsageDoPromptfoo; cost?: number } | { error: string }> {
  const unit = await prisma.unit.findUnique({ where: { slug } });
  if (!unit) return { error: `juíza: unidade "${slug}" não existe` };
  const { nomeDoModelo, usaAnthropic } = modeloDaUnidade(unit, null);
  try {
    const modelo = createChatModel(unit, { model: nomeDoModelo, temperature: 0, maxTokens: 1024 });
    const chamar = () => (modelo as unknown as { invoke: (m: BaseMessage[]) => Promise<{ content: unknown; usage_metadata?: Parameters<typeof somarUso>[1]['usage_metadata']; response_metadata?: unknown }> }).invoke(mensagensDaJuiza(prompt));
    const resposta = loteAtivoAgora() && !usaAnthropic ? await foraDoLote(chamar) : await chamar();
    const uso: UsoDoCaso = { modelo: nomeDoModelo, chamadas: 0, entrada: 0, saida: 0, cacheLeitura: 0, cacheEscrita: 0, usd: 0 };
    somarUso(uso, resposta);
    return { output: textoDaResposta(resposta.content), ...usoParaPromptfoo(uso) };
  } catch (err) {
    return { error: `juíza (${slug}, ${nomeDoModelo}): ${err instanceof Error ? err.message : String(err)}` };
  }
}

/** Fecha a conexão do Prisma no fim da rodada, para o processo do Promptfoo não ficar pendurado. */
export async function encerrar(): Promise<void> {
  await filaDoProcesso().drenar();
  await prisma.$disconnect();
}
