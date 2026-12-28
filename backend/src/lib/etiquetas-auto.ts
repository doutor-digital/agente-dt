/**
 * As etiquetas ▶ que a SDR punha à mão, decididas pelo sistema.
 *
 * Pedido do João (06/10/2026): "as etiquetas precisam ser automatizadas, sem depender da SDR". A
 * etiqueta é só o gatilho — quem manda a mensagem é o bot do Kommo amarrado a ela (régua da Serra,
 * no ar na Açailândia desde 07/10). Por isso cada regra aqui confere também se o MODELO da mensagem
 * vai sair inteiro: etiqueta posta com o campo vazio manda "Aqui é , da Doutor Hérnia" pro paciente.
 *
 * As três regras aprovadas:
 *  - ▶ Boas-vindas     — o cartão entrou em GANHO (COMERCIAL). Com o modelo original, espera o
 *                         programa e a próxima sessão estarem no cartão (ele cita os dois); com a
 *                         `_v2` aprovada (sem campo nenhum), põe na hora.
 *  - ▶ Confirmar retorno — RETORNO PÓS-TRATAMENTO com o retorno ("◷ Data da Consulta", que é onde o
 *                         sincronizador da franquia grava) nas próximas 24 h. Em EM TRATAMENTO não:
 *                         ali a véspera da sessão já tem bot próprio.
 *  - ▶ Reativação      — 30 dias em PERDIDO sem conversa. Só quem CRUZA os 30 dias agora
 *                         (janela curta): nunca varre o estoque antigo de uma vez.
 * A ▶ Retomada (ligação não atendida) fica de fora: depende do robô da 3C, parado desde 25/08.
 *
 * Tudo aqui é puro (cartão + relógio → decisão) para testar sem Kommo nem banco.
 */
import { pediuParaNaoReceber, temNaoContatar } from './nao-contatar.js';
import type { KommoLead } from '../services/kommo.service.js';
import { normalizarNome } from './kommo-schema.js';

export const ETIQUETA = {
  BOAS_VINDAS: '▶ Boas-vindas',
  CONFIRMAR_RETORNO: '▶ Confirmar retorno',
  REATIVACAO: '▶ Reativação',
} as const;
export type Etiqueta = (typeof ETIQUETA)[keyof typeof ETIQUETA];

export const CAMPO = {
  PROXIMA_SESSAO: '◷ Próxima sessão',
  DATA_CONSULTA: '◷ Data da Consulta',
  TRATAMENTO_FECHADO: '⚕ Tratamento fechado',
  RESPONSAVEL: '☻ Responsável agendamento',
  OPT_OUT: '✓ Opt-out WhatsApp',
} as const;

/**
 * Lista de TESTE da unidade (`pipelineIntents.etiquetas_teste_leads`, ids de cartão). Com a automação
 * LIGADA e a lista preenchida, só esses cartões recebem a etiqueta de verdade — o resto continua só no
 * papel. Pedido do João (07/10/2026): "só no meu contato pra teste". `null` = sem lista = vale pra todos.
 * Lista malformada vira lista VAZIA (ninguém recebe), nunca "todos": o erro fica do lado de não mandar.
 */
export function leadsDeTeste(pipelineIntents: unknown): Set<number> | null {
  const bruto = (pipelineIntents as Record<string, unknown> | null | undefined)?.[CHAVE_LISTA_TESTE];
  if (bruto === undefined || bruto === null) return null;
  // Só dígitos: "0x1A", "2.8e7" ou `true` não podem virar um id de cartão por acaso.
  const itens = Array.isArray(bruto) ? bruto : String(bruto).split(',');
  return new Set(itens.map((x) => String(x).trim()).filter((x) => /^\d+$/.test(x)).map(Number).filter((n) => n > 0));
}

/**
 * A tela de unidade valida `pipelineIntents` como {chave: inteiro positivo}: a lista de teste vai como UM
 * id (número). Array ou texto com vírgula só por banco — e aí a tela recusa salvar a unidade.
 */
export const CHAVE_LISTA_TESTE = 'etiquetas_teste_leads';

/** Ao clonar unidade a lista de teste NÃO vai junto: os ids são cartões da conta de origem. */
export function semListaDeTeste<T>(pipelineIntents: T): T {
  if (!pipelineIntents || typeof pipelineIntents !== 'object' || Array.isArray(pipelineIntents)) return pipelineIntents;
  const { [CHAVE_LISTA_TESTE]: _fora, ...resto } = pipelineIntents as Record<string, unknown>;
  return resto as T;
}

