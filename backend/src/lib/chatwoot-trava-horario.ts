/**
 * A TRAVA DO HORÁRIO na Sofia do CRM (Chatwoot) — automação `chatwoot-trava-horario`, padrão DESLIGADA, só Parauapebas.
 *
 * No Kommo, a resposta pronta passa por `travaDoHorario` (agent/horario-oferecido.ts, chamada em agent/graph.ts): horário que já passou, horário de uma
 * consulta velha à agenda, horário oferecido sem ter consultado a agenda e «manhã ou tarde?» no lugar de dois horários. O laço do CRM
 * (`rodarTesteDaSofia`, controllers/playground.controller.ts) não passa pelo grafo e não tinha nada disso. Aqui a MESMA função pura é chamada sobre a
 * resposta pronta do CRM — nenhuma regra é copiada; este arquivo só traduz o veredito para o que o laço do CRM sabe fazer.
 *
 * ESTADOS (a chave por unidade):
 *  - desligado (o padrão): `criarTravaDoHorario` devolve null, o laço nem recebe o gancho — idêntico a antes.
 *  - «só no papel»: a resposta SAI COMO SEMPRE; a tela das automações (`automacao_simulacoes`) ganha uma linha por turno em que a trava agiria,
 *    com o motivo, os horários citados e se houve consulta à agenda no turno (consulta de SQL no PR).
 *  - ligado: o mesmo que o Kommo faz, no que o laço permite —
 *      · reconsultar: tira a resposta e põe no lugar uma chamada a `consultar_horarios` (UMA vez por turno); o modelo escreve de novo com a agenda de agora;
 *      · horário que passou, com a agenda já consultada no turno: a frase sai e dá lugar aos dois horários da consulta do turno (`semHorarioPassado`);
 *      · «manhã ou tarde?» com a agenda já consultada: a pergunta dá lugar aos dois horários (`semPerguntaDeTurno`) — SEM refazer com o modelo (o Kommo
 *        refaz uma vez; aqui o corte em código é o caminho mais seguro, nenhuma chamada a mais);
 *      · sem voltas sobrando no laço para reconsultar: só o horário que passou sai (em código); os outros motivos deixam a resposta passar.
 *
 * DIFERENÇA CONHECIDA em relação ao Kommo: o laço do CRM só guarda as ferramentas do TURNO EM CURSO (o histórico são as falas, sem os resultados de
 * ferramentas de turnos antigos). Por isso «consulta vencida» (a de um turno antigo, com carimbo de mais de 3 h ou de outro dia) não existe aqui, e
 * «sem consulta» também pega o horário repetido minutos depois de uma consulta feita em turno anterior (o Kommo deixaria passar). Custo: uma
 * reconsulta a mais, nunca uma resposta errada.
 *
 * Para não trocar uma CONFIRMAÇÃO por uma reoferta, o «sem consulta» num horário que uma fala anterior da Sofia já tinha oferecido deixa a resposta passar
 * (`repeteOfertaAnterior`; em «só no papel» a linha registra `faria: deixar-passar`). Horário que passou e «manhã ou tarde?» não têm essa tolerância.
 *
 * Nada aqui fala com o paciente nem grava no Chatwoot; o único efeito é a linha do «só no papel» e a chamada a `consultar_horarios` (só leitura).
 */
import type { AIMessage, BaseMessage } from '@langchain/core/messages';
import type { Unit } from '@prisma/client';
import { agoraLocalISO } from '../agent/consulta-que-passou.js';
import { consultasDaAgenda, horariosOferecidos, ofertaDaConsultaDoTurno, reconsultaDaAgenda, semHorarioPassado, semPerguntaDeTurno, travaDoHorario } from '../agent/horario-oferecido.js';
import { pacienteEncerrou } from '../agent/paciente-encerrou.js';
import { ferramentasDoTurno } from '../agent/repeticao.js';
import { estadoDaAutomacao, type Estado } from './automacoes-estado.js';
import { leadDaConversaChatwoot } from './chatwoot-lead.js';
import { fusoDaUnidade } from './fuso.js';
import { logger } from './logger.js';
import { registrarSimulacao } from './so-no-papel.js';

export const ID_TRAVA_HORARIO = 'chatwoot-trava-horario';
/** Só o piloto: o catálogo (`automacoes.ts`) também diz `soNasUnidades`, mas aqui é a trava de verdade (o catálogo só decide o que a tela mostra). */
export const UNIDADES_DA_TRAVA: readonly string[] = ['doutor-hernia-parauapebas'];

