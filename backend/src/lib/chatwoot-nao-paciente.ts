/**
 * «NÃO É PACIENTE» NO CRM NOVO (Chatwoot, 08/12/2026). Até aqui `marcar_nao_paciente` só existia no Kommo: a Sofia do Chatwoot (`chatwoot-sofia.ts`)
 * não tinha a ferramenta, mas o prompt da rede mandava chamá-la — candidato a vaga virava lead. MEDIDO em produção (conta 1, 30 dias): 10 conversas de
 * candidato, a Sofia respondeu em 3, nenhuma marcada.
 *
 * O que a marcação faz numa conversa (cada passo falha sozinho; o resultado diz o que de fato aconteceu):
 *  1. etiquetas `nao-paciente` + a do tipo (`curriculo` | `fornecedor` | `equipe`) — ANTES da etapa, para a régua nunca ver «Perdido» sem elas;
 *  2. etapa «Perdido» e, quando a conta tem a opção, o motivo («Currículo», «Fornecedor/propaganda»; para a equipe a conta ainda não tem a opção: fica sem motivo);
 *  3. nota privada com o que foi feito e como desfazer. Para fornecedor a nota MENCIONA quem está com a conversa (a gestão): a Sofia prometeu «passar para a gestão».
 *
 * O que a etiqueta `nao-paciente` provoca no resto do sistema (um lugar só cada):
 *  - a Sofia fica calada nesta conversa: `motivoDeNaoResponder` (chatwoot-sofia.ts);
 *  - a régua de follow-up e de retomada não escreve: `ETIQUETAS_QUE_ENCERRAM_O_CONTATO` (chatwoot-regua.ts);
 *  - fora das métricas de lead e do envio de conversão à Meta: `criadaNaJanela` (chatwoot-gestor.ts) e o laço do `chatwoot-capi`;
 *  - «Antes de resolver» não cobra campo: `eventoDeResolucao` (chatwoot-resolver.ts).
 *
 * RECUSA (nada é escrito): conversa de quem já é paciente — etapa de consulta/sessão, funil Tratamento, consulta marcada, vínculo de paciente na franquia.
 * Palpite não vira dado permanente: a marcação é por CONVERSA e se desfaz tirando a etiqueta.
 */
import { prisma } from './prisma.js';
import { logger } from './logger.js';
import { notaComMencao } from './crm-tarefas/regras.js';
import { leadDaConversaChatwoot } from './chatwoot-lead.js';
import { ETIQUETA_NAO_PACIENTE, PERFIL_DO_TIPO, type TipoNaoPaciente } from './nao-paciente-tipos.js';
import { texto, type ConversaLida, type PortaDoChatwoot } from './chatwoot-porta.js';

/**
 * Etapas de quem tem consulta de pé ou já passou por ela. A MESMA lista de `ETAPAS_PROTEGIDAS` (chatwoot-sofia.ts); aqui é cópia só para este arquivo
 * não importar a Sofia (que importa este) — o teste confere que as duas são iguais.
 */
export const ETAPAS_DE_PACIENTE: ReadonlySet<string> = new Set(['Agendado', 'Confirmado', 'Compareceu', 'Pós-consulta', 'Fechou']);

export interface ResultadoNaoPacienteChatwoot {
  desfecho: 'feito' | 'ja_estava' | 'parcial' | 'recusado';
  etiquetas: boolean;
  etapa: boolean;
  /** o motivo gravado, ou null (a conta não tem a opção, ou o passo falhou) */
  motivo: string | null;
  recusa?: string;
  falhas: string[];
}

