import { SystemMessage, type AIMessage, type BaseMessage } from '@langchain/core/messages';
import type { Unit } from '@prisma/client';

import { getActiveConfig } from '../../agent/config.js';
import { aplicarGuardrail } from '../../agent/guardrail.js';
import { sanearHistorico } from '../../agent/historico-orfao.js';
import { podarHistorico } from '../../agent/history-window.js';
import { composeSystemPromptForUnit } from '../../agent/prompt-composer.js';
import { buildTools } from '../../agent/tools.js';
import { listEnabledLeadFieldRules } from '../../services/lead-field-rules.service.js';
import { createChatModel } from '../../services/openai.service.js';
import { dataDeHojeNoFuso, kommoDeMentira, recorderSilencioso } from '../runner.js';
import { textoDeConteudo } from './historico.js';
import type { DepsDaRepeticao } from './repetir.js';

/**
 * As dependências REAIS da re-execução (só o CLI usa; os testes usam um modelo falso): o prompt sai do compositor de hoje, as ferramentas
 * entram só com o ESQUEMA (o `kommo` é o boneco que estoura — o mesmo de `eval/runner.ts`) e o guardrail é o de hoje.
 *
 * O modelo NUNCA usa a chave da clínica: é a chave do ambiente (`OPENAI_API_KEY`, ou `VNT_ANTHROPIC_API_KEY` com `--provedor anthropic`),
 * como a simulação (`eval/simulacao/real.ts`). Isso também mantém a conta de IA da unidade fora da bateria de testes.
 *
 * Limite assumido: o prompt é montado SEM o `leadId` (como o `eval/runner.ts`). Com ele o compositor leria o cartão do lead no Kommo
 * (rede) e os fatos do cartão/oferta da campanha entrariam no prompt; aqui o replay vale pelo código do prompt, das ferramentas e do guardrail.
 */

const semBloco = (texto: string): string => texto.replace(/<conversa_oficial>[\s\S]*?<\/conversa_oficial>\s*/g, '').trim() || texto;

export async function dependenciasReais(
  unit: Unit,
  cfg: { modelo: string; provedor: 'openai' | 'anthropic' },
): Promise<DepsDaRepeticao> {
  const config = await getActiveConfig(unit.id);
  const regrasDeCampo = await listEnabledLeadFieldRules(unit.id, unit.slug);
  const habilitada = new Map(config.tools.map((t) => [t.name, t.enabled]));
  const todas = buildTools({
    recorder: recorderSilencioso,
    kommo: kommoDeMentira,
    descriptionOverrides: Object.fromEntries(config.tools.filter((t) => t.description).map((t) => [t.name, t.description as string])),
    pausedFieldId: unit.kommoPausedFieldId,
    leadFieldRules: regrasDeCampo,
    unit,
  });
  const tools = todas.filter((t) => habilitada.get(t.name) ?? true);

  const chaveDoAmbiente = cfg.provedor === 'anthropic' ? process.env.VNT_ANTHROPIC_API_KEY : null;
  if (cfg.provedor === 'anthropic' && !chaveDoAmbiente) throw new Error('--provedor anthropic exige VNT_ANTHROPIC_API_KEY no ambiente (a chave da clínica não é usada)');
  const unidadeParaOModelo: Unit = {
    ...unit,
    llmProvider: cfg.provedor,
    openaiApiKey: null,
    anthropicApiKey: chaveDoAmbiente ?? null,
    googleApiKey: null,
  };
  const modelo = createChatModel(unidadeParaOModelo, { model: cfg.modelo, temperature: 0, maxTokens: 1024 });
  const comTools = (modelo as unknown as { bindTools: (t: unknown[]) => { invoke: (m: BaseMessage[]) => Promise<AIMessage> } }).bindTools(tools);

  return {
    modelo: comTools,
    hoje: dataDeHojeNoFuso(unit.spineTimezone || unit.businessHoursTimezone),
    nomesDeCampo: new Set(regrasDeCampo.map((r) => r.toolName)),
    prepararEntrada: async (mensagens) => {
      const semSistema = mensagens.filter((m) => m.getType() !== 'system');
      const ultimaDoPaciente = [...semSistema].reverse().find((m) => m.getType() === 'human');
      const humanos = semSistema.filter((m) => m.getType() === 'human').length;
      const ias = semSistema.filter((m) => m.getType() === 'ai').length;
      const prompt = await composeSystemPromptForUnit({
        unit,
        agentConfigPrompt: config.systemPrompt,
        userMessage: ultimaDoPaciente ? semBloco(textoDeConteudo(ultimaDoPaciente.content)) : undefined,
        isFirstTurn: humanos === 1 && ias === 0,
      });
      // o mesmo saneamento e a mesma janela do nó `agent` da produção (histórico órfão e poda de 40 mensagens)
      return [new SystemMessage(prompt), ...podarHistorico(sanearHistorico(semSistema).messages)];
    },
    guardrail: (texto, falasDoPaciente) => {
      const g = aplicarGuardrail(texto, unit, { mensagensDoPaciente: falasDoPaciente });
      return { texto: g.text, gatilhos: g.triggered };
    },
  };
}
