/**
 * Quem escreve NÃO é paciente: candidato a vaga, currículo, vídeo de apresentação (decisão do João, 04/11/2026, todas as unidades).
 *
 * O cartão sai do funil de pacientes, decidido no CÓDIGO (a ferramenta `marcar_nao_paciente` chama isto):
 *  1. etiqueta CURRÍCULO + a etiqueta de "não contatar" da conta (NO_FOLLOW_UP): os gatilhos de PERDIDO do Kommo leem a
 *     condição no evento, então as duas entram ANTES de mudar a etapa — sem isso a régua de recuperação mandaria
 *     "sentimos sua falta" a quem só queria uma vaga;
 *  2. "⊘ Motivo do não agendamento" = "Não é paciente (currículo)", resolvido pelo NOME do campo e pelo NOME da opção
 *     (o id da opção é diferente em cada conta). Conta sem o campo ou sem a opção (Salto, laboratório): NÃO grava nenhum
 *     outro motivo no lugar, só registra no log e na nota do cartão;
 *  3. PERDIDO do funil COMERCIAL da conta, no MESMO PATCH que grava o motivo: `(pipeline_id, status_id)` juntos, porque o
 *     143 existe em todo funil (no TRATAMENTO é TRATAMENTO CANCELADO) e o `status_id` sozinho cai no funil em que o cartão está;
 *  4. a IA para neste cartão (caixinha "Pausar IA") e a escada de follow-up congela. Não carimba "assumido por humano" nem
 *     `handoffAt`: não é um handoff, e o `handoffAt` armaria a reativação de 30 min.
 *
 * Não passa por nenhuma chave de automação: a movimentação de etapa da IA está desligada em várias unidades, e esta é uma
 * decisão explícita (não é o robô de "parados" nem o `franquia-move`).
 *
 * O que NÃO é candidato fica de fora por trava de código, mesmo que o modelo erre: cartão com consulta futura ou pagamento
 * (trava-perda), em GANHO ou no funil TRATAMENTO é paciente — a ferramenta recusa e nada é escrito.
 *
 * O arquivo do currículo não é tocado: fica na conversa do cartão.
 */
import type { Unit } from '@prisma/client';
import type { KommoClient, KommoLead } from '../services/kommo.service.js';
import { resolveEnumId } from '../services/kommo.service.js';
import { prisma } from './prisma.js';
import { logger } from './logger.js';
import { normalizarNome } from './kommo-schema.js';
import { consultaJaOcorreu, travaDaPerdaAutomatica } from './trava-perda.js';
import { valorDoCampo } from './ponte-fila.js';
import { CAMPO_ID_CLIENT } from './casamento-jornada.js';
import { etiquetaDeNaoContatar } from './sofia-fecha-quente-morno.js';
import { esquecerPausaPropria, registrarPausaPropria } from './pausa-propria.js';
import { CAMPO, motivoDaSdrNoCartao, nomesDoCampo } from './parados.js';
import { FRASE_FORNECEDOR, PERFIL_DO_TIPO, TIPOS_NAO_PACIENTE, type TipoNaoPaciente } from './nao-paciente-tipos.js';

export { TIPOS_NAO_PACIENTE, type TipoNaoPaciente };

export const ETIQUETA_CURRICULO = 'CURRÍCULO';
export const OPCAO_MOTIVO_CURRICULO = 'Não é paciente (currículo)';
export const MOTIVO_DE_PARADA_DO_FOLLOW_UP = 'não é paciente (currículo)';

const GANHO = 142;
const PERDIDO = 143;

type KommoUsado = Pick<
  KommoClient,
  | 'getLead'
  | 'listPipelines'
  | 'listLeadCustomFieldsTyped'
  | 'listLeadTags'
  | 'addTag'
  | 'tagsDoLead'
  | 'setLeadFieldFlag'
  | 'isLeadFieldChecked'
  | 'moverCartao'
  | 'gravarCamposDoLead'
  | 'addLeadNote'
  | 'createTask'
>;

export type SituacaoDoMotivo = 'gravado' | 'sem_campo' | 'sem_opcao' | 'mantido_da_equipe' | 'nao_gravou';

