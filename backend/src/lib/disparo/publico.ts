/**
 * De onde vem a lista e quem já pediu para sair. Só leitura: nada aqui escreve no Kommo nem manda mensagem.
 *
 * A seleção continua sendo do Kommo (etiqueta da onda): quem decide QUEM entra na campanha é gente; este código só
 * tira dessa lista quem não pode receber (ver `regras.ts`).
 */
import type { Unit } from '@prisma/client';
import { prisma } from '../prisma.js';
import { logger } from '../logger.js';
import { createKommoClient, type KommoLead } from '../../services/kommo.service.js';
import { grupoDaUnidade, pularCartao } from '../crm-compartilhado.js';
import { conferenciaDaUnidade, usaRegraDeCliente } from './conferencia.js';
import { PERFIL_DO_TIPO, TIPOS_NAO_PACIENTE } from '../nao-paciente-tipos.js';
import { ETIQUETAS_DE_NAO_CONTATAR } from '../sofia-fecha-quente-morno.js';
import { chaveDaPessoa, pediuParaSair, telefoneWhatsapp, type Candidato, type ContextoDoPublico } from './regras.js';

/** «Número errado» como o Kommo compara: sem maiúscula nem acento (a conta da Magalhães guarda «número errado»). */
export const ETIQUETA_NUMERO_ERRADO = 'numero errado';
const chaveDaEtiqueta = (nome: unknown): string => (typeof nome === 'string' ? nome.trim().normalize('NFD').replace(/\p{M}/gu, '').toLowerCase() : '');

/** O cartão tem a etiqueta «número errado» (qualquer caixa ou acento)? */
export const temNumeroErrado = (tags: ReadonlyArray<{ name?: unknown }> | undefined): boolean => (tags ?? []).some((t) => chaveDaEtiqueta(t.name) === ETIQUETA_NUMERO_ERRADO);

/**
 * O cartão está marcado como não-paciente (CURRÍCULO, FORNECEDOR, EQUIPE) ou com a etiqueta de «não contatar» (NO_FOLLOW_UP, NAO_PERTURBAR, opt-out)?
 * Vale para qualquer unidade, com a chave `nao-paciente-tipos` ligada ou não: a etiqueta é fato do cartão, e quem pediu para parar não recebe disparo.
 */
export const temMarcaDeNaoPaciente = (tags: ReadonlyArray<{ name?: unknown }> | undefined): boolean => {
  const marcas = new Set([...TIPOS_NAO_PACIENTE.map((t) => PERFIL_DO_TIPO[t].etiquetaKommo), ...ETIQUETAS_DE_NAO_CONTATAR].map(chaveDaEtiqueta));
  return (tags ?? []).some((t) => marcas.has(chaveDaEtiqueta(t.name)));
};

/** Chaves de telefone dos candidatos cujo cartão tem «número errado». */
export function chavesDeNumeroErrado(candidatos: Candidato[]): Set<string> {
  const chaves = new Set<string>();
  for (const c of candidatos) {
    const tel = c.numeroErrado ? telefoneWhatsapp(c.telefoneBruto) : null;
    if (tel) chaves.add(chaveDaPessoa(tel));
  }
  return chaves;
}

/** «Respondeu disparo» como o Kommo compara. Quem tem esta marca em QUALQUER cartão é gente: ela vence o «número errado» (clique no botão = é gente). */
export const ETIQUETA_RESPONDEU_DISPARO = 'respondeu disparo';

/** As chaves de telefone dos cartões dados, com ou sem a etiqueta (quem chama já filtrou por ela). */
const chavesDosCartoes = (cartoes: Candidato[]): Set<string> => chavesDeNumeroErrado(cartoes.map((c) => ({ ...c, numeroErrado: true })));

export interface DepsDosNumerosErrados {
  /** os nomes COMO A CONTA GUARDA que valem como a etiqueta (a busca do Kommo é por texto, sem acento nem caixa) */
  nomesDaEtiqueta: (chave: string) => Promise<string[]>;
  cartoesComEtiqueta: (nome: string) => Promise<Candidato[]>;
}

