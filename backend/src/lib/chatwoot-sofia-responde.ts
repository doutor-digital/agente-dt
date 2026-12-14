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
 *  - caixa «só equipe»          — `sofiaSoEquipeNaCaixa(caixa)`: a Sofia não responde paciente NESTA caixa, qualquer que seja a conversa (vem antes de tudo, como em `aoChegar`).
 * A ORDEM é a de chatwoot-ia.ts (`rodarSofiaDessaConversa`): pausa da clínica → horário → motivo da conversa → telefone. A pausa DESTA conversa (etiqueta
 * `ia-pausada`) NÃO entra aqui: ela tem faixa própria (laranja, com «Devolver para a Sofia»); por isso a conversa é avaliada como se essa etiqueta não
 * existisse — o que sobra é o que continuaria calando a Sofia depois de devolvida.
 *
 * O que só se sabe mexendo no Kommo ou na franquia (cartão ativo no Kommo, Kommo fora do ar, teto diário, tratamento na franquia) NÃO se consulta aqui: vem das DECISÕES que a
 * Sofia gravou em `sofia_evento` (`decisaoQueVale`, no fim deste arquivo): vale até a Sofia RESPONDER depois ou uma rodada mais nova PASSAR pelo Kommo (o paciente escrever de novo não desfaz).
 * «A equipe respondeu» é passageiro e não conta. A faixa nunca chama o Kommo.
 */
import type { Unit } from '@prisma/client';
import type { ConversaLida } from './chatwoot-porta.js';
import { ETIQUETA_PAUSA } from './chatwoot-pausa.js';
import { motivoDeNaoResponder } from './chatwoot-sofia.js';
import type { Desfecho } from './chatwoot-ia.js';
import { emPausa } from './pausa-unidade.js';
import { foraDoHorarioDaIa } from './chatwoot-horario-da-ia.js';
import { sofiaSoEquipeNaCaixa } from './chatwoot-unidades.js';

export type MotivoDaSofiaCalada =
  | 'so-equipe'
  | 'sem-unidade'
  | 'pausa-da-clinica'
  | 'fora-do-horario'
  | 'grupo'
  | 'interno'
  | 'esperando-humano'
  | 'em-tratamento'
  | 'ja-compareceu'
  | 'sem-telefone'
  // da ÚLTIMA DECISÃO gravada (só o Kommo e a franquia sabem; a faixa nunca os consulta): ver `decisaoQueVale`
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
  'ja-compareceu': 'ja-compareceu',
};

/**
 * Por que a Sofia ficaria calada nesta conversa agora (sem contar a pausa da própria conversa)? `null` = ela responderia.
 * `outro` = um motivo novo de `motivoDeNaoResponder` que esta tela ainda não conhece: a faixa diz só «a equipe atende», sem inventar o porquê.
 */
