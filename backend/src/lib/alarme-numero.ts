/**
 * ALARME DE NÚMERO CAÍDO (21/12/2026) — «alerta se o WhatsApp cair», a qualquer hora, com a clínica aberta ou fechada.
 *
 * Por que existe: em 18/12 18:41 o 0153 de Parauapebas (caixa 10, Kapso, coexistência) parou de entregar ao CRM e a Meta tirou o parceiro em 19/12 18:59. Ninguém do CRM soube por mais de 57 h:
 *  - o vigia de caixa (`caixa-vigia.ts`) só olha as caixas SEM lista de automações (o mapa das caixas sem lista) e a caixa 10 TEM lista (régua e rotinas); em 12 dias avisou 43 vezes, todas da caixa 3 (morta);
 *  - o silêncio dele só conta no horário de atendimento, e a saúde do número no Kapso só acorda no horário (a queda foi sexta à noite e o fim de semana vem fechado);
 *  - o vigia de canais abriu `meta:…:status` e só o Telegram do João soube.
 *
 * O QUE FAZ (a cada 5 min, 24 h por dia, em TODA caixa de WhatsApp oficial de unidade com a chave em seco/ligado — com ou sem lista de automações; histórico nunca):
 *  SINAL FORTE (o número caiu): o Kapso lista o número fora de CONNECTED, com recebimento desligado, sem listá-lo, ou a saúde dele reprova um teste de RECEBER (conexão, inscrição/verificação do
 *    webhook, ou qualquer outro teste que não seja o de ENVIO — `messaging_health`, nome de exibição em análise, não impede de receber). Sem detalhe nenhum e a saúde geral «unhealthy» também conta.
 *  SINAL FRACO (silêncio anormal, só com o Chatwoot): ZERO mensagem de paciente nas últimas 6 h cheias numa caixa que, nas MESMAS horas do MESMO dia da semana das últimas 4 semanas, recebia
 *    em média pelo menos 20 (30 quando só há 1 semana comparável: caixa nova). Vale a qualquer hora (a noite se compara com a noite, o domingo com os domingos, feriado nacional fica de fora) e só
 *    vale se continuar verdadeiro 1 h depois (um balde isolado não avisa). Caixa sem tráfego nos últimos 14 dias nunca dispara por silêncio: só pelo Kapso.
 *
 * UMA VEZ POR QUEDA: um aviso quando começa; lembrete a cada 12 h (só sinal forte, só caixa com tráfego nos últimos 14 dias, nunca de 22h às 7h); UM «voltou» quando o Kapso mostra o número de pé
 * de novo E já entrou mensagem depois do começo da queda (caixa sem tráfego recente: basta o Kapso). Queda que pisca (menos de 10 min) não vira «voltou». O estado fica em `vigia_alertas`
 * (chaves `numero-caido:<caixa>:forte` e `…:fraco`, a mesma tabela do vigia da rede e dos canais) e vale entre reinícios.
 *
 * DESTINO: o Telegram do João e o WhatsApp do João (os dois, em paralelo; basta um receber). O GRUPO DA CLÍNICA fica atrás de três coisas JUNTAS, todas fora do ar hoje:
 *  `ALARME_NUMERO_GRUPO=1`, `ALARME_NUMERO_GRUPOS` (JSON slug → grupo) e o TEXTO (`ALARME_NUMERO_GRUPO_TEXTO`, e `…_VOLTOU`), que não tem versão padrão: o texto do grupo precisa do «pode mandar» do João.
 *
 * CHAVE: `chatwoot-alarme-numero` por unidade (CHATWOOT_ALARME_NUMERO_SLUGS / tela do console). NASCE DESLIGADA e exige «só no papel» antes de ligar. «Só no papel» decide tudo, loga
 * «[SECO] avisaria…», não manda nada e não grava nada (estado só em memória). `ALARME_NUMERO=0` desliga o worker inteiro. Só LÊ (Kapso e Chatwoot); a única escrita é o estado do episódio, só ligado.
 */
import { prisma } from './prisma.js';
import { logger } from './logger.js';
import { estadoDaAutomacao, type Estado } from './automacoes-estado.js';
import { avisarJoao, enviarPelaEvolutionComResultado } from './alerta-whatsapp.js';
import { ehFeriadoNacionalAgora } from './feriados.js';
import { fusoDaUnidade } from './fuso.js';
import { caixasOficiaisDePaciente } from './chatwoot-unidades.js';
import { contextoDaCaixa, type ContextoChatwoot } from '../mcp-remoto/chatwoot.js';
import { marcarPulso } from './alarme-numero-pulso.js';
import { HORA_MS, PAGINAS_MAX, configDoGrupo, destinoDoGrupo, ignoradas, kapsoReal, problemasDeReceber, serieDaCaixa, type NumeroDoKapso, type Serie } from './caixa-vigia.js';
import { cidadeDoNome, quandoCurto } from './caixa-vigia-envio.js';
import { duracao, emSilencioNoturno, type EstadoAlerta, type EstadoStore } from './vigia-rede.js';
import { criarStoreDoBanco, enviarAvisoDoVigia } from './vigia-rede-banco.js';

export const ID_ALARME = 'chatwoot-alarme-numero';
export const PREFIXO_DA_CHAVE = 'numero-caido:';
/** Dois episódios por caixa: a QUEDA (sinal forte, do Kapso) e o SILÊNCIO (sinal fraco, do Chatwoot). */
export const chaveDoEpisodio = (caixa: number, tipo: 'forte' | 'fraco'): string => `${PREFIXO_DA_CHAVE}${caixa}:${tipo}`;

