/**
 * QUEM JÁ É PACIENTE NÃO RECEBE MENSAGEM DE LEAD (Petrópolis, 14/11–02/12/2026; pedido do João: «corrigir os erros que ela apontou e evitar erros assim» NA REDE).
 *
 * A clínica reclamou de mensagem de «lead parado» a quem já tinha feito a consulta (Monique, 16/11: a cutucada «Você conseguiu ouvir o áudio?» no dia
 * seguinte à avaliação; 18:08 a Sofia respondeu como lead novo e ofereceu consulta de R$ 200 com sinal) e de cobrança de Pix a quem já tinha atendido.
 * Cada robô nosso que fala por iniciativa própria (a cutucada depois da equipe, a escada do follow-up, a reabertura pós-handoff) tinha a SUA lista de
 * «quem não receber», e nenhuma cobria «já fez a avaliação» nem «teve alta»: só consulta futura e tratamento ativo. Esta é a lista ÚNICA, atrás de UMA
 * chave (`ja-e-paciente`), no molde de `lembrete-seguro`.
 *
 * Duas fontes, a mais barata primeiro:
 *  - o CARTÃO (de graça: os campos que o sincronizador da franquia espelha): «✓ Situação da consulta» = Atendido, «✓ Compareceu» marcado, tratamento fechado;
 *  - a FRANQUIA (só quem já a consulta pelo telefone, como a cutucada): tratamento ativo, sessão futura, avaliação ATENDIDA nos últimos 60 dias (ou consulta
 *    passada ainda sem baixa, até 7 dias: a mesma conta do `kommo-cortado`), tratamento finalizado (alta) com sessão nos últimos 180 dias.
 * NÃO entram: falta (quem faltou É alvo legítimo da régua de falta) e consulta futura SOZINHA (a escada de Pix existe para quem acabou de marcar).
 *
 * Funções puras: quem lê Kommo e franquia são os workers. Nasce DESLIGADA; «só no papel» anota «pularia (motivo)» sem mudar nada.
 * Caxias e Petrópolis ficam FORA por código (pedido do João), como o `lembrete-seguro`.
 */
import { estadoDaAutomacao, type Estado } from './automacoes-estado.js';
import { UNIDADES_FORA_DAS_FALTAS } from './automacoes.js';
import { CAMPOS_SYNC } from './franquia-sync.js';
import { normalizarNome } from './kommo-schema.js';
import { epochDoValor, valorDoCampo, type CampoDoCartao } from './ponte-fila.js';
import { DIAS_ALTA_RECENTE, DIAS_AVALIACAO_RECENTE, type SinalDaFranquia } from './paciente-em-tratamento.js';

export const ID_JA_E_PACIENTE = 'ja-e-paciente';

export interface MotivoDePaciente {
  codigo: 'atendido' | 'tratamento-fechado' | 'tratamento-ativo' | 'sessao-futura' | 'avaliacao-recente' | 'alta';
  texto: string;
}

/** O estado da chave na unidade; Caxias e Petrópolis valem «desligado» mesmo com `*` ou linha gravada. */
export function estadoDoJaEPaciente(slug: string, env: NodeJS.ProcessEnv = process.env): Estado {
  if (UNIDADES_FORA_DAS_FALTAS.includes(slug)) return 'desligado';
  return estadoDaAutomacao(slug, ID_JA_E_PACIENTE, env.JA_E_PACIENTE_SLUGS);
}

/** O que o cartão precisa mostrar: os campos, como o Kommo devolve. */
export interface CartaoDoPaciente {
  custom_fields_values?: ReadonlyArray<CampoDoCartao> | null;
}

/** Campo preenchido de verdade: nem vazio, nem «false», nem «0», nem «não». */
function preenchido(v: unknown): boolean {
  if (v === undefined || v === null || v === false) return false;
  const s = String(v).trim().toLowerCase();
  return s !== '' && !['false', '0', 'não', 'nao', 'não fechou', 'nao fechou', 'nenhum', 'nenhuma', 'não se aplica', 'nao se aplica', '-', 'n/a'].includes(s);
}

