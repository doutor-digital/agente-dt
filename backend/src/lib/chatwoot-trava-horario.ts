/**
 * A TRAVA DO HORÁRIO na Sofia do CRM (Chatwoot) — automação `chatwoot-trava-horario`, padrão DESLIGADA; existe em Parauapebas e nas 7 que saíram do Kommo em dezembro (nelas, de conta própria, nasce em «só no papel»).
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
 * DIFERENÇA em relação ao Kommo: o laço do CRM só guarda as ferramentas do TURNO EM CURSO (o histórico são as falas, sem os resultados de ferramentas de turnos
 * antigos). Por isso «consulta vencida» (a de um turno antigo) não chega a existir aqui: o que o Kommo deixaria passar por ter uma consulta recente de turno anterior,
 * aqui é «sem consulta» e reconsulta — a não ser na única tolerância abaixo. Custo: uma reconsulta a mais, nunca uma resposta errada.
 *
 * TOLERÂNCIA ESTREITA (só o «sem consulta»; horário que passou e «manhã ou tarde?» nunca a têm): a resposta que só CONFIRMA o que o paciente escolheu («pode ser 8h» →
 * «Pode ser quinta 10/12 às 8h?») não vira reoferta. Passa SOMENTE se TODAS as condições valem:
 *  1. a ÚLTIMA mensagem que saiu da clínica na conversa (`ultimaSaidaDaConversa`) é da Sofia (robô da Sofia ou publicada com a marca `dd_sofia`); equipe, celular,
 *     lembrete, modelo da régua e histórico antigo da Sofia sem a marca NÃO contam (lado seguro: reconsulta);
 *  2. essa mensagem saiu há no máximo `VALIDADE_DA_CONSULTA_MIN` minutos e no MESMO dia (a mesma validade que o Kommo dá a uma consulta à agenda);
 *  3. TODO horário da resposta (com dia conhecido) está nessa mensagem, com o dia resolvido pela data EM QUE ELA SAIU — «amanhã às 8h» dito antes não é o amanhã de hoje,
 *     e «sexta» sem data dita numa sexta não tem dia conhecido: não tolera.
 * Em «só no papel» a linha registra os fatos (`ultimaSaida`, `idadeUltimaSaidaMin`, `repeteUltimaOferta`, `dentroDoPrazo`, `tolerada`) para separar a confirmação
 * legítima da repetição antiga. LIMITE: a tolerância não sabe se a oferta original teve consulta à agenda; a oferta feita sem consulta é pega no turno dela.
 *
 * Nada aqui fala com o paciente nem grava no Chatwoot; o único efeito é a linha do «só no papel» e a chamada a `consultar_horarios` (só leitura).
 */
import type { AIMessage, BaseMessage } from '@langchain/core/messages';
import type { Unit } from '@prisma/client';
import { agoraLocalISO } from '../agent/consulta-que-passou.js';
import { consultaAindaVale, consultasDaAgenda, horariosOferecidos, ofertaDaConsultaDoTurno, reconsultaDaAgenda, semHorarioPassado, semPerguntaDeTurno, travaDoHorario } from '../agent/horario-oferecido.js';
import { pacienteEncerrou } from '../agent/paciente-encerrou.js';
import { ferramentasDoTurno } from '../agent/repeticao.js';
import { estadoDaAutomacao, type Estado } from './automacoes-estado.js';
import { leadDaConversaChatwoot } from './chatwoot-lead.js';
import { fusoDaUnidade } from './fuso.js';
import { logger } from './logger.js';
import { registrarSimulacao } from './so-no-papel.js';

export const ID_TRAVA_HORARIO = 'chatwoot-trava-horario';
/**
 * Onde a trava pode existir: o catálogo (`automacoes.ts`) também diz `soNasUnidades`, mas aqui é a trava de verdade (o catálogo só decide o que a tela mostra).
 * Parauapebas (piloto, ligada desde 09/12) + as 7 que saíram do Kommo para o CRM em 23–28/12 com a Sofia ligada (pedido do João, 30/12: «faltando automações… faz tudo hoje»).
 */
export const UNIDADES_DA_TRAVA: readonly string[] = ['doutor-hernia-parauapebas', 'doutor-hernia-imperatriz', 'doutor-hernia-maraba', 'doutor-hernia-balsas', 'doutor-hernia-araguaina', 'doutor-hernia-rioverde', 'doutor-hernia-acailandia', 'doutor-hernia-canaa'];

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

/** A última mensagem PÚBLICA que saiu da clínica na conversa, e de quem era. */
export interface UltimaSaida {
  deSofia: boolean;
  texto: string;
  /** quando saiu (ms desde 1970, `created_at` do Chatwoot) */
  emMs: number;
}

/**
 * A última mensagem pública que SAIU da clínica (nota privada, paciente, atividade e a mensagem de espera da demora não contam), com o dia e a hora em que saiu e se era da
 * Sofia: o robô «Sofia» do Chatwoot, ou o usuário conector com a marca `content_attributes.dd_sofia` (a mesma regra do rótulo «✨ Sofia (IA)»). Modelo aprovado (tipo 3),
 * equipe, eco do celular e conector sem marca são «de outro». Sem `created_at` válido, null (não dá para datar: sem tolerância).
 */
