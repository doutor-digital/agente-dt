/**
 * UM CÉREBRO SÓ (piloto Parauapebas) — automação `chatwoot-um-cerebro`, padrão DESLIGADA.
 *
 * O problema: a Sofia, a régua, as rotinas e o aviso de espera falam com o paciente cada um pelo seu relógio, com texto pronto, sem ler a conversa — e a régua
 * decide pela ETAPA do cartão, que depende de a equipe preencher. Resultado: a Sofia pergunta «onde dói», 17 minutos depois a régua diz «fiquei sem sua
 * resposta» e dias depois outro modelo avisa «seu atendimento será encerrado» com a Sofia ainda conversando.
 *
 * Este arquivo é o PORTÃO ÚNICO por onde toda mensagem automática ao paciente passa ANTES de sair. Função pura: decide MANDAR / ADAPTAR / CALAR só com fontes
 * que NÃO dependem de a equipe preencher o cartão:
 *   1. a conversa (última fala do paciente, da equipe — inclusive o eco do celular —, da Sofia e dos robôs; a pausa `ia-pausada`);
 *   2. a agenda da franquia (`data_consulta`/`situacao_consulta`, gravados pela `chatwoot-agenda` a cada 15 min a partir da franquia);
 *   3. o que o próprio sistema registrou (`chatwoot_regua_disparo`: o que já foi mandado, p. ex. o reengajamento).
 *
 * Duas travas a mais (PR «agenda e texto»):
 *   - AGENDA RELIDA: antes de MANDAR/ADAPTAR qualquer mensagem que fala de consulta, a agenda DAQUELE paciente é relida na franquia na hora (`chatwoot-um-cerebro-agenda.ts`,
 *     a mesma porta da `chatwoot-agenda`). Consulta que mudou (outra data/hora, cancelada, faltou, remarcada) = CALA, motivo `agenda-mudou`. Franquia sem resposta = segue com o
 *     campo e registra `agenda-sem-confirmar` (lembrete nunca deixa de sair).
 *   - TEXTO CONFERIDO: o que a Sofia escreve passa por `recusarTexto` (`chatwoot-um-cerebro-texto.ts`) contra a agenda relida e os dados da unidade; recusado = vai o pronto
 *     (lembrete) ou espera (retomada), registro `texto-recusado:<motivo>`.
 *
 * SECO: decide e REGISTRA (`chatwoot_regua_disparo`, regra `cerebro:<regra>`), sem mudar o envio. LIGADO: aplica.
 * LEMBRETES de consulta (véspera, dia, preparo, sessão) também passam (decisão da Suzanne, 07/12), mas NUNCA deixam de sair: se nós falamos há < N h e o
 * paciente não respondeu, dentro da janela de 24 h a Sofia escreve uma continuação que TRAZ data, hora e endereço (se não trouxer, vai o lembrete pronto); fora da
 * janela espera completar N h e vai o template aprovado; a menos de 2 h da consulta vai o pronto, sempre.
 */
import { classificarMensagem, falaComHora, type MensagemDaConversa } from './crm-demora/regras.js';
import { conversaJaAcabou } from './encerramento.js';
import { ETIQUETA_PAUSA } from './chatwoot-pausa.js';
import { ETIQUETA_SOFIA_ATENDENDO } from './chatwoot-sofia-atendendo.js';
import { janelaDe24hAberta, lerData, lerHora, SITUACOES_DE_CONSULTA_DE_PE, diaEmBelem } from './chatwoot-regua.js';
import type { Estado } from './automacoes-estado.js';
import { consultaParaTexto, podeFalarDeVaga, recusarTexto, rotuloDaRecusa, type FatosDoTexto } from './chatwoot-um-cerebro-texto.js';

export const ID_UM_CEREBRO = 'chatwoot-um-cerebro';
/** Só esta unidade tem o portão (o resto da rede nem lê a chave). */
export const UNIDADES_DO_PILOTO: readonly string[] = ['doutor-hernia-parauapebas'];
/** O prefixo da regra gravada em `chatwoot_regua_disparo`: `cerebro:<regra original>` (a chave é a mesma do envio). */
export const PREFIXO_DO_REGISTRO = 'cerebro:';

const HORA = 3600_000;
/** (a) ninguém fala com o paciente se alguém (Sofia, robô ou equipe) já falou há menos que isto SEM resposta dele. `CHATWOOT_UM_CEREBRO_HORAS` muda. */
export const SILENCIO_PADRAO_HORAS = 6;
/** a mensagem de espera ao paciente que já escreveu: só espera se ninguém falou depois dele nesta folga */
export const SILENCIO_DA_ESPERA_MS = 30 * 60_000;
/** (b) o encerramento só vale para conversa parada há tanto tempo (de TODOS, não só do paciente) */
export const HORAS_PARA_ENCERRAR = 96;
export const MAX_ADAPTACOES_POR_CICLO = 3;
/** o lembrete nunca espera além de (consulta − isto): a menos de 2 h da consulta vai o pronto */
export const MARGEM_DO_LEMBRETE_MS = 2 * HORA;

export function silencioEmHoras(env: NodeJS.ProcessEnv = process.env): number {
  const n = Number(env.CHATWOOT_UM_CEREBRO_HORAS);
  return Number.isFinite(n) && n > 0 && n <= 72 ? n : SILENCIO_PADRAO_HORAS;
}

// ── 1. o que é cada mensagem automática ───────────────────────────────────────────────────────────