export interface ResultadoNaoPaciente {
  /** o tipo pedido (ausente = `curriculo`, como era antes dos tipos novos) */
  tipo?: TipoNaoPaciente;
  /**
   * `feito`: tudo o que dava foi feito; `ja_estava`: o cartão já estava marcado (nada novo escrito);
   * `parcial`: algum passo falhou (o texto diz qual); `recusado`: o cartão é de paciente (ou de outro funil) — nada foi escrito;
   * `erro`: o Kommo não respondeu na leitura — nada foi escrito e NÃO se sabe se é paciente (a próxima mensagem tenta de novo).
   */
  desfecho: 'feito' | 'ja_estava' | 'parcial' | 'recusado' | 'erro';
  etiquetas: boolean;
  pausada: boolean;
  motivo: SituacaoDoMotivo;
  movido: boolean;
  /** o cartão está em PERDIDO do COMERCIAL (movido agora, ou já estava) */
  emPerdido: boolean;
  /** só em `recusado`: por quê (vai para a IA, em linguagem de bastidor) */
  recusa?: string;
  /** o que deu errado, para o trace e para a nota */
  falhas: string[];
}

export interface PedidoNaoPaciente {
  unit: Pick<Unit, 'id' | 'slug'>;
  kommo: KommoUsado;
  leadId: number;
  tipo: TipoNaoPaciente;
  /** o campo "Pausar IA" da unidade; sem ele a IA não pode ser pausada (vai para a lista de falhas) */
  pausedFieldId: number | null;
  agoraEpoch?: number;
}

function tags(c: Pick<KommoLead, '_embedded'>): string[] {
  return (c._embedded?.tags ?? []).map((t) => t.name);
}

/** O funil COMERCIAL pela mesma regra do resto do sistema (`carregarFunis`): o principal da conta, ou o de nome COMERCIAL. */
export function funilComercial<P extends { id: number; name: string; is_main?: boolean }>(pipes: ReadonlyArray<P>): P | null {
  return pipes.find((p) => p.is_main) ?? pipes.find((p) => normalizarNome(p.name) === normalizarNome('COMERCIAL')) ?? null;
}

/** O PERDIDO do funil: o status 143 (ou, se a conta o listou sem o id esperado, o de nome PERDIDO). */
export function statusPerdidoDoFunil(statuses: ReadonlyArray<{ id: number; name: string }>): number | null {
  return statuses.find((s) => s.id === PERDIDO)?.id ?? statuses.find((s) => normalizarNome(s.name) === 'perdido')?.id ?? null;
}

const recusar = (recusa: string): ResultadoNaoPaciente => ({
  desfecho: 'recusado',
  etiquetas: false,
  pausada: false,
  motivo: 'nao_gravou',
  movido: false,
  emPerdido: false,
  recusa,
  falhas: [],
});

/**
 * Faz tudo. Nunca lança: cada passo falha sozinho e o resultado diz o que de fato aconteceu (quem chama só pode falar o que foi feito).
 * A decisão de ser ou não candidato é do modelo; aqui só se confere que o cartão não é de paciente.
 */
export async function marcarNaoPaciente(p: PedidoNaoPaciente): Promise<ResultadoNaoPaciente> {
  return { ...(await marcarNaoPacienteDoTipo(p)), tipo: p.tipo };
}