/** O que mostra que a pessoa JÁ É paciente. Devolve o porquê, ou null. Puro. */
export function porQueEPaciente(lida: Pick<ConversaLida, 'attrs'>): string | null {
  const a = lida.attrs ?? {};
  const etapa = texto(a.etapa);
  if (ETAPAS_DE_PACIENTE.has(etapa)) return `a conversa está em «${etapa}»: tem consulta marcada ou já passou por ela`;
  if (texto(a.funil) === 'Tratamento' || texto(a.etapa_tratamento)) return 'a conversa está no funil Tratamento';
  if (texto(a.data_consulta)) return 'a conversa tem consulta marcada';
  const fechou = texto(a.fechou_tratamento).toLowerCase();
  if (['sim', 'true', '1'].includes(fechou)) return 'a conversa tem tratamento fechado';
  return null;
}

/** O vínculo de paciente na franquia (a mesma conta de `nao-paciente.ts`). `erro` = não se sabe: nada é escrito. */
async function vinculoComAFranquia(unitId: string, conversa: number): Promise<'paciente' | 'nenhum' | 'erro'> {
  try {
    const v = await prisma.spineLeadLink.findUnique({
      where: { unitId_kommoLeadId: { unitId, kommoLeadId: leadDaConversaChatwoot(conversa) } },
      select: { spineIdClient: true, spineIdSchedule: true },
    });
    return v && (v.spineIdClient != null || v.spineIdSchedule != null) ? 'paciente' : 'nenhum';
  } catch (err) {
    logger.warn({ err: String(err), conversa }, 'chatwoot-nao-paciente: não consegui ler o vínculo com a franquia');
    return 'erro';
  }
}

/**
 * A conversa é de quem já é paciente? Devolve a frase da recusa (vai para a IA, em linguagem de bastidor) ou null. Nunca lança.
 * `vinculo` só o teste troca (sem banco).
 */
export async function recusaDeNaoPacienteNoChatwoot(a: {
  unitId: string;
  conversa: number;
  tipo: TipoNaoPaciente;
  lida: Pick<ConversaLida, 'attrs'>;
  vinculo?: () => Promise<'paciente' | 'nenhum' | 'erro'>;
  /** só recusa quando HÁ prova de que é paciente; não conseguir conferir (erro) não recusa — usado ANTES de mandar a frase, onde «não sei» segue o fluxo de antes */
  soSePaciente?: boolean;
}): Promise<string | null> {
  const perfil = PERFIL_DO_TIPO[a.tipo];
  const paciente = porQueEPaciente(a.lida);
  if (paciente) return `${paciente}. É paciente, não «${perfil.rotulo}». Siga o atendimento normal.`;
  const vinculo = await (a.vinculo ?? (() => vinculoComAFranquia(a.unitId, a.conversa)))();
  if (vinculo === 'paciente') return 'esta conversa tem vínculo de paciente na franquia. Não marque; siga o atendimento normal.';
  if (vinculo === 'erro' && a.soSePaciente) return null;
  if (vinculo === 'erro') return 'não consegui conferir se é paciente agora e NADA foi marcado. Siga o atendimento normal.';
  return null;
}

/**
 * Marca a conversa. Nunca lança. `unitId` + `lida` = o que a Sofia já leu; `vinculo` só o teste troca (sem banco).
 */
