/**
 * «A Sofia responderia este paciente AGORA?» — para a faixa da conversa no CRM (chatwoot-botao-pausar.ts).
 *
 * A faixa verde «A Sofia está respondendo este paciente» não pode aparecer só porque a conversa não tem a etiqueta de pausa: a Sofia também fica calada
 * para paciente em tratamento, conversa passada para a equipe, clínica pausada, fora do horário dela... A recepção confia na faixa e o paciente ficaria sem
 * resposta. Esta função responde com as MESMAS peças que a Sofia usa para decidir (nenhuma regra copiada aqui):
 *  - `emPausa(unit)`            — a pausa da clínica toda (chatwoot-ia.ts, antes de ler a conversa);
 *  - `foraDoHorarioDaIa(unit)`  — o horário da IA (idem);
 *  - `motivoDeNaoResponder()`   — grupo, contato interno, «Esperando humano», paciente em tratamento (chatwoot-sofia.ts);
 *  - sem telefone               — a Sofia não responde conversa sem telefone (chatwoot-ia.ts).
 * A ORDEM é a de chatwoot-ia.ts (`rodarSofiaDessaConversa`): pausa da clínica → horário → motivo da conversa → telefone. A pausa DESTA conversa (etiqueta
 * `ia-pausada`) NÃO entra aqui: ela tem faixa própria (laranja, com «Devolver para a Sofia»); por isso a conversa é avaliada como se essa etiqueta não
 * existisse — o que sobra é o que continuaria calando a Sofia depois de devolvida.
 *
 * O que só se sabe mexendo no Kommo ou na franquia (cartão ativo no Kommo, Kommo fora do ar, teto diário, tratamento na franquia) NÃO se consulta aqui: vem da ÚLTIMA DECISÃO que a
 * Sofia gravou em `sofia_evento` (`motivoDaDecisaoGravada`, no fim deste arquivo), e só vale enquanto o paciente não escreveu depois dela. «A equipe respondeu» é passageiro e não conta.
 * A faixa nunca chama o Kommo.
 */
import type { Unit } from '@prisma/client';
import type { ConversaLida } from './chatwoot-porta.js';
import { ETIQUETA_PAUSA } from './chatwoot-pausa.js';
import { motivoDeNaoResponder } from './chatwoot-sofia.js';
import { emPausa } from './pausa-unidade.js';
import { foraDoHorarioDaIa } from './chatwoot-horario-da-ia.js';

export type MotivoDaSofiaCalada =
  | 'sem-unidade'
  | 'pausa-da-clinica'
  | 'fora-do-horario'
  | 'grupo'
  | 'interno'
  | 'esperando-humano'
  | 'em-tratamento'
  | 'sem-telefone'
  // da ÚLTIMA DECISÃO gravada (só o Kommo e a franquia sabem; a faixa nunca os consulta): ver `motivoDaDecisaoGravada`
  | 'kommo'
  | 'kommo-indisponivel'
  | 'teto'
  | 'franquia'
  | 'outro';

export interface SofiaCalada {
  motivo: MotivoDaSofiaCalada;
  /** só na pausa da clínica: quando a Sofia volta (ISO) */
  ate: string | null;
  /** só nos motivos que vêm da última decisão gravada: quando a Sofia decidiu isso (ISO) */
  desde?: string | null;
}

const DO_MOTIVO_DA_CONVERSA: Readonly<Record<string, MotivoDaSofiaCalada>> = {
  grupo: 'grupo',
  interno: 'interno',
  'esperando-humano': 'esperando-humano',
  'em-tratamento': 'em-tratamento',
};

/**
 * Por que a Sofia ficaria calada nesta conversa agora (sem contar a pausa da própria conversa)? `null` = ela responderia.
 * `outro` = um motivo novo de `motivoDeNaoResponder` que esta tela ainda não conhece: a faixa diz só «a equipe atende», sem inventar o porquê.
 */
export function porQueASofiaFicaCalada(unit: Unit | null, lida: ConversaLida, agora: Date = new Date()): SofiaCalada | null {
  if (!unit) return { motivo: 'sem-unidade', ate: null };
  if (emPausa(unit, agora)) return { motivo: 'pausa-da-clinica', ate: unit.pausaAte ? unit.pausaAte.toISOString() : null };
  if (foraDoHorarioDaIa(unit, agora)) return { motivo: 'fora-do-horario', ate: null };
  const semAPausaDaConversa: ConversaLida = { ...lida, etiquetas: lida.etiquetas.filter((e) => e !== ETIQUETA_PAUSA) };
  const daConversa = motivoDeNaoResponder(semAPausaDaConversa);
  if (daConversa) return { motivo: DO_MOTIVO_DA_CONVERSA[daConversa] ?? 'outro', ate: null };
  if (!lida.telefone) return { motivo: 'sem-telefone', ate: null };
  return null;
}

// ── o que só o Kommo e a franquia sabem: a ÚLTIMA DECISÃO gravada em `sofia_evento` (a faixa NÃO chama o Kommo) ─────────────────────────────────

/** Uma linha de `sofia_evento` (tipo `decisao`): o desfecho da última rodada em que a Sofia NÃO respondeu. */
export interface DecisaoGravada {
  nome: string | null;
  detalhe: string | null;
  criadoEm: Date;
}

const DO_DESFECHO: Readonly<Record<string, MotivoDaSofiaCalada>> = {
  'cartao-no-kommo': 'kommo',
  'kommo-indisponivel': 'kommo-indisponivel',
  teto: 'teto',
};
// `calada` também grava aqui os motivos que a faixa JÁ calcula ao vivo (grupo, interno, Esperando humano, pausa da conversa, em tratamento): esses não contam como decisão velha;
// sobra o `calada` da franquia («paciente da franquia ... com tratamento ativo»), que só a franquia sabe
const CODIGOS_DA_CONVERSA: ReadonlySet<string> = new Set(['grupo', 'interno', 'esperando-humano', 'ia-pausada', 'em-tratamento']);

/**
 * Esta decisão, SE ainda valesse, calaria a Sofia? `equipe-respondeu` (passageiro), `mudou`, `falhou`, `sem-texto`... não calam: devolvem null.
 * Serve para a rota só ir ao Chatwoot ver a última mensagem do paciente quando há o que conferir.
 */
export function motivoDaDecisao(d: Pick<DecisaoGravada, 'nome' | 'detalhe'> | null): MotivoDaSofiaCalada | null {
  if (!d?.nome) return null;
  const direto = DO_DESFECHO[d.nome];
  if (direto) return direto;
  if (d.nome === 'calada' && d.detalhe && !CODIGOS_DA_CONVERSA.has(d.detalhe)) return 'franquia';
  return null;
}

/**
 * A última decisão da Sofia nesta conversa a calou, e o paciente ainda NÃO escreveu depois dela? Se ele escreveu depois (`pacienteEscreveuEm` > decisão), a Sofia vai
 * decidir de novo com a mensagem nova: a decisão velha não vale (a faixa não fica cinza por um motivo que pode ter acabado). Sem a hora da última mensagem do paciente, vale a decisão.
 */
export function motivoDaDecisaoGravada(d: DecisaoGravada | null, pacienteEscreveuEm: Date | null): SofiaCalada | null {
  const motivo = motivoDaDecisao(d);
  if (!d || !motivo) return null;
  if (pacienteEscreveuEm && pacienteEscreveuEm.getTime() > d.criadoEm.getTime()) return null;
  return { motivo, ate: null, desde: d.criadoEm.toISOString() };
}