export const estadoDoAlarme = (slug: string, env: NodeJS.ProcessEnv = process.env): Estado => estadoDaAutomacao(slug, ID_ALARME, env.CHATWOOT_ALARME_NUMERO_SLUGS);

// ── limiares (a calibragem com os dados reais de 22/10 a 21/12 está no PR) ───────────────────────────────────────────────
/** A varredura: 5 min. Uma queda de número é avisada em até 5 min depois que o Kapso a enxerga. */
export const VARREDURA_MS = 5 * 60_000;
/** Janela do silêncio: as 6 horas CHEIAS que já terminaram. */
export const HORAS_DA_JANELA = 6;
/** Semanas comparadas (o mesmo dia da semana e a mesma hora). */
export const SEMANAS = 4;
/** Média esperada na janela para o silêncio valer: 20 com 2+ semanas comparáveis; 30 com 1 só (caixa nova, base fraca). Com 20 a chance de zero por acaso é ~e^-20. */
export const ESPERADO_COM_BASE = 20;
export const ESPERADO_BASE_FRACA = 30;
/** A caixa «tem tráfego» se recebeu pelo menos isto nos últimos 14 dias. Sem isso (a caixa 3, parada desde 07/12) não há silêncio a cobrar nem lembrete a repetir. */
export const DIAS_DE_TRAFEGO = 14;
export const MINIMO_DE_TRAFEGO = 10;
/** Lembrete: no máximo a cada 12 h, nunca de 22h às 7h (Brasília). */
export const LEMBRETE_MS = 12 * HORA_MS;
/** O problema some e volta depois de mais que isto: é outra queda (aviso novo), não a mesma. */
export const RECORRENCIA_MS = 3 * HORA_MS;
/** Só dá o «voltou» depois de tanto tempo sem ver o problema (a saúde do Kapso pisca). */
export const FIRME_PARA_VOLTAR_MS = 10 * 60_000;
/** Varreduras seguidas sem ler uma fonte até avisar que o alarme está cego nela (12 × 5 min = 1 h). */
export const VARREDURAS_CEGAS = 12;
const HISTORICO_DIAS = SEMANAS * 7 + 1;
/** A lista de números do Kapso lida até o teto de páginas (100 por página): com mais que isto ela pode estar cortada e «não está na lista» não prova nada. */
export const LISTA_COMPLETA_ATE = 100 * PAGINAS_MAX;
/** O sinal forte só abre a queda depois de visto em 2 varreduras seguidas (≥ 4 min): a saúde do Kapso pisca e ninguém acorda às 3h por um piscar. */
export const CONFIRMACAO_DO_FORTE_MS = 4 * 60_000;

// ── puro: o sinal forte (saúde do Kapso) ─────────────────────────────────────────────────────────────────────────────
/** Testes da saúde que NÃO impedem de receber: o de ENVIO (nome de exibição em análise, qualidade) não derruba nada. */
const TESTES_DE_ENVIO: ReadonlySet<string> = new Set(['messaging_health']);
/** Teste desconhecido que fala de ENVIO ou de cadastro (qualidade, nome de exibição, limite, modelo): não impede de receber e não é queda. */
const PARECE_DE_ENVIO = /(messag|quality|display|tier|limit|template|verification_status|business_verification)/i;

/**
 * O que a saúde e a lista do Kapso dizem que impede de RECEBER. Estende `problemasDeReceber` (que só conhece 3 testes pelo nome): QUALQUER outro teste reprovado também conta — a queda do 0153
 * veio como «unhealthy: missing permissions», sem o nome de nenhum dos 3. Sem testes detalhados, a saúde geral `unhealthy` conta. [] = de pé (ou sem leitura).
 */
export function problemasDoNumero(saude: unknown, n?: Pick<NumeroDoKapso, 'status' | 'recebimentoLigado'>): string[] {
  const p = problemasDeReceber(saude, n);
  const h = (saude ?? {}) as { checks?: Record<string, { passed?: unknown; message?: unknown }>; status?: unknown; overall_status?: unknown; healthy?: unknown };
  const checks = h.checks && typeof h.checks === 'object' ? h.checks : {};
  const conhecidos = new Set(['phone_number_connection', 'webhook_subscription', 'webhook_verified']);
  let achouTeste = false;
  for (const [nome, t] of Object.entries(checks)) {
    if (!t || typeof t !== 'object') continue;
    achouTeste = true; // a lista traz testes: se só os de ENVIO reprovam, a saúde geral «unhealthy» é do envio (nome de exibição em análise) e não conta
    if (TESTES_DE_ENVIO.has(nome) || (PARECE_DE_ENVIO.test(nome) && !/^webhook_/.test(nome))) continue;
    if (!conhecidos.has(nome) && t.passed === false) p.push(`teste «${nome}» da saúde do número reprovado${typeof t.message === 'string' && t.message.trim() ? ` (${t.message.trim().slice(0, 80)})` : ''}`);
  }
  const geral = String(h.status ?? h.overall_status ?? '').toLowerCase();
  if (!achouTeste && !p.length && (geral === 'unhealthy' || h.healthy === false)) p.push('saúde geral do número «unhealthy» no Kapso');
  return p.filter((v, i, l) => l.indexOf(v) === i);
}

// ── puro: o sinal fraco (silêncio anormal, 24 h) ─────────────────────────────────────────────────────────────────────

