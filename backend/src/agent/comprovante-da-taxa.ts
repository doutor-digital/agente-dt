/**
 * Boa Vista (unidade com taxa de reserva): o que acontece em volta do `agendar_consulta` quando a Sofia marca pelo comprovante.
 * Decisão do João, 03/11/2026 — reverte, só nessas unidades, a de 26/10 («comprovante não autoriza marcar»).
 *
 * Quem decide se o comprovante vale é `lib/comprovante-pix.ts` (puro) e a trava `decidirTrava` (confirmacao-so-com-crm.ts). Aqui moram
 * as três coisas que falam com o mundo:
 *  1. o registro do E2E (tabela `comprovantes_pix_usados`): o mesmo comprovante nunca marca duas consultas — antes de marcar o E2E é
 *     RESERVADO para este paciente; se outro já o tem, a consulta não é marcada;
 *  2. a tarefa «Conferir no extrato» depois de marcar: a imagem não prova pagamento, só o extrato prova. Se o Pix não caiu, a consulta
 *     está marcada à toa e é a equipe quem desfaz — este é o risco que o João aceitou;
 *  3. a tarefa da recusa, quando o comprovante não passou (motivo técnico), e o texto que o modelo lê depois de marcar.
 *
 * NÃO marca «✓ Consulta pg antecipado» no cartão: esse campo é da equipe, depois de conferir o extrato (a régua de cobrança de Pix lê esse campo).
 */
import { Prisma } from '@prisma/client';
import { logger } from '../lib/logger.js';
import { prisma } from '../lib/prisma.js';
import { enviarTelegramSofia } from '../lib/telegram.js';
import { brl, RESPOSTA_QUE_MARCA, resumoDaLeitura } from '../lib/comprovante-pix.js';
import { recusaCertaDaFranquia } from '../services/spine.service.js';
import type { KommoClient } from '../services/kommo.service.js';
import {
  abrirTarefaParaEquipe,
  DE_OUTRA_NEGOCIACAO,
  RECADO_COMPROVANTE,
  type ComprovanteAceito,
  type ComprovanteRecusado,
  type GanchosDoComprovante,
  type TurnoDoComprovante,
} from './confirmacao-so-com-crm.js';
import type { TraceRecorder } from './trace-recorder.js';

// --- Registro do E2E -------------------------------------------------------------------------------------------------------

export type ResultadoDaReserva =
  /** o E2E era novo (ou era deste mesmo paciente, sem consulta): ficou RESERVADO para esta marcação — pode marcar */
  | 'reservado'
  /** outro cartão já usou ESTE comprovante */
  | 'outro_paciente'
  /** este paciente já tem uma consulta (ou uma marcação em andamento) com ESTE comprovante: a equipe decide se o crédito vale para a nova */
  | 'mesmo_paciente_ja_marcou'
  /** outro cartão — ou este, já com consulta — usou um comprovante do mesmo banco, minuto e valor, com o ID lido diferente: pode ser o mesmo, lido com um caractere trocado */
  | 'parecido_de_outro'
  /** o banco não respondeu: sem registro não há como impedir o reuso */
  | 'indisponivel';

export interface RegistroDeE2E {
  /**
   * Reserva o E2E para ESTA marcação, de forma atômica no banco (vale entre processos): a linha nasce já com `consultaEm` — a hora da
   * consulta que vai ser marcada. Quem chega depois, no mesmo instante ou se o processo cair no meio, a encontra como «já marcou».
   */
  reservar(info: {
    e2e: string;
    unitId: string;
    leadId: number;
    valorCentavos: number;
    favorecido: string | null;
    consultaEm: string;
    /**
     * REMARCAÇÃO com o sinal já pago (`sinal-reaproveitavel.ts`): a data da consulta CANCELADA que este E2E pagou. Se a linha do E2E é deste paciente e ainda tem EXATAMENTE essa data, o comprovante troca de
     * consulta (a antiga não se realizou) e a reserva vale, em vez de `mesmo_paciente_ja_marcou`. Ausente = o comprovante nunca marca duas consultas, como sempre.
     */
    reaproveitaDaConsultaEm?: string | null;
  }): Promise<ResultadoDaReserva>;
  /** A linha do E2E (para a decisão de reaproveitar o sinal), ou `null`; o banco fora do ar também é `null` (nada é reaproveitado). */
  linhaDoE2E?(e2e: string): Promise<{ unitId: string; kommoLeadId: number; consultaEm: string | null } | null>;
  concluir(e2e: string, info: { idSchedule: number | null; consultaEm: string | null }): Promise<void>;
  /** A franquia não marcou (horário ocupado, erro): desfaz a reserva, o comprovante volta a valer para a nova tentativa DESTE paciente. */
  liberar(e2e: string): Promise<void>;
}

