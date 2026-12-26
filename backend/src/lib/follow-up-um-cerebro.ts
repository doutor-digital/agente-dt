/**
 * UM CÉREBRO SÓ na régua de cobrança do Kommo (chave `follow-up-um-cerebro`, padrão DESLIGADA).
 *
 * O que o Kommo já tem e o CRM novo não tinha: o texto do degrau NÃO é fixo — `runAgentFollowUp` o escreve lendo as últimas 12 falas da conversa, e o worker
 * já para quando a equipe falou por último, o paciente respondeu, há consulta marcada ou o paciente pediu para parar (`pediu-para-parar.ts`).
 * O que faltava é a CONFERÊNCIA do que o modelo escreveu contra o dado estruturado: a consulta que o NOSSO vínculo com a franquia tem (`spine_lead_links`, não a
 * franquia ao vivo), o endereço da unidade, as outras cidades da rede, links e promessa de vaga. É a mesma `recusarTexto` do portão do CRM novo
 * (`chatwoot-um-cerebro-texto.ts`, sem uma segunda cópia), com os fatos tirados do cadastro do Kommo. Nenhuma chamada a mais ao modelo na conferência (função pura);
 * ligada, a REESCRITA depois de uma recusa gera o texto de novo (até 1 chamada a mais por degrau recusado).
 *
 * O QUE PASSA, mesmo parecendo dado inventado (medido em 7 e 30 dias de cobranças reais; ver o corpo do PR):
 *  - a OFERTA de consultar a agenda («Consigo ver os horários desta semana?»): é o que o prompt da régua pede, não promessa de vaga;
 *  - horário de FUNCIONAMENTO («das 8h às 18h», «atendemos até as 18h») e hora que o PRÓPRIO paciente disse (sem consulta marcada);
 *  - a VÉSPERA da consulta gravada («pague até quinta, 11/12», consulta dia 12): é o prazo que a intenção da cobrança do Pix pede;
 *  - a cidade de outra unidade que o PACIENTE citou, sem consulta marcada e só nas formas neutras («aqui em Balsas ou em X?»).
 *
 * A decisão sai de UM lugar (`decidirDoDegrau`) como união discriminada; quem envia e quem registra fazem `switch` exaustivo em `Decisao['tipo']`
 * (follow-up-worker.ts → `enviarDegrau`; `registrarDecisaoDoDegrau`). Acrescentar um desfecho (por ex. `{ tipo: 'modelo', … }`) é uma variante aqui e um `case` em cada um.
 *
 * Estados: desligada = nada é lido nem registrado (a régua é a da main); só no papel = decide e REGISTRA, o envio não muda; ligada = aplica.
 */
import type { Unit } from '@prisma/client';
import { estadoDaAutomacao, type Estado } from './automacoes-estado.js';
import { UNIDADES_FORA_DAS_FALTAS } from './automacoes.js';
import { consultaParaTexto, mencoesDeData, mencoesDeHora, recusarTexto, rotuloDaRecusa, type FatosDoTexto, type MotivoDeRecusa } from './chatwoot-um-cerebro-texto.js';
import { diaEmBelem } from './chatwoot-regua.js';
import { anotarRecusa, esquecerRecusa, recusasVigentes } from './follow-up-um-cerebro-recusas.js';
import { registrarSimulacao } from './so-no-papel.js';
import { logger } from './logger.js';
import { prisma } from './prisma.js';
import { fusoDaUnidade } from './fuso.js';
import { agendamentoDoVinculo } from '../agent/reserva-sem-marcar.js';
import { carregarRede, type UnidadeDaRede } from '../agent/rede-doutor-hernia.js';

import { motivoDaRecusaAnterior } from './follow-up-um-cerebro-recusas.js';

/**
 * O motivo da recusa anterior que o agente deve receber na nova tentativa — SÓ com a chave LIGADA. Desligada (ou em papel, onde o envio não muda) o prompt é o da main,
 * mesmo que ainda haja recusa guardada na memória (até 1 h depois de desligar).
 */
export function motivoParaEvitar(slug: string, conversationId: string, indice: number, agora: number = Date.now()): string | null {
  return estadoDoPortaoDoFollowUp(slug) === 'ligado' ? motivoDaRecusaAnterior(conversationId, indice, agora) : null;
}