export interface DecisaoDoSilencio {
  /** `silencio` = zero na janela contra um esperado que não é pouco; `ok` = entrou mensagem; `pouco-esperado`; `sem-historico` (caixa nova demais); `feriado` (hora de feriado nacional na janela) */
  veredito: 'silencio' | 'ok' | 'pouco-esperado' | 'sem-historico' | 'feriado';
  observado: number;
  esperado: number;
  /** quantas semanas comparáveis (no mínimo, entre as horas da janela) sustentam o esperado */
  semanas: number;
  desde: number;
  ate: number;
}

/** O início da primeira hora com mensagem na série; antes disso a caixa nem existia (o relatório do Chatwoot traz balde com zero para esse passado, e ele não vale como «normal»). */
export function primeiraHoraComDado(serie: Serie): number | null {
  let m: number | null = null;
  for (const [t, v] of serie) if (v > 0 && (m === null || t < m)) m = t;
  return m;
}

/** O FIM (ms) da última hora com mensagem; null = a série não tem nenhuma. */
export function ultimaEntradaDaSerie(serie: Serie): number | null {
  let m: number | null = null;
  for (const [t, v] of serie) if (v > 0 && (m === null || t > m)) m = t;
  return m === null ? null : m + HORA_MS;
}

export const entradasNosUltimosDias = (serie: Serie, agora: number, dias = DIAS_DE_TRAFEGO): number => {
  let s = 0;
  for (const [t, v] of serie) if (t >= agora - dias * 24 * HORA_MS && t < agora) s += v;
  return s;
};

export function decidirSilencio(a: { serie: Serie; agora: number; tz: string; horas?: number; semanas?: number }): DecisaoDoSilencio {
  const horas = a.horas ?? HORAS_DA_JANELA;
  const semanas = a.semanas ?? SEMANAS;
  const ate = Math.floor(a.agora / HORA_MS) * HORA_MS;
  const desde = ate - horas * HORA_MS;
  const base = { desde, ate };
  const janela = Array.from({ length: horas }, (_, i) => desde + i * HORA_MS);
  if (janela.some((h) => ehFeriadoNacionalAgora(new Date(h), a.tz))) return { ...base, veredito: 'feriado', observado: 0, esperado: 0, semanas: 0 };
  const observado = janela.reduce((s, h) => s + (a.serie.get(h) ?? 0), 0);
  if (observado > 0) return { ...base, veredito: 'ok', observado, esperado: 0, semanas: 0 };
  const primeira = primeiraHoraComDado(a.serie);
  if (primeira === null) return { ...base, veredito: 'sem-historico', observado, esperado: 0, semanas: 0 };
  let esperado = 0;
  let comparaveis = Infinity;
  for (const h of janela) {
    let soma = 0;
    let n = 0;
    for (let w = 1; w <= semanas; w++) {
      const t = h - w * 7 * 24 * HORA_MS; // o mesmo dia da semana e a mesma hora, w semanas antes
      if (t < primeira || !a.serie.has(t) || ehFeriadoNacionalAgora(new Date(t), a.tz)) continue; // antes de a caixa existir, sem dado ou feriado: não é «normal»
      soma += a.serie.get(t) ?? 0;
      n++;
    }
    comparaveis = Math.min(comparaveis, n);
    esperado += n ? soma / n : 0;
  }
  if (comparaveis < 1) return { ...base, veredito: 'sem-historico', observado, esperado, semanas: 0 };
  const minimo = comparaveis >= 2 ? ESPERADO_COM_BASE : ESPERADO_BASE_FRACA;
  return { ...base, veredito: esperado >= minimo ? 'silencio' : 'pouco-esperado', observado, esperado, semanas: comparaveis };
}

/** Só vale o silêncio que continua verdadeiro 1 h depois: agora e uma hora atrás, os dois em «silencio». */
export function silencioConfirmado(a: { serie: Serie; agora: number; tz: string }): DecisaoDoSilencio {
  const d = decidirSilencio(a);
  if (d.veredito !== 'silencio') return d;
  const antes = decidirSilencio({ ...a, agora: a.agora - HORA_MS });
  return antes.veredito === 'silencio' ? d : { ...d, veredito: 'pouco-esperado' };
}

// ── puro: a decisão do episódio (uma queda = um aviso) ───────────────────────────────────────────────────────────────

export type Acao = 'novo' | 'lembrete' | 'voltou' | 'fechar-calado' | 'atualizar' | 'nada';

export function decidirEpisodio(a: {
  ativo: boolean;
  /** há sinal forte agora (só ele repete lembrete) */
  forte: boolean;
  estado: EstadoAlerta | null;
  agora: number;
  /** a caixa tem tráfego nos últimos 14 dias (sem ele, sem lembrete) */
  viva: boolean;
  /** a prova de que voltou: Kapso de pé E mensagem entrando depois do começo (ou caixa sem tráfego recente) */
  comprovaVolta: boolean;
}): Acao {
  const { estado, agora } = a;
  const aberto = estado !== null && estado.resolvidoEm === null;
  if (!aberto) return a.ativo ? 'novo' : 'nada';
  if (a.ativo) {
    if (estado.ultimoAvisoEm === null) return 'novo'; // abriu e o aviso não saiu: tenta de novo
    // sumiu por mais de 3 h e voltou: é OUTRA queda (o episódio velho ficou aberto sem prova de volta, por falta de mensagem de madrugada)
    if (agora - estado.ultimoVistoEm.getTime() > RECORRENCIA_MS) return 'novo';
    const devido = agora - estado.ultimoAvisoEm.getTime() >= LEMBRETE_MS;
    return devido && a.forte && a.viva && !emSilencioNoturno(new Date(agora)) ? 'lembrete' : 'atualizar';
  }
  if (!a.comprovaVolta) return 'nada';
  if (agora - estado.ultimoVistoEm.getTime() < FIRME_PARA_VOLTAR_MS) return 'nada';
  return estado.ultimoAvisoEm === null ? 'fechar-calado' : 'voltou'; // nunca foi avisado: dizer «voltou» de algo que o João não soube é barulho
}