async function marcarNaoPacienteDoTipo(p: PedidoNaoPaciente): Promise<ResultadoNaoPaciente> {
  const { unit, kommo, leadId } = p;
  const base = { unit: unit.slug, leadId, tipo: p.tipo };
  const perfil = PERFIL_DO_TIPO[p.tipo];
  const agora = p.agoraEpoch ?? Math.floor(Date.now() / 1000);
  const falhas: string[] = [];

  // 1. O cartão e os funis. Sem eles não dá para provar que não é paciente: não escreve nada.
  let cartao: KommoLead;
  let pipes: Awaited<ReturnType<KommoUsado['listPipelines']>>;
  try {
    [cartao, pipes] = await Promise.all([kommo.getLead(leadId), kommo.listPipelines()]);
  } catch (err) {
    logger.warn({ err: String(err), ...base }, 'nao-paciente: não consegui ler o cartão/funis — nada foi marcado');
    return { ...recusar(''), desfecho: 'erro', recusa: undefined, falhas: [`leitura do cartão: ${String(err)}`] };
  }

  const comercial = funilComercial(pipes);
  const tratamento = pipes.find((x) => normalizarNome(x.name) === normalizarNome('TRATAMENTO')) ?? null;
  if (tratamento && cartao.pipeline_id === tratamento.id) {
    logger.info({ ...base }, 'nao-paciente: o cartão está no funil TRATAMENTO — é paciente, recusei');
    return recusar(`este cartão está no funil TRATAMENTO: é paciente (ou ex-paciente). Não é «${perfil.rotulo}»; siga o atendimento normal.`);
  }
  if (comercial && cartao.pipeline_id !== comercial.id) {
    // RESGATE, pós-venda, qualquer outro funil: a gente não sabe se é paciente recuperado. Só o COMERCIAL é terreno de candidato.
    logger.info({ ...base, pipelineId: cartao.pipeline_id, comercialId: comercial.id }, 'nao-paciente: o cartão não está no funil COMERCIAL — recusei');
    return recusar('este cartão não está no funil COMERCIAL (está em outro funil da conta, onde ficam pacientes). Não marque; siga o atendimento normal.');
  }
  if (cartao.status_id === GANHO) {
    logger.info({ ...base }, 'nao-paciente: o cartão está em GANHO — é paciente, recusei');
    return recusar(`este cartão está em GANHO (já fechou tratamento): é paciente. Não é «${perfil.rotulo}»; siga o atendimento normal.`);
  }
  // Tudo que mostra que a pessoa JÁ É (ou está virando) paciente segura a ferramenta — inclusive Quente/Morno (sem `semTemperatura`):
  // o erro caro é mandar paciente para PERDIDO com a IA calada; o barato é a Sofia atender um candidato como paciente.
  const trava = travaDaPerdaAutomatica(cartao, agora);
  if (trava) {
    logger.info({ ...base, trava: trava.motivo }, 'nao-paciente: o cartão tem consulta, pagamento ou temperatura — é paciente, recusei');
    return recusar(`este cartão está com «${trava.motivo}»: é paciente, não «${perfil.rotulo}». Não marque; siga o atendimento normal.`);
  }
  if (consultaJaOcorreu(cartao)) {
    logger.info({ ...base }, 'nao-paciente: a consulta deste cartão já aconteceu (atendido/não compareceu) — é paciente, recusei');
    return recusar('este cartão já teve consulta (compareceu, foi atendido ou faltou): é paciente. Não marque; siga o atendimento normal.');
  }
  const idClientNoCartao = String(valorDoCampo(cartao.custom_fields_values, CAMPO_ID_CLIENT) ?? '').trim();
  const vinculo = await vinculoComAFranquia(unit.id, leadId);
  if (vinculo === 'erro') {
    return { ...recusar(''), desfecho: 'erro', recusa: undefined, falhas: ['leitura do vínculo com a franquia'] };
  }
  if (vinculo === 'paciente' || idClientNoCartao) {
    logger.info({ ...base, vinculo, idClientNoCartao: !!idClientNoCartao }, 'nao-paciente: o cartão tem vínculo de paciente com a franquia — recusei');
    return recusar('este cartão tem vínculo de paciente na franquia (idClient ou consulta): é paciente. Não marque; siga o atendimento normal.');
  }

  const perdidoComercial = comercial ? statusPerdidoDoFunil(comercial.statuses) : null;
  const jaEstaFechado = !!comercial && perdidoComercial !== null && cartao.pipeline_id === comercial.id && cartao.status_id === perdidoComercial;
  const naoContatar = await etiquetaDeNaoContatar(unit, kommo);
  const etiquetasDoCartao = tags(cartao).map(normalizarNome);
  const jaEtiquetado = [perfil.etiquetaKommo, naoContatar].every((t) => etiquetasDoCartao.includes(normalizarNome(t)));

  // Idempotência: o modelo pode chamar duas vezes no mesmo turno, ou o candidato mandar o vídeo depois do PDF.
  if (jaEstaFechado && jaEtiquetado) {
    const pausada = await pausarIa(p, falhas);
    await pararFollowUp(p, falhas);
    if (!pausada) {
      await kommo
        .createTask({
          leadId,
          text: `${perfil.rotulo} (não é paciente) já marcado, mas a Sofia NÃO conseguiu pausar a IA neste cartão (${falhas.join('; ')}). Marque «Pausar IA» à mão.`,
          completeAt: agora + 3600,
          responsibleUserId: cartao.responsible_user_id,
        })
        .catch((err) => logger.warn({ err: String(err), ...base }, 'nao-paciente: não consegui abrir a tarefa para a equipe'));
    }
    return { desfecho: pausada ? 'ja_estava' : 'parcial', etiquetas: true, pausada, motivo: motivoDaSdrNoCartao(cartao.custom_fields_values) ? 'mantido_da_equipe' : 'nao_gravou', movido: false, emPerdido: true, falhas };
  }

  // a leitura dos campos da conta (com as opções) anda junto com as etiquetas: a resposta ao candidato espera esta ferramenta
  const lendoCampos = kommo.listLeadCustomFieldsTyped().then(
    (v) => ({ v }),
    (e: unknown) => ({ e }),
  );

  // 2. Etiquetas ANTES da etapa. Se não entraram, o cartão NÃO anda: PERDIDO sem a etiqueta dispara a régua de recuperação.
  let etiquetas = false;
  try {
    await kommo.addTag({ leadId, tags: [perfil.etiquetaKommo, naoContatar] });
    etiquetas = true;
    try {
      const guardadas = (await kommo.tagsDoLead(leadId)).map(normalizarNome);
      for (const t of [perfil.etiquetaKommo, naoContatar]) {
        if (!guardadas.includes(normalizarNome(t))) {
          falhas.push(`o Kommo não guardou a etiqueta ${t}`);
          if (t === naoContatar) etiquetas = false;
        }
      }
    } catch (err) {
      logger.warn({ err: String(err), ...base }, 'nao-paciente: não consegui reler as etiquetas (segui com o que o PATCH respondeu)');
    }
  } catch (err) {
    falhas.push(`etiquetas: ${String(err)}`);
    logger.error({ err: String(err), ...base }, 'nao-paciente: não consegui etiquetar — o cartão não foi movido');
  }

  // 3. Para a IA (depois das etiquetas, antes de mexer na etapa: a conversa não pode seguir enquanto o cartão anda).
  const pausada = await pausarIa(p, falhas);
  await pararFollowUp(p, falhas);

  // 4. O motivo, pelo NOME do campo e da opção. Nunca grava outra coisa no lugar.
  let motivo: SituacaoDoMotivo = 'nao_gravou';
  /** o motivo foi achado e está pronto para ir; só vira `gravado` depois de o Kommo aceitar o PATCH que o leva */
  let motivoPronto = false;
  let opcaoDoMotivo = perfil.motivosKommo[0];
  let campos: Array<{ field_id: number; values: Array<Record<string, unknown>> }> | undefined;
  try {
    const lido = await lendoCampos;
    if ('e' in lido) throw lido.e;
    const todos = lido.v;
    const nomesDoMotivo = new Set(nomesDoCampo(CAMPO.MOTIVO_NAO_AGENDAMENTO).map(normalizarNome));
    const doMotivo = todos.filter((c) => nomesDoMotivo.has(normalizarNome(c.name)) && (c.type === 'select' || c.type === 'radiobutton'));
    if (doMotivo.length === 0) {
      motivo = 'sem_campo';
      logger.warn({ ...base, campo: CAMPO.MOTIVO_NAO_AGENDAMENTO }, 'nao-paciente: esta conta não tem o campo do motivo — o cartão vai a PERDIDO sem motivo gravado');
    } else {
      const achado = doMotivo
        .flatMap((c) => perfil.motivosKommo.map((opcao) => ({ campo: c, opcao, enumId: resolveEnumId(opcao, c.enums ?? []) })))
        .find((x) => x.enumId !== null);
      if (!achado) {
        motivo = 'sem_opcao';
        logger.warn({ ...base, campo: CAMPO.MOTIVO_NAO_AGENDAMENTO, opcoes: perfil.motivosKommo }, 'nao-paciente: esta conta não tem a opção do motivo — nenhum outro motivo foi gravado no lugar');
      } else if (jaEstaFechado && motivoDaSdrNoCartao(cartao.custom_fields_values)) {
        motivo = 'mantido_da_equipe'; // a equipe já fechou e escreveu o motivo dela
      } else {
        campos = [{ field_id: achado.campo.id, values: [{ enum_id: achado.enumId as number }] }];
        opcaoDoMotivo = achado.opcao;
        motivoPronto = true;
      }
    }
  } catch (err) {
    falhas.push(`motivo: ${String(err)}`);
    logger.warn({ err: String(err), ...base }, 'nao-paciente: não consegui ler os campos da conta — o cartão não leva motivo');
  }

  // 5. PERDIDO do COMERCIAL, com o motivo no mesmo PATCH (se o Kommo recusar o valor, o cartão não anda sem ele).
  let movido = false;
  if (!etiquetas && !jaEstaFechado) {
    falhas.push('cartão não movido: as etiquetas não entraram');
  } else if (!comercial || perdidoComercial === null) {
    falhas.push('cartão não movido: não achei o PERDIDO do funil COMERCIAL desta conta');
    logger.error({ ...base }, 'nao-paciente: a conta não tem funil COMERCIAL/PERDIDO reconhecível');
  } else if (jaEstaFechado) {
    // já estava em PERDIDO (a equipe fechou, ou um robô): só faltava a etiqueta, a pausa e, se não tinha, o motivo
    if (campos) {
      try {
        await kommo.gravarCamposDoLead(leadId, campos);
        motivo = 'gravado';
      } catch (err) {
        falhas.push(`motivo: ${String(err)}`);
        logger.error({ err: String(err), ...base }, 'nao-paciente: não consegui gravar o motivo no cartão que já estava em PERDIDO');
      }
    }
  } else {
    try {
      await kommo.moverCartao(leadId, { statusId: perdidoComercial, pipelineId: comercial.id, campos });
      movido = true;
      if (motivoPronto) motivo = 'gravado';
    } catch (err) {
      falhas.push(`movimento para PERDIDO: ${String(err)}`);
      logger.error({ err: String(err), ...base, pipelineId: comercial.id, statusId: perdidoComercial }, 'nao-paciente: o Kommo recusou mover para PERDIDO (campo obrigatório no PERDIDO?)');
    }
  }

  // fornecedor e equipe NÃO têm motivo próprio em toda conta (o motivo «Não é paciente (…)» é o do candidato): conta sem o campo/opção = marcação COMPLETA com aviso (já no log),
  // não «parcial» com ERROR no registro (ruído no radar). O candidato segue exigindo o motivo, como sempre.
  const semMotivoNaConta = p.tipo !== 'curriculo' && (motivo === 'sem_opcao' || motivo === 'sem_campo');
  // 6. Rastro no cartão para a equipe; e tarefa se o cartão ficou no funil de pacientes.
  const resumo = [
    `Não é paciente — ${perfil.rotulo} (${p.tipo}): ${perfil.resposta === null ? 'a Sofia não responde e para' : 'a Sofia responde no máximo uma vez e para'}. Etiqueta ${perfil.etiquetaKommo}${etiquetas ? '' : ' (NÃO entrou)'}`,
    motivo === 'gravado'
      ? `motivo «${opcaoDoMotivo}»`
      : motivo === 'mantido_da_equipe'
        ? 'motivo da equipe mantido'
        : `SEM motivo gravado (${motivo === 'sem_campo' ? 'a conta não tem o campo' : motivo === 'sem_opcao' ? `a conta não tem a opção «${perfil.motivosKommo[0]}»` : 'falhou'})`,
    movido || jaEstaFechado ? 'cartão em PERDIDO' : 'cartão NÃO foi movido',
    pausada ? 'IA pausada' : 'IA NÃO foi pausada',
  ].join(' · ');
  await kommo.addLeadNote(leadId, `${resumo}.${p.tipo === 'curriculo' ? ' O arquivo do currículo continua na conversa do cartão.' : ''}`).catch((err) => logger.warn({ err: String(err), ...base }, 'nao-paciente: não consegui deixar a nota'));
  if ((!movido && !jaEstaFechado) || !etiquetas) {
    await kommo
      .createTask({
        leadId,
        text: `${perfil.rotulo} (não é paciente): a Sofia não conseguiu terminar a marcação (${falhas.join('; ') || 'sem detalhe'}). Confira o cartão: etiqueta ${perfil.etiquetaKommo} e NO_FOLLOW_UP, PERDIDO do COMERCIAL${semMotivoNaConta ? '' : ` e o motivo «${perfil.motivosKommo[0]}»`}.`,
        completeAt: agora + 3600,
        responsibleUserId: cartao.responsible_user_id,
      })
      .catch((err) => logger.warn({ err: String(err), ...base }, 'nao-paciente: não consegui abrir a tarefa para a equipe'));
  }

  logger.info({ ...base, etiquetas, pausada, motivo, movido, falhas }, 'nao-paciente: não-paciente tratado');
  const completo = etiquetas && pausada && (movido || jaEstaFechado) && (motivo === 'gravado' || motivo === 'mantido_da_equipe' || semMotivoNaConta) && falhas.length === 0;
  return { desfecho: completo ? 'feito' : 'parcial', etiquetas, pausada, motivo, movido, emPerdido: movido || jaEstaFechado, falhas };
}