/** `E` + ISPB + data/hora: a parte do E2E que já identifica banco e minuto. */
const PREFIXO = 21;
/** Quantos dos 11 caracteres finais podem diferir para o ID ainda ser tido como «o mesmo lido com erro» (a visão troca `l`/`I`, `0`/`O`). */
const ERROS_DE_LEITURA = 3;

function diferencas(a: string, b: string): number {
  if (a.length !== b.length) return Infinity;
  let n = 0;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) n++;
  return n;
}

/** O E2E é comparado sem caixa: ler `l` por `I` ou `o` por `O` não pode abrir um segundo uso do mesmo comprovante. */
export const chaveDoE2E = (e2e: string) => e2e.trim().toUpperCase();

/** O pedaço do Prisma que o registro usa (os testes passam um banco de mentira). */
export type BancoDeComprovantes = Pick<typeof prisma, 'comprovantePixUsado'>;

type Linha = { unitId: string; kommoLeadId: number; idSchedule: number | null; consultaEm: string | null };
/** «Já marcou» = há consulta com este comprovante, ou uma marcação reservou a hora dela. */
const jaMarcou = (r: Pick<Linha, 'idSchedule' | 'consultaEm'>) => r.idSchedule !== null || r.consultaEm !== null;

export function criarRegistroNoBanco(db: BancoDeComprovantes = prisma): RegistroDeE2E {
  return {
    async reservar({ e2e, unitId, leadId, valorCentavos, favorecido, consultaEm, reaproveitaDaConsultaEm }) {
      const chave = chaveDoE2E(e2e);
      const meu = (r: Pick<Linha, 'unitId' | 'kommoLeadId'>) => r.unitId === unitId && r.kommoLeadId === leadId;
      try {
        // o MESMO E2E, qualquer que seja o valor lido (a visão pode errar o valor numa segunda leitura da mesma imagem)
        const igual = await db.comprovantePixUsado.findUnique({ where: { e2e: chave }, select: { e2e: true, unitId: true, kommoLeadId: true, idSchedule: true, consultaEm: true } });
        if (igual) {
          // o sinal de uma consulta CANCELADA vale para a nova (só deste paciente, e só se a linha ainda é a da consulta que a Sofia provou cancelada): a troca é um UPDATE condicional na data antiga
          if (meu(igual) && jaMarcou(igual) && reaproveitaDaConsultaEm && igual.consultaEm === reaproveitaDaConsultaEm) {
            const trocou = await db.comprovantePixUsado.updateMany({ where: { e2e: chave, consultaEm: reaproveitaDaConsultaEm }, data: { consultaEm, idSchedule: null } });
            return trocou.count === 1 ? 'reservado' : 'mesmo_paciente_ja_marcou';
          }
          if (!meu(igual) || jaMarcou(igual)) return meu(igual) ? 'mesmo_paciente_ja_marcou' : 'outro_paciente';
          // meu, sem consulta (uma tentativa anterior foi desfeita): a reserva é um UPDATE condicional — só uma chamada o ganha
          const ganhou = await db.comprovantePixUsado.updateMany({ where: { e2e: chave, consultaEm: null, idSchedule: null }, data: { consultaEm } });
          return ganhou.count === 1 ? 'reservado' : 'mesmo_paciente_ja_marcou';
        }
        // mesmo banco, minuto e valor, e o final do ID quase igual: o mesmo comprovante lido com erro. De OUTRO cartão, ou do próprio paciente
        // que já tem consulta com ele (reenviar a mesma imagem e ler um caractere diferente não pode abrir um segundo uso)
        const parecidos = await db.comprovantePixUsado.findMany({
          where: { e2e: { startsWith: chave.slice(0, PREFIXO) }, valorCentavos },
          select: { e2e: true, unitId: true, kommoLeadId: true, idSchedule: true, consultaEm: true },
        });
        const quaseIgual = (r: { e2e: string }) => diferencas(r.e2e.slice(PREFIXO), chave.slice(PREFIXO)) <= ERROS_DE_LEITURA;
        if (parecidos.some((r) => (!meu(r) || jaMarcou(r)) && quaseIgual(r))) return 'parecido_de_outro';
        // do PRÓPRIO paciente, ainda sem consulta (uma tentativa anterior foi desfeita), lido agora com um caractere diferente: é o mesmo Pix.
        // Assume a linha dele, com o ID como foi lido agora, em vez de criar uma segunda (que abriria um segundo uso do mesmo comprovante)
        const livre = parecidos.find((r) => meu(r) && !jaMarcou(r) && quaseIgual(r));
        if (livre) {
          try {
            const ganhou = await db.comprovantePixUsado.updateMany({ where: { e2e: livre.e2e, consultaEm: null, idSchedule: null }, data: { e2e: chave, consultaEm } });
            return ganhou.count === 1 ? 'reservado' : 'mesmo_paciente_ja_marcou';
          } catch (err) {
            // outra chamada do mesmo paciente já criou/renomeou a linha com este ID ao mesmo tempo: a unicidade decidiu
            if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') return 'mesmo_paciente_ja_marcou';
            throw err;
          }
        }
        try {
          await db.comprovantePixUsado.create({ data: { e2e: chave, unitId, kommoLeadId: leadId, valorCentavos, favorecido, consultaEm } });
        } catch (err) {
          // duas conversas com o mesmo comprovante ao mesmo tempo: a unicidade do banco decide quem ficou
          if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
            const dono = await db.comprovantePixUsado.findUnique({ where: { e2e: chave }, select: { unitId: true, kommoLeadId: true } });
            return dono && meu(dono) ? 'mesmo_paciente_ja_marcou' : 'outro_paciente';
          }
          throw err;
        }
        return 'reservado';
      } catch (err) {
        logger.error({ err: String(err), unitId, leadId }, 'comprovante: registro do E2E indisponível — a consulta NÃO é marcada por comprovante');
        return 'indisponivel';
      }
    },
    async linhaDoE2E(e2e) {
      try {
        const r = await db.comprovantePixUsado.findUnique({ where: { e2e: chaveDoE2E(e2e) }, select: { unitId: true, kommoLeadId: true, consultaEm: true } });
        return r ? { unitId: r.unitId, kommoLeadId: r.kommoLeadId, consultaEm: r.consultaEm } : null;
      } catch (err) {
        logger.warn({ err: String(err) }, 'comprovante: não consegui ler a linha do E2E — o sinal não é reaproveitado');
        return null;
      }
    },
    async concluir(e2e, info) {
      await db.comprovantePixUsado.updateMany({ where: { e2e: chaveDoE2E(e2e) }, data: { idSchedule: info.idSchedule, consultaEm: info.consultaEm } });
    },
    async liberar(e2e) {
      await db.comprovantePixUsado.updateMany({ where: { e2e: chaveDoE2E(e2e), idSchedule: null }, data: { consultaEm: null } });
    },
  };
}