// ── textos (sem nome nem telefone de paciente; o telefone é o da CLÍNICA) ────────────────────────────────────────────

export interface DadosDoTexto {
  nomeDaUnidade: string;
  caixa: number;
  /** o número da clínica como o Kapso mostra */
  telefone: string | null;
  fuso: string;
  agora: number;
  /** o motivo, uma linha cada */
  motivos: readonly string[];
  /** fim da hora da última mensagem de paciente que entrou (ms) */
  ultimaEntrada: number | null;
  /** quando começou a queda (ms): o primeiro varrimento que a viu, ou o do episódio aberto */
  desde: number;
}

const rotulo = (d: DadosDoTexto): string => `${cidadeDoNome(d.nomeDaUnidade)} · caixa ${d.caixa}${d.telefone ? ` (${d.telefone})` : ''}`;
const ultima = (d: DadosDoTexto): string => (d.ultimaEntrada ? `\nÚltima mensagem de paciente que entrou: ${quandoCurto(d.ultimaEntrada - HORA_MS, d.agora, d.fuso)}.` : '');

export function textoDaQueda(d: DadosDoTexto, forte: boolean): string {
  if (!forte) {
    return `Doutor Digital · ${rotulo(d)}\n⚠️ Silêncio incomum no WhatsApp: nenhuma mensagem de paciente nas últimas ${HORAS_DA_JANELA} h, numa caixa que costuma receber mais a esta hora.\nO Kapso NÃO mostra o número caído; pode ser só movimento fraco.${ultima(d)}\n→ Se continuar, confira o número no Kapso e a campanha.`;
  }
  return `Doutor Digital · ${rotulo(d)}\n🚨 WhatsApp CAIU — mensagens de paciente podem não estar entrando no CRM, e a Sofia e os lembretes não saem por esse número.\nMotivo: ${d.motivos.join('; ')}.${ultima(d)}\n→ Conferir no Kapso. Reconectar exige o celular e o login do Facebook da clínica.`;
}

export function textoDoLembrete(d: DadosDoTexto): string {
  return `Doutor Digital · ${rotulo(d)}\n🔔 Continua FORA há ${duracao(d.agora - d.desde)}.\nMotivo: ${d.motivos.join('; ')}.${ultima(d)}`;
}

export function textoDoVoltou(d: DadosDoTexto, forte: boolean): string {
  if (!forte) return `Doutor Digital · ${rotulo(d)}\n✅ O silêncio acabou: voltou a entrar mensagem de paciente (ficou ${duracao(d.agora - d.desde)} sem nenhuma, desde ${quandoCurto(d.desde, d.agora, d.fuso)}).`;
  return `Doutor Digital · ${rotulo(d)}\n✅ Voltou ao normal: o Kapso mostra o número de pé e já entrou mensagem de paciente.\nFicou fora ${duracao(d.agora - d.desde)} (desde ${quandoCurto(d.desde, d.agora, d.fuso)}).`;
}

// ── o ciclo de uma caixa ──────────────────────────────────────────────────────────────────────────────────────────

/** O que o alarme enxerga do Kapso: a lista de números (uma leitura por varredura) e a saúde crua de cada um (null = não deu para ler). */
export interface PortaDoKapsoDoAlarme {
  numeros(): Promise<Map<string, NumeroDoKapso>>;
  saude(numero: string): Promise<unknown | null>;
}

export interface UnidadeDoAlarme {
  nome: string;
  fuso: string;
}

export interface DepsDoAlarme {
  estado(slug: string): Estado;
  ignorada(caixa: number, slug: string): boolean;
  unidade(slug: string): Promise<UnidadeDoAlarme | null>;
  /** a série horária de mensagens de paciente da caixa (com os baldes de zero); lança se o Chatwoot não respondeu. `fresca` = ignora o cache (há queda aberta: a prova de volta não pode esperar) */
  serie(caixa: number, agora: number, tz: string, fresca?: boolean): Promise<Serie>;
  kapso: PortaDoKapsoDoAlarme | null;
  /** a lista de números do Kapso lida NESTA varredura (vazia = não leu) */
  numerosDoKapso: Map<string, NumeroDoKapso>;
  /** o estado do episódio: no ligado o banco (`vigia_alertas`); no seco, memória (não grava nada) */
  store(modo: Estado): EstadoStore;
  /** manda ao João (Telegram e WhatsApp) e, se tudo estiver ligado, ao grupo da clínica; true = o João recebeu por ao menos um canal */
  enviar(a: { slug: string; caixa: number; texto: string; grupo: 'caiu' | 'voltou' | null }): Promise<boolean>;
  /** uma fonte ficou cega nesta caixa (ver `VARREDURAS_CEGAS`) */
  cegueira(caixa: number, fonte: 'kapso' | 'chatwoot', cega: boolean, modo: Estado): Promise<void>;
  agora(): number;
}

export type ResultadoDoAlarme = 'desligado' | 'sem-unidade' | 'sem-leitura' | 'ok' | 'seco' | 'avisou' | 'lembrou' | 'voltou' | 'nao-saiu' | 'fechou-calado';

