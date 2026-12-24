/**
 * A trava do VALOR DA CONSULTA na Sofia do CRM (Chatwoot) — automação `preco-depois-da-dor`, a MESMA chave do Kommo (agent/preco-depois-da-dor.ts, regra da Suzanne,
 * 18/12/2026). Parauapebas atende pelo CRM desde 11/12 (122 turnos × 3 no Kommo): sem esta peça a chave ligada lá não faria nada.
 *
 * A decisão é a mesma função pura do Kommo (`avaliarValorDaConsulta`); aqui só se traduz o veredito para o que o laço do CRM sabe fazer, no molde da trava da promessa
 * (chatwoot-sofia-conduta.ts): a resposta reprovada sai do histórico e no lugar entra a chamada de uma ferramenta SÓ DO SISTEMA, cujo resultado é a instrução com a resposta
 * dentro; o modelo escreve de novo (podendo consultar a agenda para os 2 horários). UMA vez por turno; se a refeita também vier sem o valor, SAI A RESPOSTA QUE JÁ ESTAVA
 * PRONTA — com a frase do valor das fontes posta antes pelo código (`anteporOValor`; sem a frase, a original como veio). Medido em 18/12: com o texto novo e a instrução, 2 de 6 tentativas ainda seguraram.
 *
 * «JÁ CONTOU A DOR» no CRM: o atributo `queixa` do cartão (gravado por `registrar_dados_do_paciente`, com lastro nas falas dele) tem prioridade; sem ele, uma fala anterior
 * do paciente com assunto clínico (ver o topo de preco-depois-da-dor.ts).
 *
 * ESTADOS: desligado (o padrão) → null, o laço nem recebe o gancho; «só no papel» → a resposta sai como veio, um passo «SECO» no rastro e uma linha em `automacao_simulacoes`
 * («mandaria»); ligado → o que está acima. Nada aqui fala com o paciente nem grava no Chatwoot.
 */
import { AIMessage } from '@langchain/core/messages';
import { DynamicStructuredTool } from '@langchain/core/tools';
import { z } from 'zod';
import type { Unit } from '@prisma/client';
import { agoraLocalISO } from '../agent/consulta-que-passou.js';
import { consultasDaAgenda } from '../agent/horario-oferecido.js';
import { jeitoDaConversa } from '../agent/conversa-direta.js';
import { anteporOValor, avaliarValorDaConsulta, ID_PRECO_DEPOIS_DA_DOR, unidadeTemRegraDePrecoPropria, PORQUE_DO_VALOR, instrucaoRefazerComOValor, precoDepoisDaDorEstado, refeitaSemHorarioInventado, respostaTemOValor, tituloDoPasso, type MotivoDoValor } from '../agent/preco-depois-da-dor.js';
import { fraseDoValorDaConsulta, valoresDaConsulta } from '../agent/prompt-composer.js';
import { linhasSemResposta } from '../agent/rajada.js';
import { falaDePacienteEmTratamento } from '../agent/fala-de-paciente.js';
import { ferramentasDoTurno, type Fala as FalaDoAgente } from '../agent/repeticao.js';
import { sinalNaFala } from '../agent/sinal-de-alerta.js';
import { type Estado } from './automacoes-estado.js';
import { fusoDaUnidade } from './fuso.js';
import { leadDaConversaChatwoot } from './chatwoot-lead.js';
import type { TravaDaResposta } from './chatwoot-trava-horario.js';

/** A trava do valor: o gancho do laço + a garantia que a rodada chama DEPOIS do guardrail (que pode reescrever e levar o valor). */
export type TravaDoValor = TravaDaResposta & { garantirOValor: (texto: string) => string };
import { logger } from './logger.js';
import { registrarSimulacao } from './so-no-papel.js';

export const FERRAMENTA_DO_VALOR = 'conferir_valor_da_consulta';

/** As falas do CRM (`role`/`content`) no formato das contas de repetição (`papel`/`texto`). */
export function falasParaOAgente(falas: ReadonlyArray<{ role: 'user' | 'assistant'; content: string }>): FalaDoAgente[] {
  return falas.map((f) => ({ papel: f.role === 'user' ? ('paciente' as const) : ('ia' as const), texto: f.content }));
}

/** O que muda o estado do turno e deixa a regra do valor de fora: passou a conversa, marcou, cancelou… */
const FERRAMENTAS_QUE_ENCERRAM = ['pausar_ia', 'agendar_consulta', 'remarcar_consulta', 'cancelar_consulta', 'confirmar_presenca', 'marcar_nao_paciente', 'fechar_lead'];

/**
 * A ferramenta que só o SISTEMA chama (a trava põe a chamada no lugar da resposta sem o valor): devolve a instrução, com a resposta dentro. Fica FORA de `montarFerramentas` e de
 * `FERRAMENTAS_DO_CHATWOOT` de propósito: não é do canal do paciente e o prompt não a cita.
 */
