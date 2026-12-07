import type { KommoLead } from '../services/kommo.service.js';
import { UNIDADES_FORA_DAS_FALTAS } from './automacoes.js';
import { nomeCompativel } from './casamento-jornada.js';
import { ehTituloGenerico, nomeDeGente } from './renomear-lead.js';
import { valorDoCampo } from './kommo-lead-util.js';

/**
 * «Cartões para juntar» (02/12/2026): a lista, para a EQUIPE, dos cartões ABERTOS do mesmo telefone no mesmo funil.
 *
 * Medido em 02/12/2026 (Kommo, só leitura, cartões abertos criados nos últimos 30 dias, mais o estoque aberto do mesmo telefone):
 * o duplicado raramente é entre dois cartões NOVOS — é o cartão novo contra um cartão ABERTO MAIS VELHO, quase sempre em outro
 * contato (o WhatsApp entrega o número sem o 9, o contato antigo tem com o 9) e em OUTRA etapa. A `entrada-automatica` resolve
 * o chat que cai na caixa de entrada; o cartão que o Kommo cria direto no funil ninguém olhava.
 *
 * O QUE ISTO NUNCA FAZ: juntar, mover etapa, apagar, mandar mensagem. Juntar cartão no Kommo é decisão de uma pessoa (qual cartão
 * guarda o histórico, qual está em AGENDADO ou EM TRATAMENTO) — aqui só se aponta, com o link. «Seco» registra o que faria na tela
 * «Só no papel»; «ligado» põe a etiqueta `⚠ Juntar cartão` nos cartões que NÃO são o sugerido, para a SDR filtrar. Sem dado de
 * paciente: só ids, etapas e datas (nome e telefone não saem daqui).
 *
 * CAXIAS E PETRÓPOLIS: nada de robô novo (decisão do João). O worker nunca roda nelas, em estado nenhum; a leitura (relatório sob
 * demanda) continua permitida.
 */

export const ID_JUNTAR = 'cartoes-para-juntar';
export const TAG_JUNTAR = '⚠ Juntar cartão';
export const ALVO_JUNTAR = 'Juntar cartão';

/** Unidades onde NENHUM robô novo pode rodar (a leitura sob demanda é permitida). */
// a MESMA lista que o catálogo usa para mostrar «fora» na tela (`foraDasUnidades`): uma fonte só
export const SEM_ROBO_NOVO: readonly string[] = UNIDADES_FORA_DAS_FALTAS;
export const roboPodeRodar = (slug: string): boolean => !SEM_ROBO_NOVO.includes(slug);

export interface CartaoParaAgrupar {
  leadId: number;
  pipelineId: number;
  statusId: number;
  /** epoch em segundos */
  criadoEm: number;
  contatoIds: number[];
  /** `chaveDoTelefone` de cada telefone dos contatos (vazio = sem telefone) */
  chaves: string[];
  /** nomes dos contatos — SÓ para comparar (família no mesmo telefone); nunca saem no relatório */
  nomes?: string[];
  /** o cartão já tem a etiqueta `⚠ Juntar cartão` (ou já foi etiquetado antes e a SDR a tirou): nunca etiqueta de novo */
  jaEtiquetado?: boolean;
}

export interface GrupoParaJuntar {
  chave: string;
  pipelineId: number;
  /** mais antigo primeiro */
  cartoes: CartaoParaAgrupar[];
  /** o cartão que guarda o histórico: o mais ANTIGO. É sugestão — a pessoa decide. */
  sugerido: number;
  /** os cartões estão em etapas diferentes (um pode ser AGENDADO / EM TRATAMENTO): juntar pede cuidado */
  etapasDiferentes: boolean;
  /** os cartões estão em contatos diferentes (o caso do 9º dígito) */
  contatosDiferentes: boolean;
  /**
   * Os NOMES dos contatos são de pessoas diferentes (família no mesmo telefone: Salto 30/11, 4 pacientes e 1 número). Aí NÃO é duplicado —
   * é gente diferente — e nada é etiquetado. Só conta nome de gente nos dois lados; nome que falta ou não é de gente não prova diferença.
   */
  nomesDiferentes: boolean;
}

/** Quantas PESSOAS há nos nomes (agrupa os que podem ser a mesma: «Maria Souza» × «MARIA DA SILVA SOUZA»). Só nome de gente conta. */
export function pessoasNosNomes(nomes: readonly string[]): number {
  const grupos: string[] = [];
  for (const bruto of nomes) {
    const n = nomeDeGente(bruto);
    if (!n) continue;
    if (!grupos.some((g) => nomeCompativel(g, n))) grupos.push(n);
  }
  return grupos.length;
}

