/**
 * VIGIA DOS CANAIS DE WHATSAPP (fase 2 do vigia da rede) — decide, a partir de números, se um canal de entrada caiu.
 *
 * Por que existe (30/11/2026): o WhatsApp Lite de Caxias (celular conectado ao Kommo) perdeu os 4 aparelhos em 27/11 às 09:30
 * e ninguém soube por 4 dias: 0 lead, Sofia muda, e o log de erros em ZERO — quando o canal cai não há erro nenhum, só silêncio.
 * Já tinha acontecido de 13/11 ~20h a 17/11 ~12h. O João pediu: "algo que me avisasse quando o WhatsApp cai, tanto na API
 * oficial quanto na não oficial".
 *
 * Três vigias, todos puros aqui (sem banco, sem rede, sem envio) para testar com `node --test`; o que toca no mundo está em
 * `vigia-canais-banco.ts`:
 *   1. SILÊNCIO por unidade × canal (`origin` da mensagem que o Kommo entrega): pega Lite, API oficial, Instagram, webhook do
 *      Kommo removido — qualquer coisa que faça a mensagem deixar de chegar, sem precisar saber por quê;
 *   2. EVOLUTION: instância que não está "open";
 *   3. API OFICIAL com credencial nossa (Graph API): token recusado, número fora de CONNECTED, qualidade amarela/vermelha, teto menor.
 *
 * O estado (aviso já dado, lembrete, "voltou") é o MESMO do vigia da rede (`vigia_alertas`, chaves `canal:…`, `evolution:…`,
 * `meta:…`) e a decisão é a mesma `decidir` de `vigia-rede.ts`: 1 aviso quando começa, lembrete a cada 2 h (nunca de madrugada),
 * 1 "voltou" com a duração. O "voltou" só sai com PROVA (chegou mensagem / a instância abriu / o número voltou ao normal).
 */
import { decidir, emSilencioNoturno, type Acao, type EstadoAlerta, type EstadoStore } from './vigia-rede.js';

// ---------------------------------------------------------------------------------------------------------------
// Limiares — calibrados pelo backtest em 60 dias de `execution_traces` (ver o PR).
// ---------------------------------------------------------------------------------------------------------------
export const LIMIARES_CANAIS = {
  /**
   * Silêncio, degrau 1 (unidade movimentada): avisa quando o NORMAL desse intervalo (mesmo dia da semana e hora, nas semanas anteriores)
   * era de pelo menos isto e chegou 0. A primeira ideia era Poisson (esperado 5 → P(0) < 1%), mas a chegada de mensagem NÃO é Poisson:
   * vem em rajada (campanha, paciente que manda 5 mensagens seguidas) e com esperado 5 o backtest deu ~200 avisos falsos por semana.
   * Contando PACIENTES DISTINTOS por hora (e não mensagens) e exigindo 20, caiu para ~1 por semana na rede toda (ver o PR).
   */
  esperadoMinimo: 20,
  /**
   * Degrau 2 (unidade de pouco movimento, fim de semana, feriado): 24 h inteiras sem NENHUMA mensagem num canal em que o normal era
   * pelo menos 6 pacientes. É o que pega o Lite que cai na sexta à noite (Olímpia 38 h, Mossoró 48 h em novembro).
   */
  longoHoras: 24,
  longoEsperado: 6,
  /** quantas semanas para trás entram no "normal" e quantas, no mínimo, precisam existir (canal novo não tem normal ainda) */
  semanasBaseline: 4,
  semanasMinimas: 2,
  /** canal novo (menos de 2 semanas): quantos dias anteriores, no mínimo, para ter um "normal" pela mesma hora */
  diasMinimos: 1,
  /** o histórico lido do banco (dias): 4 semanas de baseline + folga para o canal que acabou de começar */
  historicoDias: 36,
  /**
   * Depois de tanto tempo sem NENHUMA mensagem o canal está morto de propósito (o João trocou de canal — Mossoró saiu da API oficial
   * para o Lite em 12/11 e Petrópolis em 06/11 — ou a unidade fechou): o alerta fica aberto, mas deixa de lembrar e de entrar de novo.
   */
  silencioMaximoH: 7 * 24,
  /** lembrete: de 2 em 2 h no primeiro dia; de 12 em 12 h até o 3º dia; depois 1 por dia (o João já sabe) */
  lembreteMs: 2 * 60 * 60_000,
  lembreteLongoMs: 12 * 60 * 60_000,
  lembreteLongoAposMs: 24 * 60 * 60_000,
  lembreteDiarioMs: 24 * 60 * 60_000,
  lembreteDiarioAposMs: 72 * 60 * 60_000,
  /** instância da Evolution sem estar "open" há mais disto para virar alerta (a reconexão normal leva segundos) */
  evolutionForaMs: 10 * 60_000,
  /** Graph API: de quanto em quanto tempo ler os números */
  metaLeituraMs: 30 * 60_000,
  /** webhooks do Kommo: leituras seguidas que falham numa conta antes de avisar que o vigia está cego nela (3 × 10 min) */
  webhooksLeituraFalhas: 3,
  /** webhook «sumido» há mais que isto foi removido de propósito: o vigia para de cobrar e esquece o alvo */
  webhooksSumidoMaxMs: 7 * 24 * 60 * 60_000,
} as const;

/**
 * Só os canais de WHATSAPP entram no silêncio (pedido do João). Instagram e Facebook chegam pelo mesmo `origin` e têm volume pequeno
 * demais para um "normal" confiável (o backtest pegou o Facebook do Rio Verde avisando depois de 4 dias sem ser problema).
 */
export const ORIGINS_VIGIADAS: readonly string[] = ['waba', 'com.amocrm.amocrmwa'];

const HORA_MS = 3_600_000;
const SEMANA_MS = 7 * 24 * HORA_MS;

// ---------------------------------------------------------------------------------------------------------------
// 1. SILÊNCIO
// ---------------------------------------------------------------------------------------------------------------

/** O que o banco entrega de cada unidade × canal: PACIENTES DISTINTOS que escreveram em cada hora (UTC) nos últimos 36 dias, a primeira e a última mensagem. */
export interface SerieDoCanal {
  unidade: string; // slug
  nome: string; // nome para o texto
  origin: string;
  /** fuso da unidade (só para a hora que aparece no texto: a comparação "mesma hora da semana" é a mesma em qualquer fuso sem horário de verão) */
  fuso: string;
  /** início da hora UTC (ms) → pacientes distintos (cartões) que escreveram nessa hora; contar mensagens soma a rajada de um paciente só */
  porHora: ReadonlyMap<number, number>;
  primeira: Date;
  ultima: Date;
}

export type Agregacao = 'media' | 'mediana' | 'media-sem-maior';

export interface OpcoesDoSilencio {
  esperadoMinimo?: number;
  semanasBaseline?: number;
  semanasMinimas?: number;
  silencioMaximoH?: number;
  agregacao?: Agregacao;
  /** 2º degrau, para unidade de pouco movimento (fim de semana, noite): silêncio de pelo menos `longoHoras` com esperado de pelo menos `longoEsperado` */
  longoHoras?: number;
  longoEsperado?: number;
}

const inicioDaHora = (ms: number) => Math.floor(ms / HORA_MS) * HORA_MS;
const DIA_MS = 24 * HORA_MS;

// ---- calendário: feriado nacional se comporta como domingo (o "normal" de um feriado é o de um domingo, não o de uma segunda) ----
const FIXOS = new Set(['01-01', '04-21', '05-01', '09-07', '10-12', '11-02', '11-15', '11-20', '12-25']);

