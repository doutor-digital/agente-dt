/**
 * O nome do paciente no contato do CRM: o que é «nome de enfeite» (que a Sofia pode trocar) e como o nome é escrito quando ela grava.
 * Pedido da auditoria de 17/12/2026 (Parauapebas, 30 dias): com a chave `chatwoot-nome-no-contato` ligada, ZERO nomes foram gravados, porque a regra só
 * considerava provisório o nome SEM LETRA, e os nomes que chegam ao CRM têm letra: «Lead 01 16/12/26», «RIBAMAR 16/12/26», «lead 09/11/26». E 28% dos nomes
 * ativos estavam fora do padrão (CAIXA ALTA, minúsculas, espaço duplo, sufixo de data).
 *
 * O sufixo «dd/mm/aa» é o título de cartão da Kommo («Nome DD/MM/AAAA», data de entrada do lead): veio na importação e quem cria o contato no CRM também o põe. Não é
 * parte do nome. Por decisão do pedido, nome com esse sufixo é PROVISÓRIO (a Sofia o troca quando o paciente DISSE o nome); ao trocar, o sufixo nunca volta e um nome
 * que já era mais completo que o dito não é encolhido (`nomeParaGravar`).
 *
 * Só funções puras (sem rede nem relógio): tudo provado em `chatwoot-nome-formato.test.ts`.
 */
import { ehNomeProvisorio as ehNomeProvisorioDoLead } from './nome-provisorio.js';

/** «Maria 16/12/26», «Maria 16/12/2026», «Maria 6/1/26»: a data de entrada do lead no fim do nome. */
const SUFIXO_DE_DATA = /\s+\d{1,2}\/\d{1,2}(?:\/\d{2,4})?\s*$/;
/** «Lead», «Lead 01», «Lead nº 7», «Lead sem nome», com ou sem a data: o nome que o sistema dá a quem chegou sem nome. */
const LEAD_NN = /^lead(?:\s*(?:n[º°o.]?\s*)?\d+|\s+sem\s+nome)?$/i;
/** Palavras soltas que o sistema ou o perfil do WhatsApp põem no lugar do nome. */
const PLACEHOLDER = /^(?:sem\s+nome|desconhecid[oa]|unknown|paciente|cliente|contato|novo\s+(?:lead|contato)|whats\s*app|wpp)$/i;

const PARTICULAS: ReadonlySet<string> = new Set(['de', 'da', 'do', 'dos', 'das', 'e']);

const colapsa = (t: string): string => t.replace(/\s+/g, ' ').trim();
const semAcento = (t: string): string => t.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();

/** O nome sem a data de entrada do lead no fim («Maria 16/12/26» → «Maria»). Não mexe em nada mais. */
export const semSufixoDeData = (nome: string): string => colapsa(nome).replace(SUFIXO_DE_DATA, '').trim();

/** Tem o sufixo de data de entrada? */
export const temSufixoDeData = (nome: string): boolean => SUFIXO_DE_DATA.test(colapsa(nome));

/**
 * O nome de agora do contato é «de enfeite» (a Sofia pode trocar quando o paciente disser o nome)?
 *  - vazio ou sem nenhuma LETRA («.», emoji, o telefone, só números);
 *  - «Lead 01», «Lead sem nome» (com ou sem a data);
 *  - «Paciente WhatsApp (final 1234)» (o provisório do cadastro na franquia);
 *  - placeholder solto («Sem nome», «Desconhecido», «Paciente»…);
 *  - qualquer nome com o SUFIXO DE DATA de entrada («Maria 16/12/26»).
 * Todo o resto (inclusive CAIXA ALTA, minúsculas ou espaço duplo, que são só de grafia) é nome bom: pode ser a equipe que digitou e NUNCA é sobrescrito.
 */
export function ehNomeProvisorio(nome: string | null | undefined): boolean {
  const n = colapsa(nome ?? '');
  if (!n || !/\p{L}/u.test(n)) return true;
  if (ehNomeProvisorioDoLead(n)) return true;
  if (temSufixoDeData(n)) return true;
  return LEAD_NN.test(n) || PLACEHOLDER.test(n);
}