/**
 * O cartão está ligado a um PACIENTE da franquia (`spine_lead_links.spine_id_client` ou `spine_id_schedule`)?
 * `spine_id_lead` sozinho NÃO conta: desde 27/10 a IA cadastra como LEAD na franquia todo contato (`cadastro-todo-lead`), candidato
 * incluso — recusar por ele tiraria a regra de quem mais precisa dela. Falha de leitura = `erro` (não se sabe; nada é escrito).
 */
async function vinculoComAFranquia(unitId: string, leadId: number): Promise<'paciente' | 'nenhum' | 'erro'> {
  try {
    const v = await prisma.spineLeadLink.findUnique({
      where: { unitId_kommoLeadId: { unitId, kommoLeadId: leadId } },
      select: { spineIdClient: true, spineIdSchedule: true },
    });
    return v && (v.spineIdClient != null || v.spineIdSchedule != null) ? 'paciente' : 'nenhum';
  } catch (err) {
    logger.warn({ err: String(err), unitId, leadId }, 'nao-paciente: não consegui ler o vínculo com a franquia');
    return 'erro';
  }
}

/** A escada de reengajamento congela: quem pediu vaga não recebe "ainda está aí?". */
async function pararFollowUp(p: PedidoNaoPaciente, falhas: string[]): Promise<void> {
  await prisma.conversation
    .updateMany({ where: { unitId: p.unit.id, leadId: String(p.leadId) }, data: { followUpStoppedReason: PERFIL_DO_TIPO[p.tipo].paradaDoFollowUp } })
    .catch((err) => {
      falhas.push(`follow-up: ${String(err)}`);
      logger.warn({ err: String(err), unit: p.unit.slug, leadId: p.leadId }, 'nao-paciente: não consegui parar a escada de follow-up');
    });
}