/** Páscoa (algoritmo anônimo gregoriano) como ano/mês/dia. */
function pascoa(ano: number): Date {
  const a = ano % 19, b = Math.floor(ano / 100), c = ano % 100;
  const d = Math.floor(b / 4), e = b % 4, f = Math.floor((b + 8) / 25), g = Math.floor((b - f + 1) / 3);
  const h = (19 * a + b - d - g + 15) % 30, i = Math.floor(c / 4), k = c % 4;
  const l = (32 + 2 * e + 2 * i - h - k) % 7, m = Math.floor((a + 11 * h + 22 * l) / 451);
  const mes = Math.floor((h + l - 7 * m + 114) / 31), dia = ((h + l - 7 * m + 114) % 31) + 1;
  return new Date(Date.UTC(ano, mes - 1, dia));
}
const chaveDoDia = (d: Date) => `${String(d.getUTCMonth() + 1).padStart(2, '0')}-${String(d.getUTCDate()).padStart(2, '0')}`;
const moveis = new Map<number, Set<string>>();
function feriadosMoveis(ano: number): Set<string> {
  let s = moveis.get(ano);
  if (!s) {
    const p = pascoa(ano).getTime();
    // Carnaval (segunda e terça), Sexta-feira Santa e Corpus Christi
    s = new Set([-48, -47, -2, 60].map((n) => chaveDoDia(new Date(p + n * DIA_MS))));
    moveis.set(ano, s);
  }
  return s;
}

/** O dia local (como se fosse UTC) de um instante, dado o deslocamento do fuso. */
const diaLocal = (ms: number, deslocamentoMs: number) => new Date(ms + deslocamentoMs);
export function ehFeriadoNacional(dia: Date): boolean {
  const k = chaveDoDia(dia);
  return FIXOS.has(k) || feriadosMoveis(dia.getUTCFullYear()).has(k);
}

const deslocamentos = new Map<string, number>();
/** Deslocamento do fuso em ms (o Brasil não tem horário de verão desde 2019; basta ler uma vez). */
export function deslocamentoDoFuso(fuso: string): number {
  let d = deslocamentos.get(fuso);
  if (d === undefined) {
    try {
      const partes = new Intl.DateTimeFormat('en-US', { timeZone: fuso, timeZoneName: 'longOffset' }).formatToParts(new Date(Date.UTC(2026, 5, 1)));
      const m = /GMT([+-])(\d{2}):(\d{2})/.exec(partes.find((x) => x.type === 'timeZoneName')?.value ?? '');
      const nome = partes.find((x) => x.type === 'timeZoneName')?.value ?? '';
      d = m ? (m[1] === '-' ? -1 : 1) * (Number(m[2]) * 60 + Number(m[3])) * 60_000 : nome === 'GMT' ? 0 : -3 * HORA_MS;
    } catch {
      d = -3 * HORA_MS;
    }
    deslocamentos.set(fuso, d);
  }
  return d;
}

function agregar(xs: number[], como: Agregacao): number {
  if (!xs.length) return 0;
  const o = [...xs].sort((a, b) => a - b);
  if (como === 'mediana') {
    const m = Math.floor(o.length / 2);
    return o.length % 2 ? o[m] : (o[m - 1] + o[m]) / 2;
  }
  // Uma semana com campanha ou queda não pode puxar o "normal" sozinha: a média sem a maior das semanas.
  const usados = como === 'media-sem-maior' && o.length >= 3 ? o.slice(0, -1) : o;
  return usados.reduce((s, x) => s + x, 0) / usados.length;
}

/**
 * As horas de referência do "normal" para a hora que começa em `horaMs`: o mesmo dia da semana e hora das semanas anteriores (`t − 7 d`…),
 * pulando as que caíram em feriado nacional. Hora que cai em FERIADO se compara com os domingos recentes (um feriado de segunda não
 * tem o movimento de uma segunda: foram 14 dos 32 avisos falsos do primeiro backtest). Sem horário de verão no Brasil, "7 dias atrás" é a
 * mesma hora local em qualquer fuso da rede.
 */
export function horasDeReferencia(horaMs: number, fuso: string, semanas: number): number[] {
  const off = deslocamentoDoFuso(fuso);
  const dia = diaLocal(horaMs, off);
  const saida: number[] = [];
  if (ehFeriadoNacional(dia)) {
    for (let d = 1; d <= 60 && saida.length < semanas; d++) {
      const slot = horaMs - d * DIA_MS;
      const local = diaLocal(slot, off);
      if (local.getUTCDay() === 0 && !ehFeriadoNacional(local)) saida.push(slot);
    }
    return saida;
  }
  for (let j = 1; j <= semanas + 3 && saida.length < semanas; j++) {
    const slot = horaMs - j * SEMANA_MS;
    if (!ehFeriadoNacional(diaLocal(slot, off))) saida.push(slot);
  }
  return saida;
}

/**
 * Mensagens esperadas na hora que começa em `horaMs`. Só entram referências em que o canal já existia (`primeira`): semana anterior ao
 * primeiro registro não é "zero mensagens", é "não havia canal". `null` = baseline curto demais.
 */
export function esperadoNaHora(s: Pick<SerieDoCanal, 'porHora' | 'primeira' | 'fuso'>, horaMs: number, o: OpcoesDoSilencio = {}): number | null {
  const semanas = o.semanasBaseline ?? LIMIARES_CANAIS.semanasBaseline;
  const minimo = o.semanasMinimas ?? LIMIARES_CANAIS.semanasMinimas;
  const desde = inicioDaHora(s.primeira.getTime());
  let amostras = horasDeReferencia(horaMs, s.fuso, semanas).filter((slot) => slot >= desde).map((slot) => s.porHora.get(slot) ?? 0);
  if (amostras.length < minimo) {
    // Canal com menos de 2 semanas de vida (Caxias começou em 12/11 e caiu em 13/11): sem "mesmo dia da semana" suficiente, o normal
    // é a MESMA HORA dos dias anteriores (até 7), com a mediana — que aguenta melhor um dia atípico quando há poucas amostras.
    const dias: number[] = [];
    for (let d = 1; d <= 7; d++) {
      const slot = horaMs - d * DIA_MS;
      if (slot >= desde && !ehFeriadoNacional(diaLocal(slot, deslocamentoDoFuso(s.fuso)))) dias.push(s.porHora.get(slot) ?? 0);
    }
    if (dias.length < LIMIARES_CANAIS.diasMinimos) return null;
    // poucos dias = estimativa frágil (canal em rampa de subida, dia atípico): conta menos para não avisar à toa nas 1ªs semanas
    return agregar(dias, 'mediana') * (dias.length >= 3 ? 0.8 : 0.5);
  }
  return agregar(amostras, o.agregacao ?? 'media-sem-maior');
}

/** Mensagens que o normal esperaria entre `de` e `ate` (soma hora a hora, proporcional nas pontas). `null` = sem baseline. */
export function esperadoNoIntervalo(s: Pick<SerieDoCanal, 'porHora' | 'primeira' | 'fuso'>, de: Date, ate: Date, o: OpcoesDoSilencio = {}): number | null {
  let total = 0;
  let algum = false;
  for (let h = inicioDaHora(de.getTime()); h < ate.getTime(); h += HORA_MS) {
    const a = Math.max(h, de.getTime());
    const b = Math.min(h + HORA_MS, ate.getTime());
    if (b <= a) continue;
    const e = esperadoNaHora(s, h, o);
    if (e === null) continue; // hora sem baseline não conta (nem a favor, nem contra)
    algum = true;
    total += (e * (b - a)) / HORA_MS;
  }
  return algum ? total : null;
}

