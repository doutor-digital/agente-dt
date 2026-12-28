/**
 * CONVERSA PARA QUEM TEM CONSULTA E NÃO TEM CONVERSA (23/12/2026) — automação `chatwoot-conversa-do-lembrete`, chave própria que passa pelo seco antes (`exigeSecoAntes`). Padrão da casa: unidade de conta própria no CRM (Imperatriz) nasce em «só no papel», que só LÊ e anota; unidade sem conta própria, desligada.
 *
 * Por que existe. Imperatriz saiu da Kommo e foi para o CRM (Chatwoot) em 23/12/2026: os 9.658 contatos importados quase não têm CONVERSA, e a régua só decide pelas
 * conversas da caixa (atributos `data_consulta`, `hora_consulta`, `situacao_consulta`, `etapa`). A agenda da franquia só entra pela `chatwoot-agenda`, que casa o agendamento
 * com uma conversa que JÁ EXISTE pelo telefone. Resultado medido: 101 agendamentos nos próximos 14 dias e 0 casados — ninguém recebia véspera nem lembrete do dia.
 *
 * O que faz. Para cada paciente com consulta COMERCIAL de pé (Avaliação, Retorno, Retorno com exames) de hoje até o próximo dia útil + 1 (`ultimoDiaDaJanela`) e SEM conversa na caixa, abre UMA conversa
 * vazia (acha o contato pelo telefone ou o cria). Só isso. NÃO manda mensagem, NÃO grava atributo e NÃO mexe em etapa:
 *   - a `chatwoot-agenda` (15 min) enxerga a conversa nova, casa pelo telefone e grava data, hora, situação, categoria e etapa — a mesma fonte, o mesmo escritor de sempre;
 *   - a régua (10 min) vê a consulta de pé e manda a véspera (24 h) e o lembrete do dia (3 h) pelo MODELO aprovado (janela de 24 h fechada: só modelo), com todas as travas dela:
 *     uma vez por consulta (`regra|chave` registrada no banco), horário 08–20 h, modelo aprovado e com as variáveis certas, teto, caixa que entrega, cartão no Kommo.
 * Decisão de desenho (a pedida era «abrir a conversa com o modelo»): UM remetente só. Mandar o modelo daqui seria o segundo escritor da mesma mensagem — a régua mandaria a véspera
 * de novo ao ver a consulta. Aqui a abertura é só a «porta»; quem fala com o paciente continua sendo quem já sabe não repetir.
 *
 * A conversa nasce MARCADA com a etiqueta `lembrete-consulta` (`chatwoot-lembrete-marca.ts`): o Chatwoot grava `waiting_since` na criação e a caixa atribui sozinha, então sem a marca ela apareceria
 * como «paciente esperando», «chegou hoje», «agendou hoje», lead e sino. Telas e sino IGNORAM a conversa marcada; na 1ª mensagem do paciente o webhook tira a etiqueta e ela conta como qualquer outra.
 * IMPORTANTE: abrir a conversa põe o paciente na régua INTEIRA (véspera, dia, preparo, depois da consulta…), não só no lembrete; e, como toda unidade cortada da Kommo com conta própria nasce em
 * «só no papel», o seco liga sozinho nelas (só lê e anota).
 *
 * Travas (todas FECHADAS: na dúvida, não abre):
 *  - só unidade FORA da Kommo (`CHATWOOT_KOMMO_CORTADO_SLUGS`): nas outras o lembrete é do robô do Kommo e abrir conversa duplicaria;
 *  - só abre de verdade com a `chatwoot-agenda` e a `chatwoot-regua` LIGADAS na unidade (sem elas a conversa ficaria vazia e inútil); com qualquer uma fora do ligado esta fica no papel (seco: só lê e anota);
 *  - só de segunda a sexta, 08–20 h, fora de feriado nacional (a rede fecha no sábado; se a unidade tem expediente cadastrado, vale ele): o paciente nunca vê uma conversa nova de madrugada;
 *  - só se achar UM WhatsApp no cadastro da franquia para o nome; se há mais de um cadastro com o mesmo nome e os telefones diferem (ou algum não tem), pula: nada de palpite virar identidade;
 *  - nunca para paciente em tratamento ou de alta (contato com `funil` = Tratamento, `etapa_tratamento` preenchida ou etapa Fechou): não é lead;
 *  - só se o telefone casar com UM contato no CRM (ou com nenhum, e então o contato é criado); dois contatos parecidos = pula e avisa (o `chatwoot-duplicados` os junta);
 *  - nunca se o contato já tem conversa NESTA caixa (conferido ao vivo, não só pela listagem, que pode estar velha ou cortada; as de arquivo/histórico não contam como conversa);
 *  - só em unidade com UMA caixa WhatsApp Cloud (com duas não há como saber por qual a clínica fala com este paciente);
 *  - 1 abertura por consulta (`idSchedule`, memória do processo + conferência ao vivo), no máximo `MAX_ABERTURAS_POR_CICLO` por ciclo.
 * Seco: decide, registra «mandaria» na tela das automações e no log; NÃO escreve nada no Chatwoot (nem contato, nem conversa).
 */