/** Perdido por não ser caso nosso: reativar seria insistir com quem a SDR já descartou. */
const DESQUALIFICADO = ['Fora do escopo'];
/**
 * "☻ Responsável agendamento" que não é gente: o modelo da Reativação diz "Aqui é {responsável}",
 * e "Aqui é DOUTOR DIGITAL" ou "Aqui é I.A SOFIA" é o mesmo tipo de mensagem quebrada que o vazio.
 */
const RESPONSAVEL_QUE_NAO_E_GENTE = /doutor\s*digital|sofia|^\s*i\.?\s*a\.?\s*$/i;
/** Os dois campos de data que deveriam bater no retorno (tolerância de fuso/arredondamento). */
const TOLERANCIA_DATA_S = 2 * 3600;

const HORA = 3600;
const DIA = 24 * HORA;
/** Até quanto tempo depois de entrar em GANHO ainda vale dar as boas-vindas (campos chegam depois). */
export const JANELA_GANHO_S = 2 * DIA;
export const ANTECEDENCIA_RETORNO_S = DIA;
export const DIAS_REATIVACAO = 30;
/** Quem cruzou os 30 dias há mais que isso é estoque antigo: não entra. */
export const JANELA_REATIVACAO_S = 2 * DIA;

export type Decisao =
  | { tipo: 'coloca'; etiqueta: Etiqueta; chave: string; motivo: string; reaplica?: boolean }
  | {
      tipo: 'pula';
      etiqueta: Etiqueta;
      chave: string;
      motivo: string;
    };

/** Os modelos das etiquetas ▶ que ganharam uma `_v2` sem buraco (07/10/2026, Açailândia). */
export type ModeloSdr = 'sdr_boas_vindas_programa' | 'sdr_confirmacao_retorno' | 'sdr_reativacao_lead_frio';

type Cartao = Pick<KommoLead, 'id' | 'custom_fields_values' | '_embedded' | 'created_at'> & { closed_at?: number | null };

function valor(lead: Cartao, nome: string): unknown {
  const alvo = normalizarNome(nome);
  const c = lead.custom_fields_values?.find((f) => normalizarNome(f.field_name ?? '') === alvo);
  return c?.values?.[0]?.value;
}

function preenchido(lead: Cartao, nome: string): boolean {
  const v = valor(lead, nome);
  return v !== undefined && v !== null && String(v).trim() !== '';
}

/** Data de campo do Kommo: epoch em segundos — aceita ms e ISO por segurança. */
export function epochSeg(v: unknown): number | null {
  if (v == null || v === '') return null;
  const n = typeof v === 'number' ? v : Number(v);
  if (Number.isFinite(n) && n > 0) return n > 1e11 ? Math.floor(n / 1000) : n;
  const t = Date.parse(String(v));
  return Number.isFinite(t) ? Math.floor(t / 1000) : null;
}

function temEtiqueta(lead: Cartao, ...nomes: string[]): boolean {
  const tags = (lead._embedded?.tags ?? []).map((t) => t.name);
  return nomes.some((n) => tags.includes(n));
}

const nomesDasEtiquetas = (lead: Pick<Cartao, '_embedded'>) => (lead._embedded?.tags ?? []).map((t) => t.name);
const marcouOptOut = (lead: Cartao) => /^\s*sim\s*$/i.test(String(valor(lead, CAMPO.OPT_OUT) ?? ''));

/** O cartão diz «não contatar»: etiqueta da lista única (`nao-contatar.ts`) ou o campo «✓ Opt-out WhatsApp» = Sim. Também lido pela régua da Sofia (`follow-up-trava-final.ts`). */
export function optOut(lead: Cartao): boolean {
  return temNaoContatar(nomesDasEtiquetas(lead)) || marcouOptOut(lead);
}

/** O paciente PEDIU para não receber (não perturbar, opt-out, bloqueio): é o que tira também o lembrete de consulta. */
export function pediuParaNaoReceberNoCartao(lead: Cartao): boolean {
  return pediuParaNaoReceber(nomesDasEtiquetas(lead)) || marcouOptOut(lead);
}

const dataBR = (seg: number) =>
  new Date(seg * 1000).toLocaleString('pt-BR', {
    timeZone: 'America/Sao_Paulo',
    day: '2-digit',
    month: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  });

/**
 * Cartão que está em GANHO (COMERCIAL). `null` = não é com esta regra. O modelo original cita o
 * programa e a próxima sessão; a `_v2` ("Sua vaga no programa de tratamento… está confirmada", com a
 * cartilha) não cita campo nenhum.
 */
