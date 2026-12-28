import { AIMessage as AIMessageClasse, SystemMessage, type AIMessage, type BaseMessage } from '@langchain/core/messages';
import type { Unit } from '@prisma/client';

import { aplicarGuardrail } from '../../agent/guardrail.js';
import { composeSystemPromptForUnit } from '../../agent/prompt-composer.js';
import { buildTools } from '../../agent/tools.js';
import { INSTRUCAO_RESPONDER, criarFerramentaResponder, extrairResponder } from '../../agent/responder-tool.js';
import { listEnabledLeadFieldRules } from '../../services/lead-field-rules.service.js';
import { createChatModel } from '../../services/openai.service.js';
import { semFalaNaoEnviada } from '../../agent/fala-nao-enviada.js';
import { kommoDeMentira, recorderSilencioso, textoDaResposta } from '../runner.js';
import { tokensDaResposta, type Medidor } from './custo.js';
import { criarClassificador, type Classificar } from '../classificador-marcacao.js';
import type { Dependencias } from './simulador.js';
import { blocoDaEtapaNaSimulacao } from './etapa-na-simulacao.js';
import { roteiroDeConversaDaUnidade } from '../../agent/roteiro-de-conversa.js';
import { perfilDeEmojiDaUnidade, semEmojiDaUnidade } from '../../agent/emoji-da-unidade.js';
import { jeitoDaConversa } from '../../agent/conversa-direta.js';

/**
 * Liga o laço do simulador aos modelos de verdade. Mesmas garantias de `eval/runner.ts`: o prompt sai do compositor da
 * produção, o guardrail é o da produção, os esquemas das ferramentas são os reais — e NENHUMA ferramenta executa (o
 * `kommo` é o boneco que estoura e o resultado vem do emulador). Também não passa por `invokeChatModel`: o custo da
 * simulação não pode entrar na conta de nenhuma clínica; quem soma é o `Medidor`, e ele para a rodada no teto.
 */

type Invocavel = { invoke: (m: BaseMessage[]) => Promise<AIMessage> };

const tamanho = (m: BaseMessage[]) =>
  m.reduce((n, x) => n + (typeof x.content === 'string' ? x.content.length : JSON.stringify(x.content).length), 0);