export const ID_FOLLOW_UP_UM_CEREBRO = 'follow-up-um-cerebro';
export const AUTOMACAO_DA_SIMULACAO = ID_FOLLOW_UP_UM_CEREBRO;
/** O texto recusado ganha mais uma tentativa (o modelo escreve de novo no minuto seguinte); na seguinte o degrau é pulado. */
export const MAX_RECUSAS_POR_DEGRAU = 2;

/** O desfecho do portão. Todo consumidor faz `switch (d.tipo)` exaustivo (ver `desfechoImpossivel`). */
export type Decisao =
  /** o texto que o agente escreveu sai como está */
  | { tipo: 'mandar'; motivo: string }
  /**
   * o texto NÃO sai agora. `tentarDeNovo`: devolve o degrau e o agente escreve de novo no minuto seguinte; falso = o degrau fica queimado (já foi tentado
   * `MAX_RECUSAS_POR_DEGRAU` vezes) e a escada segue no degrau seguinte.
   */
  | { tipo: 'calar'; motivo: string; tentarDeNovo: boolean };

export type TipoDeDecisao = Decisao['tipo'];

/** Para o `default` do `switch`: se uma variante nova entrar em `Decisao` e faltar o `case`, o TypeScript não compila. */
export function desfechoImpossivel(x: never): never {
  throw new Error(`desfecho do portão não tratado: ${JSON.stringify(x)}`);
}

/** O estado da chave na unidade; Caxias e Petrópolis valem «desligado» mesmo com `*` ou linha gravada. */
export function estadoDoPortaoDoFollowUp(slug: string, env: NodeJS.ProcessEnv = process.env): Estado {
  if (UNIDADES_FORA_DAS_FALTAS.includes(slug)) return 'desligado';
  return estadoDaAutomacao(slug, ID_FOLLOW_UP_UM_CEREBRO, env.FOLLOW_UP_UM_CEREBRO_SLUGS);
}

/**
 * O que a régua do Kommo NÃO confere aqui, e por quê:
 *  - valor em reais: o guardrail da régua (`guardrailDaRegua`) já o confere com o catálogo e a oferta da campanha do paciente — conferir de novo contra uma lista
 *    menor recusaria oferta legítima.
 */
export const MOTIVOS_QUE_A_REGUA_JA_CONFERE: ReadonlySet<MotivoDeRecusa> = new Set<MotivoDeRecusa>(['valor-fora-dos-dados']);

/**
 * Sem consulta marcada o dia da semana e «hoje/amanhã» perto de «horário» são a oferta de VER a agenda («Quer que eu veja os horários de quinta?»), que o guardrail da
 * régua deixa passar de propósito (`horarioInventadoNoDegrau`: sem hora, não é oferta). Só com consulta no vínculo eles viram erro (a consulta é OUTRO dia).
 */
export const SO_COM_CONSULTA: ReadonlySet<MotivoDeRecusa> = new Set<MotivoDeRecusa>(['dia-da-semana', 'data-errada']);

// ── o que NÃO é dado inventado: o texto é limpo disto ANTES da conferência ──────────────────────────────

const HORA = '(?:[01]?\\d|2[0-3])\\s*(?:h(?:\\s*[0-5]\\d)?|:\\s*[0-5]\\d|\\s+horas?)';
const SO_HORA = new RegExp(HORA, 'gi');
/**
 * «ver / verificar / consultar / checar / olhar … (até 40 caracteres, sem número, sem «tenho» nem «há», salvo em «ver SE há…») … horário / vaga / agenda / disponibilidade»: o verbo é de CONSULTAR, então o
 * que vem depois é o objeto da consulta, não algo que temos («Consigo ver os horários desta semana», «Vou verificar com a equipe qual a melhor vaga»).
 */
const OFERTA_DE_VER_A_AGENDA =
  /\b(?:ver|verificar|consultar|checar|olhar|conferir|buscar|procurar|pesquisar|analisar)\b(?:(?!(?<![\p{L}\d])(?<!\bse\s)(?:tenho|temos|h[áa]|abriu|liberou|surgiu|sobrou|reservei|garanti)(?![\p{L}\d]))[^.!?\n\d]){0,40}?\b(?:hor[áa]rios?|vagas?|agenda|disponibilidade|encaixes?)\b(?:\s+(?:dispon[íi]ve(?:l|is)|livres?))?/giu;