export interface AvaliacaoDoSilencio {
  /** true = chegou 0 mensagem numa janela em que o normal era pelo menos `esperadoMinimo` */
  ativo: boolean;
  /** tempo sem mensagem (ms), desde a última */
  silencioMs: number;
  esperado: number | null;
  /** passou do teto: o canal está morto de propósito, o alerta não renova */
  morto: boolean;
}

export function avaliarSilencio(s: Pick<SerieDoCanal, 'porHora' | 'primeira' | 'ultima' | 'fuso'>, agora: Date, o: OpcoesDoSilencio = {}): AvaliacaoDoSilencio {
  const minimo = o.esperadoMinimo ?? LIMIARES_CANAIS.esperadoMinimo;
  const teto = (o.silencioMaximoH ?? LIMIARES_CANAIS.silencioMaximoH) * HORA_MS;
  const silencioMs = Math.max(0, agora.getTime() - s.ultima.getTime());
  const morto = silencioMs > teto;
  const esperado = morto ? null : esperadoNoIntervalo(s, s.ultima, agora, o);
  const longoH = o.longoHoras ?? LIMIARES_CANAIS.longoHoras;
  const longoE = o.longoEsperado ?? LIMIARES_CANAIS.longoEsperado;
  const ativo = !morto && esperado !== null && (esperado >= minimo || (silencioMs >= longoH * HORA_MS && esperado >= longoE));
  return { ativo, silencioMs, esperado, morto };
}

// ---------------------------------------------------------------------------------------------------------------
// Problemas (os 3 vigias falam a mesma língua)
// ---------------------------------------------------------------------------------------------------------------
export type TipoDeProblemaDeCanal = 'silencio' | 'evolution' | 'sessao-web' | 'meta-token' | 'meta-permissao' | 'meta-status' | 'meta-qualidade' | 'meta-teto' | 'webhook-kommo';

export interface ProblemaDeCanal {
  chave: string;
  tipo: TipoDeProblemaDeCanal;
  ativo: boolean;
  /** quando começou (silêncio: a hora da última mensagem; Evolution: quando caiu) */
  inicioEm: Date;
  vistoEm: Date;
  /** texto livre já sem dado de paciente: nome da unidade, canal, números */
  dados: Record<string, string | number>;
  podeFechar: (estado: EstadoAlerta) => boolean;
  reabreSoComProva?: boolean;
  suprimidoPor?: string;
  /** o alerta é da própria instância que entrega os avisos no grupo: não dá para avisar por ela mesma (vai pelo Telegram) */
  daInstanciaDoAviso?: boolean;
  /** o aviso é para o João (não para o grupo da equipe): vai direto pelo Telegram */
  soTelegram?: boolean;
  /** evento único (o teto da Meta caiu e ficou): 1 aviso, sem lembrete — não há o que o João faça para "consertar" e repetir é ruído */
  semLembrete?: boolean;
}

export const CANAL_LITE = 'com.amocrm.amocrmwa';

export function nomeDoCanal(origin: string): string {
  switch (origin) {
    case 'waba':
      return 'API oficial do WhatsApp';
    case CANAL_LITE:
      return 'WhatsApp Lite (celular)';
    case 'instagram_business':
      return 'Instagram';
    case 'facebook':
      return 'Facebook';
    default:
      return origin;
  }
}

/** Série do banco → problema de silêncio (ativo ou não). `semBaseline` = canal novo: nem entra na lista. */
export function problemaDeSilencio(s: SerieDoCanal, agora: Date, o: OpcoesDoSilencio = {}): ProblemaDeCanal | null {
  const a = avaliarSilencio(s, agora, o);
  // canal morto (>7 dias) continua na lista, inativo: sem lembrete, mas o "voltou" sai no dia em que ele voltar
  if (a.esperado === null && !a.morto) return null;
  return {
    chave: `canal:${s.unidade}:${s.origin}`,
    tipo: 'silencio',
    ativo: a.ativo,
    inicioEm: s.ultima,
    vistoEm: agora,
    dados: { unidade: s.nome, canal: nomeDoCanal(s.origin), origin: s.origin, esperado: Math.round(a.esperado ?? 0), fuso: s.fuso, ultima: s.ultima.toISOString() },
    // voltou = chegou mensagem DEPOIS da que abriu o silêncio (a hora de abertura do alerta é a da última mensagem de antes)
    podeFechar: (e) => s.ultima.getTime() > e.abertoEm.getTime(),
  };
}

// ---------------------------------------------------------------------------------------------------------------
// 2. EVOLUTION
// ---------------------------------------------------------------------------------------------------------------
export interface InstanciaEvolution {
  nome: string;
  /** "open" | "connecting" | "close" … como a Evolution devolve */
  estado: string;
  /** o fim da última conexão boa, se a Evolution informar (disconnectionAt) */
  caiuEm: Date | null;
  codigo: number | null;
  atualizadoEm: Date | null;
}

/**
 * `foraDesde` = a 1ª leitura do vigia em que a instância apareceu fora do "open" (e não voltou desde então); `viuOpenEm` = a última vez que
 * o vigia a viu "open". O tempo fora vem DAÍ, não do `updatedAt` da Evolution (um laço de reconexão atualiza o registro a cada tentativa e
 * zeraria a contagem). O `disconnectionAt` da Evolution só vale se for DEPOIS da última vez que o vigia a viu bem: ele só é gravado em queda
 * 401 e fica velho (alertas2: 13/10, com `updatedAt` em 12/11) — uma instância que cai de rede hoje não pode virar "fora há 49 dias".
 */
export function problemaDeEvolution(
  i: InstanciaEvolution,
  agora: Date,
  instanciaDoAviso: string | null,
  foraDesde: Date | null = null,
  viuOpenEm: Date | null = null,
): ProblemaDeCanal {
  const fora = i.estado !== 'open';
  // 1 min de folga: o vigia passa de 10 em 10 min e a 2ª leitura cai com alguns segundos a menos que os 10 min cheios
  const passou = fora && foraDesde !== null && agora.getTime() - foraDesde.getTime() >= LIMIARES_CANAIS.evolutionForaMs - 60_000;
  const quedaRegistrada =
    i.caiuEm && viuOpenEm && foraDesde && i.caiuEm.getTime() > viuOpenEm.getTime() && i.caiuEm.getTime() <= foraDesde.getTime() ? i.caiuEm : null;
  return {
    chave: `evolution:${i.nome}`,
    tipo: 'evolution',
    ativo: passou,
    inicioEm: quedaRegistrada ?? foraDesde ?? agora,
    vistoEm: agora,
    // o código (401…) é da queda que a Evolution registrou: só vale junto com ela, senão é de uma queda antiga
    dados: { instancia: i.nome, estado: i.estado, codigo: quedaRegistrada ? (i.codigo ?? '') : '' },
    // voltou = estar "open" numa leitura posterior (é a própria leitura de agora)
    podeFechar: () => !fora,
    daInstanciaDoAviso: instanciaDoAviso !== null && i.nome === instanciaDoAviso,
  };
}

// ---------------------------------------------------------------------------------------------------------------
// 2b. SESSÃO WEB DO KOMMO (áudio, botões e cartão de chegada)
// ---------------------------------------------------------------------------------------------------------------
export interface ContaDeSessaoMorta {
  slug: string;
  mortaDesde: Date;
  /** o que o Kommo respondeu («HTTP 401»), sem corpo nem cookie */
  erro?: string | null;
}

/** Quantas contas aparecem por nome no aviso (o resto vira «e mais N»). */
const CONTAS_NO_AVISO = 6;

