/**
 * A EQUIPE QUE SE PREENCHE SOZINHA (08/12/2026): os telefones dos funcionários vêm do RH/Caixa, não de uma lista escrita à mão.
 *
 * MEDIDO EM PRODUÇÃO (08/12/2026) antes de escrever isto:
 *  - RH/Caixa (`rh_docs`, col `colaboradores`): 88 colaboradores, 52 com status «ativo» (+ 1 prestador e 1 afastado), 81 com telefone no cadastro; mas só 19
 *    telefones de ATIVOS, em 5 unidades (Araguaína, Boa Vista e Taubaté: zero). É a ÚNICA fonte com telefone por unidade.
 *  - Convênia (`convenia_*`): uma conta só (a empresa Doutor Digital), 8 ativos, 7 com telefone — as mesmas pessoas que já estão no RH (`na_convenia`).
 *    Não é por clínica: não entra aqui.
 *  - Agentes do Chatwoot: 9, sem campo de telefone nenhum. Não servem.
 *
 * Por isso a fonte é o RH e a regra é: o telefone de um colaborador ATIVO da unidade (a unidade do RH é ligada à do CRM por `crm_slug`) ou da empresa
 * da rede (Doutor Digital: vale em toda unidade) é «equipe» (ativo ou prestador; afastado e desligado não). Comparação pelo DDD + os ÚLTIMOS 8 DÍGITOS (`chaveComDdd`): sobrevive ao +55 e ao nono dígito, e NÃO confunde o mesmo final em DDDs diferentes (a rede toda é lida num só lugar: só os 8 dígitos podiam calar um paciente de outro estado). Telefone do RH sem DDD (8 ou 9 dígitos) não entra: sem DDD não dá para provar que é o mesmo número, e na dúvida a Sofia atende.
 *
 * NENHUM NÚMERO MORA NO CÓDIGO: a lista é lida do RH (pela chave de integração `sistemas`, que o servidor já tem), fica só em MEMÓRIA por
 * `VALIDADE_MS` e nunca vai a log. Falha ao ler = lista vazia = a Sofia segue como sempre (nunca cala por erro). Só vale onde a chave
 * `nao-paciente-tipos` está ligada.
 */
import { logger } from './logger.js';
import { contasComChave } from './integracoes/chaves.js';
import { lerConfigSistemas, sistemasChamar } from './integracoes/sistemas.js';
import { tiposNaoPacienteLigado } from './nao-paciente-tipos.js';

/** De quanto em quanto tempo a lista é relida. O RH muda por dia, não por minuto. */
export const VALIDADE_MS = 6 * 3600_000;
/** Depois de uma falha, quanto tempo até tentar o RH de novo. */
export const ESPERA_APOS_FALHA_MS = 10 * 60_000;
/** Quanto a PRIMEIRA leitura (sem lista nenhuma na memória) pode segurar a rodada da Sofia. */
export const TEMPO_DA_LEITURA_MS = 4_000;
/** O nome da empresa da rede no RH: a equipe dela escreve para qualquer clínica. */
export const EMPRESA_DA_REDE = 'doutor digital';

/** As situações do RH em que a pessoa trabalha na casa AGORA. O afastado fica de fora: ele pode escrever como paciente com o próprio número, e calar paciente de verdade é o erro caro. */
const SITUACOES_DA_CASA = new Set(['ativo', 'prestador']);

export interface LinhaDoRh {
  telefone: string | null | undefined;
  status: string | null | undefined;
  /** `crm_slug` da unidade do colaborador no RH (null = unidade sem ligação com o CRM) */
  slug: string | null | undefined;
  /** nome da unidade/empresa no RH */
  unidade: string | null | undefined;
}

export interface ListaDaEquipe {
  /** DDD + últimos 8 dígitos por slug da unidade */
  porUnidade: Map<string, Set<string>>;
  /** a empresa da rede: vale em toda unidade */
  rede: Set<string>;
  /** quantos telefones de ativos entraram (só contagem, para o log) */
  total: number;
  /** telefones de ativos que ficaram de fora por não ter DDD (só contagem, para o log) */
  semDdd?: number;
}

/**
 * DDD + os 8 últimos dígitos (o nono dígito não conta), ou `null` se o número não traz o DDD. Aceita +55, 55, 0 na frente, máscara.
 * 10 ou 11 dígitos (já sem o 55) é o que se compara; 8 ou 9 dígitos é telefone SEM DDD e não se compara.
 */
export function chaveComDdd(telefone: unknown): string | null {
  if (telefone === null || telefone === undefined) return null;
  let d = String(telefone).replace(/\D/g, '');
  if ((d.length === 12 || d.length === 13) && d.startsWith('55')) d = d.slice(2);
  else if (d.length === 12 && d.startsWith('0')) d = d.slice(1);
  if (d.length !== 10 && d.length !== 11) return null;
  const ddd = d.slice(0, 2);
  if (ddd[0] === '0') return null;
  return `${ddd}${d.slice(-8)}`;
}

const semAcento = (t: string): string => t.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();

/** Puro: as linhas do RH → a lista por unidade. Quem não está na casa (desligado, cancelado) ou não tem 8 dígitos de telefone fica de fora. */
export function montarListaDaEquipe(linhas: ReadonlyArray<LinhaDoRh>): ListaDaEquipe {
  const lista: ListaDaEquipe = { porUnidade: new Map(), rede: new Set(), total: 0 };
  for (const l of linhas) {
    if (!SITUACOES_DA_CASA.has(semAcento(String(l.status ?? '')))) continue;
    const fim = chaveComDdd(l.telefone);
    if (!fim) {
      lista.semDdd = (lista.semDdd ?? 0) + 1;
      continue;
    }
    lista.total++;
    if (semAcento(String(l.unidade ?? '')) === EMPRESA_DA_REDE) lista.rede.add(fim);
    else if (l.slug) {
      const s = lista.porUnidade.get(l.slug) ?? new Set<string>();
      s.add(fim);
      lista.porUnidade.set(l.slug, s);
    }
  }
  return lista;
}