const FUNCIONAMENTO_EM_FAIXA = new RegExp(`\\b(?:das?|de|entre|a\\s+partir\\s+d[aeo]s?)\\s+(?:as\\s+)?${HORA}\\s*(?:[àa]s|a|at[ée]|e|-|–)\\s*(?:as\\s+)?${HORA}`, 'gi');
const FUNCIONAMENTO_EM_PALAVRA = /\b(?:atendemos|funcionamos|funcionamento|abrimos|fechamos|expediente|hor[áa]rio\s+de\s+(?:atendimento|funcionamento))\b[^.!?\n]{0,40}/gi;

/** «Consigo ver os horários desta semana pra você?»: oferta de CONSULTAR a agenda, não promessa de vaga. Só o verbo e o objeto saem; o resto do texto continua conferido. */
export function semOfertaDeVerAAgenda(texto: string): string {
  return texto.replace(OFERTA_DE_VER_A_AGENDA, ' a agenda ');
}

/** «das 8h às 18h», «atendemos até as 18h»: horário de funcionamento da clínica, não de consulta. */
export function semHorarioDeFuncionamento(texto: string): string {
  return texto.replace(FUNCIONAMENTO_EM_FAIXA, ' ').replace(FUNCIONAMENTO_EM_PALAVRA, (m) => m.replace(SO_HORA, ' '));
}

const dois = (n: number): string => String(n).padStart(2, '0');

/** A hora que o paciente disse («depois das 17h») repetida no texto não é hora oferecida por nós. */
export function semHorasDoPaciente(texto: string, falas: readonly string[]): string {
  let t = texto;
  const vistas = new Set<string>();
  for (const f of falas) {
    for (const h of mencoesDeHora(f)) {
      const k = `${h.hh}:${h.mm}`;
      if (vistas.has(k)) continue;
      vistas.add(k);
      const hh = `0?${h.hh}`;
      const minutos = h.mm === 0 ? '(?:\\s*h(?:\\s*00)?|\\s*:\\s*00|\\s+horas?)' : `(?:\\s*h\\s*${dois(h.mm)}|\\s*:\\s*${dois(h.mm)})`;
      t = t.replace(new RegExp(`(?<![\\d:/.,])${hh}${minutos}(?![a-zà-ú\\d])`, 'gi'), ' ');
    }
  }
  return t;
}

const NOME_DO_DIA = ['domingo', 'segunda', 'ter[çc]a', 'quarta', 'quinta', 'sexta', 's[áa]bado'];

/**
 * A VÉSPERA da consulta gravada é lastro: a intenção da cobrança do Pix pede «até quando pagar (a véspera da consulta)». Saem do texto a data da véspera, o dia da semana
 * dela e «hoje»/«amanhã» quando a véspera é hoje/amanhã; o resto continua conferido contra a consulta.
 */
export function semAVespera(texto: string, consulta: string | null, agora: Date): string {
  const m = consulta ? /^(\d{4})-(\d{2})-(\d{2})/.exec(consulta) : null;
  if (!m) return texto;
  const v = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]) - 1));
  const [y, mes, d] = [v.getUTCFullYear(), v.getUTCMonth() + 1, v.getUTCDate()];
  let t = texto;
  // do fim para o começo, para os índices não andarem
  const datas = mencoesDeData(texto)
    .filter((x) => x.d === d && (x.m === null || x.m === mes) && (x.y === null || x.y === y))
    .sort((a, b) => b.de - a.de);
  for (const x of datas) t = `${t.slice(0, x.de)} ${t.slice(x.ate)}`;
  t = t.replace(new RegExp(`(?<![\\p{L}])${NOME_DO_DIA[v.getUTCDay()]}(?:-feira)?(?![\\p{L}])`, 'giu'), ' ');
  const hoje = diaEmBelem(agora);
  const iso = `${y}-${dois(mes)}-${dois(d)}`;
  if (iso === hoje) t = t.replace(/(?<![\p{L}])hoje(?![\p{L}])/giu, ' ');
  if (iso === diaEmBelem(new Date(agora.getTime() + 86_400_000))) t = t.replace(/(?<![\p{L}])amanh[ãa](?![\p{L}])/giu, ' ');
  return t;
}

export interface ContextoDoDegrau {
  slug: string;
  /** `AAAA-MM-DDTHH:mm` da consulta que o vínculo com a franquia tem para este lead, ou null */
  consulta: string | null;
  rede: ReadonlyArray<UnidadeDaRede>;
  agora: Date;
  /** as últimas falas do paciente (a hora que ELE disse não conta como hora nossa; a cidade que ELE citou passa nas formas neutras) */
  falasDoPaciente: readonly string[];
  /**
   * O degrau é da escada de PAGAMENTO (`pularSePagou`/`soPix`): a consulta JÁ está marcada, mas o vínculo com a franquia só a tem em 23 de 135 cobranças de Pix
   * (30 dias medidos). Sem consulta no vínculo, a data/hora/dia que o texto cita (o prazo, a véspera) NÃO tem como ser conferida: não se recusa por isso.
   */
  pagamento?: boolean;
}