/**
 * UM problema para a rede toda, e não um por conta: a sessão web é uma só (cookie de UM usuário), então quando ela cai caem as ~23 contas
 * juntas — 23 toques no celular para uma causa só é o barulho que este vigia existe para evitar. O aviso diz quantas e quais; o «voltou»
 * sai quando NENHUMA conta está morta e houve prova (um token criado depois que o problema abriu).
 */
export function problemaDeSessaoWeb(mortas: readonly ContaDeSessaoMorta[], ultimaVolta: Date | null, agora: Date, escopoEsvaziado = false): ProblemaDeCanal {
  const desde = mortas.length ? mortas.map((m) => m.mortaDesde).reduce((a, b) => (a.getTime() <= b.getTime() ? a : b)) : agora;
  const slugs = mortas.map((m) => m.slug).sort((a, b) => a.localeCompare(b, 'pt-BR'));
  return {
    chave: 'sessaoweb:rede',
    tipo: 'sessao-web',
    ativo: mortas.length > 0,
    inicioEm: desde,
    vistoEm: agora,
    soTelegram: true,
    dados: {
      contas: mortas.length,
      erro: [...new Set(mortas.map((m) => m.erro).filter((e): e is string => !!e))].join(', ') || 'recusada',
      lista: slugs.slice(0, CONTAS_NO_AVISO).join(', ') + (slugs.length > CONTAS_NO_AVISO ? ` e mais ${slugs.length - CONTAS_NO_AVISO}` : ''),
    },
    // voltou = nenhuma conta morta E um token de chat criado depois de o alerta abrir (sem tráfego, «ninguém morta» não prova nada: a linha só
    // sai de «morta» quando o Kommo aceita a sessão)
    podeFechar: (e) => mortas.length === 0 && (escopoEsvaziado || (ultimaVolta !== null && ultimaVolta.getTime() >= e.abertoEm.getTime())),
  };
}

// ---------------------------------------------------------------------------------------------------------------
// 2c. WEBHOOKS DO KOMMO (o Kommo desliga sozinho e ninguém é avisado)
// ---------------------------------------------------------------------------------------------------------------
/**
 * Por que existe (04/12/2026): a conferência diária do rastreio acusou «Webhook da Kommo desligado ou ausente» em 10 unidades, e o João não
 * recebeu aviso nenhum. O Kommo DESLIGA o webhook sozinho quando mais de 100 respostas inválidas (não-2xx ou mais de 2 s) chegam em 2 h e a
 * última também é inválida (developers.kommo.com/docs/webhooks-general): só sobra o `disabled: true` no registro, sem erro em lugar nenhum — o
 * receptor (n8n, agente) simplesmente para de ouvir falar do Kommo. O vigia lê `GET /api/v4/webhooks` de cada conta e avisa na 1ª queda.
 *
 * Só entram webhooks que apontam para um servidor NOSSO e de uma família conhecida (CAPI, agente, dashboard): os do Railway/Easypanel antigos e o
 * `alerta-sdr` (workflow desligado de propósito) ficam de fora.
 */
export type FamiliaDeWebhook = 'capi' | 'agente' | 'dashboard';

export interface WebhookDoKommo {
  id: number;
  destino: string;
  desligado: boolean;
  eventos: readonly string[];
  /** o Kommo regrava `updated_at` ao desligar: é a melhor pista de QUANDO caiu (aproximada) */
  atualizadoEm: Date | null;
}

export interface LeituraDeWebhooks {
  /** a conta do Kommo (subdomínio): é ela que dá a chave do alerta, porque várias unidades compartilham uma conta */
  conta: string;
  /** slugs de TODAS as unidades da conta (para `VIGIA_WEBHOOKS_IGNORAR`) */
  slugs: readonly string[];
  nome: string;
  webhooks: readonly WebhookDoKommo[];
}

const HOST_NOSSO = /(^|\.)doutordigitalconsultoria\.com$/i;

const NOME_DA_FAMILIA: Record<FamiliaDeWebhook, string> = {
  capi: 'rastreio (conversões para a Meta)',
  agente: 'agente de IA',
  dashboard: 'dashboard',
};
const EFEITO_DA_FAMILIA: Record<FamiliaDeWebhook, string> = {
  capi: 'o Kommo deixa de avisar lead/agendou/compareceu/fechou e a Meta para de receber a conversão',
  agente: 'a Sofia deixa de saber das mensagens',
  dashboard: 'o dashboard deixa de receber as mudanças do cartão',
};

/** Destino → família vigiada (e o destino sem query, que identifica o webhook). `null` = não é nosso ou não é vigiado. */
export function familiaDoWebhook(destino: string): { familia: FamiliaDeWebhook; alvo: string } | null {
  let u: URL;
  try {
    u = new URL(destino);
  } catch {
    return null;
  }
  if (!HOST_NOSSO.test(u.hostname)) return null;
  const caminho = u.pathname.replace(/\/+$/, '').toLowerCase();
  const alvo = `${u.hostname.toLowerCase()}${caminho}`;
  if (caminho.startsWith('/webhook/capi-conversoes')) return { familia: 'capi', alvo };
  if (caminho.startsWith('/api/webhooks/')) return { familia: 'agente', alvo };
  if (caminho.startsWith('/webhooks/kommo/')) return { familia: 'dashboard', alvo };
  return null;
}

/** Todos os webhooks vigiados que estão LIGADOS agora, por conta → alvo → família. É a base de comparação do «sumiu» (só vale nesta vida do processo). */
export type WebhooksVistos = Map<string, Map<string, FamiliaDeWebhook>>;

/** Atualiza a base do «sumiu»: o que está ligado entra; nada sai sozinho (o que sumiu continua esperado até voltar ou o processo reiniciar). */
export function lembrarWebhooksLigados(l: LeituraDeWebhooks, vistos: WebhooksVistos): void {
  const m = vistos.get(l.conta) ?? new Map<string, FamiliaDeWebhook>();
  for (const w of l.webhooks) {
    const f = familiaDoWebhook(w.destino);
    if (f && !w.desligado) m.set(f.alvo, f.familia);
  }
  vistos.set(l.conta, m);
}

export const PREFIXO_DE_WEBHOOK = 'webhookkommo:';
const chaveDoWebhook = (conta: string, alvo: string) => `${PREFIXO_DE_WEBHOOK}${conta}:${alvo}`;

/** `ignorar` vale para a CONTA inteira (as unidades que dividem uma conta dividem os webhooks): `conta`, qualquer slug dela, ou um dos dois + `:família`. */
function ignorado(l: LeituraDeWebhooks, familia: FamiliaDeWebhook, ignorar: ReadonlySet<string>): boolean {
  return [l.conta, ...l.slugs].some((k) => ignorar.has(k.toLowerCase()) || ignorar.has(`${k}:${familia}`.toLowerCase()));
}