/**
 * Os telefones que a montagem NÃO deve usar por «número errado»: os de TODOS os cartões da conta com a etiqueta (não só os da lista desta onda: a
 * resposta cai num cartão novo e o mesmo telefone pode estar em outra lista), MENOS os que também têm «Respondeu disparo» em algum cartão
 * (clique no botão = é gente, vale até sobre um «número errado» posto à mão). Erra para o lado de ENVIAR a uma pessoa a mais, nunca para o de tirar gente.
 * O índice de busca do Kommo atrasa alguns minutos: uma marca de agora pode só entrar na onda seguinte.
 */
export async function chavesDeNumeroErradoDaConta(candidatos: Candidato[], deps: DepsDosNumerosErrados): Promise<Set<string>> {
  const doLote = chavesDeNumeroErrado(candidatos);
  const errados = new Set(doLote);
  for (const nome of await deps.nomesDaEtiqueta(ETIQUETA_NUMERO_ERRADO)) {
    for (const c of await deps.cartoesComEtiqueta(nome)) for (const k of chavesDosCartoes([c])) errados.add(k);
  }
  if (errados.size === 0) return errados;
  for (const nome of await deps.nomesDaEtiqueta(ETIQUETA_RESPONDEU_DISPARO)) {
    for (const c of await deps.cartoesComEtiqueta(nome)) for (const k of chavesDosCartoes([c])) errados.delete(k);
  }
  return errados;
}

/**
 * A exclusão por «número errado» é uma trava a MAIS: se a busca dela no Kommo falhar (429, 5xx, etiqueta sumida), a montagem NÃO pode morrer por isso
 * (um erro aqui cancelava a onda inteira em `concluirMontagem`). Cai para o que o lote já traz (os cartões desta lista com a etiqueta) e avisa no log.
 * A etiqueta vale para TODAS as unidades da montagem, sem chave: quem não usa «número errado» tem a busca vazia e nada muda.
 */
export async function numerosErradosOuDoLote(
  candidatos: Candidato[],
  deps: DepsDosNumerosErrados,
  avisar: (err: unknown) => void = () => undefined,
): Promise<Set<string>> {
  try {
    return await chavesDeNumeroErradoDaConta(candidatos, deps);
  } catch (err) {
    avisar(err);
    return chavesDeNumeroErrado(candidatos);
  }
}

const depsDaConta = (unit: Unit): DepsDosNumerosErrados => ({
  nomesDaEtiqueta: async (chave) => {
    const palavra = chave.split(' ').pop() ?? chave;
    const nomes = (await createKommoClient(unit).buscarEtiquetas(palavra)).map((t) => t.name);
    return [...new Set(nomes.filter((n): n is string => typeof n === 'string' && chaveDaEtiqueta(n) === chave))];
  },
  cartoesComEtiqueta: async (nome) => (await candidatosDaEtiqueta(unit, nome)).candidatos,
});

/** Os cartões com a etiqueta, com o nome e o telefone do contato principal. */
export async function candidatosDaEtiqueta(unit: Unit, etiqueta: string): Promise<{ candidatos: Candidato[]; foraDoKommoDividido: number }> {
  if (!unit.kommoSubdomain || !unit.kommoAccessToken) throw new Error('unidade sem Kommo configurado');
  const kommo = createKommoClient(unit);
  const cartoes: KommoLead[] = await kommo.listLeadsComEtiqueta(etiqueta);

  // Kommo dividido (Petrópolis + Caxias): cartão da outra unidade ou sem «⌂ Unidade de atendimento» não é nosso.
  const grupo = await grupoDaUnidade(unit.id);
  const resumo: { deOutraUnidade?: number; semUnidade?: number } = {};
  const nossos = cartoes.filter((l) => !pularCartao(grupo, unit.id, l, resumo));

  const contatoDoCartao = new Map<number, number>();
  for (const l of nossos) {
    const c = l._embedded?.contacts?.find((x) => x.is_main) ?? l._embedded?.contacts?.[0];
    if (c) contatoDoCartao.set(l.id, c.id);
  }
  const contatos = await kommo.contatosBasicos([...contatoDoCartao.values()]);
  const candidatos = nossos.map((l): Candidato => {
    const c = contatos.get(contatoDoCartao.get(l.id) ?? -1);
    return { leadId: l.id, nome: c?.nome ?? null, telefoneBruto: c?.telefone ?? null, numeroErrado: temNumeroErrado(l._embedded?.tags), naoPaciente: temMarcaDeNaoPaciente(l._embedded?.tags) };
  });
  return { candidatos, foraDoKommoDividido: (resumo.deOutraUnidade ?? 0) + (resumo.semUnidade ?? 0) };
}