/** "Pausar IA" no cartão, com a marca de "fui eu" para a resposta deste turno não ser jogada fora pela trava de antes de enviar. */
async function pausarIa(p: PedidoNaoPaciente, falhas: string[]): Promise<boolean> {
  const { unit, kommo, leadId, pausedFieldId } = p;
  if (!pausedFieldId) {
    falhas.push('a unidade não tem o campo «Pausar IA» configurado');
    logger.error({ unit: unit.slug, leadId }, 'nao-paciente: unidade sem kommoPausedFieldId — a IA não foi pausada');
    return false;
  }
  registrarPausaPropria(unit, leadId);
  try {
    await kommo.setLeadFieldFlag(leadId, pausedFieldId, true);
    return true;
  } catch (err) {
    let pausou = false;
    try {
      pausou = await kommo.isLeadFieldChecked(leadId, pausedFieldId);
    } catch {
      pausou = true; // na dúvida a marca fica: silêncio é o pior caso (mesma regra do pausar_ia)
    }
    if (!pausou) esquecerPausaPropria(unit, leadId);
    falhas.push(`pausa: ${String(err)}`);
    logger.error({ err: String(err), unit: unit.slug, leadId }, 'nao-paciente: não consegui pausar a IA');
    return pausou;
  }
}

/** O que o modelo faz DEPOIS de marcar, por tipo. O fornecedor e a equipe têm o texto decidido pelo código (graph.ts): aqui só se diz o que vai acontecer. */
function falaDoTipo(tipo: TipoNaoPaciente): string {
  if (tipo === 'fornecedor') {
    return `Agora responda EXATAMENTE esta frase, sem acrescentar nem tirar nada: «${FRASE_FORNECEDOR}» Sem pergunta, sem prometer retorno nem prazo, sem falar de consulta, preço ou horário, e sem dizer que "marcou", "etiquetou" ou "fechou" nada.`;
  }
  if (tipo === 'equipe') {
    return 'NÃO escreva nenhuma mensagem a esta pessoa: ela é da equipe/da rede e a conversa fica com a clínica. Termine o turno sem texto (nada de "ok", emoji ou despedida).';
  }
  return (
    'Agora responda UMA frase só ao candidato: agradeça e diga que o recrutamento é tratado pela equipe da clínica — e que o currículo foi recebido, se ele mandou o arquivo ou o vídeo; ' +
    'se só perguntou da vaga e não mandou nada, diga que ele pode mandar o currículo por aqui, que fica com a equipe. ' +
    'Sem pergunta no fim, sem prometer vaga, prazo ou salário, sem falar de consulta, preço ou horário, e sem dizer que "marcou", "etiquetou" ou "fechou" nada.'
  );
}