export const ferramentaDoValor = (unit: Unit): DynamicStructuredTool =>
  new DynamicStructuredTool({
    name: FERRAMENTA_DO_VALOR,
    description: 'USO DO SISTEMA: o sistema chama esta ferramenta quando a sua resposta não trouxe o valor da consulta que o paciente pediu. Nunca a chame por conta própria.',
    schema: z.object({ resposta: z.string().optional(), motivo: z.string().optional() }),
    func: async ({ resposta, motivo }: { resposta?: string; motivo?: string }) =>
      // `motivo` vem do modelo/sistema como texto livre: fora dos três conhecidos vale o padrão (nunca «(undefined)» na instrução)
      instrucaoRefazerComOValor({ motivo: motivo !== undefined && motivo in PORQUE_DO_VALOR ? (motivo as MotivoDoValor) : 'contou-a-dor', frase: fraseDoValorDaConsulta(unit), resposta: resposta ?? '', taxaObrigatoria: !!unit.spineBookingRequiresPayment }),
  });

export interface PedidoDaTravaDoValor {
  unit: Unit;
  conversa: number;
  /** as falas como o CRM as tem (a reconhecedora lê o que o PACIENTE escreveu) */
  falas: ReadonlyArray<{ role: 'user' | 'assistant'; content: string }>;
  /** os atributos da conversa lidos no começo do turno (`queixa`) */
  attrs: Record<string, unknown>;
  /** o estado da chave; o teste fixa, a produção lê a tela */
  estado?: Estado;
  /** a continuação pedida pelo sistema (régua, cutucada) não é fala do paciente: sem trava */
  continuacao?: boolean;
  /** o cartão já tem consulta de pé, ou a conversa é do funil Tratamento (quem já é paciente não é o caso desta regra): sem trava */
  foraDoCartao?: boolean;
  /** o relógio (só o teste fixa): o dia e a hora da unidade conferem o horário que a refeita oferece */
  agora?: () => Date;
  /** um passo ao rastro do turno (`rastro.passo` + `recorder.step`); só registra */
  registrarPasso?: (p: { kind: 'THINKING' | 'ERROR'; title: string; payload: Record<string, unknown>; latencyMs: number }) => void;
  /** o «só no papel» (o teste troca) */
  simular?: typeof registrarSimulacao;
}

/**
 * A trava da resposta pronta do CRM. Nula quando a chave está desligada (o padrão) ou a rodada é uma continuação do sistema.
 * O laço só sabe «seguir» ou «consultar»: a refeita é uma volta de ferramenta, e precisa de voltas sobrando (a ferramenta, a agenda e a resposta: 3).
 */