/** Palavras que PODEM ser um pedido de saída; o regex fino (`pediuParaSair`) decide. Filtra no banco para não ler a conversa toda. */
const PISTAS_DE_SAIDA = ['sair', 'parar', 'pare', 'stop', 'receber', 'lista', 'descadastr'];

/** Uma mensagem de paciente que é pedido de saída. */
export interface PedidoDeSaida {
  leadId: number;
  texto: string;
  quando: Date;
}

/** Os pedidos de saída escritos pelos cartões (a partir de `desde`, se vier), um por mensagem, em ordem de leitura do banco. */
export async function pedidosDeSaida(unit: Unit, leadIds: number[], desde?: Date): Promise<PedidoDeSaida[]> {
  if (leadIds.length === 0) return [];
  const daConta = unit.kommoSubdomain ? await prisma.unit.findMany({ where: { kommoSubdomain: unit.kommoSubdomain }, select: { id: true } }) : [{ id: unit.id }];
  const msgs = await prisma.message.findMany({
    where: {
      role: 'user',
      ...(desde ? { createdAt: { gte: desde } } : {}),
      OR: PISTAS_DE_SAIDA.map((p) => ({ content: { contains: p, mode: 'insensitive' as const } })),
      conversation: { unitId: { in: daConta.map((u) => u.id) }, leadId: { in: leadIds.map(String) } },
    },
    select: { content: true, createdAt: true, conversation: { select: { leadId: true } } },
  });
  return msgs.filter((m) => pediuParaSair(m.content)).map((m) => ({ leadId: Number(m.conversation.leadId), texto: m.content, quando: m.createdAt }));
}

/**
 * Cartões cujo paciente escreveu um pedido de saída (a partir de `desde`, se vier), com a hora da ÚLTIMA mensagem assim.
 * A hora deixa o varredor separar "pediu depois do envio" (reação à campanha) de "já tinha pedido".
 */
export async function leadsQuePediramSair(unit: Unit, leadIds: number[], desde?: Date): Promise<Map<number, Date>> {
  const saiu = new Map<number, Date>();
  for (const m of await pedidosDeSaida(unit, leadIds, desde)) {
    const antes = saiu.get(m.leadId);
    if (!antes || m.quando > antes) saiu.set(m.leadId, m.quando);
  }
  return saiu;
}

/** Quem já respondeu SAIR numa onda ANTERIOR do sistema (qualquer campanha), pela chave do telefone. */
export async function chavesQueSairamAntes(unitId: string): Promise<Set<string>> {
  const linhas = await prisma.disparoDestinatario.findMany({ where: { unitId, estado: 'saiu' }, select: { chave: true } });
  return new Set(linhas.map((l) => l.chave));
}

/**
 * Quem já está em alguma onda desta campanha nesta unidade. Não conta quem só está numa onda CANCELADA sem ter
 * recebido nada (pendente ou descartado): refazer uma onda cancelada — texto errado, lista a ajustar — é rotina, e a
 * pessoa que nunca recebeu não pode ficar travada para sempre. Essas linhas são reaproveitadas em `reaproveitarDeOndaCancelada`.
 */