export const registroNoBanco: RegistroDeE2E = criarRegistroNoBanco();

async function idDaConsultaNoVinculo(unitId: string, leadId: number): Promise<number | null> {
  const v = await prisma.spineLeadLink.findUnique({ where: { unitId_kommoLeadId: { unitId, kommoLeadId: leadId } }, select: { spineIdSchedule: true } });
  return v?.spineIdSchedule ?? null;
}

// --- Textos ----------------------------------------------------------------------------------------------------------------

const dataBR = (iso: string) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}`;

/** O que o modelo lê depois de marcar pelo comprovante (some-se ao «Consulta marcada para…», que fica na frente). */
export const ADENDO_DA_MARCACAO_POR_COMPROVANTE =
  ' O COMPROVANTE do Pix da taxa chegou e foi conferido (favorecido, valor e código da transação): a consulta está CONFIRMADA e a taxa de reserva já está paga. ' +
  'Na mensagem de confirmação diga que RECEBEU O COMPROVANTE e que a consulta está confirmada, e use a linha de valor «R$ … no total — R$ … antecipado (já pago, garante o horário) + R$ … no dia». ' +
  'NÃO envie a chave Pix, NÃO peça pagamento nem comprovante e NÃO escreva «pagamento confirmado», «Pix aprovado» nem «o Pix caiu»: o dinheiro quem confere é a equipe, no extrato.';

/** A frase da tarefa «Conferir no extrato». */
export function textoDaTarefaDoExtrato(a: ComprovanteAceito, args: { data: string; hora: string }, nomeDoCartao: string | null): string {
  const de = a.pagador ?? nomeDoCartao ?? 'o paciente';
  return (
    `CONFERIR NO EXTRATO o Pix de ${brl(a.valor)} de ${de} — consulta JÁ lançada pela IA para ${dataBR(args.data)} às ${args.hora}. ` +
    `A imagem do comprovante não prova o pagamento, só o extrato prova. Se o Pix caiu: marque «✓ Consulta pg antecipado» no cartão. ` +
    `Se NÃO caiu: desmarque a consulta e fale com o paciente (a consulta está ocupando o horário). ` +
    `Comprovante: ${resumoDaLeitura(a.dados)}`
  );
}

/** Texto técnico para a tarefa da recusa. */
export function detalheDaRecusa(r: ComprovanteRecusado): string {
  return `a conferência automática NÃO aceitou o comprovante (${r.codigo}): ${r.motivo}. Lido: ${resumoDaLeitura(r.dados)}`;
}

/**
 * O que ficou por avisar à equipe no fim do turno em que chegou um comprovante, quando a consulta NÃO foi marcada por ele (a tarefa
 * «conferir no extrato» sai de dentro da ferramenta, ao marcar). Como no main, comprovante que chega nunca fica sem ninguém saber:
 *  - o código recusou, ou é de outra negociação → tarefa da recusa (motivo técnico);
 *  - o código ACEITOU mas a Sofia ainda combina o dia (e o paciente pode sumir), ou não há leitura guardada → tarefa «conferir comprovante».
 * `null` = nada a abrir (não veio comprovante neste turno, a consulta foi marcada por ele, ou a tarefa da recusa já saiu).
 */
export type TarefaQueFicou =
  | { tipo: 'recusa'; rejeicao: ComprovanteRecusado }
  /** `marcaSozinha`: o código aceitou o comprovante e a Sofia ainda marca a consulta (falta o nome, ou o dia): a equipe NÃO lança por ela */
  | { tipo: 'conferir'; detalhe: string; marcaSozinha?: boolean }
  | null;

export function tarefaDoComprovanteQueFicou(turno: TurnoDoComprovante & { tarefaDaRecusaAberta?: boolean }, consultaNoCrm = false): TarefaQueFicou {
  if (!turno.noTurno || turno.marcouPorComprovante || turno.tarefaDaRecusaAberta) return null;
  const a = turno.analise;
  if (a?.falha) return { tipo: 'recusa', rejeicao: a.falha };
  if (a && !a.temComprovante && a.deOutraNegociacao > 0) return { tipo: 'recusa', rejeicao: DE_OUTRA_NEGOCIACAO };
  return {
    tipo: 'conferir',
    marcaSozinha: !!a?.aceito && !consultaNoCrm,
    detalhe: a?.aceito
      ? consultaNoCrm
        ? `o código ACEITOU o comprovante (${resumoDaLeitura(a.aceito.dados)}), mas o paciente já tem consulta no CRM (marcada antes, pela equipe ou pela IA) e este comprovante não a marcou: conferir no extrato se o Pix caiu`
        : `o código ACEITOU o comprovante (${resumoDaLeitura(a.aceito.dados)}), mas a consulta ainda NÃO foi marcada por ele: a Sofia ainda conclui o cadastro ou combina o horário com o paciente e marca sozinha quando ele responder. ` +
          'Esta tarefa vence em 1 h: se nessa hora o cartão AINDA estiver sem consulta, lançar o horário combinado na conversa (e conferir o extrato)'
      : 'não há leitura em campos guardada para este comprovante (a leitura falhou, ou o texto não veio de uma imagem lida pelo servidor): conferir',
  };
}

// --- Os ganchos da trava ---------------------------------------------------------------------------------------------------

export interface ContextoDosGanchos {
  unit: { id: string; slug: string };
  /** o lead DA CONVERSA (o `leadId` que o modelo escreve pode estar errado: `fixarLeadDaConversa` roda por dentro desta trava) */
  leadId: number | undefined;
  kommo: Pick<KommoClient, 'createTask' | 'getLead'> | undefined;
  recorder: Pick<TraceRecorder, 'step'>;
  /** o estado do turno: os ganchos marcam `tarefaDaRecusaAberta` para o grafo não abrir a tarefa genérica por cima */
  turno: TurnoDoComprovante & { tarefaDaRecusaAberta?: boolean };
  registro?: RegistroDeE2E;
  /** o id da consulta que `agendar_consulta` gravou no vínculo do lead (injetável nos testes) */
  lerIdDaConsulta?: (unitId: string, leadId: number) => Promise<number | null>;
  alertar?: (texto: string) => Promise<unknown>;
  /** injetável nos testes */
  abrirTarefa?: typeof abrirTarefaParaEquipe;
}

/** O que `agendar_consulta` devolve quando `createSchedule` falhou (agenda-tools.ts, «Não consegui marcar às HH (ERRO). PARE AQUI…»): captura o ERRO. */
const RESPOSTA_DE_ERRO_AO_CRIAR = /^Não consegui marcar às \S+ \(([\s\S]*?)\)\. PARE AQUI/;

const NAO_MARCOU =
  'A consulta NÃO foi marcada. NÃO chame agendar_consulta de novo neste turno e NÃO diga que está confirmada, agendada, reservada ou garantida, nem que o pagamento foi confirmado. ';

/** O que o modelo lê quando o comprovante vai para a equipe: o recado de sempre, sem prometer nada além de «a equipe confere». */
const TEXTO_PARA_EQUIPE = (motivo: string) =>
  `RECUSADO: não consegui usar o comprovante que o paciente mandou (motivo técnico, NÃO cite ao paciente: ${motivo}). ${NAO_MARCOU}A equipe confere e confirma. ` +
  `Responda ao paciente só isto, com as suas palavras: "${RECADO_COMPROVANTE}"`;

export function criarGanchosDaTaxa(ctx: ContextoDosGanchos): GanchosDoComprovante {
  const registro = ctx.registro ?? registroNoBanco;
  const abrir = ctx.abrirTarefa ?? abrirTarefaParaEquipe;
  const alertar = ctx.alertar ?? ((t: string) => enviarTelegramSofia(t));

  const recusado = (
    aceito: ComprovanteAceito,
    destino: 'reenviar' | 'equipe',
    codigo: 'e2e_ja_usado' | 'e2e_do_mesmo_paciente' | 'registro_indisponivel',
    motivo: string,
    texto: string,
  ) => ({
    libera: false as const,
    titulo: `agendar_consulta recusado — reserva sem pagamento: comprovante não aceito (${codigo}) — ${motivo}`,
    texto,
    rejeicao: { ok: false as const, destino, codigo, motivo, dados: aceito.dados },
  });

  return {
    async antes(aceito, args) {
      if (!ctx.leadId) {
        const motivo = 'a conversa não tem lead: sem como registrar o comprovante';
        return recusado(aceito, 'equipe', 'registro_indisponivel', motivo, TEXTO_PARA_EQUIPE(motivo));
      }
      const r = await registro.reservar({
        e2e: aceito.e2e,
        unitId: ctx.unit.id,
        leadId: ctx.leadId,
        valorCentavos: Math.round(aceito.valor * 100),
        favorecido: aceito.favorecido,
        consultaEm: `${String(args.data ?? '')}T${String(args.hora ?? '')}`,
        // o sinal de uma consulta cancelada (provado por `sinal-reaproveitavel.ts` antes de a análise aceitar): a reserva troca a linha do E2E para a consulta nova
        reaproveitaDaConsultaEm: aceito.reaproveitado ? (ctx.turno.reuso?.consultaEm ?? null) : null,
      });
      if (r === 'reservado') return { libera: true as const };

      if (r === 'outro_paciente') {
        // Pode ser um print repassado, ou o mesmo paciente com o cartão do Kommo duplicado: pedir «outro comprovante» a quem já pagou seria
        // injusto. Ninguém ganha consulta por ele; a equipe vê o motivo na tarefa e decide.
        const motivo = 'este comprovante (mesmo ID da transação) já foi usado em outro cartão/conversa: print repassado, ou o mesmo paciente com o cartão do Kommo duplicado';
        return recusado(aceito, 'equipe', 'e2e_ja_usado', motivo, TEXTO_PARA_EQUIPE(motivo));
      }
      if (r === 'indisponivel') {
        const motivo = 'o registro de comprovantes não respondeu: sem ele não há como impedir o mesmo comprovante em duas consultas';
        return recusado(aceito, 'equipe', 'registro_indisponivel', motivo, TEXTO_PARA_EQUIPE(motivo));
      }
      // mesmo paciente que já marcou uma consulta com este comprovante, ou um comprovante parecido demais com o de outro: a equipe decide
      const motivo =
        r === 'mesmo_paciente_ja_marcou'
          ? 'este comprovante já pagou uma consulta deste paciente que foi marcada antes (a equipe decide se o crédito vale para a nova)'
          : 'já existe consulta (deste ou de outro cartão) paga por um comprovante do mesmo banco, minuto e valor, com o ID diferente por poucos caracteres (pode ser o mesmo comprovante lido com um caractere trocado)';
      return recusado(aceito, 'equipe', 'e2e_do_mesmo_paciente', motivo, TEXTO_PARA_EQUIPE(motivo));
    },

    async depois(aceito, args, resultado) {
      const marcou = RESPOSTA_QUE_MARCA.test(resultado.trim());
      if (!marcou) {
        // «Não consegui marcar às HH (ERRO)…» = `createSchedule` devolveu !ok. Recusa CERTA (4xx — «409 horário indisponível» —, trava de
        // escrita, sem token, data inválida) e as recusas de antes de criar (horário ocupado, fora da grade, cadastro, feriado…): a reserva é
        // desfeita e o comprovante segue valendo, para este paciente, em outro horário. Só quando o erro é INCERTO (timeout, rede, 5xx, 408,
        // 429) a franquia pode ter criado a consulta antes de falhar: a reserva FICA e a equipe decide.
        // Se a resposta diz «Não consegui marcar» mas o texto mudou e o erro não se lê, é INCERTO: na dúvida a reserva fica.
        const erroAoCriar = RESPOSTA_DE_ERRO_AO_CRIAR.exec(resultado.trim())?.[1];
        const falhouAoCriar = /^Não consegui marcar/.test(resultado.trim());
        if (falhouAoCriar && (erroAoCriar === undefined || !recusaCertaDaFranquia(erroAoCriar))) {
          logger.warn({ e2e: aceito.e2e, unit: ctx.unit.slug, leadId: ctx.leadId, erro: erroAoCriar }, 'comprovante: erro incerto ao criar a consulta na franquia — o E2E fica reservado, a equipe decide');
        } else {
          await registro.liberar(aceito.e2e).catch((err) => logger.warn({ err: String(err) }, 'comprovante: não consegui desfazer a reserva do E2E'));
        }
        return resultado;
      }
      const data = String(args.data ?? '');
      const hora = String(args.hora ?? '');
      const leadId = ctx.leadId;

      // Completa o registro com a consulta ANTES de devolver (o vínculo foi gravado por agendar_consulta antes de ela responder): a
      // próxima tentativa com o mesmo comprovante já o encontra como «usado numa consulta».
      try {
        const idSchedule = leadId ? await (ctx.lerIdDaConsulta ?? idDaConsultaNoVinculo)(ctx.unit.id, leadId).catch(() => null) : null;
        await registro.concluir(aceito.e2e, { idSchedule, consultaEm: `${data}T${hora}` });
      } catch (err) {
        logger.warn({ err: String(err), leadId }, 'comprovante: não consegui completar o registro do E2E');
      }

      // A tarefa «Conferir no extrato». Sem ela ninguém sabe que um Pix não conferido segurou um horário: se não sair, o João é avisado.
      let saiu = false;
      let alertado = false; // `abrirTarefaParaEquipe` já avisa o João quando a tarefa falha
      if (ctx.kommo && leadId) {
        const r = await abrir({
          slug: ctx.unit.slug,
          unitId: ctx.unit.id,
          leadId,
          kommo: ctx.kommo,
          recorder: ctx.recorder,
          motivo: 'conferir_extrato',
          chaveExtra: chaveDoE2E(aceito.e2e),
          // o nome do cartão chega da leitura do cartão que a própria tarefa já faz (uma ida só ao Kommo)
          detalhe: (nome) => textoDaTarefaDoExtrato(aceito, { data, hora }, nome),
          alertar,
        });
        saiu = r !== 'falhou';
        alertado = !saiu;
      }
      if (!saiu && !alertado) {
        await alertar(
          `⚠️ ${ctx.unit.slug} — a IA MARCOU a consulta ${data} ${hora} pelo comprovante de Pix de ${brl(aceito.valor)} (lead ${leadId ?? '?'}, ID ${aceito.e2e}) e a tarefa «conferir no extrato» NÃO foi aberta. Conferir o Pix à mão.`,
        ).catch(() => undefined);
      }
      await ctx.recorder.step({
        kind: 'KOMMO_ACTION',
        title: `🧾 Consulta marcada pelo comprovante de ${brl(aceito.valor)} (ID ${aceito.e2e}) — tarefa «conferir no extrato» ${saiu ? 'aberta' : 'NÃO aberta'}`,
        payload: { leadId, data, hora, valor: aceito.valor, e2e: aceito.e2e, favorecido: aceito.favorecido, porDocumento: aceito.porDocumento, porNome: aceito.porNome, leitura: aceito.dados },
      });
      return resultado + ADENDO_DA_MARCACAO_POR_COMPROVANTE;
    },

    async aoFalhar(aceito) {
      // `agendar_consulta` LANÇOU erro (timeout, queda): não dá para saber se a franquia criou a consulta antes do erro. A reserva do E2E
      // FICA — a nova tentativa vai para a equipe, que vê no CRM; liberar poderia pôr duas consultas no mesmo Pix. (Quem desfaz a reserva é
      // só a resposta clara de que não marcou: horário ocupado, recusa da franquia — ver `depois`.)
      logger.warn({ e2e: aceito.e2e, unit: ctx.unit.slug, leadId: ctx.leadId }, 'comprovante: agendar_consulta lançou erro com o E2E reservado — fica reservado, a equipe decide');
    },

    async aoRecusar(rejeicao) {
      if (!ctx.kommo || !ctx.leadId) return;
      ctx.turno.tarefaDaRecusaAberta = true;
      await abrir({
        slug: ctx.unit.slug,
        unitId: ctx.unit.id,
        leadId: ctx.leadId,
        kommo: ctx.kommo,
        recorder: ctx.recorder,
        // `equipe` = não dá para verificar e o paciente ouviu «a equipe confere»: é a tarefa de sempre. `reenviar` = o paciente foi
        // convidado a mandar outro: a tarefa só informa, com o motivo técnico.
        motivo: rejeicao.destino === 'equipe' ? 'comprovante' : 'comprovante_recusado',
        // outro motivo na segunda tentativa (valor errado e depois favorecido errado) é outra tarefa; o MESMO motivo em rajada, não
        chaveExtra: rejeicao.codigo,
        detalhe: detalheDaRecusa(rejeicao),
        alertar,
      });
    },
  };
}