/** O estado da trava numa unidade: fora do piloto é SEMPRE desligado (a tela mostra «fora», o código também recusa). */
export function estadoDaTravaDoHorario(slug: string, env: NodeJS.ProcessEnv = process.env): Estado {
  if (!UNIDADES_DA_TRAVA.includes(slug)) return 'desligado';
  return estadoDaAutomacao(slug, ID_TRAVA_HORARIO, env.CHATWOOT_TRAVA_HORARIO_SLUGS);
}

export type CodigoDaTrava = 'horario-passado' | 'consulta-vencida' | 'sem-consulta' | 'manha-ou-tarde' | 'outro';

/**
 * O código curto do motivo (é o que vai para a consulta de SQL). `travaDoHorario` devolve o motivo em texto e os testes dela conferem esse texto; o teste deste
 * arquivo roda a trava de verdade nos quatro casos e confere os quatro códigos, então mudar a frase lá sem mudar aqui quebra o teste.
 */
export function codigoDaTrava(motivo: string): CodigoDaTrava {
  if (/^ofereceu horário que já passou/.test(motivo)) return 'horario-passado';
  if (/^ofereceu horários de uma consulta à agenda de/.test(motivo)) return 'consulta-vencida';
  if (/^ofereceu horário sem ter consultado a agenda/.test(motivo)) return 'sem-consulta';
  if (/^perguntou "manhã ou tarde\?"/.test(motivo)) return 'manha-ou-tarde';
  return 'outro';
}

// ── o gancho do laço ────────────────────────────────────────────────────────────────────────────────

export interface PedidoDaTrava {
  /** a resposta pronta do modelo (sem ferramenta pendente) */
  texto: string;
  /** o histórico do laço, com a resposta pronta como última mensagem */
  historico: BaseMessage[];
  /** quantas voltas do laço ainda existem DEPOIS da atual */
  voltasRestantes: number;
}

export type VereditoDaResposta =
  /** a resposta sai com este texto (o mesmo, ou o cortado) */
  | { acao: 'seguir'; texto: string }
  /** a resposta é descartada e no lugar vai esta chamada de ferramenta (o modelo escreve de novo com o resultado) */
  | { acao: 'consultar'; chamada: AIMessage };

export type TravaDaResposta = (p: PedidoDaTrava) => VereditoDaResposta;

export type RegistroDaTrava = (unit: { id: string; slug: string }, automacao: string, s: Parameters<typeof registrarSimulacao>[2]) => void;

/** Todo horário da resposta (com dia conhecido) já foi oferecido por uma fala ANTERIOR da Sofia nesta conversa? */
function repeteOfertaDeFalaAnterior(falas: DadosDaTrava['falas'], ofertas: ReadonlyArray<{ data: string | null; hora: string }>, agoraLocal: string): boolean {
  if (ofertas.length === 0) return false;
  const antes = new Set<string>();
  for (const f of falas) if (f.role === 'assistant') for (const o of horariosOferecidos(f.content, agoraLocal)) if (o.data) antes.add(`${o.data}T${o.hora}`);
  return ofertas.every((o) => o.data !== null && antes.has(`${o.data}T${o.hora}`));
}

export interface DadosDaTrava {
  unit: Unit;
  conversa: number;
  /** as falas que o modelo leu (o fim «obrigado» do paciente não recebe horário: a trava nem entra, como no Kommo) */
  falas: ReadonlyArray<{ role: 'user' | 'assistant'; content: string }>;
  estado: Estado;
  /** o relógio (só o teste fixa) */
  agora?: () => Date;
  /** onde o «só no papel» anota (só o teste troca) */
  simular?: RegistroDaTrava;
}

/**
 * A trava desta rodada, ou null quando ela não vale: chave desligada, unidade sem agenda conectada (sem agenda não há horário a conferir) ou paciente
 * que agradeceu/encerrou (o Kommo também não confere aí).
 */