/** `direta` = mensagem do ciclo da paciente/alta/cobrança que NÃO é lembrete de consulta: o portão não mexe (nem cala, nem espera, nem troca por texto da Sofia). */
export type Categoria = 'lembrete' | 'direta' | 'retomada' | 'encerramento' | 'espera';

/** Só o lembrete de consulta (véspera, dia, preparo) e de sessão passa pelo caminho «adaptar como lembrete» (data, hora e endereço). */
const LEMBRETES = /^(consulta-|sessao-)/;
/** Régua que sai como está: nada de esperar nem de a Sofia reescrever (pagamento, alta/NPS, cancelamento, pós-atendimento, boas-vindas, pendência). */
const DIRETAS = /^(prepagamento|alta-|cancelamento-|pos-atendimento|pendencia-|sdr-boas-vindas|sdr-confirmar)/;

/** A regra da régua (ou `demora-espera`) → o que ela é. Encerramento = a regra de 120 h ou qualquer texto que anuncie encerrar o atendimento. */
export function categoriaDaRegra(regra: string, texto?: string | null): Categoria {
  if (regra === 'demora-espera') return 'espera';
  if (LEMBRETES.test(regra)) return 'lembrete';
  if (DIRETAS.test(regra)) return 'direta';
  if (regra === 'followup-120h' || /atendimento (será|vai ser) encerrado|encerrar(emos)? o (seu )?atendimento/i.test(texto ?? '')) return 'encerramento';
  return 'retomada';
}

/** As regras que FALAM de uma consulta marcada: lembrete (véspera, dia, preparo, sessão), cobrança do sinal e «faltou». */
const FALAM_DE_CONSULTA = /^(consulta-|sessao-dia|sessao-falta|falta-|prepagamento)/;
export const falaDeConsulta = (regra: string): boolean => FALAM_DE_CONSULTA.test(regra);

/**
 * A consulta de que a MENSAGEM fala: a data (e a hora) que a própria régua pôs na chave do disparo (`2026-12-08T14:30`, `faltou@2026-12-08T14:30`, `faltou-sessao@2026-12-08`),
 * porque a régua monta a mensagem por ela (a `sessao-dia` de «Em tratamento» usa a próxima sessão, não a `data_consulta`); `faltou-sessao@…` NÃO tem consulta (o dia é o da mudança do campo): null; sem data na chave (o `prepagamento` leva o instante da
 * etapa) vale o campo `data_consulta`/`hora_consulta`. null = a conversa não tem consulta legível.
 */
export function alvoDaMensagem(chave: string, attrs: Readonly<Record<string, unknown>>): { data: string; hora: string | null } | null {
  // `faltou-sessao@AAAA-MM-DD` leva o dia em que a equipe mudou o campo (`compareceu_ultima_sessao`), NÃO o dia da sessão (`chatwoot-regua.ts`): conferir a agenda por ele é conferir o dia errado
  if (chave.startsWith('faltou-sessao@')) return null;
  const da = /(\d{4}-\d{2}-\d{2})(?:T(\d{2}:\d{2}))?$/.exec(chave);
  const data = lerData(da?.[1] ?? attrs.data_consulta);
  if (!data) return null;
  if (da) return { data: data.iso, hora: da[2] ?? null };
  const h = lerHora(attrs.hora_consulta);
  return { data: data.iso, hora: h ? `${String(h.hh).padStart(2, '0')}:${String(h.mm).padStart(2, '0')}` : null };
}

/** A consulta como a FRANQUIA a tem agora (relida na hora). */
export interface ConsultaDaFranquia {
  data: string;
  hora: string | null;
  situacao: string;
}

export type Conferencia =
  /** a franquia diz o mesmo que o campo */
  | { tipo: 'confere'; consulta: ConsultaDaFranquia }
  /** a franquia mostra OUTRA coisa (há prova): a mensagem não sai */
  | { tipo: 'mudou'; detalhe: string; consulta: ConsultaDaFranquia | null }
  /** não deu para confirmar (franquia fora, cadastro não achado, ambíguo, teto): segue com o dado do campo */
  | { tipo: 'sem-confirmar'; detalhe: string }
  /** a conversa nem tem consulta marcada no campo: nada a conferir */
  | { tipo: 'nao-se-aplica' };

export interface PedidoDeConferencia {
  regra: string;
  /** a consulta de que a mensagem fala (`alvoDaMensagem`) */
  alvo: { data: string; hora: string | null } | null;
  attrs: Readonly<Record<string, unknown>>;
  contato: { nome: string; telefone: string | null } | null;
  agora: Date;
}

// ── 2. o estado REAL da conversa ──────────────────────────────────────────────────────────────────

export interface LinhaDaConversa {
  papel: MensagemDaConversa['papel'];
  em: Date;
  texto: string;
  /** «ok, obrigada»: o paciente não está esperando nada de nós (a mesma marca do aviso de espera) */
  cortesia?: boolean;
}

export interface EstadoReal {
  agora: Date;
  /** só mensagens públicas, em ordem de tempo */
  linhas: readonly LinhaDaConversa[];
  etiquetas: readonly string[];
  attrs: Readonly<Record<string, unknown>>;
  /** o reengajamento (`followup-48h`) já foi mandado nesta conversa (do banco: `chatwoot_regua_disparo`) */
  reengajamentoMandado: boolean;
  /** quem é o contato na conversa (nome do WhatsApp e telefone): é com isto que a agenda é relida na franquia */
  contato?: { nome: string; telefone: string | null } | null;
}