function problemaDeUmWebhook(
  l: LeituraDeWebhooks,
  familia: FamiliaDeWebhook,
  alvo: string,
  motivo: 'desligado' | 'sumiu',
  desde: Date | null,
  agora: Date,
  ligado: boolean,
): ProblemaDeCanal {
  return {
    chave: chaveDoWebhook(l.conta, alvo),
    tipo: 'webhook-kommo',
    ativo: !ligado,
    // A HORA DO VIGIA, nunca a do Kommo: `inicioEm` vira o `abertoEm` do alerta, e é dele que sai a conta dos 7 dias do «sumido» (e dos lembretes). O
    // `updated_at` do webhook pode ter semanas; com ele, uma única leitura sem o alvo fecharia o alerta em silêncio e a seguinte o reenviaria como novo.
    // A hora do Kommo segue só no texto («desligado desde cerca de …»), em `dados.desligadoEm`.
    inicioEm: agora,
    vistoEm: agora,
    soTelegram: true,
    dados: {
      unidade: l.nome,
      conta: l.conta,
      familia: NOME_DA_FAMILIA[familia],
      efeito: EFEITO_DA_FAMILIA[familia],
      caminho: alvo.replace(/^[^/]+/, ''),
      motivo,
      ...(motivo === 'desligado' && desde && desde.getTime() <= agora.getTime() ? { desligadoEm: desde.toISOString() } : {}),
    },
    // voltou = a leitura de agora mostra este alvo LIGADO (o próprio `disabled: false` do Kommo é a prova). Alvo que sumiu só fecha quando reaparece
    // (aí entra pelo ramo de cima, com `ligado`); sem isso, um reinício do processo («esqueci que ele existia») mandaria um «voltou» falso.
    podeFechar: () => ligado,
  };
}

/**
 * UM problema por webhook (conta + destino), não um por conta: se o dashboard cai às 10h e o CAPI às 14h, o 2º também é «1ª queda» e avisa.
 * `abertos` = os alvos desta conta que têm alerta aberto no banco: é o que impede o reinício do processo de esquecer um webhook que SUMIU.
 * Só se monta para conta LIDA com sucesso: leitura que falhou não diz nada sobre os webhooks.
 *
 * Um alvo está caído quando NÃO tem nenhum webhook ligado (um gêmeo ligado cobre o desligado: foi como a HM Tecnologia foi migrada). «Sumiu» =
 * estava ligado numa leitura desta vida do processo, ou tem alerta aberto, e não existe mais; sem nenhuma das duas pistas (alvo que já estava
 * ausente quando o processo subiu) só dá para ver o que está `disabled`.
 */
export function problemasDeWebhooks(
  l: LeituraDeWebhooks,
  agora: Date,
  vistos: WebhooksVistos,
  abertos: ReadonlyMap<string, Date> = new Map(),
  ignorar: ReadonlySet<string> = new Set(),
  suspeitos: Map<string, Set<string>> = new Map(),
): ProblemaDeCanal[] {
  const porAlvo = new Map<string, { familia: FamiliaDeWebhook; ligado: boolean; desde: Date | null }>();
  for (const w of l.webhooks) {
    const f = familiaDoWebhook(w.destino);
    if (!f) continue;
    const atual = porAlvo.get(f.alvo) ?? { familia: f.familia, ligado: false, desde: null };
    if (!w.desligado) atual.ligado = true;
    else if (w.atualizadoEm && (!atual.desde || w.atualizadoEm.getTime() > atual.desde.getTime())) atual.desde = w.atualizadoEm;
    porAlvo.set(f.alvo, atual);
  }
  const problemas: ProblemaDeCanal[] = [];
  for (const [alvo, a] of [...porAlvo].sort(([x], [y]) => x.localeCompare(y))) {
    if (ignorado(l, a.familia, ignorar)) continue;
    problemas.push(problemaDeUmWebhook(l, a.familia, alvo, 'desligado', a.desde, agora, a.ligado));
  }

  const vistosDaConta = vistos.get(l.conta) ?? new Map<string, FamiliaDeWebhook>();
  const suspeitosDaConta = suspeitos.get(l.conta) ?? new Set<string>();
  suspeitos.set(l.conta, suspeitosDaConta);
  for (const alvo of porAlvo.keys()) suspeitosDaConta.delete(alvo);

  const esperados = new Map<string, FamiliaDeWebhook>(vistosDaConta);
  for (const alvo of abertos.keys()) {
    const f = familiaDoWebhook(`https://${alvo}`);
    if (f) esperados.set(alvo, f.familia);
  }
  for (const [alvo, familia] of [...esperados].sort(([x], [y]) => x.localeCompare(y))) {
    if (porAlvo.has(alvo)) continue;
    const abertoEm = abertos.get(alvo);
    if (ignorado(l, familia, ignorar)) continue;
    // A regra das DUAS leituras vale para todo mundo, inclusive para quem já tem alerta aberto: uma resposta vazia ou estranha do Kommo não pode acusar
    // «sumiu» nem esquecer um alerta (fechá-lo em silêncio para reabri-lo, e reenviá-lo, na leitura seguinte). Na 1ª leitura sem o alvo quem tem alerta
    // aberto o mantém vivo (sem aviso novo: o alerta já existe); quem não tem não ganha nada.
    if (!suspeitosDaConta.has(alvo)) {
      suspeitosDaConta.add(alvo);
      if (abertoEm) problemas.push(problemaDeUmWebhook(l, familia, alvo, 'sumiu', null, agora, false));
      continue;
    }
    // Alerta aberto há tempo demais (pela hora do vigia): foi removido/renomeado de propósito. Na 2ª leitura seguida sem ele, para de cobrar (o banco fecha em silêncio) e esquece o alvo.
    if (abertoEm && agora.getTime() - abertoEm.getTime() > LIMIARES_CANAIS.webhooksSumidoMaxMs) {
      vistosDaConta.delete(alvo);
      suspeitosDaConta.delete(alvo);
      continue;
    }
    problemas.push(problemaDeUmWebhook(l, familia, alvo, 'sumiu', null, agora, false));
  }
  return problemas;
}

/** Conta que não foi possível LER por várias rodadas seguidas (token recusado, Kommo fora): o vigia está cego nela e o João precisa saber. */
/** A hora em que o Kommo desligou o webhook (só para o texto do aviso); sem ela, a hora em que o vigia viu. */
function desdeNoKommo(p: ProblemaDeCanal, desdeDoVigia: Date): Date {
  const iso = p.dados.desligadoEm;
  const d = typeof iso === 'string' ? new Date(iso) : null;
  return d && !Number.isNaN(d.getTime()) ? d : desdeDoVigia;
}

export function problemaDeLeituraDeWebhooks(conta: string, nome: string, falhasSeguidas: number, agora: Date): ProblemaDeCanal {
  return {
    chave: chaveDoWebhook(conta, '(leitura)'),
    tipo: 'webhook-kommo',
    ativo: falhasSeguidas >= LIMIARES_CANAIS.webhooksLeituraFalhas,
    inicioEm: agora,
    vistoEm: agora,
    soTelegram: true,
    dados: { unidade: nome, conta, motivo: 'leitura', familia: '', efeito: '', caminho: '' },
    podeFechar: () => falhasSeguidas === 0,
    // token morto de conta suspensa/cancelada não pode lembrar a cada 2 h para sempre: 1 aviso e o «voltou» quando ler de novo
    semLembrete: true,
  };
}

// ---------------------------------------------------------------------------------------------------------------
// 3. API OFICIAL — Graph API
// ---------------------------------------------------------------------------------------------------------------
export interface LeituraDaMeta {
  unidade: string; // slug
  nome: string;
  /** a chamada deu certo (200)? */
  ok: boolean;
  /** HTTP da resposta; 0 = nem conectou (rede, timeout) */
  http: number;
  /** error.code da Graph API (190 = token inválido/expirado/revogado) */
  codigoDoErro: number | null;
  status: string | null;
  qualidade: string | null;
  teto: string | null;
}