export async function cicloDoAlarme(d: DepsDoAlarme, c: { caixa: number; slug: string; numero: string }): Promise<ResultadoDoAlarme> {
  const { caixa, slug, numero } = c;
  const modo = d.estado(slug);
  if (modo === 'desligado' || d.ignorada(caixa, slug)) return 'desligado';
  const unit = await d.unidade(slug);
  if (!unit) return 'sem-unidade';
  const agora = d.agora();
  const tz = unit.fuso;

  // 1. SINAL FORTE: o Kapso
  const fortes: string[] = [];
  let leuKapso = false;
  let leuSaude = false;
  let telefone: string | null = null;
  if (d.kapso) {
    const info = d.numerosDoKapso.get(numero);
    const saude = await d.kapso.saude(numero);
    telefone = info?.telefone ?? null;
    leuSaude = saude !== null;
    leuKapso = leuSaude || d.numerosDoKapso.size > 0;
    if (saude !== null) fortes.push(...problemasDoNumero(saude, info));
    else if (info) fortes.push(...problemasDeReceber(null, info)); // a saúde não respondeu mas a lista disse o status
    // a lista respondeu e o número NÃO está nela: o Kapso o perdeu (offboarded). Lista vazia = não leu: sem veredito.
    // (só com a lista COMPLETA: se ela bateu no teto de páginas, o número pode estar além do que foi lido)
    if (!info && d.numerosDoKapso.size > 0 && d.numerosDoKapso.size < LISTA_COMPLETA_ATE) fortes.push('o Kapso não lista mais este número');
  }
  await d.cegueira(caixa, 'kapso', !leuKapso, modo);
  if (leuKapso) marcarPulso(slug, agora); // o vigia de caixa só cala a frase dele sobre a saúde enquanto o alarme está lendo o Kapso

  const store = d.store(modo);
  const todos = await store.listar();
  const algumaAberta = todos.some((e) => e.chave.startsWith(`${PREFIXO_DA_CHAVE}${caixa}:`) && e.resolvidoEm === null);

  // 2. SINAL FRACO: o silêncio, pelo Chatwoot
  let serie: Serie | null = null;
  try {
    serie = await d.serie(caixa, agora, tz, algumaAberta);
  } catch (err) {
    logger.warn({ slug, caixa, err: String(err).slice(0, 200) }, `${ID_ALARME}: não consegui ler a série da caixa — sem veredito de silêncio e sem prova de volta`);
  }
  await d.cegueira(caixa, 'chatwoot', serie === null, modo);
  if (!leuKapso && serie === null) return 'sem-leitura';
  const viva = serie === null ? true : entradasNosUltimosDias(serie, agora) >= MINIMO_DE_TRAFEGO; // sem leitura, assume viva (lembra, não cala)
  const dec = serie !== null && viva ? silencioConfirmado({ serie, agora, tz }) : null;
  const forte = fortes.length > 0;
  const silencio = dec?.veredito === 'silencio';
  // o Kapso de pé: a saúde LIDA e sem problema (sem chave do Kapso, só o Chatwoot fala)
  const kapsoDePe = d.kapso === null || (leuSaude && !forte);

  // o sinal forte só vale depois de visto em 2 varreduras seguidas (a saúde do Kapso pisca)
  if (!forte) forteDesde.delete(caixa);
  else if (!forteDesde.has(caixa)) forteDesde.set(caixa, agora);
  const forteFirme = forte && agora - (forteDesde.get(caixa) ?? agora) >= CONFIRMACAO_DO_FORTE_MS;
  const resultados: ResultadoDoAlarme[] = [];
  // DOIS episódios por caixa, independentes: a QUEDA (sinal forte) e o SILÊNCIO (sinal fraco). Um silêncio que depois ganha a confirmação do Kapso vira um 2º aviso («agora o Kapso diz que caiu»);
  // o silêncio nunca abre enquanto a queda forte está ativa ou aberta (seria o mesmo problema dito duas vezes).
  const forteAberto = todos.some((e) => e.chave === chaveDoEpisodio(caixa, 'forte') && e.resolvidoEm === null);
  for (const tipo of ['forte', 'fraco'] as const) {
    const chave = chaveDoEpisodio(caixa, tipo);
    const doBanco = todos.find((e) => e.chave === chave) ?? null;
    // o aviso SAIU mas o banco falhou ao marcar: vale a memória do processo, senão ele repetia a cada varredura (5 min) até o banco voltar
    const naMemoria = avisosEnviados.get(chave);
    const estado = doBanco && doBanco.ultimoAvisoEm === null && naMemoria !== undefined && naMemoria >= doBanco.abertoEm.getTime() ? { ...doBanco, ultimoAvisoEm: new Date(naMemoria) } : doBanco;
    const aberto = estado !== null && estado.resolvidoEm === null;
    const doTipo = tipo === 'forte' ? forteFirme || (forte && aberto) : silencio && !forte && !forteAberto;
    // entrou mensagem de paciente depois do começo da queda? (os baldes são de 1 h: vale a hora SEGUINTE à da abertura)
    const entrou = serie !== null && estado !== null && [...serie].some(([t, v]) => v > 0 && t > Math.floor(estado.abertoEm.getTime() / HORA_MS) * HORA_MS);
    // o problema CONTINUA até alguém provar o contrário: de madrugada o silêncio do Chatwoot some do veredito (o normal da noite é baixo) sem que nada tenha voltado — sem isto a queda
    // reabriria todo dia de manhã (os 43 avisos da caixa 3 em outro formato). Caixa sem tráfego recente nunca receberia essa prova: ali basta o Kapso.
    const persiste = aberto && viva && !entrou;
    const ativo = doTipo || persiste;
    const comprovaVolta = kapsoDePe && (tipo === 'forte' || !silencio) && serie !== null && (entrou || (!viva && tipo === 'forte' && d.kapso !== null));
    const acao = decidirEpisodio({ ativo, forte: tipo === 'forte' && forte, estado, agora, viva, comprovaVolta });
    if (acao === 'nada') continue;

    const motivos = tipo === 'forte' ? fortes : [`zero mensagem de paciente nas últimas ${HORAS_DA_JANELA} h (o normal nesse horário é ~${Math.round(dec?.esperado ?? 0)})`];
    const dados = (desde: number): DadosDoTexto => ({ nomeDaUnidade: unit.nome, caixa, telefone, fuso: tz, agora, motivos, ultimaEntrada: serie ? ultimaEntradaDaSerie(serie) : null, desde });
    const abertoEm = estado?.abertoEm.getTime() ?? agora;
    if (acao === 'atualizar') {
      await store.visto(chave, new Date(agora));
      continue;
    }
    if (acao === 'fechar-calado') {
      await store.fechar(chave, new Date(agora));
      resultados.push('fechou-calado');
      continue;
    }

    let texto: string;
    let grupo: 'caiu' | 'voltou' | null = null;
    if (acao === 'novo') {
      texto = textoDaQueda(dados(agora), tipo === 'forte');
      grupo = tipo === 'forte' ? 'caiu' : null; // o silêncio é sinal fraco: nunca vai ao grupo da clínica
    } else if (acao === 'lembrete') {
      texto = textoDoLembrete(dados(abertoEm));
    } else {
      texto = textoDoVoltou(dados(abertoEm), tipo === 'forte');
      grupo = tipo === 'forte' ? 'voltou' : null;
    }
    if (modo === 'seco') logger.info({ slug, caixa, acao, tipo }, `${ID_ALARME}: [SECO] avisaria o João${grupo ? ' (e o grupo da clínica, se ligado)' : ''}: ${texto.replace(/\n/g, ' | ')}`);

    // o estado muda SÓ no que deu certo: aviso que não saiu é tentado de novo na próxima varredura (5 min)
    if (acao === 'novo' && (!aberto || estado!.ultimoAvisoEm !== null)) await store.abrir(chave, new Date(agora), new Date(agora)); // reabre: ciclo novo
    if (acao === 'novo' || acao === 'lembrete') await store.visto(chave, new Date(agora));
    const saiu = modo === 'seco' ? true : await d.enviar({ slug, caixa, texto, grupo });
    if (!saiu) {
      logger.warn({ slug, caixa, acao, tipo }, `${ID_ALARME}: o aviso NÃO saiu (nem Telegram nem WhatsApp do João) — tento na próxima varredura`);
      resultados.push('nao-saiu');
      continue;
    }
    avisosEnviados.set(chave, agora);
    if (acao === 'voltou') await store.fechar(chave, new Date(agora));
    else await store.avisou(chave, new Date(agora), acao === 'lembrete');
    logger.info({ slug, caixa, acao, tipo }, `${ID_ALARME}: ${modo === 'seco' ? '[SECO] ' : ''}${acao} (${tipo})`);
    resultados.push(modo === 'seco' ? 'seco' : acao === 'voltou' ? 'voltou' : acao === 'lembrete' ? 'lembrou' : 'avisou');
  }
  return resultados.find((r) => r === 'nao-saiu') ?? resultados[0] ?? 'ok';
}