/**
 * A chave que diz «é a mesma linha»: DDD + últimos 8 dígitos (imune ao +55 e ao nono dígito, mas NÃO a cidades diferentes — 8 dígitos
 * iguais existem em DDDs diferentes, e juntar o paciente errado não tem volta). Sem DDD reconhecível (nem 10 nem 11 dígitos nacionais)
 * só casa o número IDÊNTICO, e só se tiver 10+ dígitos. Mesma regra do `mesmoTelefone` da `entrada-automatica`. `null` = não dá para comparar.
 */
export function chaveDoTelefone(bruto: string | null | undefined): string | null {
  let d = String(bruto ?? '').replace(/\D+/g, '');
  if (d.length >= 12 && d.startsWith('55')) d = d.slice(2);
  d = d.replace(/^0+/, '');
  if (d.length === 10 || d.length === 11) return `${d.slice(0, 2)}${d.slice(-8)}`;
  return d.length >= 10 ? `exato:${d}` : null;
}

/** Cartões abertos do mesmo telefone (`chaveDoTelefone`) no mesmo funil. 2+ = grupo. Um cartão com 2 telefones entra nos 2 grupos. */
export function agruparParaJuntar(cartoes: readonly CartaoParaAgrupar[]): GrupoParaJuntar[] {
  const porChave = new Map<string, CartaoParaAgrupar[]>();
  const vistos = new Set<string>();
  for (const c of cartoes) {
    for (const chave of new Set(c.chaves.filter(Boolean))) {
      const g = `${c.pipelineId}|${chave}`;
      const unico = `${g}|${c.leadId}`;
      if (vistos.has(unico)) continue;
      vistos.add(unico);
      (porChave.get(g) ?? porChave.set(g, []).get(g)!).push(c);
    }
  }
  const grupos: GrupoParaJuntar[] = [];
  const jaListado = new Set<string>();
  for (const [g, lista] of porChave) {
    if (lista.length < 2) continue;
    const ordenado = [...lista].sort((a, b) => a.criadoEm - b.criadoEm || a.leadId - b.leadId);
    // o mesmo conjunto de cartões por 2 telefones diferentes é UM grupo só
    const assinatura = ordenado.map((c) => c.leadId).join(',');
    if (jaListado.has(assinatura)) continue;
    jaListado.add(assinatura);
    const [pipeline, chave] = g.split('|');
    grupos.push({
      chave: chave!,
      pipelineId: Number(pipeline),
      cartoes: ordenado,
      sugerido: ordenado[0]!.leadId,
      etapasDiferentes: new Set(ordenado.map((c) => c.statusId)).size > 1,
      contatosDiferentes: new Set(ordenado.flatMap((c) => c.contatoIds)).size > 1,
      nomesDiferentes: pessoasNosNomes(ordenado.flatMap((c) => c.nomes ?? [])) > 1,
    });
  }
  return grupos.sort((a, b) => b.cartoes.length - a.cartoes.length || a.sugerido - b.sugerido);
}

/**
 * Os cartões que ganhariam a etiqueta: todos menos o sugerido, que ainda não foram etiquetados. Grupo com NOMES DIFERENTES (família) não
 * etiqueta ninguém. Quem já foi etiquetado uma vez nunca mais é: a SDR que tirou a etiqueta decidiu.
 */
export const cartoesParaMarcar = (g: GrupoParaJuntar): CartaoParaAgrupar[] =>
  g.nomesDiferentes ? [] : g.cartoes.filter((c) => c.leadId !== g.sugerido && !c.jaEtiquetado);

export const motivoDoGrupo = (g: GrupoParaJuntar): string =>
  `mesmo telefone do cartão #${g.sugerido}${g.etapasDiferentes ? ' (etapas diferentes: juntar com cuidado)' : ''}${g.contatosDiferentes ? ' (contatos diferentes)' : ''}`;

export const motivoDaFamilia = 'nomes de pessoas diferentes no mesmo telefone (família?): não etiqueta';

