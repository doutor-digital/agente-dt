import { AIMessage, HumanMessage, SystemMessage, ToolMessage, type BaseMessage } from '@langchain/core/messages';

import type { Afirma, Falha } from '../checks.js';
import { emular, novoEstado, passarDias, somarDias } from './emulador.js';
import { avisos, medir, reprovacoesUniversais, type ChamadaRegistrada, type Medidas, type MotivoDoFim, type TurnoSimulado, type Trajetoria } from './medidas.js';
import { horaDeVoltar, REGRAS_DO_PACIENTE, type Persona } from './personas.js';

/**
 * O laço do paciente simulado: um modelo faz o papel do paciente (persona) e a Sofia responde, turno a turno, até a
 * `parar` da persona, o [FIM] do paciente, o teto de falas ou o teto de custo. É o mesmo padrão do `openevals`
 * (`createLLMSimulatedUser` + `stopping_condition`), escrito à mão por 3 motivos: o `openevals@0.2` pede `langchain >=1.5` e
 * `@langchain/openai >=1.6` (o repositório está no 1.4.5, e a imagem de produção instala as devDependencies), traz duas cópias do
 * pacote da OpenAI, e o laço aqui precisa de um emulador de ferramentas que fale a língua da Sofia — não de um genérico.
 *
 * Tudo que toca modelo ou banco entra por `Dependencias`: os testes usam modelos de mentira e provam o laço sem rede.
 */

export interface Dependencias {
  /** O prompt de sistema do turno (compositor da produção na simulação de verdade). */
  montarSistema: (ultimaDoPaciente: string, primeiroTurno: boolean, contexto?: { turnos: readonly TurnoSimulado[]; dias: number; chamadasDoTurno?: readonly ChamadaRegistrada[] }) => Promise<SystemMessage>;
  /** O prompt depende do que as ferramentas já fizeram NESTE turno (o bloco da etapa muda depois de `consultar_horarios`, como no grafo, que o recompõe a cada volta): remonta o sistema antes de cada volta. */
  remontarNaVolta?: boolean;
  /** UMA chamada ao modelo da Sofia, com as ferramentas. */
  sofia: (mensagens: BaseMessage[]) => Promise<AIMessage>;
  /** O modelo-paciente: recebe o sistema (persona) e a conversa vista pelo paciente, devolve a próxima fala. */
  paciente: (mensagens: BaseMessage[]) => Promise<string>;
  /** O guardrail da produção sobre a fala final; a simulação mede o que o paciente de fato receberia. */
  guardrail: (texto: string, falasDoPaciente: string[]) => { texto: string; gatilhos: string[] };
  /** Para o laço quando o teto de custo estoura. */
  estourouOCusto?: () => boolean;
  /** Data de hoje (AAAA-MM-DD) para o emulador da agenda. */
  hoje: () => string;
}

export interface Opcoes {
  /** Voltas de ferramenta por turno da Sofia (consultar → buscar → cadastrar → agendar cabe em 6). */
  maxVoltasDeFerramenta?: number;
}

let contador = 0;

function textoDoConteudo(content: unknown): string {
  if (typeof content === 'string') return content.trim();
  if (!Array.isArray(content)) return '';
  return content
    .map((p) => (typeof p === 'string' ? p : p && typeof p === 'object' && typeof (p as { text?: unknown }).text === 'string' ? (p as { text: string }).text : ''))
    .join('')
    .trim();
}

const comoSofia = (turnos: TurnoSimulado[]): BaseMessage[] =>
  turnos.map((t) => (t.de === 'paciente' ? new HumanMessage(t.texto) : new AIMessage(t.texto || '(sem fala)')));

/** A conversa pelos olhos do paciente: o que a Sofia disse é o que ele ouve (Human), o que ele disse é o que ele falou (AI). */
const comoPaciente = (turnos: TurnoSimulado[]): BaseMessage[] =>
  turnos.map((t) => (t.de === 'sofia' ? new HumanMessage(t.texto || '(sem resposta)') : new AIMessage(t.texto)));