import { logger } from './logger.js';
import { prisma } from './prisma.js';
import { estadoDaAutomacao, type Estado } from './automacoes-estado.js';
import { chamar, contaChatwootDoAmbiente, contextoDaCaixa, criarContextoChatwoot, type ContextoChatwoot } from '../mcp-remoto/chatwoot.js';
import { CAIXAS_REGUA, ID_REGUA, ehArquivo, janelaAberta } from './chatwoot-regua.js';
import { ETIQUETA_LEMBRETE } from './chatwoot-lembrete-marca.js';
import { dentroDoExpediente, lerExpediente, type Expediente } from './expediente.js';
import { CAIXAS_CLOUD } from './chatwoot-unidades.js';
import { ID_AGENDA, agendamentoQueVale, categoriaDoChatwoot, situacaoDoChatwoot, type ConversaDaCaixa } from './chatwoot-agenda.js';
import { paginasDaCaixa } from './chatwoot-caixa-lista.js';
import { mudarEtiquetas } from './chatwoot-porta.js';
import { mesmoTelefone } from './chatwoot-lida.js';
import { kommoCortado } from './kommo-cortado.js';
import { dataLocalISO, ehFeriadoNacional } from './feriados.js';
import { normalizar } from './franquia-sync.js';
import { registrarSimulacao } from './so-no-papel.js';
import { searchClients, searchSchedules, somarDias, type SpineSchedule } from '../services/spine.service.js';

export const ID_CONVERSA_DO_LEMBRETE = 'chatwoot-conversa-do-lembrete';
const SWEEP_MS = 15 * 60_000;
const PRIMEIRA_MS = 260_000;
/**
 * O último dia (AAAA-MM-DD) cuja consulta já merece conversa aberta HOJE: o PRÓXIMO dia útil (segunda a sexta, fora de feriado nacional) + 1. A conversa tem de existir antes da véspera
 * da consulta; na sexta, a consulta de segunda tem a véspera no domingo (a régua fecha), então ela abre na sexta; na quinta de Natal, a de segunda abre na quinta. A régua decide a hora de falar.
 */
export function ultimoDiaDaJanela(hoje: string): string {
  let dia = somarDias(hoje, 1);
  for (let i = 0; i < 10; i++) {
    const semana = new Date(`${dia}T00:00:00Z`).getUTCDay();
    if (semana !== 0 && semana !== 6 && !ehFeriadoNacional(dia)) break;
    dia = somarDias(dia, 1);
  }
  return somarDias(dia, 1);
}
export const MAX_ABERTURAS_POR_CICLO = 15;
const MAX_PAGINAS = 40;
const VALIDADE_DA_LISTA_MS = 7 * 60_000;
/** só estas categorias viram lembrete COMERCIAL na régua (consulta-vespera/dia/preparo); sessão e retorno após tratamento têm o funil de tratamento */
const CATEGORIAS_COM_LEMBRETE: ReadonlySet<string> = new Set(['Avaliação', 'Retorno', 'Retorno com exames']);

export interface Candidato {
  /** o agendamento que vale (id na franquia) */
  idSchedule: number;
  nome: string;
  dia: string;
  hora: string | null;
  categoria: string;
}

/**
 * Quem tem consulta comercial de pé de hoje até `ultimoDiaDaJanela(hoje)`. Um agendamento por pessoa (o próximo de pé, `agendamentoQueVale`); sem id de agendamento, sem nome ou sem dia não
 * entra, e a consulta de HOJE que já passou (`horaAgora` = «HH:mm» na unidade) também não: abrir conversa para ela não lembra de nada. Puro.
 */