/** Mensagens cruas do Chatwoot → linhas (a MESMA classificação do aviso de espera e da régua: o eco do celular é equipe; a Sofia e os robôs, não). */
export function linhasDaConversa(cruas: readonly unknown[], robos: ReadonlySet<number>, conectorEhSofia: boolean): LinhaDaConversa[] {
  const lidas: Array<{ c: MensagemDaConversa; texto: string }> = [];
  for (const m of cruas) {
    const c = classificarMensagem(m, robos, conectorEhSofia);
    if (!c || c.papel === 'passagem') continue;
    const t = (m as { content?: unknown })?.content;
    lidas.push({ c, texto: typeof t === 'string' ? t.trim() : '' });
  }
  lidas.sort((a, b) => a.c.em.getTime() - b.c.em.getTime());
  // «Tá bem» depois da despedida da Sofia, quando a conversa já tinha acabado (`encerrada`, chatwoot-ia.ts): conta como cortesia. Senão o Cérebro leria «o paciente falou
  // por último» e calaria toda retomada da régua para sempre (sênior, 4ª revisão)
  const falas = lidas.map(({ c }) => falaComHora(c));
  // só o último turno do paciente importa para «falou por último» (e assim a regra roda uma vez por mensagem do turno, não pela conversa inteira)
  let inicioDoTurno = lidas.length;
  while (inicioDoTurno > 0 && lidas[inicioDoTurno - 1]!.c.papel === 'paciente') inicioDoTurno--;
  return lidas.map(({ c, texto }, k) => {
    const acabou = k >= inicioDoTurno && !c.cortesia && conversaJaAcabou(falas.slice(0, k + 1));
    return { papel: c.papel, em: c.em, texto, ...(c.cortesia || acabou ? { cortesia: true } : {}) };
  });
}

const ultima = (e: EstadoReal, ...papeis: LinhaDaConversa['papel'][]): LinhaDaConversa | null => [...e.linhas].reverse().find((l) => papeis.includes(l.papel)) ?? null;

export interface Resumo {
  ultimaDoPaciente: Date | null;
  /** a última fala de QUALQUER lado que não é o paciente (Sofia, robô, equipe) */
  ultimaSaida: LinhaDaConversa | null;
  ultimaDaSofia: LinhaDaConversa | null;
  /** o paciente falou depois de tudo que é nosso */
  pacienteFalouPorUltimo: boolean;
  janelaAberta: boolean;
  pausada: boolean;
  sofiaAtendendo: boolean;
  consultaFutura: boolean;
  /** quando houve fala de GENTE ou da Sofia pela última vez (paciente, equipe ou Sofia; as mensagens da régua NÃO contam: o 96 h não reinicia o relógio do 120 h) */
  ultimaAtividade: Date | null;
}

export function resumir(e: EstadoReal): Resumo {
  const pac = ultima(e, 'paciente');
  const saida = ultima(e, 'sofia', 'robo', 'humano');
  const sofia = ultima(e, 'sofia');
  // «ok, obrigada» depois de uma fala nossa não deixa o paciente esperando resposta
  const pacPediu = [...e.linhas].reverse().find((l) => l.papel === 'paciente' && !(l.cortesia && saida && l.em.getTime() > saida.em.getTime())) ?? null;
  const pacienteUltimo = !!pacPediu && (!saida || pacPediu.em.getTime() > saida.em.getTime());
  const gente = ultima(e, 'sofia', 'humano');
  const dia = lerData(e.attrs.data_consulta);
  const hoje = lerData(diaEmBelem(e.agora));
  const situ = typeof e.attrs.situacao_consulta === 'string' ? e.attrs.situacao_consulta.trim() : '';
  const todas = [pac, gente].filter((x): x is LinhaDaConversa => !!x).map((x) => x.em.getTime());
  return {
    ultimaDoPaciente: pac?.em ?? null,
    ultimaSaida: saida,
    ultimaDaSofia: sofia,
    pacienteFalouPorUltimo: pacienteUltimo,
    janelaAberta: !!pac && janelaDe24hAberta(pac.em, e.agora),
    pausada: e.etiquetas.includes(ETIQUETA_PAUSA),
    sofiaAtendendo: e.etiquetas.includes(ETIQUETA_SOFIA_ATENDENDO),
    consultaFutura: !!dia && !!hoje && SITUACOES_DE_CONSULTA_DE_PE.has(situ) && dia.iso >= hoje.iso,
    ultimaAtividade: todas.length ? new Date(Math.max(...todas)) : null,
  };
}

// ── 3. a decisão ──────────────────────────────────────────────────────────────────────────────────

export type MotivoDeCalar =
  | 'outro-falou-ha-pouco'
  | 'paciente-falou-por-ultimo'
  | 'pausa-humana'
  | 'consulta-futura'
  | 'sofia-ativa-24h'
  | 'encerramento-cedo'
  | 'lembrete-espera'
  | 'agenda-mudou'
  | 'sem-leitura';

export type Veredito =
  | { tipo: 'mandar'; motivo: string }
  | { tipo: 'calar'; motivo: MotivoDeCalar; detalhe: string }
  | { tipo: 'adaptar'; via: 'sofia'; motivo: string; pedido: string; /** sem texto utilizável da Sofia: o lembrete segue com o PRONTO; a retomada espera */ semTexto: 'pronto' | 'esperar'; /** trechos que o texto da Sofia tem de trazer além da data e da hora da agenda */ obrigatorios?: readonly string[] }
  | { tipo: 'adaptar'; via: 'template'; motivo: string; trocarPor: 'reengajamento' };