/** "TIER_1K" < "TIER_10K": compara o número, não o texto (a Meta também tem TIER_NOT_SET e TIER_UNLIMITED). */
export function valorDoTeto(t: string | null | undefined): number | null {
  const s = String(t ?? '').toUpperCase();
  if (s === 'TIER_UNLIMITED') return Number.POSITIVE_INFINITY;
  const m = /^TIER_(\d+)(K|M)?$/.exec(s);
  if (!m) return null;
  const base = Number(m[1]);
  return m[2] === 'M' ? base * 1_000_000 : m[2] === 'K' ? base * 1_000 : base;
}

/** O teto mais alto que o vigia já viu em cada unidade e desde quando o conhece (só nesta execução: a Meta não informa o histórico). */
export type TetosVistos = Map<string, { teto: string; desde: Date }>;

/** Token que a Meta recusou de verdade (não é falha de rede nem 5xx). */
const tokenRecusado = (l: LeituraDaMeta) => l.http === 401 || l.codigoDoErro === 190;
/** Token válido, mas sem permissão para ler este número (403, código 10 ou a faixa 200–299 de permissões da Graph API). */
const permissaoRecusada = (l: LeituraDaMeta) =>
  !tokenRecusado(l) && (l.http === 403 || l.codigoDoErro === 10 || (l.codigoDoErro !== null && l.codigoDoErro >= 200 && l.codigoDoErro <= 299));

export function problemasDaMeta(l: LeituraDaMeta, agora: Date, tetos: TetosVistos): ProblemaDeCanal[] {
  const base = { vistoEm: agora, dados: { unidade: l.nome } as Record<string, string | number> };
  const saida: ProblemaDeCanal[] = [];
  const recusado = tokenRecusado(l);

  saida.push({
    ...base,
    chave: `meta:${l.unidade}:token`,
    tipo: 'meta-token',
    ativo: recusado,
    inicioEm: agora,
    dados: { unidade: l.nome, http: l.http, codigo: l.codigoDoErro ?? '' },
    // voltou = a Meta aceitou o token numa leitura boa
    podeFechar: () => l.ok,
  });
  saida.push({
    ...base,
    chave: `meta:${l.unidade}:permissao`,
    tipo: 'meta-permissao',
    ativo: permissaoRecusada(l),
    inicioEm: agora,
    dados: { unidade: l.nome, http: l.http, codigo: l.codigoDoErro ?? '' },
    podeFechar: () => l.ok,
  });
  // Falha de rede ou 5xx da Meta não diz nada sobre o número: sem leitura boa, só os alertas de token e permissão são decididos.
  if (!l.ok) return saida;

  const status = String(l.status ?? '').toUpperCase();
  if (status) {
    saida.push({
      ...base,
      chave: `meta:${l.unidade}:status`,
      tipo: 'meta-status',
      ativo: status !== 'CONNECTED',
      inicioEm: agora,
      dados: { unidade: l.nome, status },
      podeFechar: () => status === 'CONNECTED',
    });
  }

  const q = String(l.qualidade ?? '').toUpperCase();
  if (q === 'GREEN' || q === 'YELLOW' || q === 'RED') {
    saida.push({
      ...base,
      chave: `meta:${l.unidade}:qualidade`,
      tipo: 'meta-qualidade',
      ativo: q !== 'GREEN',
      inicioEm: agora,
      dados: { unidade: l.nome, qualidade: q },
      podeFechar: () => q === 'GREEN',
    });
  }

  const atual = valorDoTeto(l.teto);
  if (l.teto && atual !== null) {
    const antes = tetos.get(l.unidade);
    const antesV = antes ? valorDoTeto(antes.teto) : null;
    if (!antes || antesV === null || atual > antesV) tetos.set(l.unidade, { teto: l.teto, desde: agora });
    const menor = antes !== undefined && antesV !== null && atual < antesV;
    saida.push({
      ...base,
      chave: `meta:${l.unidade}:teto`,
      tipo: 'meta-teto',
      ativo: menor,
      semLembrete: true,
      inicioEm: agora,
      dados: { unidade: l.nome, teto: l.teto, antes: antes?.teto ?? '' },
      // só é "voltou" se o teto de antes já era conhecido ANTES do alerta abrir; depois de um reinício do servidor o vigia não sabe
      // qual era o teto bom, então não afirma nada (o alerta fica aberto, sem lembrete, e um novo episódio abre outro aviso)
      podeFechar: (e) => !menor && antes !== undefined && antes.desde.getTime() < e.abertoEm.getTime(),
    });
  }
  return saida;
}

// ---------------------------------------------------------------------------------------------------------------
// Texto — sem dado de paciente: só unidade, canal, horário e contagem.
// ---------------------------------------------------------------------------------------------------------------
function horaNoFuso(d: Date, fuso: string): string {
  return new Intl.DateTimeFormat('pt-BR', { timeZone: fuso, hour: '2-digit', minute: '2-digit', hour12: false }).format(d);
}
function diaNoFuso(d: Date, fuso: string): string {
  return new Intl.DateTimeFormat('pt-BR', { timeZone: fuso, day: '2-digit', month: '2-digit' }).format(d);
}
/** "10:42" no mesmo dia de `ref`, senão "26/11 10:42". */
export function horaDaUnidade(d: Date, ref: Date, fuso: string): string {
  return diaNoFuso(d, fuso) === diaNoFuso(ref, fuso) ? horaNoFuso(d, fuso) : `${diaNoFuso(d, fuso)} ${horaNoFuso(d, fuso)}`;
}

/** "2h10" para durações até 1 dia, "3 dias e 4h" depois. */
export function duracaoCurta(ms: number): string {
  const min = Math.max(1, Math.round(ms / 60_000));
  if (min < 60) return `${min} min`;
  const h = Math.floor(min / 60);
  const m = min % 60;
  if (h < 24) return m ? `${h}h${String(m).padStart(2, '0')}` : `${h}h`;
  const d = Math.floor(h / 24);
  const hr = h % 24;
  return hr ? `${d} ${d === 1 ? 'dia' : 'dias'} e ${hr}h` : `${d} ${d === 1 ? 'dia' : 'dias'}`;
}

const PROVAVEL: Record<string, string> = {
  [CANAL_LITE]: 'Provável: o celular desconectou o Kommo. Reconectar pelo QR.',
  waba: 'Provável: o número da API oficial caiu ou a integração com o Kommo desconectou. Ver o número no Kommo e na Meta.',
  instagram_business: 'Provável: a conexão do Instagram com o Kommo expirou. Reconectar no Kommo.',
  facebook: 'Provável: a conexão do Facebook com o Kommo expirou. Reconectar no Kommo.',
};

export interface ContextoDoTextoDeCanal {
  agora: Date;
  /** quando o problema começou (do estado salvo, ou do próprio problema) */
  desde: Date;
  /** voltou: quando chegou a prova (a hora da mensagem, quando for silêncio) */
  prova?: Date;
}

const dado = (p: ProblemaDeCanal, k: string) => String(p.dados[k] ?? '');