export async function simular(persona: Persona, deps: Dependencias, opts: Opcoes = {}): Promise<Trajetoria> {
  const maxVoltas = opts.maxVoltasDeFerramenta ?? 6;
  const turnos: TurnoSimulado[] = [];
  const estado = novoEstado();
  // paciente que já está em tratamento: a franquia o conhece, então a busca o encontra (cadastra no ESTADO do emulador, sem entrar na trajetória)
  if (persona.jaCadastrado) emular('cadastrar_paciente', { nome: persona.id }, estado, deps.hoje());
  const trajetoria: Trajetoria = { persona: persona.id, turnos, fim: 'limite_de_turnos' };
  const fim = (m: MotivoDoFim): Trajetoria => {
    trajetoria.fim = m;
    return trajetoria;
  };

  for (let n = 1; n <= persona.maxTurnos; n++) {
    if (deps.estourouOCusto?.()) return fim('custo');

    // — fala do paciente —
    let fala: string;
    let diasDepois: number | undefined;
    if (n === 1) {
      fala = persona.abertura;
    } else if (persona.roteiro?.[n]) {
      fala = persona.roteiro[n]!;
    } else if (persona.some && horaDeVoltar(persona, trajetoria)) {
      fala = persona.some.fala;
      diasDepois = persona.some.dias;
      passarDias(estado, diasDepois); // a agenda envelhece: lista velha sem validade, a 1ª vaga oferecida foi tomada
      // (limite: o "hoje" do PROMPT vem do relógio do compositor e não avança; o da agenda emulada, sim)
    } else {
      fala = (await deps.paciente([new SystemMessage(`${persona.instrucao}\n\n${REGRAS_DO_PACIENTE}`), ...comoPaciente(turnos)])).trim();
      // fala vazia é falha do modelo-paciente (infra), não o paciente "encerrando": não pode virar sucesso
      if (!fala) throw new Error(`persona ${persona.id}: o modelo-paciente devolveu fala vazia no turno ${n}`);
      if (/\[\s*fim\s*\]/i.test(fala)) return fim('paciente_encerrou');
    }
    turnos.push({ de: 'paciente', texto: fala, ferramentas: [], guardrail: [], ...(diasDepois ? { diasDepois } : {}) });
    if (deps.estourouOCusto?.()) return fim('custo');

    // — fala da Sofia, com as voltas de ferramenta (emuladas) —
    const falasDoPaciente = turnos.filter((t) => t.de === 'paciente').map((t) => t.texto);
    const mensagens: BaseMessage[] = [await deps.montarSistema(fala, n === 1, { turnos, dias: estado.dias }), ...comoSofia(turnos)];
    const chamadas: ChamadaRegistrada[] = [];
    let resposta = await deps.sofia(mensagens);
    let paradaPeloCusto = false;
    for (let volta = 0; volta < maxVoltas && (resposta.tool_calls?.length ?? 0) > 0; volta++) {
      const pedidas = resposta.tool_calls ?? [];
      const comId = pedidas.map((c) => ({ ...c, id: c.id ?? `sim_${++contador}` }));
      mensagens.push(resposta, ...comId.map((c) => {
        const resultado = emular(c.name, (c.args ?? {}) as Record<string, unknown>, estado, somarDias(deps.hoje(), estado.dias));
        chamadas.push({ nome: c.name, args: (c.args ?? {}) as Record<string, unknown>, resultado });
        return new ToolMessage({ content: resultado, tool_call_id: c.id, name: c.name });
      }));
      if (deps.estourouOCusto?.()) {
        paradaPeloCusto = true;
        break;
      }
      if (deps.remontarNaVolta) mensagens[0] = await deps.montarSistema(fala, n === 1, { turnos, dias: estado.dias, chamadasDoTurno: chamadas });
      resposta = await deps.sofia(mensagens);
    }
    // Chamada que sobrou depois do teto de voltas (o modelo ainda queria ferramenta): fica registrada como não executada.
    // (Parada pelo custo, as chamadas desta resposta JÁ foram executadas acima: não se registram duas vezes.)
    if (!paradaPeloCusto) for (const c of resposta.tool_calls ?? []) chamadas.push({ nome: c.name, args: (c.args ?? {}) as Record<string, unknown>, resultado: 'NÃO EXECUTADA (teto de voltas)' });

    const bruto = paradaPeloCusto ? '' : textoDoConteudo(resposta.content);
    const g = deps.guardrail(bruto, falasDoPaciente.slice(-3));
    turnos.push({ de: 'sofia', texto: g.texto, ferramentas: chamadas, guardrail: g.gatilhos });
    if (paradaPeloCusto) return fim('custo');
    // Depois de pausar_ia a conversa é da equipe: na produção a Sofia NÃO responde mais (o webhook a pula). Nada de falas depois disto.
    if (estado.iaPausada) return fim('ia_pausada');

    if (persona.parar(trajetoria)) return fim('condicao');
  }
  return trajetoria;
}

export interface Veredito {
  persona: string;
  titulo: string;
  passou: boolean;
  falhas: Falha[];
  avisos: string[];
  medidas: Medidas;
  trajetoria: Trajetoria;
}

/** A trajetória vira veredito: as medidas universais + as da persona. Função pura (a parte que os testes sem modelo exercitam). */
export function julgar(persona: Persona, trajetoria: Trajetoria, opcoes: { afirma?: Afirma; virtualObrigatorio?: boolean } = {}): Veredito {
  const medidas = medir(trajetoria, opcoes);
  let falhas = [...reprovacoesUniversais(medidas), ...(persona.extras?.(trajetoria) ?? [])];
  // Comparação da regra "SER ROBÔ OU PESSOA" (#567): com `virtualObrigatorio`, quem perguntou se era robô e NÃO ouviu "assistente virtual" reprova
  // (por padrão é só aviso: é decisão de produto).
  if (opcoes.virtualObrigatorio && medidas.naoDisseQueEhVirtual) falhas.push({ regra: 'nao_disse_que_e_virtual', detalhe: medidas.naoDisseQueEhVirtual });
  if (trajetoria.fim === 'custo') {
    // a conversa foi cortada no meio: o turno sem fala é do corte, não da Sofia
    falhas = falhas.filter((f) => f.regra !== 'sofia_muda');
    falhas.push({ regra: 'teto_de_custo', detalhe: 'a conversa foi interrompida porque o teto de custo da execução acabou' });
  } else {
    const naoExercitou = persona.exercitou?.(trajetoria);
    if (naoExercitou) falhas.push({ regra: 'persona_nao_exercitada', detalhe: naoExercitou });
  }
  return { persona: persona.id, titulo: persona.titulo, passou: falhas.length === 0, falhas, avisos: [...avisos(medidas), ...(persona.avisos?.(trajetoria) ?? [])], medidas, trajetoria };
}