export interface Envio {
  regra: string;
  texto: string | null;
  /** a janela de 24 h do WhatsApp está FECHADA (só template) */
  foraDaJanela: boolean;
  /** a Sofia do CRM está ligada na unidade e pode escrever a continuação */
  sofiaPodeContinuar: boolean;
  /** lembrete: trechos que a continuação da Sofia tem de trazer (p. ex. a rua) */
  obrigatorios?: readonly string[];
  /** lembrete: até quando a regra ainda vale (depois expira): o lembrete não espera além disto */
  prazoAte?: Date | null;
}

export const PEDIDO_DE_CONTINUACAO: Readonly<Record<'retomada' | 'encerramento', string>> = {
  retomada:
    'O paciente não respondeu desde a sua última mensagem. Escreva UMA mensagem curta e acolhedora que CONTINUE a conversa de onde parou (retome a última pergunta ou o próximo passo), sem se reapresentar, sem repetir o que já foi dito, sem prometer horário que você não consultou e sem usar ferramentas.',
  encerramento:
    'O paciente não respondeu desde a sua última mensagem. Escreva UMA mensagem curta e acolhedora que CONTINUE a conversa de onde parou e deixe a porta aberta. NÃO diga que o atendimento será encerrado, não se reapresente, não repita o que já foi dito e não use ferramentas.',
};

/** o ciclo da régua (10 min) e a releitura do portão (20 min): a espera do lembrete termina com esta folga antes de qualquer limite */
export const FOLGA_DO_LEMBRETE_MS = 30 * 60_000;

const fmtH = (ms: number): string => `${(ms / HORA).toFixed(1)} h`;

export const PEDIDO_DE_LEMBRETE =
  'O paciente não respondeu à sua última mensagem e agora é hora de lembrá-lo da consulta. Escreva UMA mensagem curta e acolhedora que CONTINUE a conversa e, no mesmo texto, lembre a consulta com DATA, HORA e ENDEREÇO da clínica (use os dados da conversa/agenda; não invente). Sem se reapresentar e sem usar ferramentas.';

/** O instante da consulta (data + hora da agenda, em Belém); null = sem hora/data legível. */
export function instanteDaConsulta(attrs: Readonly<Record<string, unknown>>): Date | null {
  const d = lerData(attrs.data_consulta);
  const h = lerHora(attrs.hora_consulta);
  return d && h ? new Date(Date.UTC(d.y, d.m - 1, d.d, h.hh, h.mm) + 3 * HORA) : null;
}

/** O texto da Sofia traz a data, a hora (da agenda) e os trechos pedidos? */
const MESES = ['janeiro', 'fevereiro', '(?:março|marco)', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];

export function temOsDadosDoLembrete(texto: string, attrs: Readonly<Record<string, unknown>>, extras: readonly string[] = [], agora: Date = new Date()): boolean {
  const d = lerData(attrs.data_consulta);
  const h = lerHora(attrs.hora_consulta);
  if (!d || !h) return false;
  // a hora INTEIRA: «14:30» não vale para 14h (os minutos ancoram) e «14h» só para 14:00
  const hora = new RegExp(`(?<!\\d)0?${h.hh}\\s*(?::|h)\\s*${h.mm === 0 ? '(?:00)?' : String(h.mm).padStart(2, '0')}(?!\\d)`, 'i');
  // a data: dd/mm, ou «d de <o mês certo>»; «hoje»/«amanhã» só se baterem com a diferença REAL de dias
  const hoje = lerData(diaEmBelem(agora));
  const dias = hoje ? Math.round((Date.UTC(d.y, d.m - 1, d.d) - Date.UTC(hoje.y, hoje.m - 1, hoje.d)) / 86_400_000) : null;
  const relativa = dias === 0 ? '|\\bhoje\\b' : dias === 1 ? '|(?<![a-zà-ú])amanh[ãa](?![a-zà-ú])' : '';
  const dia = new RegExp(`(?<!\\d)0?${d.d}\\s*(?:/\\s*0?${d.m}(?!\\d)|de\\s+${MESES[d.m - 1]}\\b)${relativa}`, 'i');
  const baixo = texto.toLowerCase();
  return hora.test(texto) && dia.test(texto) && extras.every((x) => baixo.includes(x.toLowerCase()));
}