/** Puro: este telefone é de alguém da casa nesta unidade (ou da empresa da rede)? */
export function ehEquipeNaLista(lista: ListaDaEquipe, slug: string, telefone: string | null | undefined): boolean {
  const fim = chaveComDdd(telefone);
  if (!fim) return false;
  return lista.rede.has(fim) || (lista.porUnidade.get(slug)?.has(fim) ?? false);
}

const SQL_DA_EQUIPE =
  "select c.data->>'telefone' as telefone, c.data->>'status' as status, u.data->>'crm_slug' as slug, u.data->>'nome' as unidade " +
  "from rh_docs c left join rh_docs u on u.col = 'unidades' and u.id::text = c.data->>'unidade_id' " +
  "where c.col = 'colaboradores' and c.data->>'telefone' is not null";

/** A leitura de verdade (RH/Caixa). Lança se o RH não responder. `troca` só o teste usa. */
export async function lerEquipeDoRh(troca?: () => Promise<ReadonlyArray<LinhaDoRh>>): Promise<ListaDaEquipe> {
  if (troca) return montarListaDaEquipe(await troca());
  const contas = await contasComChave('sistemas');
  const conta = contas[0];
  if (!conta) throw new Error('sem chave de integração «sistemas» (RH/Caixa)');
  const cfg = lerConfigSistemas(conta.chave);
  const r = (await sistemasChamar(cfg, 'POST', '/admin/v1/consulta', { corpo: { sql: SQL_DA_EQUIPE }, quem: 'sofia-nao-paciente', timeoutMs: TEMPO_DA_LEITURA_MS })) as { linhas?: LinhaDoRh[] };
  return montarListaDaEquipe(Array.isArray(r?.linhas) ? r.linhas : []);
}

/** `conhecida` = a lista veio do RH de verdade; falso = é a lista VAZIA de reserva (o RH nunca respondeu): nada cala, mas também não vira certeza de «não é da equipe». */
let memoria: { lista: ListaDaEquipe; em: number; conhecida: boolean } | null = null;
let lendo: Promise<void> | null = null;

/** Só o teste: põe uma lista pronta na memória (como se o RH tivesse acabado de responder). */
export function _definirEquipeParaTeste(lista: ListaDaEquipe, agora: number = Date.now()): void {
  memoria = { lista, em: agora, conhecida: true };
}

/** Só o teste: esquece a memória. */
export function _esquecerEquipeParaTeste(): void {
  memoria = null;
  lendo = null;
}

async function atualizar(leitor: () => Promise<ListaDaEquipe>, agora: number): Promise<void> {
  try {
    const lista = await leitor();
    memoria = { lista, em: agora, conhecida: true };
    logger.info({ telefones: lista.total, unidades: lista.porUnidade.size, rede: lista.rede.size, semDdd: lista.semDdd ?? 0 }, 'equipe-rh: lista da equipe atualizada pelo RH');
  } catch (err) {
    // sem RH não se cala ninguém por erro: a lista que já estava na memória (mesmo velha) segue valendo; sem nenhuma, vale uma lista VAZIA. Nos dois casos só se tenta o RH
    // de novo daqui a ESPERA_APOS_FALHA_MS (não deixa cada turno esperar o RH).
    logger.warn({ err: String(err) }, 'equipe-rh: não consegui ler o RH — a Sofia segue como sempre');
    const lista = memoria?.lista ?? { porUnidade: new Map<string, Set<string>>(), rede: new Set<string>(), total: 0 };
    memoria = { lista, em: agora - (VALIDADE_MS - ESPERA_APOS_FALHA_MS), conhecida: memoria?.conhecida ?? false };
  }
}

/** O RH já respondeu alguma vez (a lista, mesmo velha, é de verdade)? Se não, «não é da equipe» é só falta de resposta do RH — quem decide não pode guardar isso como certeza. */
export function equipeDoRhConhecida(): boolean {
  return memoria?.conhecida === true;
}

/**
 * Este telefone é da equipe (RH) desta unidade? Só pergunta ao RH onde a chave `nao-paciente-tipos` está ligada. Nunca lança.
 * `leitor` e `agora` só o teste troca.
 */
export async function telefoneDaEquipeDoRh(
  slug: string,
  telefone: string | null | undefined,
  o: { leitor?: () => Promise<ListaDaEquipe>; agora?: () => number; ligada?: boolean } = {},
): Promise<boolean> {
  if (!(o.ligada ?? tiposNaoPacienteLigado(slug))) return false;
  if (!chaveComDdd(telefone)) return false;
  const agora = (o.agora ?? Date.now)();
  if (!memoria || agora - memoria.em > VALIDADE_MS) {
    lendo ??= atualizar(o.leitor ?? (() => lerEquipeDoRh()), agora).finally(() => {
      lendo = null;
    });
    // com uma lista na memória (velha) a rodada NÃO espera o RH: usa a que tem e a leitura roda por trás; só a PRIMEIRA leitura (nada na memória) é esperada
    if (!memoria) await lendo;
  }
  return memoria ? ehEquipeNaLista(memoria.lista, slug, telefone) : false;
}