/** Relatório SEM dado de paciente: só contagens, ids, etapas e datas (nada de nome nem telefone). */
export interface RelatorioParaJuntar {
  unidade: string;
  dias: number;
  /** cartões abertos lidos (criados na janela) */
  lidos: number;
  /** a leitura bateu no teto de páginas: o número é piso */
  truncado: boolean;
  gruposParaJuntar: number;
  cartoesEmGrupo: number;
  gruposComEtapasDiferentes: number;
  gruposComContatosDiferentes: number;
  /** grupos com nomes de pessoas diferentes no mesmo telefone (família): listados, nunca etiquetados */
  gruposComNomesDiferentes: number;
  /** grupos em que o cartão mais antigo é de ANTES da janela (o duplicado é novo × velho, o caso comum) */
  gruposComCartaoVelho: number;
  grupos: Array<{
    sugerido: number;
    etapasDiferentes: boolean;
    contatosDiferentes: boolean;
    nomesDiferentes: boolean;
    cartoes: Array<{ leadId: number; statusId: number; criadoEm: number; link: string }>;
  }>;
}

export function linkDoCartao(subdominio: string, leadId: number): string {
  return `https://${subdominio}.kommo.com/leads/detail/${leadId}`;
}

export function montarRelatorio(
  grupos: readonly GrupoParaJuntar[],
  base: { unidade: string; dias: number; lidos: number; truncado: boolean; subdominio: string; desdeEpoch: number; maxGrupos?: number },
): RelatorioParaJuntar {
  const maxGrupos = base.maxGrupos ?? 100;
  return {
    unidade: base.unidade,
    dias: base.dias,
    lidos: base.lidos,
    truncado: base.truncado,
    gruposParaJuntar: grupos.length,
    cartoesEmGrupo: grupos.reduce((n, g) => n + g.cartoes.length, 0),
    gruposComEtapasDiferentes: grupos.filter((g) => g.etapasDiferentes).length,
    gruposComContatosDiferentes: grupos.filter((g) => g.contatosDiferentes).length,
    gruposComNomesDiferentes: grupos.filter((g) => g.nomesDiferentes).length,
    gruposComCartaoVelho: grupos.filter((g) => g.cartoes[0]!.criadoEm < base.desdeEpoch).length,
    grupos: grupos.slice(0, maxGrupos).map((g) => ({
      sugerido: g.sugerido,
      etapasDiferentes: g.etapasDiferentes,
      contatosDiferentes: g.contatosDiferentes,
      nomesDiferentes: g.nomesDiferentes,
      cartoes: g.cartoes.map((c) => ({ leadId: c.leadId, statusId: c.statusId, criadoEm: c.criadoEm, link: linkDoCartao(base.subdominio, c.leadId) })),
    })),
  };
}

// ── a qualidade do cartão (a outra metade da queixa: «sem nome» e «sem origem») ───────────────────────────────────────────────────

export interface QualidadeDosCartoes {
  /** cartões abertos da janela */
  abertos: number;
  /** título ainda genérico («Lead #123», «Lead 02/12/2026», «Lead 02/12/26») há MAIS de `diasSemNome` dias */
  semNomeRealHaMaisDe3Dias: { total: number; ids: number[] };
  /** o campo «⚑ Origem» existe na conta e o cartão não tem valor. `null` = a conta não tem o campo */
  semOrigem: { total: number; ids: number[] } | null;
}

/** Só ids e contagens. `idOrigem` = id do campo «⚑ Origem» na conta (pelo nome), ou null. */
export function qualidadeDosCartoes(abertos: readonly KommoLead[], op: { idOrigem: number | null; agora: number; maxIds?: number; diasSemNome?: number }): QualidadeDosCartoes {
  const maxIds = op.maxIds ?? 100;
  const limite = op.agora - (op.diasSemNome ?? 3) * 86400;
  const semNome = abertos.filter((l) => ehTituloGenerico(l.name, true) && (l.created_at ?? 0) < limite);
  const semOrigem = op.idOrigem === null ? null : abertos.filter((l) => valorDoCampo(l, op.idOrigem as number) === null);
  return {
    abertos: abertos.length,
    semNomeRealHaMaisDe3Dias: { total: semNome.length, ids: semNome.slice(0, maxIds).map((l) => l.id) },
    semOrigem: semOrigem ? { total: semOrigem.length, ids: semOrigem.slice(0, maxIds).map((l) => l.id) } : null,
  };
}

/**
 * O que pode ir para o log quando o Kommo falha: classe e status, NUNCA a mensagem — a do `buscarContatosPorTelefone` leva o pedaço do
 * telefone do paciente (`buscarContatosPorTelefone(99991234): …`). Sem dado de paciente em log.
 */
export function erroSemDados(err: unknown): string {
  const e = err as { name?: unknown; status?: unknown; response?: { status?: unknown } } | null;
  const status = typeof e?.status === 'number' ? e.status : typeof e?.response?.status === 'number' ? e.response.status : null;
  return `${typeof e?.name === 'string' ? e.name : 'Erro'}${status ? ` ${status}` : ''}`;
}