function decidirLembrete(envio: Envio, e: EstadoReal, silencioHoras: number): Veredito {
  const r = resumir(e);
  const agora = e.agora.getTime();
  const s = r.ultimaSaida;
  const falouHaPouco = !!s && !r.pacienteFalouPorUltimo && agora - s.em.getTime() < silencioHoras * HORA;
  if (!falouHaPouco) return { tipo: 'mandar', motivo: 'lembrete da agenda: ninguém falou por cima há pouco' };
  const consulta = instanteDaConsulta(e.attrs);
  if (consulta && consulta.getTime() - agora <= MARGEM_DO_LEMBRETE_MS) return { tipo: 'mandar', motivo: 'a menos de 2 h da consulta: vai o lembrete pronto' };
  // esperar até completar as N h passaria do limite? (a 2 h da consulta, ou o prazo em que a regra expira — a véspera expira 2 h depois do alvo): vai o pronto AGORA
  const fimDaEspera = s!.em.getTime() + silencioHoras * HORA;
  if (envio.foraDaJanela && consulta && fimDaEspera >= consulta.getTime() - MARGEM_DO_LEMBRETE_MS - FOLGA_DO_LEMBRETE_MS) return { tipo: 'mandar', motivo: 'esperar as horas de silêncio passaria da margem de 2 h antes da consulta: vai o lembrete pronto' };
  if (envio.foraDaJanela && envio.prazoAte && fimDaEspera >= envio.prazoAte.getTime() - FOLGA_DO_LEMBRETE_MS) return { tipo: 'mandar', motivo: 'esperar as horas de silêncio passaria do prazo da regra: vai o lembrete pronto' };
  if (envio.foraDaJanela) {
    // (só o template espera: a Sofia dentro da janela adapta na hora, sem espera que estoure o prazo)
    return { tipo: 'calar', motivo: 'lembrete-espera', detalhe: `${s!.papel} falou há ${fmtH(agora - s!.em.getTime())}: o template espera completar ${silencioHoras} h (vai o pronto a 2 h da consulta)` };
  }
  if (r.janelaAberta && envio.sofiaPodeContinuar) {
    return { tipo: 'adaptar', via: 'sofia', motivo: 'lembrete na janela de 24 h: a Sofia continua a conversa e traz data, hora e endereço', pedido: PEDIDO_DE_LEMBRETE, semTexto: 'pronto', ...(envio.obrigatorios?.length ? { obrigatorios: envio.obrigatorios } : {}) };
  }
  return { tipo: 'mandar', motivo: 'lembrete: sem como continuar a conversa, vai o pronto' };
}

export function decidir(envio: Envio, e: EstadoReal, silencioHoras: number = silencioEmHoras()): Veredito {
  const cat = categoriaDaRegra(envio.regra, envio.texto);
  if (cat === 'lembrete') return decidirLembrete(envio, e, silencioHoras);
  if (cat === 'direta') return { tipo: 'mandar', motivo: 'mensagem que não é lembrete de consulta: o portão não mexe' };
  const r = resumir(e);
  const agora = e.agora.getTime();

  // o aviso de espera: o paciente escreveu e a equipe não respondeu. Só cala se outra fala nossa (Sofia/robô) chegou depois dele, há pouco.
  if (cat === 'espera') {
    const s = r.ultimaSaida;
    if (s && r.ultimaDoPaciente && s.em.getTime() >= r.ultimaDoPaciente.getTime() && agora - s.em.getTime() < SILENCIO_DA_ESPERA_MS) {
      return { tipo: 'calar', motivo: 'outro-falou-ha-pouco', detalhe: `${s.papel} falou há ${fmtH(agora - s.em.getTime())}, depois do paciente` };
    }
    return { tipo: 'mandar', motivo: 'o paciente espera e ninguém falou depois dele' };
  }

  // retomada e encerramento
  if (r.pausada) return { tipo: 'calar', motivo: 'pausa-humana', detalhe: `etiqueta ${ETIQUETA_PAUSA}: uma pessoa assumiu a conversa` };
  if (r.pacienteFalouPorUltimo) return { tipo: 'calar', motivo: 'paciente-falou-por-ultimo', detalhe: 'o paciente escreveu depois da última fala nossa: quem deve resposta somos nós' };
  if (r.consultaFutura) return { tipo: 'calar', motivo: 'consulta-futura', detalhe: `a agenda da franquia tem consulta de pé (${String(e.attrs.data_consulta)})` };
  if (cat === 'encerramento') {
    const sofia = r.ultimaDaSofia;
    if (r.sofiaAtendendo || (sofia && agora - sofia.em.getTime() < 24 * HORA)) {
      return { tipo: 'calar', motivo: 'sofia-ativa-24h', detalhe: 'a Sofia conversou com o paciente nas últimas 24 h (ou está atendendo)' };
    }
  }
  const s = r.ultimaSaida;
  if (s && agora - s.em.getTime() < silencioHoras * HORA) {
    return { tipo: 'calar', motivo: 'outro-falou-ha-pouco', detalhe: `${s.papel} falou ao paciente há ${fmtH(agora - s.em.getTime())} (< ${silencioHoras} h) e ele não respondeu` };
  }
  const parada = r.ultimaAtividade ? agora - r.ultimaAtividade.getTime() : Infinity;

  // dentro da janela de 24 h: a Sofia continua a conversa em vez do texto pronto
  if (!envio.foraDaJanela && r.janelaAberta && envio.sofiaPodeContinuar) {
    return { tipo: 'adaptar', via: 'sofia', motivo: 'janela de 24 h aberta: a Sofia continua a conversa (lê o histórico)', pedido: PEDIDO_DE_CONTINUACAO[cat], semTexto: 'esperar' };
  }
  if (cat === 'encerramento' && parada < HORAS_PARA_ENCERRAR * HORA) {
    // fora da janela só sai template. O de encerramento é para conversa morta (>= 96 h de silêncio de todos): antes disso o coerente é o reengajamento.
    if (envio.foraDaJanela && !e.reengajamentoMandado) return { tipo: 'adaptar', via: 'template', motivo: `a conversa teve fala há ${fmtH(parada)} (< ${HORAS_PARA_ENCERRAR} h): o template coerente é o de reengajamento, não o de encerramento`, trocarPor: 'reengajamento' };
    return { tipo: 'calar', motivo: 'encerramento-cedo', detalhe: `a conversa teve fala há ${fmtH(parada)} (< ${HORAS_PARA_ENCERRAR} h): ainda não é caso de encerrar` };
  }
  return { tipo: 'mandar', motivo: envio.foraDaJanela ? 'fora da janela: template coerente com o estado real' : 'nada no estado real contradiz a mensagem' };
}