/** Primeira letra maiúscula, o resto minúsculo, também depois de hífen e apóstrofo («Maria-Clara», «D'Ávila»). */
function capitaliza(palavra: string): string {
  const baixa = palavra.toLocaleLowerCase('pt-BR');
  return baixa.replace(/(^|[-'’])(\p{L})/gu, (_m, sep: string, letra: string) => sep + letra.toLocaleUpperCase('pt-BR'));
}

/**
 * Title Case pt-BR para gravar: tira o que não é letra, espaço, hífen ou apóstrofo; um espaço só entre as palavras; «de/da/do/dos/das/e» em minúsculo (menos a 1ª palavra);
 * o resto com a inicial maiúscula. «JOÃO  DA SILVA» → «João da Silva». Devolve '' se não sobrar nenhuma letra.
 */
export function normalizarNome(bruto: string): string {
  const limpo = colapsa(bruto.replace(/[^\p{L}\p{M}\s'’-]/gu, ' '));
  if (!/\p{L}/u.test(limpo)) return '';
  return limpo
    .split(' ')
    .map((w, i) => (i > 0 && PARTICULAS.has(semAcento(w)) ? w.toLocaleLowerCase('pt-BR') : capitaliza(w)))
    .join(' ');
}

/**
 * O nome que vai para o contato. `atual` é o nome provisório de agora; `dito` é o que o paciente disse. Regra:
 *  - o nome dito, normalizado, é o que se grava;
 *  - EXCETO quando o nome de agora, sem a data, já é um nome de gente mais completo que o dito e começa pelo mesmo primeiro nome
 *    («Ana Souza 16/12/26» e o paciente disse «Ana»): fica «Ana Souza» (sem a data). Nome provisório nunca encolhe o que já se sabia.
 */
export function nomeParaGravar(atual: string | null | undefined, dito: string): string {
  const novo = normalizarNome(dito);
  const base = normalizarNome(semSufixoDeData(atual ?? ''));
  if (!base || !novo || ehNomeProvisorio(base)) return novo;
  const palavras = (t: string): string[] => semAcento(t).split(' ').filter(Boolean);
  const pb = palavras(base);
  const pn = palavras(novo);
  if (pb.length > pn.length && pb[0] === pn[0] && pn.every((p) => pb.includes(p))) return base;
  return novo;
}

/** O nome (já normalizado) que a decisão gravaria é igual ao de agora? (nada a gravar) */
export const mesmoNome = (a: string, b: string): boolean => semAcento(colapsa(a)) === semAcento(colapsa(b));

interface FalaLida {
  role: 'user' | 'assistant';
  content: string;
  /** só o que o paciente DIGITOU (sem a leitura de foto/PDF colada); quando existe, é ele que vale */
  digitado?: string;
}

/** Palavras do texto (sem acento, minúsculas), para conferir nomes e números contra o que o paciente escreveu. */
export const palavrasDe = (texto: string): string[] => semAcento(texto).split(/[^\p{L}\p{N}]+/u).filter(Boolean);

/**
 * LASTRO do nome: toda palavra do nome (menos «de/da/do/dos/das/e» e iniciais soltas) aparece, inteira e sem diferenciar acento nem maiúscula, numa fala do PACIENTE.
 * Não reconhece fala: só confere que o modelo não INVENTOU o nome (nem o completou com o que não foi dito). Nome que o paciente não escreveu não vai para o cartão.
 */
export function nomeTemLastroNasFalas(nome: string, falas: readonly FalaLida[]): boolean {
  const alvo = palavrasDe(nome).filter((p) => !PARTICULAS.has(p) && p.length >= 2);
  if (!alvo.length) return false;
  const doPaciente = new Set(falas.filter((f) => f.role === 'user').flatMap((f) => palavrasDe(f.digitado ?? f.content ?? '')));
  return alvo.every((p) => doPaciente.has(p));
}

/** O número (idade) aparece como número inteiro numa fala do paciente («tenho 45», «45 anos»)? */
export function numeroTemLastroNasFalas(n: number, falas: readonly FalaLida[]): boolean {
  const alvo = String(n);
  return falas.filter((f) => f.role === 'user').some((f) => palavrasDe(f.digitado ?? f.content ?? '').includes(alvo));
}