/** Os fatos de que `recusarTexto` precisa, tirados do cadastro do Kommo (a rede) e do vínculo com a franquia. */
export function fatosDoDegrau(c: ContextoDoDegrau): FatosDoTexto {
  const minha = c.rede.find((u) => u.slug === c.slug);
  const cidadeDe = (u: UnidadeDaRede): string => u.cidade.split('/')[0]!.trim();
  const minhaCidade = minha ? cidadeDe(minha).toLowerCase() : '';
  return {
    agora: c.agora,
    consulta: c.consulta ? consultaParaTexto(c.consulta.slice(0, 10), c.consulta.slice(11, 16)) : null,
    unidade: {
      endereco: minha?.endereco?.trim() || null,
      // a régua não manda link: qualquer um que o modelo escreva é de fora
      mapa: null,
      outrasCidades: c.rede.filter((u) => u.slug !== c.slug).map(cidadeDe).filter((x) => x && x.toLowerCase() !== minhaCidade),
      valores: [],
    },
    // a cobrança nunca promete vaga nem horário novo (o prompt da régua já proíbe)
    podeFalarDeVaga: false,
    textoPronto: null,
    // com a consulta já marcada (no vínculo, ou degrau de pagamento) outra cidade é sempre recusada
    ...(minhaCidade && !c.consulta && !c.pagamento ? { excecaoDaCidade: { nossaCidade: minhaCidade, falasDoPaciente: c.falasDoPaciente } } : {}),
  };
}

/** A decisão. PURA (a contagem de recusas entra como número). */
export function decidirDoDegrau(texto: string, c: ContextoDoDegrau, recusasAnteriores: number): Decisao {
  // data CONCRETA escrita (15/12, «15 de dezembro», «dia 15»; não «24/7» nem «Rua 7 de Setembro»): sem consulta, essa É invenção
  const dataExplicita = mencoesDeData(texto).length > 0;
  let t = semHorarioDeFuncionamento(semOfertaDeVerAAgenda(texto));
  if (c.consulta) t = semAVespera(t, c.consulta, c.agora);
  else t = semHorasDoPaciente(t, c.falasDoPaciente);
  const r = recusarTexto(t, fatosDoDegrau(c));
  const semLastroDeConsulta = !c.consulta && c.pagamento === true;
  const motivos = r
    ? r.todos.filter((m) => {
        if (MOTIVOS_QUE_A_REGUA_JA_CONFERE.has(m)) return false;
        if (semLastroDeConsulta && (SO_COM_CONSULTA.has(m) || m === 'hora-errada')) return false;
        return c.consulta || !SO_COM_CONSULTA.has(m) || (m === 'data-errada' && dataExplicita);
      })
    : [];
  if (motivos.length === 0) return { tipo: 'mandar', motivo: 'o texto confere com a consulta e com os dados da unidade' };
  return { tipo: 'calar', motivo: rotuloDaRecusa(motivos[0]!), tentarDeNovo: recusasAnteriores + 1 < MAX_RECUSAS_POR_DEGRAU };
}

/** Onde a decisão aconteceu: o degrau (0-based) e a tentativa (1 = a primeira vez que este degrau passou pelo portão). */
export interface OndeFoi {
  indice: number;
  tentativa: number;
}

export interface DependenciasDoPortao {
  estado(slug: string): Estado;
  vinculo(unitId: string, leadId: number, fuso: string): Promise<string | null>;
  rede(): Promise<ReadonlyArray<UnidadeDaRede>>;
  falasDoPaciente(conversationId: string): Promise<string[]>;
  registrar(unit: { id: string; slug: string }, leadId: number, d: Decisao, onde: OndeFoi): void;
  agora(): Date;
}

/**
 * O registro da tela, UMA LINHA POR DEGRAU E TENTATIVA (`alvo` = `follow-up:d<degrau>:t<tentativa>`): o «mandaria» do degrau seguinte não apaga o «pularia» do anterior, e a
 * recusa que a reescrita resolveu continua contável. `valor` = o TIPO da decisão; `noCartao` = o que o portão faz com ela (`envia` | `reescreve` | `pula`); `motivo` = o porquê.
 * Nunca grava o texto.
 */