export function candidatosDaAgenda(agenda: readonly SpineSchedule[], hoje: string, horaAgora: string | null = null): Candidato[] {
  const porNome = new Map<string, SpineSchedule[]>();
  for (const s of agenda) {
    const n = normalizar(s.clientName);
    if (n) porNome.set(n, [...(porNome.get(n) ?? []), s]);
  }
  const ate = ultimoDiaDaJanela(hoje);
  const saida: Candidato[] = [];
  for (const lista of porNome.values()) {
    const s = agendamentoQueVale([...lista], hoje);
    if (!s || !s.dayLocal || s.idSchedule === null || !s.clientName) continue;
    if (s.dayLocal < hoje || s.dayLocal > ate || !['Agendado', 'Confirmado'].includes(situacaoDoChatwoot(s))) continue;
    const categoria = categoriaDoChatwoot(s.categoryName);
    if (!categoria || !CATEGORIAS_COM_LEMBRETE.has(categoria)) continue;
    const hora = s.timeLocal && /^\d{2}:\d{2}/.test(s.timeLocal) ? s.timeLocal.slice(0, 5) : null;
    if (horaAgora && s.dayLocal === hoje && hora && hora <= horaAgora) continue; // a consulta de hoje que já passou
    saida.push({ idSchedule: s.idSchedule, nome: s.clientName, dia: s.dayLocal, hora, categoria });
  }
  return saida.sort((a, b) => `${a.dia} ${a.hora ?? ''}`.localeCompare(`${b.dia} ${b.hora ?? ''}`) || a.idSchedule - b.idSchedule);
}

/**
 * O estado EFETIVO. Só abre conversa de verdade (`ligado`) quando a chave própria, a régua (quem vai falar com o paciente) e a agenda (quem preenche a consulta) estão TODAS ligadas: sem
 * uma delas a conversa ficaria vazia e inútil. Qualquer uma que não esteja ligada deixa esta no papel (`seco`: só lê e registra «mandaria», nada é escrito, e dá para medir antes de ligar).
 * Só a chave própria desligada desliga.
 */
export function estadoEfetivo(proprio: Estado, regua: Estado, agenda: Estado): Estado {
  if (proprio === 'desligado') return 'desligado';
  return proprio === 'ligado' && regua === 'ligado' && agenda === 'ligado' ? 'ligado' : 'seco';
}

/**
 * Pode abrir conversa AGORA? Sem expediente cadastrado: segunda a SEXTA, 08–20 h (a janela da régua, sem o sábado: a rede fecha no sábado), fora de feriado nacional. Com expediente cadastrado na
 * unidade (`business_hours_expediente`): a janela da régua E o expediente (que já exclui feriado). Puro.
 */