export async function dependenciasReais(
  unit: Unit,
  cfg: { modeloDaSofia: string; modeloDoPaciente: string; medidor: Medidor; playbook?: string },
): Promise<Dependencias> {
  const regrasDeCampo = await listEnabledLeadFieldRules(unit.id, unit.slug);
  const tools = buildTools({
    recorder: recorderSilencioso,
    kommo: kommoDeMentira,
    descriptionOverrides: {},
    pausedFieldId: unit.kommoPausedFieldId,
    leadFieldRules: regrasDeCampo,
    unit,
  });

  // SIM_RESPOSTA_ESTRUTURADA=1: a mesma ferramenta `responder` e a mesma extração do grafo de produção (agent/responder-tool.ts) — para comparar a taxa de
  // marcação COM e SEM ela na mesma persona/modelo. Sem a variável nada muda.
  const estruturada = process.env.SIM_RESPOSTA_ESTRUTURADA === '1';
  const comEtapa = process.env.SIM_ETAPA === '1';
  if (estruturada) tools.push(criarFerramentaResponder());

  // A simulação gasta A CHAVE DA SIMULAÇÃO (OPENAI_API_KEY do ambiente), nunca a de uma clínica: com `SIM_UNIDADE=<slug real>` a unidade
  // pode ter chave e provedor próprios (anthropic/google), e `createChatModel` os usaria. Esta cópia só serve para construir os modelos;
  // o prompt, as ferramentas e o guardrail seguem lendo a unidade de verdade.
  const unidadeParaOsModelos: Unit = { ...unit, llmProvider: 'openai', openaiApiKey: null, anthropicApiKey: null, googleApiKey: null };
  const modeloSofia = createChatModel(unidadeParaOsModelos, { model: cfg.modeloDaSofia, temperature: 0, maxTokens: 1024 });
  const sofiaComTools =
    tools.length > 0
      ? (modeloSofia as unknown as { bindTools: (t: unknown[]) => Invocavel }).bindTools(tools)
      : (modeloSofia as unknown as Invocavel);
  const modeloPaciente = createChatModel(unidadeParaOsModelos, { model: cfg.modeloDoPaciente, temperature: 0.7, maxTokens: 200 }) as unknown as Invocavel;

  return {
    remontarNaVolta: comEtapa,
    montarSistema: async (ultimaDoPaciente, primeiroTurno, contexto) =>
      new SystemMessage(
        (await composeSystemPromptForUnit({
          unit,
          agentConfigPrompt: cfg.playbook ?? unit.systemPrompt,
          userMessage: ultimaDoPaciente,
          isFirstTurn: primeiroTurno,
        })) +
          (estruturada ? `\n\n${INSTRUCAO_RESPONDER}` : '') +
          // SIM_ETAPA=1: o bloco da etapa da conversa (PR 4, chave `etapa-no-estado`) no FIM do prompt, como na produção
          (comEtapa && contexto ? `\n\n${blocoDaEtapaNaSimulacao(contexto.turnos, contexto.dias, contexto.chamadasDoTurno, roteiroDeConversaDaUnidade(unit) !== '', perfilDeEmojiDaUnidade(unit), unit.slug, jeitoDaConversa(unit))}` : ''),
      ),
    sofia: async (mensagens) => {
      const r = await sofiaComTools.invoke(semFalaNaoEnviada(mensagens));
      const t = tokensDaResposta(r, tamanho(mensagens), textoDaResposta(r.content).length + JSON.stringify(r.tool_calls ?? []).length);
      cfg.medidor.somar(cfg.modeloDaSofia, t.entrada, t.saida);
      if (estruturada) {
        // como no grafo: `responder` sozinha vira a resposta de texto (só `mensagem`); o resto segue como veio
        const ex = extrairResponder(r);
        // adoção medida: sem isso um braço "estruturado" em que o modelo nunca chama `responder` pareceria igual à main
        if (!r.tool_calls?.some((c) => c.name !== 'responder')) console.error(`[sim-responder] ${ex.tipo}`);
        if (ex.tipo === 'ok') return new AIMessageClasse({ content: ex.resposta.mensagem }) as AIMessage;
      }
      return r;
    },
    paciente: async (mensagens) => {
      const r = await modeloPaciente.invoke(mensagens);
      const texto = textoDaResposta(r.content);
      const t = tokensDaResposta(r, tamanho(mensagens), texto.length);
      cfg.medidor.somar(cfg.modeloDoPaciente, t.entrada, t.saida);
      return texto;
    },
    guardrail: (texto, falasDoPaciente) => {
      const g = aplicarGuardrail(texto, unit, { mensagensDoPaciente: falasDoPaciente });
      return { texto: semEmojiDaUnidade(g.text, unit).texto, gatilhos: g.triggered };
    },
    estourouOCusto: () => cfg.medidor.estourou,
    hoje: () => new Date().toISOString().slice(0, 10),
  };
}

/**
 * O classificador "esta fala afirma que a consulta já está marcada?" (classificador-marcacao.ts) sobre o modelo da simulação, na chave da
 * simulação e fora da conta de qualquer clínica. Temperatura 0; o custo entra no mesmo `Medidor` da rodada.
 */
export function classificadorReal(unit: Unit, cfg: { modelo: string; medidor: Medidor }): Classificar {
  const unidadeParaOsModelos: Unit = { ...unit, llmProvider: 'openai', openaiApiKey: null, anthropicApiKey: null, googleApiKey: null };
  const modelo = createChatModel(unidadeParaOsModelos, { model: cfg.modelo, temperature: 0, maxTokens: 30 }) as unknown as Invocavel;
  return criarClassificador(
    (m) => modelo.invoke(m),
    (uso, chars) => {
      const t = tokensDaResposta({ usage_metadata: uso.entrada || uso.saida ? { input_tokens: uso.entrada, output_tokens: uso.saida } : undefined }, chars.entrada, chars.saida);
      cfg.medidor.somar(cfg.modelo, t.entrada, t.saida);
    },
  );
}