export function decidirBoasVindas(lead: Cartao, agora: number, modeloV2 = false): Decisao | null {
  const fechou = epochSeg(lead.closed_at);
  if (!fechou || agora - fechou > JANELA_GANHO_S || fechou > agora + HORA) return null;
  if (temEtiqueta(lead, ETIQUETA.BOAS_VINDAS, 'Fluxo · Boas-vindas enviadas')) return null;
  const chave = `boas-vindas:${lead.id}:${fechou}`;
  if (optOut(lead)) return { tipo: 'pula', etiqueta: ETIQUETA.BOAS_VINDAS, chave, motivo: 'paciente pediu para não receber mensagens' };
  const faltam = modeloV2 ? [] : [CAMPO.TRATAMENTO_FECHADO, CAMPO.PROXIMA_SESSAO].filter((c) => !preenchido(lead, c));
  if (faltam.length) {
    return {
      tipo: 'pula',
      etiqueta: ETIQUETA.BOAS_VINDAS,
      chave,
      motivo: `falta ${faltam.join(' e ')} — o modelo sairia com buraco (tenta de novo até 48 h depois do GANHO)`,
    };
  }
  return { tipo: 'coloca', etiqueta: ETIQUETA.BOAS_VINDAS, chave, motivo: `entrou em GANHO em ${dataBR(fechou)}` };
}

/**
 * Cartão em RETORNO PÓS-TRATAMENTO. A data vem de "◷ Data da Consulta" (onde a franquia grava o
 * retorno). O modelo original MOSTRA "◷ Próxima sessão": com ele, só põe a etiqueta quando os dois
 * batem, senão o paciente lê uma data errada ou um buraco. A `_v2` mostra a própria Data da Consulta.
 */
export function decidirConfirmarRetorno(lead: Cartao, agora: number, modeloV2 = false): Decisao | null {
  const quando = epochSeg(valor(lead, CAMPO.DATA_CONSULTA));
  if (!quando || quando <= agora || quando - agora > ANTECEDENCIA_RETORNO_S) return null;
  const chave = `retorno:${lead.id}:${quando}`;
  if (optOut(lead)) return { tipo: 'pula', etiqueta: ETIQUETA.CONFIRMAR_RETORNO, chave, motivo: 'paciente pediu para não receber mensagens' };
  const mostrada = epochSeg(valor(lead, CAMPO.PROXIMA_SESSAO));
  if (!modeloV2 && (!mostrada || Math.abs(mostrada - quando) > TOLERANCIA_DATA_S)) {
    return {
      tipo: 'pula',
      etiqueta: ETIQUETA.CONFIRMAR_RETORNO,
      chave,
      motivo: `retorno em ${dataBR(quando)}, mas o modelo mostra ${CAMPO.PROXIMA_SESSAO} (${mostrada ? dataBR(mostrada) : 'vazio'}) — trocar o modelo para ${CAMPO.DATA_CONSULTA}`,
    };
  }
  return {
    tipo: 'coloca',
    etiqueta: ETIQUETA.CONFIRMAR_RETORNO,
    chave,
    motivo: `retorno em ${dataBR(quando)}`,
    // A etiqueta de um retorno anterior ainda no cartão impediria o gatilho de "etiqueta adicionada".
    reaplica: temEtiqueta(lead, ETIQUETA.CONFIRMAR_RETORNO),
  };
}

type ModeloComStatus = {
  name: string;
  reviews?: ReadonlyArray<{ status?: string }> | null;
  _embedded?: { reviews?: ReadonlyArray<{ status?: string }> | null };
};

/**
 * A unidade já tem a `_v2` deste modelo aprovada na Meta?
 *
 * As `_v2` (07/10/2026) tiram o buraco dos originais: a Reativação diz "a equipe Doutor Digital" em vez
 * de "{responsável}" (decisão do João), a Boas-vindas não cita programa nem data, o retorno mostra a
 * ◷ Data da Consulta. Com a `_v2` APROVADA, assume-se que o bot da etiqueta aponta pra ela — quem cria
 * a v2 numa unidade troca o modelo do bot no mesmo passo. Na dúvida (sem lista), `false`: o lado seguro
 * é pular.
 */
export function temModeloV2(modelos: ReadonlyArray<ModeloComStatus> | null, base: ModeloSdr): boolean {
  if (!modelos || modelos.length === 0) return false;
  // O prefixo é o do ORIGINAL deste modelo na conta (acai_sdr_…). Conta com dois originais (Petrópolis ×
  // Caxias, resto da Imperatriz) é ambígua: não dá pra saber qual bot é desta unidade — pula.
  const original = new RegExp(`^([a-z]+_)${base}$`, 'i');
  const prefixos = [...new Set(modelos.map((m) => original.exec(m.name)?.[1]?.toLowerCase()).filter((p): p is string => !!p))];
  if (prefixos.length !== 1) return false;
  const v2 = new RegExp(`^${prefixos[0]}${base}_v\\d+$`, 'i');
  // Aprovado em TODOS os números da conta: aprovado num e pendente noutro = o bot pode cair no errado.
  // Formato conferido na API real em 07/10/2026: `_embedded.reviews[].status` = "approved" | "review" | …
  const aprovado = (m: ModeloComStatus) => {
    const rs = m._embedded?.reviews ?? m.reviews ?? [];
    return rs.length > 0 && rs.every((r) => String(r.status ?? '').toLowerCase() === 'approved');
  };
  return modelos.some((m) => v2.test(m.name) && aprovado(m));
}