export async function chavesJaNaCampanha(campanhaId: string, unitId: string): Promise<Set<string>> {
  const linhas = await prisma.disparoDestinatario.findMany({
    where: { campanhaId, unitId, NOT: { onda: { estado: 'cancelada' }, OR: SEM_ENVIO } },
    select: { chave: true },
  });
  return new Set(linhas.map((l) => l.chave));
}

const ESTADOS_REAPROVEITAVEIS = ['pendente', 'descartado'] as const;
/**
 * Quem NUNCA recebeu nada: pendente, descartado, e a recusa DEFINITIVA da Meta (`falhou` sem `enviadoEm`: a Meta não aceitou).
 * A recusa prende a pessoa só na onda em que aconteceu; ao cancelar e remontar, ela volta a poder entrar. O envio INCERTO
 * (`falhou` COM `enviadoEm`) nunca volta: pode ter saído.
 */
export const SEM_ENVIO = [{ estado: { in: [...ESTADOS_REAPROVEITAVEIS] } }, { estado: 'falhou', enviadoEm: null }];

/** Move para a onda nova as linhas de ondas canceladas que nunca enviaram nada (a chave única não deixa criar outra). */
export async function reaproveitarDeOndaCancelada(
  campanhaId: string,
  unitId: string,
  ondaId: string,
  pessoas: ReadonlyArray<{ chave: string; telefone: string; nome: string; nomeCompleto: string; leadId: number | null }>,
): Promise<number> {
  let movidas = 0;
  for (const p of pessoas) {
    const r = await prisma.disparoDestinatario.updateMany({
      where: { campanhaId, unitId, chave: p.chave, OR: SEM_ENVIO, onda: { estado: 'cancelada' } },
      data: { ondaId, telefone: p.telefone, nome: p.nome, nomeCompleto: p.nomeCompleto || null, kommoLeadId: p.leadId, estado: 'pendente', motivo: null, simuladoEm: null, wamid: null },
    });
    movidas += r.count;
  }
  return movidas;
}

/** Converte "cartões que pediram SAIR" em "chaves de telefone que pediram SAIR", usando os candidatos da lista. */
export function chavesDosLeads(candidatos: Candidato[], leads: { has(leadId: number): boolean }): Set<string> {
  const chaves = new Set<string>();
  for (const c of candidatos) {
    if (c.leadId === null || !leads.has(c.leadId)) continue;
    const tel = telefoneWhatsapp(c.telefoneBruto);
    if (tel) chaves.add(chaveDaPessoa(tel));
  }
  return chaves;
}

export interface PublicoLido extends ContextoDoPublico {
  candidatos: Candidato[];
  foraDoKommoDividido: number;
}

/** Tudo o que a montagem lê do mundo para decidir quem entra: Kommo, conversas, onda anterior e franquia. Só leitura. */
export async function lerPublico(unit: Unit, etiqueta: string, campanhaId: string): Promise<PublicoLido> {
  const { candidatos, foraDoKommoDividido } = await candidatosDaEtiqueta(unit, etiqueta);
  const leadIds = [...new Set(candidatos.map((c) => c.leadId).filter((n): n is number => n !== null))];
  const sairamNasConversas = chavesDosLeads(candidatos, await leadsQuePediramSair(unit, leadIds));
  return {
    candidatos,
    foraDoKommoDividido,
    pediramSair: new Set([...sairamNasConversas, ...(await chavesQueSairamAntes(unit.id))]),
    numerosErrados: await numerosErradosOuDoLote(candidatos, depsDaConta(unit), (err) =>
      logger.warn({ unit: unit.slug, err: String(err) }, 'disparo: não consegui buscar os «número errado» da conta no Kommo — excluo só pelos cartões desta lista (a onda segue)')),
    jaNaCampanha: await chavesJaNaCampanha(campanhaId, unit.id),
    franquia: conferenciaDaUnidade(unit),
    conferirCartoesRepetidos: usaRegraDeCliente(unit),
  };
}