/** O que a ferramenta devolve ao modelo. Nunca conta a falha ao contato: só diz o que escrever. A marca `[tipo:…]` é lida pelo grafo (`naoPacienteMarcadoNoTurno`). */
export function textoParaOModelo(r: ResultadoNaoPaciente): string {
  const tipo: TipoNaoPaciente = r.tipo ?? 'curriculo';
  const quem = tipo === 'curriculo' ? 'candidato' : PERFIL_DO_TIPO[tipo].rotulo.toLowerCase();
  if (r.desfecho === 'recusado') return `RECUSADO: ${r.recusa}`;
  if (r.desfecho === 'erro') {
    return 'ERRO — não consegui conferir o cartão agora e NADA foi marcado (a IA continua ligada). Atenda a mensagem normalmente, com a pergunta final de sempre; se a pessoa escrever de novo, a ferramenta pode ser chamada de novo.';
  }
  const fala = falaDoTipo(tipo);
  const comMotivo = r.motivo === 'gravado' || r.motivo === 'mantido_da_equipe';
  if (r.desfecho === 'feito') return `OK [tipo:${tipo}] — ${quem} marcado: etiqueta, ${comMotivo ? 'motivo e ' : '(a conta não tem o motivo deste tipo) '}PERDIDO aplicados, IA pausada e follow-up parado. ${fala}`;
  if (r.desfecho === 'ja_estava') return `OK [tipo:${tipo}] — este cartão já estava marcado como ${quem}; a IA segue pausada. ${fala}`;
  const faltou = [
    !r.etiquetas && 'a etiqueta',
    !r.emPerdido && 'a mudança para PERDIDO',
    !r.pausada && 'a pausa da IA',
    r.motivo !== 'gravado' && r.motivo !== 'mantido_da_equipe' && !(tipo !== 'curriculo' && (r.motivo === 'sem_opcao' || r.motivo === 'sem_campo')) && 'o motivo',
  ].filter(Boolean);
  return `PARCIAL [tipo:${tipo}] — faltou: ${faltou.join(', ') || 'um detalhe'} (a nota do cartão registra, e a equipe é avisada por tarefa quando o cartão não saiu do funil); não conte isso ${tipo === 'curriculo' ? 'ao candidato' : 'ao contato'}. ${fala}`;
}