export function montarTextoDeCanal(p: ProblemaDeCanal, tipo: 'novo' | 'lembrete' | 'voltou', ctx: ContextoDoTextoDeCanal): string {
  const { agora, desde } = ctx;

  if (p.tipo === 'silencio') {
    const fuso = dado(p, 'fuso') || 'America/Sao_Paulo';
    const quem = `${dado(p, 'unidade')} · ${dado(p, 'canal')}`;
    const ate = ctx.prova ?? agora;
    if (tipo === 'voltou') {
      return `✅ ${dado(p, 'unidade')} voltou · ${dado(p, 'canal')}: mensagem às ${horaDaUnidade(ate, agora, fuso)} (ficou ${duracaoCurta(ate.getTime() - desde.getTime())} sem chegar nada).`;
    }
    const sem = duracaoCurta(agora.getTime() - desde.getTime());
    const normal = `o normal nesse horário seria ~${dado(p, 'esperado')}`;
    if (tipo === 'lembrete') {
      return `🔴 Ainda sem mensagem: ${quem}, há ${sem} (desde ${horaDaUnidade(desde, agora, fuso)}; ${normal}).`;
    }
    const provavel = PROVAVEL[dado(p, 'origin')] ?? 'Provável: o canal desconectou do Kommo.';
    return `🔴 ${quem}: nenhuma mensagem há ${sem} (${normal}). ${provavel}`;
  }

  if (p.tipo === 'evolution') {
    const nome = dado(p, 'instancia');
    const estado = dado(p, 'estado');
    const dur = duracaoCurta(agora.getTime() - desde.getTime());
    if (tipo === 'voltou') return `✅ WhatsApp "${nome}" (Evolution) voltou: está conectado de novo (ficou ${dur} fora).`;
    const cod = dado(p, 'codigo');
    const motivo = cod === '401' ? ' O WhatsApp desconectou o aparelho (401): precisa ler o QR de novo.' : '';
    if (tipo === 'lembrete') return `🔴 WhatsApp "${nome}" (Evolution) ainda fora há ${dur} (estado: ${estado}).`;
    return `🔴 WhatsApp "${nome}" (Evolution) fora do ar há ${dur} (estado: ${estado}).${motivo}`;
  }

  if (p.tipo === 'sessao-web') {
    const dur = duracaoCurta(agora.getTime() - desde.getTime());
    if (tipo === 'voltou') return `✅ Sessão web do Kommo voltou: áudio, botões e cartão de chegada funcionam de novo (ficou ${dur} fora).`;
    if (tipo === 'lembrete') return `🔌 Sessão web do Kommo ainda morta há ${dur}: ${dado(p, 'contas')} conta(s) sem token novo para áudio, botões e cartão de chegada (a Sofia manda texto).`;
    return [
      `🔌 SESSÃO WEB DO KOMMO MORTA — ${dado(p, 'contas')} conta(s): ${dado(p, 'lista')}.`,
      `Desde ${horaDaUnidade(desde, agora, 'America/Sao_Paulo')}: o Kommo recusou (${dado(p, 'erro')}) o login que a Sofia usa para áudio, botões e cartão de chegada. Sem token novo, ela manda texto direto, sem esperar (a conta que ainda tem um token de chat válido segue até ele vencer, no máximo 3 dias). O login é um só (de um usuário), então em geral cai a rede toda; a lista cresce conforme cada conta é testada.`,
      'O que fazer: entrar no Kommo com o usuário "Doutor Digital", copiar session_id e refresh_token e rodar ops/kommo-renovar-sessao-web-joao.sh (testar, depois gravar).',
    ].join('\n');
  }

  if (p.tipo === 'webhook-kommo') {
    const dur = duracaoCurta(agora.getTime() - desde.getTime());
    const unidade = dado(p, 'unidade');
    if (dado(p, 'motivo') === 'leitura') {
      if (tipo === 'voltou') return `✅ ${unidade}: o vigia voltou a conseguir ler os webhooks do Kommo.`;
      if (tipo === 'lembrete') return `🔌 ${unidade}: o vigia ainda não consegue ler os webhooks do Kommo (token recusado ou Kommo fora).`;
      return `🔌 ${unidade}: o vigia não consegue ler os webhooks do Kommo há cerca de ${(LIMIARES_CANAIS.webhooksLeituraFalhas - 1) * 10} min (${LIMIARES_CANAIS.webhooksLeituraFalhas} leituras seguidas falharam: token recusado ou Kommo fora). Enquanto isso, se um webhook desligar, ninguém avisa. Conferir o token da conta.`;
    }
    const sumiu = dado(p, 'motivo') === 'sumiu';
    const o = `${dado(p, 'familia')} (${dado(p, 'caminho')})`;
    if (tipo === 'voltou') return `✅ ${unidade}: webhook do Kommo ligado de novo — ${o} (ficou cerca de ${dur} caído).`;
    if (tipo === 'lembrete') return `🔌 ${unidade}: webhook do Kommo ainda ${sumiu ? 'SUMIDO' : 'desligado'} há cerca de ${dur} — ${o}.`;
    return [
      `🔌 WEBHOOK DO KOMMO ${sumiu ? 'SUMIU' : 'DESLIGADO'} — ${unidade}: ${o}.`,
      `Efeito: ${dado(p, 'efeito')}.${sumiu ? '' : ` Desligado desde cerca de ${horaDaUnidade(desdeNoKommo(p, desde), agora, 'America/Sao_Paulo')}.`}`,
      sumiu
        ? 'Alguém apagou o webhook, ou o destino mudou. Recriar no Kommo (Configurações → Integrações → Webhooks) ou, se mudou de propósito, pôr a conta em VIGIA_WEBHOOKS_IGNORAR.'
        : 'Causa comum: o Kommo desliga o webhook sozinho quando o servidor responde errado ou em mais de 2 s (mais de 100 vezes em 2 h). Ligar de novo: Kommo → Configurações → Integrações → Webhooks, ou PATCH /api/v4/webhooks/{id} com {"disabled": false}; depois ver por que o receptor falhou.',
    ].join('\n');
  }

  // Graph API
  const unidade = dado(p, 'unidade');
  const dur = duracaoCurta(agora.getTime() - desde.getTime());
  if (p.tipo === 'meta-token') {
    if (tipo === 'voltou') return `✅ ${unidade} (API oficial): a Meta aceitou o token de novo (ficou ${dur} recusado).`;
    if (tipo === 'lembrete') return `🔴 ${unidade} (API oficial): token ainda recusado pela Meta há ${dur}.`;
    return `🔴 ${unidade} (API oficial): a Meta recusou o token de acesso (HTTP ${dado(p, 'http')}, código ${dado(p, 'codigo') || '—'}). Sem ele a unidade não envia nem lê o número. Gerar outro token (usuário do sistema) e gravar na unidade.`;
  }
  if (p.tipo === 'meta-permissao') {
    if (tipo === 'voltou') return `✅ ${unidade} (API oficial): a Meta voltou a dar a permissão de leitura do número (ficou ${dur} recusada).`;
    if (tipo === 'lembrete') return `🔴 ${unidade} (API oficial): a Meta ainda recusa a permissão há ${dur}.`;
    return `🔴 ${unidade} (API oficial): a Meta recusou a permissão (HTTP ${dado(p, 'http')}, código ${dado(p, 'codigo') || '—'}). O token existe, mas não pode ler este número: conferir as permissões do usuário do sistema no Gerenciador de Negócios.`;
  }
  if (p.tipo === 'meta-status') {
    if (tipo === 'voltou') return `✅ ${unidade} (API oficial): o número voltou a CONNECTED (ficou ${dur} fora).`;
    if (tipo === 'lembrete') return `🔴 ${unidade} (API oficial): número ainda ${dado(p, 'status')} há ${dur}.`;
    return `🔴 ${unidade} (API oficial): o número está ${dado(p, 'status')} na Meta (o normal é CONNECTED). Ver o Gerenciador do WhatsApp da Meta.`;
  }
  if (p.tipo === 'meta-qualidade') {
    if (tipo === 'voltou') return `✅ ${unidade} (API oficial): a qualidade do número voltou a GREEN (ficou ${dur} em ${dado(p, 'qualidade')}).`;
    if (tipo === 'lembrete') return `🟠 ${unidade} (API oficial): qualidade do número ainda ${dado(p, 'qualidade')} há ${dur}.`;
    return `🟠 ${unidade} (API oficial): a qualidade do número caiu para ${dado(p, 'qualidade')}. Vermelho é o passo antes do bloqueio; vale ver se algum disparo recente incomodou.`;
  }
  // meta-teto
  if (tipo === 'voltou') return `✅ ${unidade} (API oficial): o teto de envio da Meta voltou a ${dado(p, 'teto')}.`;
  if (tipo === 'lembrete') return `🟠 ${unidade} (API oficial): teto de envio ainda em ${dado(p, 'teto')} (era ${dado(p, 'antes')}).`;
  return `🟠 ${unidade} (API oficial): o teto de envio da Meta caiu de ${dado(p, 'antes')} para ${dado(p, 'teto')}.`;
}