export function podeAbrirAgora(agora: Date, tz = 'America/Belem', expediente: Expediente | null = null): boolean {
  if (!janelaAberta(agora)) return false;
  const partes = new Intl.DateTimeFormat('en-US', { timeZone: tz, weekday: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(agora);
  const pega = (t: string): string => partes.find((x) => x.type === t)?.value ?? '';
  const dia = pega('weekday').slice(0, 3).toLowerCase();
  const feriado = ehFeriadoNacional(dataLocalISO(agora, tz));
  if (expediente) return dentroDoExpediente(expediente, dia, Number(pega('hour')) * 60 + Number(pega('minute')), feriado);
  return !feriado && dia !== 'sat' && dia !== 'sun';
}

/** O contato do CRM que é a pessoa deste telefone. */
export interface ContatoDoCrm {
  id: number;
  telefone: string;
  /** os atributos personalizados do CONTATO (na conta 6 o funil e a etapa vieram da Kommo para o contato) */
  attrs?: Record<string, unknown>;
}

const txt = (v: unknown): string => (typeof v === 'string' ? v.trim() : '');
/** Paciente em tratamento ou de alta (o estado que veio da Kommo para o contato): não é lead, não ganha conversa. */
export function ehPacienteDeTratamentoOuAlta(attrs: Record<string, unknown> | undefined): boolean {
  if (!attrs) return false;
  return txt(attrs.funil) === 'Tratamento' || txt(attrs.etapa_tratamento) !== '' || txt(attrs.etapa) === 'Fechou';
}

export interface PortasDoLembrete {
  /** os contatos do CRM com este telefone (mesmo DDI+DDD e 8 últimos dígitos); lança se não deu para ler */
  contatosPorTelefone(telefone: string): Promise<ContatoDoCrm[]>;
  /** as caixas em que o contato tem conversa (de qualquer status); lança se não deu para ler */
  caixasDoContato(contatoId: number): Promise<number[]>;
  criarContato(nome: string, telefone: string): Promise<number>;
  /** abre a conversa vazia na caixa; devolve o id dela */
  abrirConversa(contatoId: number, caixa: number): Promise<number>;
  /** põe a etiqueta `lembrete-consulta` na conversa recém-aberta (a marca que as telas e o sino respeitam) */
  marcarConversa(conversa: number): Promise<void>;
}

export type Veredito =
  | { tipo: 'abrir'; contato: number | null }
  | { tipo: 'pular'; motivo: 'sem-whatsapp-unico' | 'cadastro-nao-lido' | 'ja-tem-conversa' | 'contatos-parecidos' | 'sem-leitura-do-crm' | 'em-tratamento-ou-alta' | 'telefone-invalido' };

/**
 * A decisão de UM candidato: o WhatsApp único do cadastro, o contato único do CRM e a conversa ao vivo. Lê o CRM; não escreve nada. `conversasDaListagem` = as conversas que a listagem da
 * caixa trouxe (pode estar velha). Qualquer dúvida é «pular».
 */
export async function decidirCandidato(
  fones: readonly string[] | null,
  conversasDaListagem: readonly Pick<ConversaDaCaixa, 'telefone'>[],
  caixa: number,
  portas: Pick<PortasDoLembrete, 'contatosPorTelefone' | 'caixasDoContato'>,
): Promise<Veredito & { telefone?: string }> {
  if (!fones) return { tipo: 'pular', motivo: 'cadastro-nao-lido' };
  if (fones.length !== 1) return { tipo: 'pular', motivo: 'sem-whatsapp-unico' };
  const telefone = fones[0]!;
  // só celular do Brasil (55 + DDD + 8 ou 9 dígitos): o resto o Chatwoot recusa («phone number should be in e164 format») a cada 15 min; pula uma vez e anota
  if (!/^55\d{10,11}$/.test(telefone.replace(/\D/g, ''))) return { tipo: 'pular', motivo: 'telefone-invalido' };
  if (conversasDaListagem.some((c) => mesmoTelefone(c.telefone, telefone))) return { tipo: 'pular', motivo: 'ja-tem-conversa' };
  let contatos: ContatoDoCrm[];
  try {
    contatos = await portas.contatosPorTelefone(telefone);
  } catch {
    return { tipo: 'pular', motivo: 'sem-leitura-do-crm' };
  }
  if (contatos.length > 1) return { tipo: 'pular', motivo: 'contatos-parecidos' };
  if (contatos.length === 1) {
    if (ehPacienteDeTratamentoOuAlta(contatos[0]!.attrs)) return { tipo: 'pular', motivo: 'em-tratamento-ou-alta' };
    try {
      if ((await portas.caixasDoContato(contatos[0]!.id)).includes(caixa)) return { tipo: 'pular', motivo: 'ja-tem-conversa' };
    } catch {
      return { tipo: 'pular', motivo: 'sem-leitura-do-crm' };
    }
    return { tipo: 'abrir', contato: contatos[0]!.id, telefone: contatos[0]!.telefone };
  }
  return { tipo: 'abrir', contato: null, telefone: `+${telefone.replace(/\D/g, '')}` };
}

export interface ResumoDoCiclo {
  agenda: number;
  candidatos: number;
  abertas: number;
  /** quantas abriria (seco) */
  abriria: number;
  puladas: Record<string, number>;
  /** conversas abertas em que a etiqueta NÃO foi posta (aparecem como «paciente esperando» até alguém tirar do alerta): erro grave, vai no log */
  semMarca: number;
}

export interface DepsDoCiclo {
  portas: PortasDoLembrete;
  /** os agendamentos de hoje até `fim`; null = não leu */
  agenda(inicio: string, fim: string): Promise<SpineSchedule[] | null>;
  /** o(s) WhatsApp do cadastro com este nome; null = a busca falhou */
  fonesDoNome(nome: string): Promise<string[] | null>;
  /** as conversas da caixa pela listagem (telefone de cada uma) */
  conversasDaCaixa(): Promise<Array<Pick<ConversaDaCaixa, 'telefone'>>>;
  /** grava a decisão do seco para a tela das automações (melhor esforço) */
  anotar?(c: Candidato, acao: 'mandaria' | 'pularia', motivo: string): void;
  agora?: () => Date;
}

/** Os agendamentos que já ganharam conversa NESTE processo (caixa|idSchedule): um agendamento nunca abre duas. */
const abertas = new Set<string>();
export const _esquecerAbertas = (): void => abertas.clear();

export async function cicloDoLembrete(d: DepsDoCiclo, caixa: number, slug: string, modo: Exclude<Estado, 'desligado'>, hoje: string, horaAgora: string | null = null): Promise<ResumoDoCiclo> {
  const resumo: ResumoDoCiclo = { agenda: 0, candidatos: 0, abertas: 0, abriria: 0, puladas: {}, semMarca: 0 };
  const pula = (c: Candidato, motivo: string): void => {
    resumo.puladas[motivo] = (resumo.puladas[motivo] ?? 0) + 1;
    d.anotar?.(c, 'pularia', motivo);
  };
  const agenda = await d.agenda(somarDias(hoje, -1), ultimoDiaDaJanela(hoje));
  if (!agenda) {
    logger.warn({ slug }, `${ID_CONVERSA_DO_LEMBRETE}: não li a agenda da franquia — nada a fazer neste ciclo`);
    return resumo;
  }
  resumo.agenda = agenda.length;
  const candidatos = candidatosDaAgenda(agenda, hoje, horaAgora);
  resumo.candidatos = candidatos.length;
  if (!candidatos.length) return resumo;
  let listagem: Array<Pick<ConversaDaCaixa, 'telefone'>>;
  try {
    listagem = await d.conversasDaCaixa();
  } catch (err) {
    logger.warn({ err: String(err), slug, caixa }, `${ID_CONVERSA_DO_LEMBRETE}: não li as conversas da caixa — nada a fazer neste ciclo`);
    return resumo;
  }
  for (const c of candidatos) {
    const chave = `${caixa}|${c.idSchedule}`;
    if (abertas.has(chave)) continue;
    if (modo === 'ligado' && resumo.abertas >= MAX_ABERTURAS_POR_CICLO) break;
    const fones = await d.fonesDoNome(c.nome);
    const v = await decidirCandidato(fones, listagem, caixa, d.portas);
    if (v.tipo === 'pular') {
      pula(c, v.motivo);
      if (v.motivo === 'contatos-parecidos') logger.warn({ slug, caixa, agendamento: c.idSchedule }, `${ID_CONVERSA_DO_LEMBRETE}: o telefone casa com mais de um contato no CRM — não abro conversa (o juntar de duplicados resolve)`);
      continue;
    }
    if (modo === 'seco') {
      resumo.abriria++;
      d.anotar?.(c, 'mandaria', `abriria a conversa de ${c.categoria} de ${c.dia}${c.hora ? ` ${c.hora}` : ''} (${v.contato ? `contato ${v.contato}` : 'contato novo'})`);
      logger.info({ slug, caixa, agendamento: c.idSchedule, dia: c.dia, contato: v.contato }, `${ID_CONVERSA_DO_LEMBRETE}: [SECO] abriria a conversa deste paciente (nada gravado)`);
      continue;
    }
    try {
      const contato = v.contato ?? (await d.portas.criarContato(c.nome, v.telefone!));
      const conversa = await d.portas.abrirConversa(contato, caixa);
      // só DEPOIS de abrir: se falhar, o próximo ciclo tenta de novo (o contato já criado é achado pelo telefone). Se a resposta se perder com a conversa criada, a conferência ao vivo (`caixasDoContato`) a pega.
      abertas.add(chave);
      resumo.abertas++;
      // a marca vem logo depois (o Chatwoot não cria conversa com etiqueta): uma segunda tentativa antes de desistir; sem ela a conversa apareceria como «paciente esperando»
      try {
        try {
          await d.portas.marcarConversa(conversa);
        } catch {
          await d.portas.marcarConversa(conversa);
        }
      } catch (err) {
        resumo.semMarca++;
        logger.error({ err: String(err), slug, caixa, conversa, agendamento: c.idSchedule }, `${ID_CONVERSA_DO_LEMBRETE}: ABERTA SEM A ETIQUETA ${ETIQUETA_LEMBRETE} — vai aparecer como «paciente esperando» até alguém pôr a etiqueta`);
      }
      logger.info({ slug, caixa, agendamento: c.idSchedule, dia: c.dia, contato, conversa, contatoNovo: v.contato === null }, `${ID_CONVERSA_DO_LEMBRETE}: conversa aberta — a agenda e a régua seguem daqui`);
    } catch (err) {
      logger.warn({ err: String(err), slug, caixa, agendamento: c.idSchedule }, `${ID_CONVERSA_DO_LEMBRETE}: não consegui abrir a conversa — tento no próximo ciclo`);
      resumo.puladas['erro-ao-abrir'] = (resumo.puladas['erro-ao-abrir'] ?? 0) + 1; // (nada na tela do «só no papel»: a automação está ligada)
    }
  }
  if (resumo.abertas || resumo.abriria) logger.info({ slug, caixa, modo, ...resumo }, `${ID_CONVERSA_DO_LEMBRETE}: ciclo`);
  return resumo;
}

// ── o Chatwoot de verdade ──────────────────────────────────────────────────────────────────────

const lista = (r: unknown): any[] => {
  const x = r as any;
  return Array.isArray(x) ? x : Array.isArray(x?.payload) ? x.payload : Array.isArray(x?.data?.payload) ? x.data.payload : [];
};

export function portasDoChatwoot(ctx: ContextoChatwoot): PortasDoLembrete {
  const origem = 'conversa-do-lembrete';
  return {
    async contatosPorTelefone(telefone) {
      const busca = await chamar(ctx, 'GET', 'contacts/search', { query: { q: telefone.replace(/\D/g, '').slice(-8) }, baixa: true, origem });
      return lista(busca)
        .filter((c) => typeof c?.phone_number === 'string' && mesmoTelefone(c.phone_number, telefone))
        .map((c) => ({ id: Number(c.id), telefone: String(c.phone_number), attrs: (c.custom_attributes && typeof c.custom_attributes === 'object' ? c.custom_attributes : {}) as Record<string, unknown> }))
        .filter((c) => Number.isInteger(c.id) && c.id > 0);
    },
    async caixasDoContato(contatoId) {
      const r = await chamar(ctx, 'GET', `contacts/${contatoId}/conversations`, { baixa: true, origem });
      if (!Array.isArray((r as any)?.payload)) throw new Error(`não consegui ler as conversas do contato ${contatoId}`);
      // a conversa de ARQUIVO (etiqueta `historico`, importação) não é conversa: não impede de abrir uma viva
      return lista(r).filter((v) => !ehArquivo(v)).map((v) => Number(v?.inbox_id)).filter((n) => Number.isInteger(n));
    },
    async criarContato(nome, telefone) {
      const r = (await chamar(ctx, 'POST', 'contacts', { corpo: { name: nome, phone_number: telefone }, origem })) as any;
      const id = Number((r?.payload?.contact ?? r?.payload ?? r)?.id);
      if (!Number.isInteger(id) || id <= 0) throw new Error('o CRM não devolveu o contato criado');
      return id;
    },
    async abrirConversa(contatoId, caixa) {
      const ci = await chamar(ctx, 'GET', `contacts/${contatoId}/contactable_inboxes`, { origem });
      const sourceId = lista(ci).find((x) => Number(x?.inbox?.id) === caixa)?.source_id;
      if (typeof sourceId !== 'string' || !sourceId) throw new Error(`o CRM não deu a origem do contato ${contatoId} na caixa ${caixa}`);
      const r = (await chamar(ctx, 'POST', 'conversations', { corpo: { source_id: sourceId, inbox_id: caixa, contact_id: contatoId, status: 'open' }, origem })) as any;
      const id = Number(r?.id);
      if (!Number.isInteger(id) || id <= 0) throw new Error('o CRM não devolveu a conversa criada');
      return id;
    },
    async marcarConversa(conversa) {
      await mudarEtiquetas(ctx, conversa, [ETIQUETA_LEMBRETE]);
    },
  };
}

/**
 * O WhatsApp do cadastro da franquia SEM palpite. Mais de um cadastro com o MESMO nome: só vale se todos têm o mesmo telefone (cadastro duplicado da mesma pessoa); telefones diferentes, ou algum
 * sem telefone, = não dá para saber de qual é a consulta (duas «Maria Silva», uma com WhatsApp): devolve []. (`whatsDoCadastro`, da agenda, devolveria o único que existe — para gravar data numa
 * conversa já existente serve; para ABRIR conversa com uma pessoa, não.) Puro.
 */
export function fonesDoCadastroSemPalpite(clientes: Array<{ name: string | null; whatsapp: string | null }>, nome: string, limiteDaBusca = 20): string[] {
  // a busca da franquia é por nome PARCIAL e devolve no máximo `limiteDaBusca`: lista cheia = pode haver outro cadastro com o mesmo nome que não veio («demais»): sem palpite
  if (clientes.length >= limiteDaBusca) return [];
  const n = normalizar(nome);
  const iguais = clientes.filter((c) => normalizar(c.name) === n);
  if (!iguais.length) return [];
  const fones = iguais.map((c) => {
    const d = String(c.whatsapp ?? '').replace(/\D/g, '');
    return d.length >= 10 ? (d.length <= 11 ? `55${d}` : d) : '';
  });
  if (iguais.length > 1 && fones.some((f) => !f)) return [];
  const unicos = [...new Set(fones.filter(Boolean))];
  return iguais.length > 1 && unicos.length !== 1 ? [] : unicos;
}

/** nome (normalizado) → fones sem palpite, 6 h. Próprio: não é o cache da agenda (ela guarda a leitura mais frouxa). */
const cacheDeFones = new Map<string, { fones: string[]; ate: number }>();
export const _esquecerFones = (): void => cacheDeFones.clear();

const horaEm = (tz: string, agora: Date): string => new Intl.DateTimeFormat('en-GB', { timeZone: tz, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(agora);
const hojeEm = (tz: string, agora: Date): string => new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).format(agora);

/** A caixa de WhatsApp Cloud da unidade, se for UMA só (a régua fala por ela); null = zero ou várias. */
export function caixaUnicaDaUnidade(slug: string, regua: Readonly<Record<number, string>> = CAIXAS_REGUA, cloud: ReadonlySet<number> = CAIXAS_CLOUD): number | null {
  const caixas = Object.entries(regua).filter(([c, s]) => s === slug && cloud.has(Number(c))).map(([c]) => Number(c));
  return caixas.length === 1 ? caixas[0]! : null;
}

let timer: NodeJS.Timeout | null = null;
let primeira: NodeJS.Timeout | null = null;
let rodando = false;

/** O ciclo de UMA unidade com o Chatwoot e a franquia de verdade (o teste troca por um espião). */
export async function cicloDaUnidade(ctx: ContextoChatwoot, slug: string, caixa: number, modo: Exclude<Estado, 'desligado'>, agora: Date): Promise<void> {
  const unit = await prisma.unit.findUnique({ where: { slug } });
  if (!unit?.spineToken) return;
  const tz = unit.spineTimezone || 'America/Belem';
  // fora da janela de abertura (noite, domingo, feriado) nem o seco decide: o que ele conta tem de ser o que o ligado faria
  if (!podeAbrirAgora(agora, tz, lerExpediente(unit.businessHoursExpediente, slug))) return;
  const deps: DepsDoCiclo = {
    portas: portasDoChatwoot(ctx),
    agenda: async (ini, fim) => {
      const r = await searchSchedules(unit, { initialDate: ini, endDate: fim, rowsPerPage: 100 });
      if (!r.ok || !r.data || r.data.truncada) return null; // lista incompleta: não decide por ela
      return r.data.schedules;
    },
    fonesDoNome: async (nome) => {
      const k = `${slug}:${normalizar(nome)}`;
      const guardado = cacheDeFones.get(k);
      if (guardado && guardado.ate > Date.now()) return guardado.fones;
      const busca = await searchClients(unit, nome, 20);
      if (!busca.ok || !busca.data) return null;
      const fones = fonesDoCadastroSemPalpite(busca.data.clients, nome);
      if (cacheDeFones.size >= 5000) cacheDeFones.clear();
      cacheDeFones.set(k, { fones, ate: Date.now() + 6 * 3600_000 });
      await new Promise((ok) => setTimeout(ok, 250));
      return fones;
    },
    conversasDaCaixa: async () => {
      const lida = await paginasDaCaixa(ctx, caixa, { maxPaginas: MAX_PAGINAS, validadeMs: VALIDADE_DA_LISTA_MS, origem: 'conversa-do-lembrete' });
      const saida: Array<Pick<ConversaDaCaixa, 'telefone'>> = [];
      for (const pagina of lida.paginas as any[][]) {
        for (const v of pagina) {
          const tel = String(v?.meta?.sender?.phone_number ?? '');
          if (tel && !ehArquivo(v)) saida.push({ telefone: tel });
        }
      }
      return saida;
    },
    anotar: (cand, acao, motivo) => registrarSimulacao(unit, ID_CONVERSA_DO_LEMBRETE, { leadId: cand.idSchedule, acao, alvo: 'abrir-conversa', valor: `${cand.categoria} ${cand.dia}${cand.hora ? ` ${cand.hora}` : ''}`, motivo }),
  };
  await cicloDoLembrete(deps, caixa, slug, modo, hojeEm(tz, agora), horaEm(tz, agora));
}

export async function varrerConversasDoLembrete(ctx: ContextoChatwoot, e: NodeJS.ProcessEnv = process.env, agora: Date = new Date(), ciclo: typeof cicloDaUnidade = cicloDaUnidade): Promise<void> {
  const slugs = [...new Set(Object.values(CAIXAS_REGUA))];
  for (const slug of slugs) {
    const proprio = estadoDaAutomacao(slug, ID_CONVERSA_DO_LEMBRETE, e.CHATWOOT_CONVERSA_DO_LEMBRETE_SLUGS);
    if (proprio === 'desligado') continue;
    // só unidade FORA da Kommo: nas outras o lembrete é do robô de lá
    if (!kommoCortado(slug, e.CHATWOOT_KOMMO_CORTADO_SLUGS)) continue;
    const modo = estadoEfetivo(proprio, estadoDaAutomacao(slug, ID_REGUA, e.CHATWOOT_REGUA_SLUGS), estadoDaAutomacao(slug, ID_AGENDA, e.CHATWOOT_AGENDA_SLUGS));
    if (modo === 'desligado') continue;
    const caixa = caixaUnicaDaUnidade(slug);
    if (caixa === null) {
      logger.warn({ slug }, `${ID_CONVERSA_DO_LEMBRETE}: a unidade não tem UMA caixa WhatsApp Cloud na régua — não abro conversa`);
      continue;
    }
    const c = contextoDaCaixa(ctx, caixa, e);
    if (!c) {
      logger.warn({ slug, caixa }, `${ID_CONVERSA_DO_LEMBRETE}: a caixa ${caixa} não tem conta do Chatwoot válida — pulo, sem chamar o Chatwoot`);
      continue;
    }
    try {
      await ciclo(c, slug, caixa, modo, agora);
    } catch (err) {
      logger.warn({ err: String(err), slug }, `${ID_CONVERSA_DO_LEMBRETE}: ciclo falhou`);
    }
  }
}

async function varrer(ctx: ContextoChatwoot): Promise<void> {
  if (rodando) return;
  rodando = true;
  try {
    await varrerConversasDoLembrete(ctx);
  } finally {
    rodando = false;
  }
}

export function startChatwootConversaDoLembreteWorker(): void {
  if (timer) return;
  const conta = contaChatwootDoAmbiente();
  if (!conta) return;
  const ctx = criarContextoChatwoot(conta);
  primeira = setTimeout(() => void varrer(ctx), PRIMEIRA_MS);
  timer = setInterval(() => void varrer(ctx), SWEEP_MS);
  logger.info(`${ID_CONVERSA_DO_LEMBRETE}: worker iniciado`);
}

export function stopChatwootConversaDoLembreteWorker(): void {
  if (primeira) clearTimeout(primeira);
  if (timer) clearInterval(timer);
  primeira = null;
  timer = null;
}
