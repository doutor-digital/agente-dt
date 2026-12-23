/**
 * As ferramentas da Sofia no simulador da clínica: as MESMAS da produção (esquema, descrição, travas por cima), com o que toca o mundo trocado.
 *
 *  - `consultar_horarios` fica REAL e só lê: a grade da franquia, com as folgas, os bloqueios da recepção e os feriados de verdade — para a clínica
 *    ver «horário que não existe». A sondagem que marca e desmarca na franquia NÃO roda (`seco` em `buildTools`).
 *  - Agendar, cadastrar, remarcar, cancelar, confirmar presença e o Pix do sinal são simulados aqui. Respondem à Sofia no texto da produção (as
 *    mesmas frases, o mesmo «RECUSADO»), depois de conferir as mesmas portas (dia confirmado, forma de pagamento, feriado, horário livre na grade)
 *    e uma a mais, a do simulador: o agendar simulado só aceita horário que a consulta devolveu NESTA conversa.
 *  - As ferramentas de cartão (etiqueta, etapa, título, campos, pausar a IA, resumo) rodam o código de verdade sobre o cartão de mentira de
 *    `kommo-simulado.ts`: cada escrita só fica no livro de efeitos.
 *  - `buscar_paciente` nunca procura na franquia: o paciente de teste é novo, e uma busca por nome traria o cadastro de uma pessoa real.
 */
import type { DynamicStructuredTool } from '@langchain/core/tools';
import type { Unit } from '@prisma/client';
import type { TraceRecorder } from '../agent/trace-recorder.js';
import {
  gradeDoDia,
  interpretarHorarioEscolhido,
  linhaProntaDaData,
  orientacaoDePagamento,
  porQueNaoReservar,
} from '../agent/agenda-tools.js';
import { horariosDoResultado } from '../agent/fatos-do-turno.js';
import { textoDoSinal } from '../agent/sinal-pix-tool.js';
import { precosDaConsulta, sinalDaUnidade } from '../agent/prompt-composer.js';
import { unidadeSemAntecipado } from '../agent/pagamento-da-unidade.js';
import { pixDepoisDeMarcar } from '../agent/pix-depois-de-marcar.js';
import { porExtenso } from '../services/agenda-reconcile.service.js';
import { avisoDeConsultaExistente } from '../agent/consulta-existente.js';
import { SpineService } from '../services/spine.service.js';
import { dataPorExtenso, feriadoNacional } from '../lib/feriados.js';
import { registrarMarcacaoDaIa } from '../lib/marcacao-da-ia-no-turno.js';
import { emUmaChamada, registrarEfeitoBloqueado } from './contexto.js';
import { fraseDaUnidade } from '../agent/sem-promessa-de-retorno.js';

/** idClient do paciente de teste e id da consulta de teste: números que nenhuma franquia entrega. */
export const ID_CLIENT_DA_SIMULACAO = 2_200_000_001;
export const ID_SCHEDULE_DA_SIMULACAO = 2_300_000_001;

/** O que a conversa simulada já fez no «mundo»: vale por conversa (a sessão guarda), não por turno. */
export interface EstadoDoMundoSimulado {
  idClient: number | null;
  /** «AAAA-MM-DD HH:MM» que `consultar_horarios` devolveu nesta conversa. */
  horariosOferecidos: Set<string>;
  marcada: { data: string; hora: string } | null;
}

export function novoEstadoDoMundo(): EstadoDoMundoSimulado {
  return { idClient: null, horariosOferecidos: new Set(), marcada: null };
}

/** Cópia do mundo simulado: o turno trabalha nela e a sessão só a recebe se a clínica viu a resposta. */
export function copiarEstadoDoMundo(e: EstadoDoMundoSimulado): EstadoDoMundoSimulado {
  return { idClient: e.idClient, horariosOferecidos: new Set(e.horariosOferecidos), marcada: e.marcada ? { ...e.marcada } : null };
}

/** Devolve ao `alvo` (o objeto que as ferramentas já seguram) o que a cópia guardou. */
export function restaurarEstadoDoMundo(alvo: EstadoDoMundoSimulado, copia: EstadoDoMundoSimulado): void {
  alvo.idClient = copia.idClient;
  alvo.horariosOferecidos = new Set(copia.horariosOferecidos);
  alvo.marcada = copia.marcada ? { ...copia.marcada } : null;
}