// ---------------------------------------------------------------------------------------------------------------
// Uma rodada
// ---------------------------------------------------------------------------------------------------------------
export type ViaDoAviso = 'grupo' | 'telegram';

export interface DepsDaRodadaDeCanais {
  problemas: ProblemaDeCanal[];
  store: EstadoStore & { avisouVia?: (chave: string, via: ViaDoAviso) => Promise<void> };
  /** devolve por onde saiu (`null` = nenhum dos dois aceitou: nada é marcado e a próxima rodada tenta de novo) */
  enviar: (texto: string, opcoes: { daInstanciaDoAviso: boolean }) => Promise<ViaDoAviso | null>;
  /** só estas chaves entram (o prefixo da parte que rodou: o resto dos estados salvos não é tocado) */
  prefixos: readonly string[];
  /**
   * Prefixos em que TODO assunto aparece em toda leitura boa (uma instância da Evolution é sempre listada): alerta aberto de um assunto que
   * sumiu da leitura (instância apagada) é fechado em silêncio — ninguém vai "voltar" e o estado ficaria aberto para sempre.
   */
  fecharAusentes?: readonly string[];
  agora?: Date;
}

export interface RegistroDeCanal {
  chave: string;
  acao: Acao;
  texto?: string;
  via?: ViaDoAviso | null;
  erro?: string;
}

export function lembreteDe(e: EstadoAlerta | undefined, agora: Date): number {
  if (!e) return LIMIARES_CANAIS.lembreteMs;
  const idade = agora.getTime() - e.abertoEm.getTime();
  if (idade >= LIMIARES_CANAIS.lembreteDiarioAposMs) return LIMIARES_CANAIS.lembreteDiarioMs;
  return idade >= LIMIARES_CANAIS.lembreteLongoAposMs ? LIMIARES_CANAIS.lembreteLongoMs : LIMIARES_CANAIS.lembreteMs;
}

/**
 * Roda a decisão uma vez e envia. Lembretes saem JUNTOS (uma mensagem só) e nunca de madrugada; aviso novo e "voltou" saem a qualquer hora.
 */
export async function rodarVigiaDeCanais(deps: DepsDaRodadaDeCanais): Promise<RegistroDeCanal[]> {
  const agora = deps.agora ?? new Date();
  const lista = (await deps.store.listar()).filter((e) => deps.prefixos.some((p) => e.chave.startsWith(p)));
  const estados = new Map(lista.map((e) => [e.chave, e]));
  const saida: RegistroDeCanal[] = [];
  const emAberto: ProblemaDeCanal[] = [];
  let lembreteDevido = false;

  // `ultimo_aviso_via` é informação, não controle: se a gravação dela falhar, a mensagem que JÁ saiu não pode virar um reenvio no próximo tick
  const gravarVia = async (chave: string, via: ViaDoAviso) => {
    try {
      await deps.store.avisouVia?.(chave, via);
    } catch {
      /* só informação */
    }
  };
  const marcar = async (chave: string, via: ViaDoAviso, lembrete: boolean) => {
    await deps.store.avisou(chave, agora, lembrete);
    await gravarVia(chave, via);
  };

  const presentes = new Set(deps.problemas.map((p) => p.chave));
  for (const e of lista) {
    if (e.resolvidoEm === null && !presentes.has(e.chave) && deps.fecharAusentes?.some((x) => e.chave.startsWith(x))) {
      try {
        await deps.store.fechar(e.chave, agora);
        saida.push({ chave: e.chave, acao: 'absorver' });
      } catch (err) {
        saida.push({ chave: e.chave, acao: 'absorver', erro: String(err) });
      }
    }
  }

  for (const p of deps.problemas) {
    const estado = estados.get(p.chave) ?? null;
    // morto de propósito (passou do teto de silêncio): não abre nada novo; se já estava aberto, fica como está, sem lembrete
    const acao = decidir(p, estado, agora, lembreteDe(estado ?? undefined, agora));
    if (acao === 'nada') continue;
    try {
      if (acao === 'atualizar' || acao === 'lembrete') {
        await deps.store.visto(p.chave, p.vistoEm);
        if (p.semLembrete) continue;
        emAberto.push(p);
        if (acao === 'lembrete') lembreteDevido = true;
        continue;
      }
      if (acao === 'absorver') {
        await deps.store.fechar(p.chave, agora);
        saida.push({ chave: p.chave, acao });
        continue;
      }
      const aberto = estado !== null && estado.resolvidoEm === null;
      const reabrir = acao === 'novo' && (!aberto || estado.ultimoAvisoEm !== null);
      if (reabrir) await deps.store.abrir(p.chave, p.inicioEm, p.vistoEm);
      if (p.ativo && acao !== 'voltou') await deps.store.visto(p.chave, p.vistoEm);

      const desde = estado && !estado.resolvidoEm && !reabrir ? estado.abertoEm : p.inicioEm;
      const prova = p.tipo === 'silencio' && acao === 'voltou' ? new Date(String(p.dados.ultima)) : undefined;
      const texto = montarTextoDeCanal(p, acao, { agora, desde, prova });
      const via = await deps.enviar(texto, { daInstanciaDoAviso: p.daInstanciaDoAviso === true || p.soTelegram === true });
      saida.push({ chave: p.chave, acao, texto, via });
      if (!via) continue; // não marca: a próxima rodada tenta de novo
      if (acao === 'voltou') {
        await deps.store.fechar(p.chave, agora);
        await gravarVia(p.chave, via);
      } else await marcar(p.chave, via, false);
    } catch (err) {
      saida.push({ chave: p.chave, acao, erro: String(err) });
    }
  }

  if (lembreteDevido && !emSilencioNoturno(agora)) {
    // O aviso do João (soTelegram) não leva junto o que é da equipe, e vice-versa: cada rota tem o seu lembrete.
    const rotas = [emAberto.filter((p) => p.soTelegram === true), emAberto.filter((p) => p.soTelegram !== true)].filter((r) => r.length);
    for (const rota of rotas) {
      const linhas = rota.map((p) => montarTextoDeCanal(p, 'lembrete', { agora, desde: estados.get(p.chave)?.abertoEm ?? p.inicioEm }));
      const texto = rota.length > 1 ? `🔔 Continuam abertos (${linhas.length}):\n${linhas.map((l) => `• ${l}`).join('\n')}` : linhas[0];
      const chave = rota.map((p) => p.chave).join('+');
      try {
        const via = await deps.enviar(texto, { daInstanciaDoAviso: rota.some((p) => p.daInstanciaDoAviso === true || p.soTelegram === true) });
        saida.push({ chave, acao: 'lembrete', texto, via });
        if (via) for (const p of rota) await marcar(p.chave, via, true);
      } catch (err) {
        saida.push({ chave, acao: 'lembrete', texto, erro: String(err) });
      }
    }
  }
  return saida;
}