/**
 * Pelo CARTÃO: a consulta já foi ATENDIDA («✓ Situação da consulta» = Atendido, ou «✓ Compareceu» marcado) ou o tratamento foi fechado.
 * Falta («Não compareceu») NÃO é paciente aqui: o sincronizador grava a situação da consulta MAIS RECENTE, e a régua de falta existe para ela.
 *
 * Com `agoraEpoch`, a consulta ATENDIDA há mais de 60 dias (◷ Data da Consulta do cartão) não conta: quem foi avaliado há meses, não fechou nada e
 * volta com dor nova é lead de novo (a mesma janela da franquia); tratamento fechado, 180 dias (a janela da alta). Sem o relógio ou sem a data
 * no cartão, na dúvida conta como paciente.
 */
export function pacienteNoCartao(c: CartaoDoPaciente, agoraEpoch?: number): MotivoDePaciente | null {
  const campos = c.custom_fields_values;
  const data = epochDoValor(valorDoCampo(campos, CAMPOS_SYNC.DATA_CONSULTA));
  const idadeDias = agoraEpoch !== undefined && data !== null ? (agoraEpoch - data) / 86_400 : null;
  if (preenchido(valorDoCampo(campos, CAMPOS_SYNC.TRAT_FECHADO)) || preenchido(valorDoCampo(campos, CAMPOS_SYNC.FECHOU_TRAT))) {
    if (idadeDias !== null && idadeDias > DIAS_ALTA_RECENTE) return null;
    return { codigo: 'tratamento-fechado', texto: 'tratamento já fechado (cartão)' };
  }
  const situacao = normalizarNome(String(valorDoCampo(campos, CAMPOS_SYNC.SITUACAO) ?? ''));
  if (situacao === 'atendido' || preenchido(valorDoCampo(campos, CAMPOS_SYNC.COMPARECEU))) {
    if (idadeDias !== null && idadeDias > DIAS_AVALIACAO_RECENTE) return null;
    return { codigo: 'atendido', texto: 'a consulta já foi feita (cartão: Atendido/Compareceu)' };
  }
  return null;
}

/** Pela FRANQUIA (ficha do paciente): em tratamento, com sessão marcada, avaliado há pouco ou com alta. */
export function pacienteNaFranquia(s: SinalDaFranquia): MotivoDePaciente | null {
  if (s.tipo !== 'paciente') return null;
  if (s.tratamentoAtivo) return { codigo: 'tratamento-ativo', texto: 'tratamento ativo na franquia' };
  if (s.sessaoFutura) return { codigo: 'sessao-futura', texto: 'sessão marcada na franquia' };
  if (s.avaliacaoRecente) return { codigo: 'avaliacao-recente', texto: `consulta feita há pouco na franquia (atendida nos últimos ${DIAS_AVALIACAO_RECENTE} dias, ou passada e ainda sem baixa)` };
  if (s.tratamentoFinalizado) return { codigo: 'alta', texto: `tratamento finalizado (alta) na franquia, com sessão nos últimos ${DIAS_ALTA_RECENTE} dias` };
  return null;
}

/**
 * A decisão de um worker: `bloqueia` = ligado e é paciente (não manda); `anota` = «só no papel» e é paciente (manda como hoje, mas a tela diz
 * «pularia»); os dois nulos = segue. Desligado nunca lê nada.
 */
export function decisaoDaTrava(estado: Estado, motivo: MotivoDePaciente | null): { bloqueia: MotivoDePaciente | null; anota: MotivoDePaciente | null } {
  if (!motivo || estado === 'desligado') return { bloqueia: null, anota: null };
  return estado === 'ligado' ? { bloqueia: motivo, anota: null } : { bloqueia: null, anota: motivo };
}