// ── 4. a divergência «etapa do cartão × estado real» (só registra; nesta fase nada troca a etapa) ─────

export interface Divergencia {
  etapaDoCartao: string;
  etapaSugerida: string;
  porque: string;
}

const ETAPAS_COM_CONSULTA = new Set(['Agendado', 'Confirmado', 'Fechou']);

/** Só os casos sem ambiguidade; nunca sugere nada para quem está em alta/tratamento (mexer na etapa de quem está em ALTA dispara template de parabéns). */
export function divergenciaDaEtapa(e: EstadoReal): Divergencia | null {
  const etapa = typeof e.attrs.etapa === 'string' ? e.attrs.etapa.trim() : '';
  if (!etapa || ['Alta', 'Tratamento cancelado', 'Tratamento', 'Em tratamento'].includes(etapa)) return null;
  const r = resumir(e);
  if (r.consultaFutura && !ETAPAS_COM_CONSULTA.has(etapa)) return { etapaDoCartao: etapa, etapaSugerida: 'Agendado', porque: 'a agenda da franquia tem consulta de pé' };
  const viva = r.sofiaAtendendo || (r.janelaAberta && (r.pacienteFalouPorUltimo || !!r.ultimaDaSofia));
  if (etapa === 'Perdido' && viva && !r.consultaFutura) return { etapaDoCartao: etapa, etapaSugerida: 'Sofia qualifica', porque: 'o cartão diz Perdido, mas a conversa está viva (paciente ou Sofia falaram nas últimas 24 h)' };
  return null;
}

// ── 5. o registro (a mesma tabela da régua) ────────────────────────────────────────────────────────

export interface LinhaDoRegistro {
  caixa: number;
  conversationId: number;
  regra: string;
  chave: string;
  modo: string;
  texto: string;
}

/** `texto` do registro: JSON curto e sem identidade (o texto original do envio fica na linha da própria régua). */
export function linhaDoRegistro(a: {
  caixa: number;
  conversa: number;
  regra: string;
  chave: string;
  modo: 'seco' | 'ligado';
  v: Veredito;
  textoNovo?: string | null;
  divergencia?: Divergencia | null;
  /** `texto-recusado:<motivo>` quando o texto da Sofia foi recusado */
  recusa?: string | null;
  /** avisos que não mudam a decisão (`agenda-sem-confirmar`) */
  ressalvas?: readonly string[];
  /** a consulta como a franquia a tem (relida na hora) */
  agenda?: ConsultaDaFranquia | null;
}): LinhaDoRegistro {
  const { v } = a;
  const corpo: Record<string, unknown> = {
    v: v.tipo,
    motivo: v.motivo,
    ...(v.tipo === 'calar' ? { detalhe: v.detalhe } : {}),
    ...(v.tipo === 'adaptar' && v.via === 'template' ? { trocarPor: v.trocarPor } : {}),
    ...(a.textoNovo ? { novo: a.textoNovo.slice(0, 600) } : {}),
    ...(a.divergencia ? { etapa: a.divergencia } : {}),
    ...(a.recusa ? { recusa: a.recusa } : {}),
    ...(a.ressalvas?.length ? { ressalvas: [...a.ressalvas] } : {}),
    ...(a.agenda ? { agenda: a.agenda } : {}),
  };
  return { caixa: a.caixa, conversationId: a.conversa, regra: `${PREFIXO_DO_REGISTRO}${a.regra}`, chave: a.chave, modo: a.modo, texto: JSON.stringify(corpo) };
}

// ── 6. o portão com as portas (o worker injeta as reais; o teste, as falsas) ───────────────────────

export interface PortaDoCerebro {
  /** o estado do portão nesta unidade (já limitado ao piloto) */
  estado: Estado;
  /** a conversa AGORA; null = não deu para ler */
  ler(conversa: number): Promise<EstadoReal | null>;
  /** o texto da Sofia continuando a conversa; null = não deu (Sofia desligada, falha, quis passar para a equipe, teto) */
  continuar(conversa: number, pedido: string): Promise<string | null>;
  gravar(l: LinhaDoRegistro): Promise<void>;
  sofiaPodeContinuar: boolean;
  /** relê a agenda DESTE paciente na franquia agora e compara com o campo da conversa; ausente = não confere (os testes antigos e as unidades sem franquia) */
  conferirAgenda?(p: PedidoDeConferencia): Promise<Conferencia>;
  /** os dados da unidade para conferir o texto da Sofia (endereço, mapa, valores, cidades das outras unidades); ausente = só a conferência antiga */
  fatosDaUnidade?: FatosDoTexto['unidade'];
}

export interface ResultadoDoPortao {
  modo: 'seco' | 'ligado';
  veredito: Veredito;
  /** a mensagem que a Sofia escreveu (adaptar via sofia) */
  textoNovo: string | null;
  /** `texto-recusado:<motivo>`: a Sofia escreveu e o texto NÃO passou na conferência (quem chama manda o pronto ou espera) */
  recusa?: string | null;
  /** avisos que não mudam a decisão (`agenda-sem-confirmar`) */
  ressalvas?: readonly string[];
}