export function criarTravaDoValor(d: PedidoDaTravaDoValor): TravaDoValor | null {
  const estado = d.estado ?? precoDepoisDaDorEstado(d.unit.slug);
  if (estado === 'desligado' || d.continuacao || d.foraDoCartao) return null;
  const falas = falasParaOAgente(d.falas);
  const valores = valoresDaConsulta(d.unit);
  const frase = fraseDoValorDaConsulta(d.unit);
  let refeito = false;
  /** a trava agiu neste turno (ligado): o valor é obrigatório até a mensagem sair */
  let agiu = false;
  /** a resposta que ia sair antes de a trava agir: volta no lugar da refeita quando esta também vem sem o valor */
  let original = '';
  let motivoDaRefeita: MotivoDoValor = 'contou-a-dor';
  let gravado = false;
  /** a refeita usou uma ferramenta que GRAVA (marcou, passou à equipe…): a resposta dela reflete isso e fica como veio (a garantia do fim também a deixa) */
  let mudouOTurno = false;
  const passo = (title: string, payload: Record<string, unknown>) => {
    try {
      d.registrarPasso?.({ kind: 'THINKING', title, payload, latencyMs: 0 });
    } catch (err) {
      logger.warn({ err: String(err), conversa: d.conversa }, `${ID_PRECO_DEPOIS_DA_DOR}: não consegui deixar o passo no rastro`);
    }
  };
  const gancho: TravaDaResposta = ({ texto, historico, voltasRestantes }) => {
    const seguir = { acao: 'seguir' as const, texto };
    try {
      if (refeito) {
        // Se a refeita marcou a consulta, passou à equipe etc., a resposta dela descreve esse efeito: sai como veio (igual ao «mudou-o-turno» do Kommo), sem valor posto nem volta à original.
        if (ferramentasDoTurno(historico).some((f) => FERRAMENTAS_QUE_ENCERRAM.includes(f))) {
          mudouOTurno = true;
          if (!gravado) {
            gravado = true;
            passo(tituloDoPasso({ motivo: motivoDaRefeita, resultado: 'mudou-o-turno' }), { motivo: motivoDaRefeita, unidade: d.unit.slug });
          }
          return seguir;
        }
        // a volta da refeita: com o valor, sai ela; sem o valor, volta a ORIGINAL (a que já ia sair: o paciente não perde nada e a conta fica certa)
        // A refeita só vale com o valor E sem horário inventado: a trava do horário (chatwoot-trava-horario) pode estar desligada, então a conta é feita aqui também.
        const agoraLocal = agoraLocalISO(fusoDaUnidade(d.unit), (d.agora ?? (() => new Date()))());
        const agendaServe = refeitaSemHorarioInventado(texto, agoraLocal, consultasDaAgenda(historico).some((c) => c.noTurno));
        const serve = respostaTemOValor(texto, valores) && agendaServe;
        // O CAMINHO SEGURO: a refeita não serviu → a frase do valor das fontes vai antes da resposta que já ia sair (sem a frase, sai a original)
        const comFrase = serve || !original ? original : anteporOValor(original, frase);
        const pelaFrase = !serve && !!original && comFrase !== original;
        if (!gravado) {
          gravado = true;
          passo(tituloDoPasso({ motivo: motivoDaRefeita, resultado: serve ? 'refeita' : pelaFrase ? 'valor-pelo-codigo' : 'refeita-sem-valor' }), { motivo: motivoDaRefeita, comValor: serve || pelaFrase, unidade: d.unit.slug });
        }
        return serve || !original ? seguir : { acao: 'seguir' as const, texto: comFrase };
      }
      const feitas = ferramentasDoTurno(historico);
      if (feitas.some((f) => FERRAMENTAS_QUE_ENCERRAM.includes(f))) return seguir;
      // só a rajada de AGORA (como no Kommo, que olha as mensagens do turno): uma fala antiga de sinal de alerta não desliga a regra para sempre
      if (sinalNaFala(linhasSemResposta(falas)) || falaDePacienteEmTratamento(falas)) return seguir;
      const v = avaliarValorDaConsulta({ falas, fatos: { queixa: d.attrs.queixa }, resposta: texto, valores, valorAoContarADor: unidadeTemRegraDePrecoPropria(d.unit.slug), segurarFalaVagaDeSinal: !jeitoDaConversa(d.unit).semPerguntaDeAlerta });
      if (!v.dispara || !v.motivo) return seguir;
      const dados = { motivo: v.motivo, dorVia: v.dorVia ?? null, unidade: d.unit.slug };
      if (estado === 'seco') {
        (d.simular ?? registrarSimulacao)(d.unit, ID_PRECO_DEPOIS_DA_DOR, { leadId: leadDaConversaChatwoot(d.conversa), acao: 'mandaria', alvo: 'mensagem', valor: v.motivo, motivo: 'a resposta saiu sem o valor da consulta e a regra manda o valor agora' });
        passo(tituloDoPasso({ motivo: v.motivo, resultado: 'seco' }), dados);
        return seguir;
      }
      // uma volta para a ferramenta, uma para a agenda (se ele a consultar) e uma para escrever: sem isso o laço acabaria sem resposta final
      if (voltasRestantes < 3) {
        // sem voltas para refazer: o CAMINHO SEGURO não precisa de modelo — a frase do valor das fontes vai antes da resposta
        const comFrase = anteporOValor(texto, frase);
        const pelaFrase = comFrase !== texto;
        agiu = true;
        passo(tituloDoPasso({ motivo: v.motivo, resultado: pelaFrase ? 'valor-pelo-codigo' : 'sem-voltas' }), { ...dados, voltasRestantes });
        return pelaFrase ? { acao: 'seguir' as const, texto: comFrase } : seguir;
      }
      refeito = true;
      agiu = true;
      original = texto;
      motivoDaRefeita = v.motivo;
      passo(tituloDoPasso({ motivo: v.motivo, resultado: 'refeita-com-ferramenta' }), dados);
      return { acao: 'consultar' as const, chamada: new AIMessage({ content: '', tool_calls: [{ id: `conferir_valor_${Date.now()}`, name: FERRAMENTA_DO_VALOR, args: { resposta: texto, motivo: v.motivo }, type: 'tool_call' }] }) };
    } catch (err) {
      logger.warn({ err: String(err), conversa: d.conversa }, `${ID_PRECO_DEPOIS_DA_DOR}: a trava do valor falhou — a resposta sai como veio`);
      return seguir;
    }
  };
  return Object.assign(gancho, {
    /** Depois do guardrail: se ele reescreveu (tom, preço corrigido…) e o valor que a trava garantiu sumiu, a frase das fontes volta. Só quando a trava agiu e há a frase. */
    garantirOValor: (texto: string): string => {
      if (!agiu || mudouOTurno || !frase || respostaTemOValor(texto, valores)) return texto;
      const comFrase = anteporOValor(texto, frase);
      if (comFrase !== texto) passo(tituloDoPasso({ motivo: motivoDaRefeita, resultado: 'valor-pelo-codigo' }), { motivo: motivoDaRefeita, via: 'depois-do-guardrail', unidade: d.unit.slug });
      return comFrase;
    },
  });
}