export async function marcarNaoPacienteNoChatwoot(
  chat: PortaDoChatwoot,
  a: { unitId: string; conversa: number; tipo: TipoNaoPaciente; lida: Pick<ConversaLida, 'attrs' | 'etiquetas'>; vinculo?: () => Promise<'paciente' | 'nenhum' | 'erro'>; /** a frase saiu de fato? `false` = nada foi enviado (a nota não pode dizer que respondeu); ausente = não se sabe */ respondeu?: boolean },
): Promise<ResultadoNaoPacienteChatwoot> {
  const { conversa, tipo } = a;
  const perfil = PERFIL_DO_TIPO[tipo];
  const recusa = await recusaDeNaoPacienteNoChatwoot({ unitId: a.unitId, conversa, tipo, lida: a.lida, vinculo: a.vinculo });
  if (recusa) return { desfecho: 'recusado', etiquetas: false, etapa: false, motivo: null, falhas: [], recusa };

  const falhas: string[] = [];
  const jaTinha = a.lida.etiquetas.includes(ETIQUETA_NAO_PACIENTE) && a.lida.etiquetas.includes(perfil.etiquetaChatwoot);

  // 1. etiquetas ANTES da etapa
  let etiquetas = false;
  try {
    await chat.adicionarEtiquetas(conversa, [ETIQUETA_NAO_PACIENTE, perfil.etiquetaChatwoot]);
    etiquetas = true;
  } catch (err) {
    falhas.push(`etiquetas: ${String(err)}`);
    logger.error({ err: String(err), conversa, tipo }, 'chatwoot-nao-paciente: não consegui etiquetar — a etapa não foi mexida');
  }

  // 2. etapa «Perdido» (e o motivo, só se a conta tiver a opção). Sem as etiquetas a etapa NÃO anda: «Perdido» sem elas dispara a régua de recuperação.
  let etapa = false;
  let motivo: string | null = null;
  if (etiquetas) {
    try {
      const etapas = await chat.valoresDoAtributo('etapa');
      if (!etapas.includes('Perdido')) {
        falhas.push('a conta não tem a etapa «Perdido»');
      } else {
        const motivos = await chat.valoresDoAtributo('motivo_nao_agendamento').catch(() => [] as string[]);
        motivo = perfil.motivosChatwoot.find((m) => motivos.includes(m)) ?? null;
        const mexer: Record<string, unknown> = { etapa: 'Perdido' };
        // a equipe que já escolheu um motivo em «Perdido» não perde o dela
        if (motivo && !texto(a.lida.attrs?.motivo_nao_agendamento)) mexer.motivo_nao_agendamento = motivo;
        else motivo = texto(a.lida.attrs?.motivo_nao_agendamento) || null;
        await chat.gravarAtributos(conversa, mexer);
        etapa = true;
      }
    } catch (err) {
      falhas.push(`etapa: ${String(err)}`);
      logger.error({ err: String(err), conversa, tipo }, 'chatwoot-nao-paciente: não consegui pôr a conversa em «Perdido»');
    }
  }

  // 3. nota privada (fornecedor: menciona quem está com a conversa — a Sofia prometeu «passar para a gestão»)
  const resumo =
    `🚫 Não é paciente — ${perfil.rotulo}. ` +
    `${perfil.resposta === null || a.respondeu === false ? 'A Sofia não respondeu e parou.' : a.respondeu === true ? 'A Sofia respondeu uma vez e parou.' : 'A Sofia responde no máximo uma vez e para.'} ` +
    `Etiquetas ${ETIQUETA_NAO_PACIENTE} + ${perfil.etiquetaChatwoot}${etiquetas ? '' : ' (NÃO entraram)'} · ` +
    `${etapa ? 'etapa «Perdido»' : 'etapa NÃO mudou'}${motivo ? ` · motivo «${motivo}»` : ''}. ` +
    `Se for engano: tire a etiqueta ${ETIQUETA_NAO_PACIENTE} e escolha a etapa certa — a Sofia volta a responder.`;
  try {
    const destino = tipo === 'fornecedor' && !jaTinha && chat.destinoDaPassagem ? await chat.destinoDaPassagem(conversa).catch(() => null) : null;
    await chat.nota(conversa, destino ? notaComMencao(destino, `${resumo} Contato comercial para a gestão da clínica.`) : resumo);
  } catch (err) {
    falhas.push(`nota: ${String(err)}`);
  }

  const completo = etiquetas && etapa && falhas.length === 0;
  logger.info({ conversa, tipo, etiquetas, etapa, motivo, falhas }, 'chatwoot-nao-paciente: conversa marcada');
  return { desfecho: completo ? (jaTinha ? 'ja_estava' : 'feito') : 'parcial', etiquetas, etapa, motivo, falhas };
}