/** Cada ferramenta chamada no turno, para a clínica ler o que a Sofia fez. */
export interface ChamadaDaSimulacao {
  ferramenta: string;
  argumentos: Record<string, unknown>;
  /** O que a ferramenta devolveu à Sofia (cortado). */
  resultado: string;
  /** `lê a agenda real` (só consulta) ou `simulada` (nada saiu para o mundo). */
  modo: 'le-a-agenda-real' | 'simulada';
  /** O que a clínica precisa saber para ler este resultado (a diferença que sobra entre o teste e o atendimento). */
  aviso?: string;
  /** `false` = a ferramenta recusou (nada foi feito, nem de mentira); `true` = fez; ausente = só leitura. */
  efetuada?: boolean;
  /** A ferramenta lançou erro (o grafo trata como trata na produção). */
  erro?: boolean;
}

/**
 * A consulta de horários da produção confere cada horário livre com a franquia (a «sondagem» marca e desmarca um agendamento de teste). No simulador
 * isso não pode rodar: escreveria na franquia. Fica a grade de verdade (folgas, bloqueios, feriados, ocupados), sem essa conferência.
 */
export const AVISO_SEM_SONDAGEM =
  'Horários lidos da grade real, sem a conferência com a franquia que o atendimento faz antes de oferecer: o teste pode oferecer um horário que a franquia recusaria ao marcar.';

/** Ferramentas que ficam reais e só leem. Todas as outras escrevem em algum lugar: ou são simuladas aqui, ou escrevem só no cartão de mentira. */
const REAIS_E_SO_LEEM = new Set(['consultar_horarios']);

/** Leem e não escrevem: não há «feita ou recusada». */
const SO_LEEM = new Set(['consultar_horarios', 'buscar_paciente']);
/** As que anotam o efeito no livro quando FAZEM (a recusa não anota): a comparação do contador é a prova. */
const ANOTAM_O_EFEITO = new Set(['cadastrar_paciente', 'agendar_consulta', 'remarcar_consulta', 'cancelar_consulta', 'confirmar_presenca', 'gerar_sinal_pix']);
/**
 * As ferramentas de cartão (etapa, etiqueta, título, resumo, pausa…) só respondem «OK — …» (ou «PARCIAL — …» a que fez metade) quando gravaram. Todo o resto é
 * recusa ou falha, com texto livre: «ERRO ao aplicar tag», «NÃO gravei», «Sem histórico», «RECUSADO», «PAUSA NÃO APLICADA»… Lista de recusas envelhece; o «OK —» não.
 * «é preenchido pelo sistema; não grave» também começa com «OK —», mas é a ferramenta dizendo que NÃO gravou.
 */
const FEZ_NO_TEXTO = /^\s*(OK —|PARCIAL —)/;
const NAO_GRAVOU_NO_TEXTO = /preenchido pelo sistema; não grave/;

/** A ferramenta FEZ o que o nome diz (de mentira) ou RECUSOU? O que a página mostra tem de ser o que a ferramenta respondeu à Sofia. `escritasDaChamada` = só as desta chamada. */
export function efetuou(nome: string, texto: string, escritasDaChamada: number): boolean {
  if (ANOTAM_O_EFEITO.has(nome)) return escritasDaChamada > 0;
  return FEZ_NO_TEXTO.test(texto) && !NAO_GRAVOU_NO_TEXTO.test(texto);
}

const LINK_DE_EXEMPLO = 'https://simulador.invalid/pix-do-sinal';

const semLead = (args: unknown): Record<string, unknown> => {
  const { leadId: _l, ...resto } = (args ?? {}) as Record<string, unknown>;
  return resto;
};

export interface PedidoDasFerramentasSimuladas {
  tools: DynamicStructuredTool[];
  unit: Unit;
  recorder: TraceRecorder;
  estado: EstadoDoMundoSimulado;
  chamadas: ChamadaDaSimulacao[];
}