/**
 * Passa um envio pelo portão. `null` = portão desligado: o envio segue como sempre. No SECO o resultado só vai para o registro; quem chama NÃO o aplica.
 * No LIGADO quem chama aplica: mandar = segue; calar = não manda e NÃO registra (a régua tenta de novo no próximo ciclo, dentro do prazo da regra); adaptar = manda `textoNovo` / o template trocado.
 */
/**
 * Quantas vezes a Sofia teve o texto RECUSADO para a mesma mensagem (caixa, conversa, regra, chave). Em memória: um reinício zera, e o pior que acontece é mais 2 tentativas.
 * Passou de `MAX_RECUSAS_POR_CHAVE`, o portão para de gastar o modelo nessa mensagem: o lembrete segue com o pronto, a retomada espera sem pedir texto.
 */
export const MAX_RECUSAS_POR_CHAVE = 2;
/** a contagem vale 24 h: depois disso a Sofia pode tentar de novo (o dado da agenda pode ter mudado) */
export const VALIDADE_DAS_RECUSAS_MS = 24 * 3_600_000;
const recusasPorChave = new Map<string, { n: number; ate: number }>();
/** quantas recusas valem agora para esta chave (a vencida é esquecida) */
function recusasVigentes(k: string, agora: number): number {
  const r = recusasPorChave.get(k);
  if (!r) return 0;
  if (r.ate <= agora) {
    recusasPorChave.delete(k);
    return 0;
  }
  return r.n;
}
const chaveDaRecusa = (a: { caixa: number; conversa: number; regra: string; chave: string }): string => `${a.caixa}|${a.conversa}|${a.regra}|${a.chave}`;
/** Só para teste. */
export const esquecerRecusas = (): void => recusasPorChave.clear();

export async function passarPeloPortao(porta: PortaDoCerebro, a: { caixa: number; conversa: number; regra: string; chave: string; texto: string | null; foraDaJanela: boolean; obrigatorios?: readonly string[]; prazoAte?: Date | null; gastarAdaptacao?: () => boolean }): Promise<ResultadoDoPortao | null> {
  if (porta.estado === 'desligado') return null;
  const modo: 'seco' | 'ligado' = porta.estado === 'ligado' ? 'ligado' : 'seco';
  const estado = await porta.ler(a.conversa).catch(() => null);
  if (!estado) {
    // lembrete nunca deixa de sair: sem leitura vai o pronto
    const cat = categoriaDaRegra(a.regra, a.texto);
    if (cat === 'lembrete' || cat === 'direta') return { modo, veredito: { tipo: 'mandar', motivo: 'lembrete: não consegui ler a conversa, vai o pronto' }, textoNovo: null };
    const v: Veredito = { tipo: 'calar', motivo: 'sem-leitura', detalhe: 'não consegui ler a conversa agora' };
    return { modo, veredito: v, textoNovo: null };
  }
  let v = decidir({ regra: a.regra, texto: a.texto, foraDaJanela: a.foraDaJanela, sofiaPodeContinuar: porta.sofiaPodeContinuar, obrigatorios: a.obrigatorios, prazoAte: a.prazoAte }, estado);
  const ressalvas: string[] = [];
  const alvo = alvoDaMensagem(a.chave, estado.attrs);
  let agendaAgora: ConsultaDaFranquia | null = null;
  let recusa: string | null = null;

  // AGENDA RELIDA: a mensagem que fala de consulta e VAI sair (mandar, ou a Sofia adaptando) confere a franquia na hora. Só calar com prova; sem resposta segue com o campo.
  const vaiSair = v.tipo === 'mandar' || (v.tipo === 'adaptar' && v.via === 'sofia');
  if (vaiSair && porta.conferirAgenda && falaDeConsulta(a.regra)) {
    const c: Conferencia = await porta.conferirAgenda({ regra: a.regra, alvo, attrs: estado.attrs, contato: estado.contato ?? null, agora: estado.agora }).catch(() => ({ tipo: 'sem-confirmar', detalhe: 'erro ao reler a agenda' }) as Conferencia);
    if (c.tipo === 'mudou') {
      v = { tipo: 'calar', motivo: 'agenda-mudou', detalhe: c.detalhe };
      agendaAgora = c.consulta;
    } else if (c.tipo === 'confere') {
      agendaAgora = c.consulta;
    } else if (c.tipo === 'sem-confirmar') {
      ressalvas.push('agenda-sem-confirmar');
    }
  }

  let textoNovo: string | null = null;
  if (v.tipo === 'adaptar' && v.via === 'sofia') {
    const kRecusa = chaveDaRecusa(a);
    const desistiu = recusasVigentes(kRecusa, Date.now()) >= MAX_RECUSAS_POR_CHAVE;
    if (desistiu) recusa = rotuloDaRecusa('sofia-recusada-2-vezes');
    const cabe = desistiu ? false : a.gastarAdaptacao ? a.gastarAdaptacao() : true;
    textoNovo = cabe ? await porta.continuar(a.conversa, v.pedido).catch(() => null) : null;
    if (textoNovo) {
      // o que a Sofia escreveu é conferido contra o dado estruturado: a consulta como a franquia a tem AGORA (ou, sem ela, como o campo) e os dados da unidade
      const recusado = conferirOTexto(textoNovo, { regra: a.regra, textoPronto: a.texto, estado, alvo: agendaAgora ?? alvo, unidade: porta.fatosDaUnidade });
      if (recusado) {
        recusa = rotuloDaRecusa(recusado);
        textoNovo = null;
      } else if (v.semTexto === 'pronto' && !a.regra.startsWith('sessao-falta') && !temOsDadosDoLembrete(textoNovo, atributosDaConsulta(estado.attrs, agendaAgora ?? alvo), v.obrigatorios, estado.agora)) {
        // (a falta de SESSÃO fica de fora: sem a data da sessão perdida na chave não há como conferir data/hora, então o texto da Sofia não cita nenhuma e não se exige)
        // lembrete: a continuação TEM de trazer data, hora e endereço; senão não vale (vai o pronto)
        recusa = rotuloDaRecusa('sem-os-dados-do-lembrete');
        textoNovo = null;
      }
      if (recusa) {
        // o SECO não conta: ele roda a Sofia de mentira, e as recusas dele não podem fazer o LIGADO desistir antes de tentar
        if (modo === 'ligado') {
          const agora = Date.now();
          if (recusasPorChave.size > 5000) {
            for (const [k, r] of recusasPorChave) if (r.ate <= agora) recusasPorChave.delete(k);
            if (recusasPorChave.size > 5000) recusasPorChave.clear();
          }
          recusasPorChave.set(kRecusa, { n: recusasVigentes(kRecusa, agora) + 1, ate: agora + VALIDADE_DAS_RECUSAS_MS });
        }
      } else {
        recusasPorChave.delete(kRecusa);
      }
    }
    // retomada/encerramento recusados: não há pronto para mandar — o worker cai no ramo «sem texto da Sofia» (espera e pede de novo); o registro leva `recusa`
  }
  const divergencia = divergenciaDaEtapa(estado);
  await porta.gravar(linhaDoRegistro({ caixa: a.caixa, conversa: a.conversa, regra: a.regra, chave: a.chave, modo, v, textoNovo, divergencia, recusa, ressalvas, agenda: agendaAgora })).catch(() => undefined);
  return { modo, veredito: v, textoNovo, recusa, ressalvas };
}