// ── o que toca o Kapso, o banco, o João e o grupo ────────────────────────────────────────────────────────────────────

const KAPSO = 'https://api.kapso.ai/platform/v1';

export function kapsoDoAlarme(chave: string, buscar: typeof fetch = fetch): PortaDoKapsoDoAlarme {
  const base = kapsoReal(chave, buscar);
  const mascara = (err: unknown) => String(err).split(chave).join('***');
  return {
    numeros: () => base.numeros(),
    async saude(numero) {
      try {
        const r = await buscar(`${KAPSO}/whatsapp/phone_numbers/${encodeURIComponent(numero)}/health`, { headers: { 'X-API-Key': chave, Accept: 'application/json' }, signal: AbortSignal.timeout(20_000) });
        if (!r.ok) throw new Error(`Kapso respondeu ${r.status} na saúde do número`);
        return (await r.json()) as unknown;
      } catch (err) {
        logger.warn({ err: mascara(err) }, `${ID_ALARME}: não consegui ler a saúde do número no Kapso`);
        return null;
      }
    },
  };
}

/** O estado do episódio só em memória: o «só no papel» não grava nada (mas decide o mesmo, uma vez por queda, nos logs). */
export function criarStoreEmMemoria(): EstadoStore {
  const m = new Map<string, EstadoAlerta>();
  return {
    async listar() {
      return [...m.values()];
    },
    async abrir(chave, abertoEm, vistoEm) {
      m.set(chave, { chave, abertoEm, ultimoVistoEm: vistoEm, ultimoAvisoEm: null, lembretes: 0, resolvidoEm: null });
    },
    async visto(chave, vistoEm) {
      const e = m.get(chave);
      if (e && e.resolvidoEm === null) e.ultimoVistoEm = vistoEm;
    },
    async avisou(chave, quando, lembrete) {
      const e = m.get(chave);
      if (e) {
        e.ultimoAvisoEm = quando;
        if (lembrete) e.lembretes++;
      }
    },
    async fechar(chave, quando) {
      const e = m.get(chave);
      if (e && e.resolvidoEm === null) e.resolvidoEm = quando;
    },
  };
}