export function porQueASofiaFicaCalada(unit: Unit | null, lida: ConversaLida, agora: Date = new Date(), caixa: number | null = null): SofiaCalada | null {
  // a marca da caixa vale antes de tudo (é o 1º portão de `aoChegar`): sem isto a faixa diria «A Sofia está respondendo» onde ninguém responde
  if (caixa !== null && sofiaSoEquipeNaCaixa(caixa)) return { motivo: 'so-equipe', ate: null };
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

const DO_DESFECHO: Readonly<Partial<Record<Desfecho, MotivoDaSofiaCalada>>> = {
  'cartao-no-kommo': 'kommo',
  'kommo-indisponivel': 'kommo-indisponivel',
  teto: 'teto',
};
// `calada` também grava aqui os motivos que a faixa JÁ calcula ao vivo (grupo, interno, Esperando humano, pausa da conversa, em tratamento): esses não contam como decisão velha;
// sobra o `calada` da franquia («paciente da franquia ... com tratamento ativo»), que só a franquia sabe
const CODIGOS_DA_CONVERSA: ReadonlySet<string> = new Set(['grupo', 'interno', 'esperando-humano', 'ia-pausada', 'em-tratamento', 'ja-compareceu']);

/**
 * Desfechos que só existem DEPOIS de a rodada ter consultado o Kommo (e a franquia) e passado: o cartão não estava ativo e não havia tratamento. Uma decisão destas, mais nova
 * que a do Kommo, prova que o Kommo já não cala a Sofia. (`falhou` e `fora-do-horario` ficam de fora de propósito: podem sair antes da consulta, então não provam nada; na dúvida a faixa
 * segue cinza, que é o lado seguro — verde falso deixa o paciente sem resposta.)
 */
const PASSARAM_PELO_KOMMO: ReadonlySet<string> = new Set<Desfecho>(['nota', 'sem-texto', 'mudou', 'horario-divergente', 'preco-segurado']);

/** O «dia» do teto de respostas da Sofia (`TETO_SOFIA_POR_DIA`): a data em UTC−3, a mesma chave de `PortasDaIa.hoje()`. */
export const diaDoTetoDaSofia = (d: Date): string => new Date(d.getTime() - 3 * 3600_000).toISOString().slice(0, 10);

/**
 * O recorte do banco para `decisoesDaSofia`: só as decisões que calam por Kommo/franquia (ou o `teto` de HOJE) e as que provam que a rodada passou pelo Kommo. As demais (equipe respondeu, pausa da
 * conversa, unidade pausada, fora do horário, `teto` de outro dia...) não decidem nada aqui e, por serem muitas, empurrariam a decisão que importa para fora da página lida (`take` 20).
 */
export function decisoesQueImportam(agora: Date = new Date()) {
  const nomesDeSempre = [...Object.keys(DO_DESFECHO).filter((n) => n !== 'teto'), ...PASSARAM_PELO_KOMMO];
  return {
    OR: [
      { nome: { in: nomesDeSempre } },
      { nome: 'teto', criadoEm: { gte: new Date(`${diaDoTetoDaSofia(agora)}T03:00:00.000Z`) } }, // 00:00 de hoje em UTC−3
      { nome: 'calada', detalhe: { notIn: [...CODIGOS_DA_CONVERSA] } }, // `notIn` já deixa de fora o `detalhe` nulo
    ],
  };
}

/**
 * Esta decisão, SE ainda valesse, calaria a Sofia? `equipe-respondeu` (passageiro), `mudou`, `falhou`, `sem-texto`... não calam: devolvem null.
 */
export function motivoDaDecisao(d: Pick<DecisaoGravada, 'nome' | 'detalhe'> | null): MotivoDaSofiaCalada | null {
  if (!d?.nome) return null;
  const direto = (DO_DESFECHO as Readonly<Record<string, MotivoDaSofiaCalada | undefined>>)[d.nome];
  if (direto) return direto;
  if (d.nome === 'calada' && d.detalhe && !CODIGOS_DA_CONVERSA.has(d.detalhe)) return 'franquia';
  return null;
}

/**
 * A decisão da Sofia que ainda vale para o Kommo/franquia/teto: percorre as decisões da mais nova para a mais antiga e devolve a primeira que cala. Uma decisão do Kommo/franquia só deixa
 * de valer quando (1) a Sofia RESPONDEU depois dela (`ultimaRespostaEm`, de `sofia_mensagem`) ou (2) uma rodada mais nova PASSOU pela consulta ao Kommo (`PASSARAM_PELO_KOMMO`). O paciente
 * escrever de novo NÃO a desfaz: a Sofia vai consultar o Kommo outra vez e, com o cartão ainda ativo, cala outra vez (a faixa verde nesse intervalo era falsa).
 * Decisões que não olham o Kommo (`calada` por regra viva, `equipe-respondeu`, `unidade-pausada`, `fora-do-horario`, `falhou`) não escondem a do Kommo. O `teto` só vale no MESMO dia (o
 * contador reinicia à meia-noite de UTC−3): de outro dia é ignorado e a busca segue para as anteriores.
 */
export function decisaoQueVale(decisoes: readonly DecisaoGravada[], ultimaRespostaEm: Date | null, agora: Date = new Date()): SofiaCalada | null {
  const novasPrimeiro = [...decisoes].sort((a, b) => b.criadoEm.getTime() - a.criadoEm.getTime());
  for (const d of novasPrimeiro) {
    if (ultimaRespostaEm && ultimaRespostaEm.getTime() >= d.criadoEm.getTime()) return null; // a Sofia respondeu depois: esta e todas as mais velhas caíram
    if (d.nome && PASSARAM_PELO_KOMMO.has(d.nome)) return null; // a rodada passou pelo Kommo: ele não cala mais
    const motivo = motivoDaDecisao(d);
    if (!motivo) continue; // não olha o Kommo: não esconde a decisão anterior
    if (motivo === 'teto' && diaDoTetoDaSofia(d.criadoEm) !== diaDoTetoDaSofia(agora)) continue; // teto de outro dia: o contador já zerou
    return { motivo, ate: null, desde: d.criadoEm.toISOString() };
  }
  return null;
}