export function registrarDecisaoDoDegrau(unit: { id: string; slug: string }, leadId: number, d: Decisao, onde: OndeFoi): void {
  const alvo = `follow-up:d${onde.indice + 1}:t${onde.tentativa}`;
  switch (d.tipo) {
    case 'mandar':
      registrarSimulacao(unit, AUTOMACAO_DA_SIMULACAO, { leadId, acao: 'mandaria', alvo, valor: d.tipo, noCartao: 'envia', motivo: d.motivo });
      return;
    case 'calar':
      registrarSimulacao(unit, AUTOMACAO_DA_SIMULACAO, { leadId, acao: 'pularia', alvo, valor: d.tipo, noCartao: d.tentarDeNovo ? 'reescreve' : 'pula', motivo: d.motivo });
      return;
    default:
      return desfechoImpossivel(d);
  }
}

export const dependenciasReais: DependenciasDoPortao = {
  estado: (slug) => estadoDoPortaoDoFollowUp(slug),
  vinculo: agendamentoDoVinculo,
  rede: () => carregarRede(),
  falasDoPaciente: async (conversationId) =>
    (await prisma.message.findMany({ where: { conversationId, role: 'user' }, orderBy: { createdAt: 'desc' }, take: 6, select: { content: true } })).map((m) => m.content),
  registrar: registrarDecisaoDoDegrau,
  agora: () => new Date(),
};

export interface ResultadoDoPortao {
  /** o que o portão decidiu (é o que vai para o registro, em papel ou ligado) */
  decisao: Decisao;
  /** o que quem envia DEVE fazer: no papel é sempre «mandar» (o envio não muda); ligada, a própria decisão; desligada, «mandar» sem ter lido nada */
  aplicar: Decisao;
}

const MANDAR_COMO_SEMPRE: Decisao = { tipo: 'mandar', motivo: 'chave desligada' };

/**
 * Passa o texto que o agente escreveu pelo portão, ANTES de o degrau seguir para o Kommo.
 * Desligada: devolve «mandar» sem ler nada nem registrar (a régua é a da main). Qualquer falha do portão manda o texto como hoje: a régua não para por causa dele.
 */
export async function passarPeloPortaoDoDegrau(
  a: { unit: Pick<Unit, 'id' | 'slug'> & Partial<Pick<Unit, 'businessHoursTimezone' | 'spineTimezone'>>; leadId: number; conversationId: string; indice: number; texto: string; pagamento?: boolean },
  deps: DependenciasDoPortao = dependenciasReais,
): Promise<ResultadoDoPortao> {
  try {
    const estado = deps.estado(a.unit.slug);
    if (estado === 'desligado') return { decisao: MANDAR_COMO_SEMPRE, aplicar: MANDAR_COMO_SEMPRE };
    const agora = deps.agora();
    const [consulta, rede, falasDoPaciente] = await Promise.all([deps.vinculo(a.unit.id, a.leadId, fusoDaUnidade(a.unit)), deps.rede(), deps.falasDoPaciente(a.conversationId)]);
    const anteriores = recusasVigentes(a.conversationId, a.indice, agora.getTime());
    const decisao = decidirDoDegrau(a.texto, { slug: a.unit.slug, consulta, rede, agora, falasDoPaciente, pagamento: a.pagamento }, anteriores);
    // só o LIGADO conta recusa: o papel não impede nada e não pode fazer o ligado desistir antes de tentar
    if (estado === 'ligado' && decisao.tipo === 'calar') anotarRecusa(a.conversationId, a.indice, decisao.motivo, agora.getTime());
    else if (decisao.tipo === 'mandar') esquecerRecusa(a.conversationId, a.indice);
    deps.registrar(a.unit, a.leadId, decisao, { indice: a.indice, tentativa: anteriores + 1 });
    return { decisao, aplicar: estado === 'ligado' ? decisao : { tipo: 'mandar', motivo: 'só no papel: o envio não muda' } };
  } catch (err) {
    logger.warn({ err: String(err), unit: a.unit.slug, leadId: a.leadId }, `${ID_FOLLOW_UP_UM_CEREBRO}: o portão falhou — o degrau sai como sempre`);
    const d: Decisao = { tipo: 'mandar', motivo: 'o portão falhou: o texto sai como sempre' };
    return { decisao: d, aplicar: d };
  }
}