export function ultimaSaidaDaConversa(mensagens: ReadonlyArray<any>): UltimaSaida | null {
  for (let i = mensagens.length - 1; i >= 0; i--) {
    const m = mensagens[i];
    const tipo = Number(m?.message_type);
    if (m?.private === true || (tipo !== 1 && tipo !== 3)) continue;
    const ca = m?.content_attributes && typeof m.content_attributes === 'object' ? m.content_attributes : {};
    if (ca.demora_espera) continue;
    const emMs = Number(m?.created_at) * 1000;
    if (!Number.isFinite(emMs) || emMs <= 0) return null;
    const quem = String(m?.sender?.type ?? m?.sender_type ?? '').toLowerCase().replace(/[^a-z]/g, '');
    const deSofia = tipo === 1 && (quem === 'agentbot' || (!!ca.dd_sofia && (quem === 'user' || quem === '')));
    return { deSofia, texto: typeof m?.content === 'string' ? m.content : '', emMs };
  }
  return null;
}

export interface FatosDaTolerancia {
  ultimaSaida: 'sofia' | 'outro' | 'nenhuma';
  idadeUltimaSaidaMin: number | null;
  /** todo horário da resposta (com dia conhecido) está na última saída, com o dia resolvido pela data em que ela saiu */
  repeteUltimaOferta: boolean;
  dentroDoPrazo: boolean;
}

/** Os fatos que decidem a tolerância (ver o topo do arquivo). Pura. */
export function fatosDaTolerancia(a: { ultimaSaida: UltimaSaida | null; ofertas: ReadonlyArray<{ data: string | null; hora: string }>; agora: Date; agoraLocal: string; fuso: string }): FatosDaTolerancia {
  const u = a.ultimaSaida;
  if (!u) return { ultimaSaida: 'nenhuma', idadeUltimaSaidaMin: null, repeteUltimaOferta: false, dentroDoPrazo: false };
  const saiuLocal = agoraLocalISO(a.fuso, new Date(u.emMs));
  const oferecidos = new Set(horariosOferecidos(u.texto, saiuLocal).filter((o) => o.data !== null).map((o) => `${o.data}T${o.hora}`));
  return {
    ultimaSaida: u.deSofia ? 'sofia' : 'outro',
    idadeUltimaSaidaMin: Math.max(0, Math.round((a.agora.getTime() - u.emMs) / 60_000)),
    repeteUltimaOferta: a.ofertas.length > 0 && a.ofertas.every((o) => o.data !== null && oferecidos.has(`${o.data}T${o.hora}`)),
    dentroDoPrazo: consultaAindaVale(saiuLocal, a.agoraLocal),
  };
}

export interface DadosDaTrava {
  unit: Unit;
  conversa: number;
  /** as falas que o modelo leu (o fim «obrigado» do paciente não recebe horário: a trava nem entra, como no Kommo) */
  falas: ReadonlyArray<{ role: 'user' | 'assistant'; content: string }>;
  /** a última mensagem que saiu da clínica (`ultimaSaidaDaConversa`); ausente = sem tolerância nenhuma */
  ultimaSaida?: UltimaSaida | null;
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
      const agora = d.agora?.() ?? new Date();
      const agoraLocal = agoraLocalISO(fusoDaUnidade(d.unit), agora);
      const consultas = consultasDaAgenda(historico);
      const v = travaDoHorario({ texto, agoraLocal, consultas, ferramentas: ferramentasDoTurno(historico), jaReconsultou });
      if (!v) return seguir(texto);

      const codigo = codigoDaTrava(v.motivo);
      const consultouNoTurno = consultas.some((c) => c.noTurno);
      const ofertas = horariosOferecidos(texto, agoraLocal);
      const horarios = ofertas.map((o) => `${o.data ?? '?'}T${o.hora}`);
      // TOLERÂNCIA ESTREITA do «sem consulta» (ver o topo do arquivo): a confirmação do que o paciente escolheu não vira reoferta
      const fatos = fatosDaTolerancia({ ultimaSaida: d.ultimaSaida ?? null, ofertas, agora, agoraLocal, fuso: fusoDaUnidade(d.unit) });
      const tolerada = codigo === 'sem-consulta' && fatos.ultimaSaida === 'sofia' && fatos.dentroDoPrazo && fatos.repeteUltimaOferta;
      const faria = tolerada ? 'deixar-passar' : v.acao;
      logger.info({ conversa: d.conversa, unit: d.unit.slug, modo: d.estado, codigo, acao: faria, consultouNoTurno, tolerada, ...fatos, horarios }, `${ID_TRAVA_HORARIO}: ${d.estado === 'ligado' ? (tolerada ? 'deixou passar' : 'agiu') : 'só no papel — agiria'}: ${v.motivo}`);

      if (d.estado === 'seco') {
        // SÓ NO PAPEL: a resposta sai como veio. Uma linha por turno (o instante do turno vai no alvo): `valor` é JSON para a consulta de SQL.
        simular(d.unit, ID_TRAVA_HORARIO, {
          leadId: leadDaConversaChatwoot(d.conversa),
          acao: 'pularia',
          alvo: `${codigo}@${agoraLocal}`,
          valor: { codigo, faria, horarios, consultouNoTurno, consultasNoTurno: consultas.filter((c) => c.noTurno).length, ...fatos, tolerada },
          motivo: v.motivo,
        });
        return seguir(texto);
      }

      // LIGADO
      if (tolerada) return seguir(texto);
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