export function criarTravaDoHorario(d: DadosDaTrava): TravaDaResposta | null {
  if (d.estado === 'desligado') return null;
  if (!d.unit.spineEnabled || !d.unit.spineToken) return null;
  // as falas do CRM são {role, content}; a do agente (paciente-encerrou.ts) é {papel, texto}
  if (pacienteEncerrou(d.falas.map((f) => ({ papel: f.role === 'user' ? ('paciente' as const) : ('ia' as const), texto: f.content })))) return null;
  let jaReconsultou = false;
  const simular = d.simular ?? registrarSimulacao;
  const seguir = (texto: string): VereditoDaResposta => ({ acao: 'seguir', texto });

  return ({ texto, historico, voltasRestantes }) => {
    try {
      const agoraLocal = agoraLocalISO(fusoDaUnidade(d.unit), d.agora?.());
      const consultas = consultasDaAgenda(historico);
      const v = travaDoHorario({ texto, agoraLocal, consultas, ferramentas: ferramentasDoTurno(historico), jaReconsultou });
      if (!v) return seguir(texto);

      const codigo = codigoDaTrava(v.motivo);
      const consultouNoTurno = consultas.some((c) => c.noTurno);
      const ofertas = horariosOferecidos(texto, agoraLocal);
      const horarios = ofertas.map((o) => `${o.data ?? '?'}T${o.hora}`);
      // «sem consulta» num horário que a Sofia JÁ tinha oferecido em fala anterior (o paciente escolheu: «pode ser 8h» → «Pode ser quinta 10/12 às 8h?»): o laço do CRM não
      // guarda a consulta do turno antigo, então a trava a daria por inexistente e a reconsulta faria a Sofia oferecer outros horários em vez de confirmar o escolhido.
      // Esse repetido NÃO é cortado (a marcação confere o horário na franquia de novo); horário que passou ou dia errado seguem pegos porque não são «sem consulta».
      const repeteOfertaAnterior = codigo === 'sem-consulta' && repeteOfertaDeFalaAnterior(d.falas, ofertas, agoraLocal);
      const faria = repeteOfertaAnterior ? 'deixar-passar' : v.acao;
      logger.info({ conversa: d.conversa, unit: d.unit.slug, modo: d.estado, codigo, acao: faria, consultouNoTurno, repeteOfertaAnterior, horarios }, `${ID_TRAVA_HORARIO}: ${d.estado === 'ligado' ? (repeteOfertaAnterior ? 'deixou passar' : 'agiu') : 'só no papel — agiria'}: ${v.motivo}`);

      if (d.estado === 'seco') {
        // SÓ NO PAPEL: a resposta sai como veio. Uma linha por turno (o instante do turno vai no alvo): `valor` é JSON para a consulta de SQL.
        simular(d.unit, ID_TRAVA_HORARIO, {
          leadId: leadDaConversaChatwoot(d.conversa),
          acao: 'pularia',
          alvo: `${codigo}@${agoraLocal}`,
          valor: { codigo, faria, horarios, consultouNoTurno, consultasNoTurno: consultas.filter((c) => c.noTurno).length, repeteOfertaAnterior },
          motivo: v.motivo,
        });
        return seguir(texto);
      }

      // LIGADO
      if (repeteOfertaAnterior) return seguir(texto);
      if (v.acao === 'reconsultar') {
        // uma volta para a ferramenta e outra para o modelo escrever, e uma de folga: sem isso o laço acabaria sem resposta final
        if (voltasRestantes >= 2) {
          jaReconsultou = true;
          return { acao: 'consultar', chamada: reconsultaDaAgenda(v.data) };
        }
        logger.warn({ conversa: d.conversa, codigo, voltasRestantes }, `${ID_TRAVA_HORARIO}: sem voltas para reconsultar a agenda — só o horário que passou sai`);
        return seguir(codigo === 'horario-passado' ? semHorarioPassado(texto, agoraLocal, ofertaDaConsultaDoTurno(historico)) : texto);
      }
      if (v.acao === 'cortar_passado') return seguir(semHorarioPassado(texto, agoraLocal, ofertaDaConsultaDoTurno(historico)));
      return seguir(semPerguntaDeTurno(texto, agoraLocal, ofertaDaConsultaDoTurno(historico)));
    } catch (err) {
      // a trava nunca derruba a resposta: na dúvida, a resposta sai como veio
      logger.warn({ err: String(err), conversa: d.conversa }, `${ID_TRAVA_HORARIO}: a trava falhou — a resposta sai como veio`);
      return seguir(texto);
    }
  };
}

/**
 * O que o laço faz quando o modelo entrega a resposta pronta. Sem trava (o caso de todo mundo hoje): a resposta sai. Com a trava mandando reconsultar, a resposta
 * reprovada sai do histórico (o modelo não a vê como dele) e a chamada de ferramenta entra no lugar — o laço a executa na mesma volta.
 */
export function passoDaRespostaPronta(
  trava: TravaDaResposta | undefined,
  historico: BaseMessage[],
  texto: string,
  voltasRestantes: number,
): { texto: string } | { chamadas: NonNullable<AIMessage['tool_calls']> } {
  if (!trava) return { texto };
  const v = trava({ texto, historico, voltasRestantes });
  if (v.acao === 'seguir') return { texto: v.texto };
  historico.pop(); // a resposta reprovada era a última mensagem
  historico.push(v.chamada);
  return { chamadas: v.chamada.tool_calls ?? [] };
}