/** As três respostas de uma vez — é isso que o worker guarda, não a lista de modelos. */
export interface ModelosV2 {
  boasVindas: boolean;
  retorno: boolean;
  reativacao: boolean;
}

export function modelosV2(modelos: ReadonlyArray<ModeloComStatus> | null): ModelosV2 {
  return {
    boasVindas: temModeloV2(modelos, 'sdr_boas_vindas_programa'),
    retorno: temModeloV2(modelos, 'sdr_confirmacao_retorno'),
    reativacao: temModeloV2(modelos, 'sdr_reativacao_lead_frio'),
  };
}

export const MOTIVO_NASCEU_EM_PERDIDO = 'o cartão nasceu em PERDIDO (importação/carga) — os 30 dias não são do paciente';

/** O cartão foi criado já em PERDIDO (carga/importação, menos de 1 h antes de fechar): os 30 dias não são do paciente. */
export function nasceuEmPerdido(lead: Pick<KommoLead, 'created_at'>, perdeu: number): boolean {
  const criado = epochSeg(lead.created_at);
  return !!criado && perdeu - criado < HORA;
}

/**
 * O modelo ORIGINAL da Reativação diz "Aqui é {responsável}, da Doutor Hérnia": ☻ Responsável agendamento vazio, ou que não é gente
 * ("Doutor Digital", "I.A SOFIA"), quebra a mensagem. Devolve o motivo, ou null. Não vale quando a unidade tem a `_v2` aprovada.
 */
export function responsavelQueQuebraOModelo(lead: Cartao): string | null {
  const responsavel = String(valor(lead, CAMPO.RESPONSAVEL) ?? '').trim();
  if (!responsavel) return `${CAMPO.RESPONSAVEL} vazio — o modelo sairia "Aqui é , da Doutor Hérnia"`;
  if (RESPONSAVEL_QUE_NAO_E_GENTE.test(responsavel)) return `${CAMPO.RESPONSAVEL} = ${responsavel} — o modelo sairia "Aqui é ${responsavel}, da Doutor Hérnia"`;
  return null;
}

/**
 * Cartão em PERDIDO (COMERCIAL). `ultimaConversa` = última mensagem que o sistema viu com este
 * paciente (epoch s), ou null quando nunca houve conversa pela IA.
 */
export function decidirReativacao(
  lead: Cartao,
  agora: number,
  ultimaConversa: number | null,
  /** a unidade usa a `_v2` com o nome fixo (ver `temModeloV2`) */
  modeloV2 = false,
): Decisao | null {
  const perdeu = epochSeg(lead.closed_at);
  if (!perdeu) return null;
  const desde = agora - perdeu;
  const limite = DIAS_REATIVACAO * DIA;
  if (desde < limite || desde > limite + JANELA_REATIVACAO_S) return null;
  if (temEtiqueta(lead, ETIQUETA.REATIVACAO)) return null;
  const chave = `reativacao:${lead.id}:${perdeu}`;
  if (optOut(lead)) return { tipo: 'pula', etiqueta: ETIQUETA.REATIVACAO, chave, motivo: 'paciente pediu para não receber mensagens' };
  if (temEtiqueta(lead, ...DESQUALIFICADO)) return { tipo: 'pula', etiqueta: ETIQUETA.REATIVACAO, chave, motivo: 'perdido como fora do escopo' };
  if (nasceuEmPerdido(lead, perdeu)) {
    return { tipo: 'pula', etiqueta: ETIQUETA.REATIVACAO, chave, motivo: MOTIVO_NASCEU_EM_PERDIDO };
  }
  if (ultimaConversa && agora - ultimaConversa < limite) {
    return { tipo: 'pula', etiqueta: ETIQUETA.REATIVACAO, chave, motivo: `conversou em ${dataBR(ultimaConversa)}, menos de ${DIAS_REATIVACAO} dias` };
  }
  const semResponsavel = modeloV2 ? null : responsavelQueQuebraOModelo(lead);
  if (semResponsavel) return { tipo: 'pula', etiqueta: ETIQUETA.REATIVACAO, chave, motivo: semResponsavel };
  return { tipo: 'coloca', etiqueta: ETIQUETA.REATIVACAO, chave, motivo: `${DIAS_REATIVACAO} dias em PERDIDO (desde ${dataBR(perdeu)}) sem conversa` };
}