/** O grupo da clínica: ligado SÓ com `ALARME_NUMERO_GRUPO=1` + o grupo da unidade em `ALARME_NUMERO_GRUPOS` + o TEXTO em `ALARME_NUMERO_GRUPO_TEXTO[_VOLTOU]` (sem texto padrão: precisa do «pode mandar» do João). */
export function textoDoGrupo(tipo: 'caiu' | 'voltou', d: { unidade: string; cidade: string; caixa: number }, env: NodeJS.ProcessEnv = process.env): string | null {
  if (env.ALARME_NUMERO_GRUPO !== '1') return null;
  const bruto = String((tipo === 'caiu' ? env.ALARME_NUMERO_GRUPO_TEXTO : env.ALARME_NUMERO_GRUPO_TEXTO_VOLTOU) ?? '').trim();
  if (!bruto) return null;
  return bruto.replace(/\{cidade\}/g, d.cidade).replace(/\{unidade\}/g, d.unidade).replace(/\{caixa\}/g, String(d.caixa));
}

export async function enviarOAlarme(
  a: { slug: string; caixa: number; texto: string; grupo: 'caiu' | 'voltou' | null; nomeDaUnidade?: string },
  env: NodeJS.ProcessEnv = process.env,
  deps: { telegram?: (t: string) => Promise<boolean>; whatsapp?: (t: string, chave: string) => Promise<boolean>; grupo?: typeof enviarPelaEvolutionComResultado } = {},
): Promise<boolean> {
  const telegram = deps.telegram ?? ((t: string) => enviarAvisoDoVigia(t));
  const whatsapp = deps.whatsapp ?? ((t: string, chave: string) => avisarJoao(t, chave, 0));
  const chave = `${ID_ALARME}:${a.caixa}`; // estável: o mapa de `avisarJoao` não cresce a cada aviso (e o intervalo 0 não segura nada)
  const [t, w] = await Promise.all([telegram(a.texto).catch(() => false), whatsapp(a.texto, chave).catch(() => false)]);
  const joao = t || w;
  if (!joao) return false; // o João não recebeu por canal nenhum: nada de grupo (o aviso inteiro é tentado de novo)
  if (a.grupo) {
    const marca = `${a.slug}:${a.caixa}`;
    // o «voltou» só vai ao grupo que soube da queda (nesta vida do processo): grupo que nunca viu o «caiu» não recebe um «voltou» solto
    const texto = a.grupo === 'voltou' && !gruposAvisados.has(marca) ? null : textoDoGrupo(a.grupo, { unidade: a.nomeDaUnidade ?? a.slug, cidade: cidadeDoNome(a.nomeDaUnidade ?? a.slug), caixa: a.caixa }, env);
    const jid = destinoDoGrupo(a.slug, env.ALARME_NUMERO_GRUPOS);
    const cfg = configDoGrupo(env);
    if (texto && jid && cfg) {
      // melhor esforço: o João é o canal garantido; o que a Evolution responder fica no log (sem retentativa: o aviso do grupo não pode virar metralhadora)
      const r = await (deps.grupo ?? enviarPelaEvolutionComResultado)({ ...cfg, numero: jid, texto });
      if (r === 'ok' || r === 'incerto') (a.grupo === 'caiu' ? gruposAvisados.add(marca) : gruposAvisados.delete(marca));
      else logger.warn({ slug: a.slug, caixa: a.caixa, resultado: r }, `${ID_ALARME}: o grupo da clínica não aceitou o aviso (o João recebeu)`);
    } else if (texto) logger.warn({ slug: a.slug }, `${ID_ALARME}: grupo ligado mas falta o destino da unidade (ALARME_NUMERO_GRUPOS) ou a Evolution — só o João recebeu`);
  }
  return true;
}

const cegas = new Map<string, number>();
const avisosEnviados = new Map<string, number>();
/** quando cada caixa foi vista com sinal forte pela 1ª vez nesta sequência de varreduras (a confirmação de 2 varreduras) */
const forteDesde = new Map<number, number>();
/** quedas cujo aviso JÁ foi ao grupo da clínica: o «voltou» só vai ao grupo de quem soube que caiu */
const gruposAvisados = new Set<string>();
const seriesLidas = new Map<number, { em: number; serie: Serie }>();
const CACHE_DA_SERIE_MS = 10 * 60_000;
export function esquecerAsCegueiras(): void {
  cegas.clear();
  avisosEnviados.clear();
  forteDesde.clear();
  gruposAvisados.clear();
  seriesLidas.clear();
}