/** Troca, no lugar, o que as ferramentas fazem. Chamar ANTES de qualquer embrulho do grafo (lead fixo, travas, fatos): eles ficam por cima. */
export function simularFerramentas(p: PedidoDasFerramentasSimuladas): DynamicStructuredTool[] {
  const { tools, unit, recorder, estado, chamadas } = p;
  const semAntecipado = unidadeSemAntecipado(unit);
  const taxaObrigatoria = !semAntecipado && !!unit.spineBookingRequiresPayment;
  const sinal = sinalDaUnidade(unit);
  const pixDepois = pixDepoisDeMarcar(unit, { semAntecipado, taxaObrigatoria });

  /** O horário existe na grade (a de verdade) e está livre? Devolve o texto de recusa, ou null. */
  const conferirHorario = async (data: string, hora: string): Promise<string | null> => {
    const feriado = feriadoNacional(data);
    if (feriado) return `${dataPorExtenso(data)} é feriado nacional (${feriado}) — a clínica não abre. NÃO marque nesse dia; consulte horários em outro dia útil.`;
    if (!unit.spineEnabled || !unit.spineToken) return `Agenda não conectada. NÃO confirme nada — ${fraseDaUnidade(unit.slug, 'agenda-nao-conectada-agendar')}`;
    if (unit.spineAiPaused) return `AGENDAMENTO PAUSADO pela recepção. A consulta NÃO foi marcada. Explique que ${fraseDaUnidade(unit.slug, 'agendar-agenda-pausada')}NÃO diga que está agendado.`;
    const { erro, slots } = await gradeDoDia(unit, data);
    if (erro) return `Não consegui confirmar a agenda (${erro}). NÃO diga que está marcado.`;
    const slot = slots.find((s) => s.time === hora);
    if (!slot) return `${hora} não é um horário de atendimento em ${data}. Consulte os horários de novo e ofereça um da lista.`;
    return slot.status === 'livre' ? null : `${hora} não está mais disponível (${slot.motivo ?? slot.status}). A consulta NÃO foi marcada. Peça desculpas, consulte os horários de novo e ofereça outro.`;
  };

  /** O horário foi um dos que `consultar_horarios` devolveu nesta conversa? Sem isto, é horário inventado. */
  const foiOferecido = (data: string, hora: string) => estado.horariosOferecidos.has(`${data} ${hora}`);
  const NAO_SAIU_DA_CONSULTA = 'RECUSADO: esse horário não saiu de consultar_horarios. Consulte a agenda e ofereça só os horários que ela devolver.';

  const porNome = new Map(tools.map((t) => [t.name, t]));
  const simular = (nome: string, impl: (a: Record<string, unknown>) => Promise<string>) => {
    const t = porNome.get(nome);
    if (t) t.func = impl as never;
  };

  simular('buscar_paciente', async (a) => {
    const nome = String(a.nome ?? '');
    if (nome.trim().split(/\s+/).filter((x) => x.length >= 2).length < 2) {
      return (
        `RECUSADO: "${nome}" é só o primeiro nome, e buscar assim traz o cadastro de outra pessoa com o mesmo nome. ` +
        'Pergunte o NOME COMPLETO ao paciente (e o telefone com DDD, se ainda não tiver) e chame esta tool de novo.'
      );
    }
    if (estado.idClient) {
      // como na produção (agenda-tools.ts, buscar_paciente): quem já tem consulta de pé recebe o PARE, não o «use este idClient»
      if (estado.marcada) {
        const tz = unit.spineTimezone ?? 'America/Sao_Paulo';
        const utc = SpineService.localParaUtcIso(`${estado.marcada.data}T${estado.marcada.hora}:00`, tz);
        if (utc) {
          return avisoDeConsultaExistente(nome, estado.idClient, [{ idSchedule: ID_SCHEDULE_DA_SIMULACAO, dateAttendanceUtc: utc, categoryName: 'consulta', idStatus: 1, statusName: 'agendado', quandoMs: Date.parse(utc) }], tz);
        }
      }
      return `Confirmado pelo telefone: idClient ${estado.idClient} — ${nome}. Nenhuma consulta futura no cadastro dele. Use este idClient em agendar_consulta.`;
    }
    return `Nenhum cadastro encontrado para "${nome}". Peça o telefone com DDD (se ainda não tiver) e use cadastrar_paciente — depois disso dá pra agendar normalmente.`;
  });

  simular('cadastrar_paciente', async (a) => {
    const nome = String(a.nome ?? '');
    if (nome.trim().split(/\s+/).filter((x) => x.length >= 2).length < 2) return 'RECUSADO: falta o sobrenome. Pergunte o nome completo antes de cadastrar.';
    const quando = interpretarHorarioEscolhido(String(a.horarioEscolhido ?? ''));
    if (!quando.ok) return `RECUSADO: ${quando.motivo} Só cadastre quem já escolheu o horário — ofereça os horários primeiro.`;
    const fone = SpineService.normalizarWhatsapp(String(a.telefone ?? ''));
    if (!fone || fone.replace(/\D/g, '').length < 12) return 'RECUSADO: telefone incompleto. Peça o número com DDD.';
    registrarEfeitoBloqueado('franquia', 'cadastrar_paciente');
    estado.idClient = ID_CLIENT_DA_SIMULACAO;
    return `Cadastrado. idClient ${estado.idClient} — use este número em agendar_consulta.`;
  });

  simular('agendar_consulta', async (a) => {
    let forma = a.formaPagamento as string | undefined;
    if (semAntecipado) forma = 'na_clinica';
    if (taxaObrigatoria) forma = 'pix_antecipado';
    if (sinal && forma === 'pix_antecipado') forma = 'sinal_pix';
    // chave `pix-depois-de-marcar`: a forma não é pré-requisito (a oferta vem depois de marcar)
    const formaNaoDita = pixDepois && !forma;
    if (formaNaoDita && !sinal && !(unit.pixKey?.trim() && precosDaConsulta(unit))) forma = 'na_clinica';
    const pendencia = porQueNaoReservar({
      diaConfirmado: a.diaConfirmado as boolean | undefined,
      formaPagamento: forma,
      semAntecipado,
      taxaObrigatoria,
      sinal,
      pixDepois,
    });
    if (pendencia) return pendencia;
    // como na produção (agenda-tools.ts, agendar_consulta): quem já tem consulta de pé não ganha OUTRA (`remarcando` não está no schema do modelo)
    if (estado.marcada) {
      return (
        `RECUSADO: este paciente já tem consulta em ${porExtenso(`${estado.marcada.data}T${estado.marcada.hora}`)}. ` +
        'Um paciente só pode ter uma. Se ele quer OUTRO dia ou horário, chame ' +
        'remarcar_consulta; se quer desmarcar, chame cancelar_consulta. ' +
        'NÃO marque uma segunda.'
      );
    }
    if (typeof a.idClient !== 'number' || a.idClient !== estado.idClient) {
      return 'RECUSADO: idClient inválido. Use o idClient de buscar_paciente (ou cadastrar_paciente) deste paciente.';
    }
    const data = String(a.data ?? '');
    const hora = String(a.hora ?? '');
    if (!foiOferecido(data, hora)) return NAO_SAIU_DA_CONSULTA;
    const recusa = await conferirHorario(data, hora);
    if (recusa) return recusa;
    registrarEfeitoBloqueado('franquia', 'agendar_consulta');
    estado.marcada = { data, hora };
    registrarMarcacaoDaIa(recorder.traceId); // a produção marca o turno aqui (agenda-tools.ts): sem isto a trava «AGENDADO só depois de marcar» recusaria a etapa
    await recorder.step({
      kind: 'TOOL_RESULT',
      title: `Consulta marcada para ${data} ${hora} (simulada)`,
      payload: { idSchedule: ID_SCHEDULE_DA_SIMULACAO, data, hora },
    });
    const quemEQuando = semAntecipado ? linhaProntaDaData(data, semAntecipado) : ' Confirme ao paciente com EXATAMENTE este dia da semana e data.';
    return `Consulta marcada para ${dataPorExtenso(data)} às ${hora}.${quemEQuando}${orientacaoDePagamento(formaNaoDita ? undefined : forma, unit, semAntecipado, sinal, formaNaoDita)}`;
  });

  simular('remarcar_consulta', async (a) => {
    if (!estado.marcada) return 'RECUSADO: este paciente não tem consulta marcada para remarcar. Se ele quer marcar, use agendar_consulta.';
    const data = String(a.data ?? '');
    const hora = String(a.hora ?? '');
    if (!foiOferecido(data, hora)) return NAO_SAIU_DA_CONSULTA;
    const recusa = await conferirHorario(data, hora);
    if (recusa) return recusa;
    const antes = estado.marcada;
    registrarEfeitoBloqueado('franquia', 'remarcar_consulta');
    estado.marcada = { data, hora };
    registrarMarcacaoDaIa(recorder.traceId);
    await recorder.step({
      kind: 'TOOL_RESULT',
      title: `Consulta remarcada para ${data} ${hora} (simulada)`,
      payload: { idSchedule: ID_SCHEDULE_DA_SIMULACAO, novaData: data, novaHora: hora },
    });
    return `Consulta remarcada de ${porExtenso(`${antes.data}T${antes.hora}`)} para ${dataPorExtenso(data)} às ${hora}. Confirme ao paciente com EXATAMENTE este dia da semana e data.`;
  });

  simular('cancelar_consulta', async (a) => {
    if (!estado.marcada) return 'Este paciente não tem consulta marcada por aqui. Não há o que cancelar.';
    const quando = porExtenso(`${estado.marcada.data}T${estado.marcada.hora}`);
    if (!a.confirmado) {
      return (
        'AINDA NÃO CANCELEI. Pergunte ao paciente, com estas palavras: ' +
        `"Você tem certeza que deseja cancelar seu agendamento de ${quando}? Se cancelar, a vaga volta para a fila e pode ser ocupada por outra pessoa. Me confirma: cancelar ou manter?" ` +
        'Só chame de novo com confirmado=true se ele responder que quer MESMO cancelar. Se ele quiser outro dia ou horário, use remarcar_consulta em vez de cancelar.'
      );
    }
    registrarEfeitoBloqueado('franquia', 'cancelar_consulta');
    estado.marcada = null;
    return `Consulta de ${quando} cancelada. Confirme ao paciente e pergunte se ele quer remarcar para outro dia.`;
  });

  simular('confirmar_presenca', async () => {
    if (!estado.marcada) return 'Este paciente não tem consulta marcada por aqui — não há presença a confirmar. Se ele quer marcar, use consultar_horarios e agende.';
    registrarEfeitoBloqueado('franquia', 'confirmar_presenca');
    return `Presença confirmada para ${porExtenso(`${estado.marcada.data}T${estado.marcada.hora}`)}. Agradeça, confirme o dia e a hora e lembre de chegar 15 minutos antes.`;
  });

  simular('gerar_sinal_pix', async () => {
    if (!sinal) return 'Esta unidade não usa sinal por Pix. NÃO ofereça sinal; siga a forma de pagamento de sempre.';
    if (!estado.marcada) return 'Ainda não há consulta marcada neste cartão. Marque primeiro com agendar_consulta; só depois gere o sinal.';
    registrarEfeitoBloqueado('asaas', 'gerar_sinal_pix');
    return textoDoSinal({ tipo: 'link', url: LINK_DE_EXEMPLO, novo: true, valor: sinal.sinal, venceEm: estado.marcada.data, copiaECola: false } as never, sinal, false);
  });

  // o registro do que cada ferramenta fez — por fora, depois das trocas
  for (const t of tools) {
    const feita = t.func.bind(t);
    const modo: ChamadaDaSimulacao['modo'] = REAIS_E_SO_LEEM.has(t.name) ? 'le-a-agenda-real' : 'simulada';
    t.func = (async (args: unknown, ...resto: unknown[]) => {
      // as chamadas de um mesmo passo rodam em paralelo: a contagem de escritas é desta chamada, não da rodada
      const { resultado: saida, escritas } = await emUmaChamada(() => (feita as (...a: unknown[]) => Promise<unknown>)(args, ...resto));
      if (!saida.ok) {
        const err = saida.erro;
        // a ferramenta que lança também é uma ação da Sofia: a clínica a vê na lista (o grafo segue o seu caminho de erro)
        chamadas.push({ ferramenta: t.name, argumentos: semLead(args), resultado: `ERRO: ${err instanceof Error ? err.message : String(err)}`.slice(0, 400), modo, erro: true });
        throw err;
      }
      const resultado = saida.valor;
      const texto = typeof resultado === 'string' ? resultado : JSON.stringify(resultado ?? '');
      if (t.name === 'consultar_horarios') for (const h of horariosDoResultado(texto)) estado.horariosOferecidos.add(h);
      chamadas.push({
        ferramenta: t.name,
        argumentos: semLead(args),
        resultado: texto.slice(0, 400),
        modo,
        ...(t.name === 'consultar_horarios' ? { aviso: AVISO_SEM_SONDAGEM } : {}),
        ...(SO_LEEM.has(t.name) ? {} : { efetuada: efetuou(t.name, texto, escritas) }),
      });
      return resultado;
    }) as never;
  }
  return tools;
}