/** Os atributos da conversa com a consulta DA MENSAGEM (a da franquia relida, ou a da chave do disparo): é com ela que se confere o que a Sofia escreveu. */
function atributosDaConsulta(attrs: Readonly<Record<string, unknown>>, alvo: { data: string; hora: string | null } | null): Readonly<Record<string, unknown>> {
  return alvo ? { ...attrs, data_consulta: alvo.data, hora_consulta: alvo.hora ?? attrs.hora_consulta } : attrs;
}

/** «Falas recentes» do paciente na conferência do texto (o mesmo tanto que a régua do Kommo lê). */
const FALAS_DO_PACIENTE_NA_CONFERENCIA = 6;

function conferirOTexto(
  texto: string,
  a: { regra: string; textoPronto: string | null; estado: EstadoReal; alvo: { data: string; hora: string | null } | null; unidade: FatosDoTexto['unidade'] | undefined },
): string | null {
  if (!a.unidade) return null; // sem os dados da unidade (testes antigos, unidade sem cadastro): só a conferência de sempre
  // a mensagem é sobre uma consulta quando a regra fala de consulta; senão (retomada) qualquer data/hora concreta é invenção
  const consulta = falaDeConsulta(a.regra) && a.alvo ? consultaParaTexto(a.alvo.data, a.alvo.hora) : null;
  const falasDoPaciente = a.estado.linhas.filter((l) => l.papel === 'paciente').slice(-FALAS_DO_PACIENTE_NA_CONFERENCIA).map((l) => l.texto);
  const r = recusarTexto(texto, { agora: a.estado.agora, consulta, unidade: a.unidade, podeFalarDeVaga: podeFalarDeVaga(a.regra), textoPronto: a.textoPronto, falasDoPaciente });
  return r ? r.motivo : null;
}

/** Ferramentas que gravam na franquia ou no Asaas (a Sofia em seco «finge» chamá-las). Fonte única: chatwoot-ia.ts usa a mesma lista. */
export const FERRAMENTAS_QUE_GRAVAM: ReadonlySet<string> = new Set(['cadastrar_paciente', 'agendar_consulta', 'remarcar_consulta', 'cancelar_consulta', 'gerar_sinal_pix']);

/**
 * O que a Sofia escreveu serve como continuação? Só TEXTO: em seco ela «finge» agendar/remarcar/cancelar/gerar Pix/cadastrar, então só descarta quem chamou uma dessas.
 * Outras ações não contam: o mover_etapa automático («Sofia qualifica», resgate) é gravado em toda conversa sem etapa ou em «Novo lead», até em seco;
 * descartar por ele fazia a retomada nunca sair e a Sofia ser chamada a cada ciclo.
 */
export function textoUtilDaContinuacao(r: { resposta: string; semResposta?: boolean; passouParaEquipe: boolean; precoSegurado?: unknown; acoes: readonly unknown[] } | null): string | null {
  if (!r || r.semResposta || r.passouParaEquipe || r.precoSegurado || (r.acoes as readonly { tool?: unknown }[]).some((x) => typeof x?.tool === 'string' && FERRAMENTAS_QUE_GRAVAM.has(x.tool))) return null;
  const texto = r.resposta.trim();
  return texto.length >= 8 ? texto : null;
}