export function depsReais(ctx: ContextoChatwoot, kapso: PortaDoKapsoDoAlarme | null, numerosDoKapso: Map<string, NumeroDoKapso>, env: NodeJS.ProcessEnv = process.env): DepsDoAlarme {
  const nomes = new Map<string, string>();
  const reais: DepsDoAlarme = {
    estado: (slug) => estadoDoAlarme(slug, env),
    ignorada: (caixa, slug) => {
      const i = ignoradas(env);
      return i.caixas.has(caixa) || i.unidades.has(slug);
    },
    unidade: async (slug) => {
      const u = await prisma.unit.findUnique({ where: { slug }, select: { name: true, businessHoursTimezone: true, spineTimezone: true } });
      if (u) nomes.set(slug, u.name);
      return u ? { nome: u.name, fuso: fusoDaUnidade(u) } : null;
    },
    serie: async (caixa, agora, tz, fresca) => {
      const guardada = seriesLidas.get(caixa);
      if (!fresca && guardada && agora - guardada.em < CACHE_DA_SERIE_MS) return guardada.serie; // o relatório de 29 dias é pesado e o balde é de 1 h: não precisa de 5 em 5 min
      const c = contextoDaCaixa(ctx, caixa);
      if (!c) throw new Error('a caixa não tem conta do Chatwoot válida');
      const serie = await serieDaCaixa(c, caixa, agora, tz, HISTORICO_DIAS);
      seriesLidas.set(caixa, { em: agora, serie });
      return serie;
    },
    kapso,
    numerosDoKapso,
    store: (modo) => (modo === 'ligado' ? criarStoreDoBanco() : memoriaDoSeco),
    enviar: (a) => enviarOAlarme({ ...a, nomeDaUnidade: nomes.get(a.slug) }, env),
    cegueira: async (caixa, fonte, cega, modo) => {
      const chave = `${caixa}:${fonte}`;
      if (!cega) {
        cegas.delete(chave);
        return;
      }
      const n = (cegas.get(chave) ?? 0) + 1;
      cegas.set(chave, n);
      if (n !== VARREDURAS_CEGAS) return; // avisa UMA vez ao completar 1 h; só volta a avisar se voltar a enxergar e cegar de novo
      const onde = fonte === 'kapso' ? 'o Kapso (KAPSO_API_KEY ou a API dele)' : 'o relatório do Chatwoot (token da conta ou a API de relatórios)';
      const perde = fonte === 'kapso' ? 'não vejo o número cair' : 'não vejo o silêncio nem a prova de que voltou';
      logger.error({ caixa, fonte }, `${ID_ALARME}: CEGO — ${n} varreduras seguidas sem ler ${onde} na caixa ${caixa}`);
      if (modo === 'ligado') await avisarJoao(`⚠️ Alarme de número caído cego na caixa ${caixa}: há 1 h não consigo ler ${onde}. Enquanto isso ${perde}. Confira o acesso.`, `${ID_ALARME}-cego:${caixa}:${fonte}`, 12 * HORA_MS);
    },
    agora: () => Date.now(),
  };
  return reais;
}
const memoriaDoSeco = criarStoreEmMemoria();

// ── o worker ──────────────────────────────────────────────────────────────────────────────────────────────────────

let timer: NodeJS.Timeout | null = null;
let primeira: NodeJS.Timeout | null = null;
let rodando = false;

/** Uma varredura: lê a lista do Kapso UMA vez e passa por toda caixa oficial das unidades com a chave em seco/ligada. Nunca lança. */
export async function varrerAlarme(ctx: ContextoChatwoot, env: NodeJS.ProcessEnv = process.env): Promise<void> {
  if (rodando) return;
  rodando = true;
  try {
    // duas caixas da mesma unidade no MESMO número do Kapso (a de baixo herdou o da unidade) são a mesma queda: vigia a primeira, para não avisar em dobro
    const vistos = new Set<string>();
    const caixas = caixasOficiaisDePaciente().filter((c) => {
      if (estadoDoAlarme(c.slug, env) === 'desligado' || vistos.has(`${c.slug}:${c.numero}`)) return false;
      vistos.add(`${c.slug}:${c.numero}`);
      return true;
    });
    if (!caixas.length) return;
    const chave = (env.KAPSO_API_KEY ?? '').trim();
    const kapso = chave ? kapsoDoAlarme(chave) : null;
    if (!kapso) logger.warn(`${ID_ALARME}: sem KAPSO_API_KEY — só o silêncio (Chatwoot) vigia; o número caído não é visto`);
    const numeros = kapso ? await kapso.numeros() : new Map<string, NumeroDoKapso>();
    const reais = depsReais(ctx, kapso, numeros, env);
    for (const c of caixas) {
      try {
        const r = await cicloDoAlarme(reais, c);
        if (r !== 'desligado' && r !== 'ok') logger.info({ slug: c.slug, caixa: c.caixa, resultado: r }, `${ID_ALARME}: ciclo`);
      } catch (err) {
        logger.warn({ slug: c.slug, caixa: c.caixa, err: String(err).slice(0, 300) }, `${ID_ALARME}: ciclo falhou — tento no próximo`);
      }
    }
  } catch (err) {
    logger.warn({ err: String(err).slice(0, 300) }, `${ID_ALARME}: varredura falhou`);
  } finally {
    rodando = false;
  }
}

export function startAlarmeDeNumero(ctx: ContextoChatwoot | null, env: NodeJS.ProcessEnv = process.env): void {
  if (timer) return;
  if (env.ALARME_NUMERO === '0') {
    logger.info(`${ID_ALARME}: desligado por ALARME_NUMERO=0`);
    return;
  }
  if (!ctx?.conta) {
    logger.info(`${ID_ALARME}: sem CHATWOOT_API_TOKEN/CHATWOOT_CONTA_ID — worker não sobe`);
    return;
  }
  primeira = setTimeout(() => void varrerAlarme(ctx, env), 2 * 60_000);
  timer = setInterval(() => void varrerAlarme(ctx, env), VARREDURA_MS);
  logger.info(`${ID_ALARME}: worker iniciado`);
}

export function stopAlarmeDeNumero(): void {
  if (primeira) clearTimeout(primeira);
  if (timer) clearInterval(timer);
  primeira = null;
  timer = null;
}
