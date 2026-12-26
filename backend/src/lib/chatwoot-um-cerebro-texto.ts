/**
 * `chatwoot-um-cerebro` — a CONFERÊNCIA do texto que a Sofia escreve no lugar do texto pronto (função pura, sem rede e sem banco).
 *
 * Por que existe: a continuação escrita por modelo de linguagem é a única parte do portão que NÃO é determinística, e em Boa Vista a régua «inventou vaga».
 * `textoUtilDaContinuacao` só confere se a Sofia chamou ferramenta que grava, se passou para a equipe, se segurou preço e se o texto não está vazio — nada sobre o
 * CONTEÚDO. Aqui o conteúdo é conferido contra o dado estruturado (a agenda relida na franquia e os dados da unidade): o que o texto afirma e o dado não sustenta
 * é recusado, e quem chama manda o texto pronto (lembrete) ou espera (retomada).
 *
 * Recusa quando o texto traz: data ou hora que não é a da consulta; dia da semana que não bate com a data; endereço, CEP ou cidade que não é da unidade; valor em
 * reais que não está nos dados da unidade; promessa de vaga/horário quando o motivo não é remarcar; link que não é o do mapa da unidade.
 * É CONSERVADORA de propósito: na dúvida recusa — o custo de uma recusa é mandar o texto pronto (ou esperar), o de uma invenção é o paciente na porta errada.
 */
import { diaEmBelem, lerData, lerHora } from './chatwoot-regua.js';

export type MotivoDeRecusa = 'link-de-fora' | 'endereco-outro' | 'valor-fora-dos-dados' | 'promessa-de-vaga' | 'data-errada' | 'hora-errada' | 'dia-da-semana';

/** A ordem é a da gravidade/informação: a promessa de vaga explica melhor do que «hora errada» o caso «tenho vaga amanhã às 15h». */
const ORDEM: readonly MotivoDeRecusa[] = ['link-de-fora', 'endereco-outro', 'valor-fora-dos-dados', 'promessa-de-vaga', 'data-errada', 'hora-errada', 'dia-da-semana'];

export interface FatosDoTexto {
  agora: Date;
  /** a consulta como a franquia diz AGORA (ou, sem a franquia, a do campo da conversa); null = a mensagem não é sobre uma consulta marcada */
  consulta: { data: string; hora: string | null } | null;
  unidade: {
    /** `unit_chatwoot.dados_modelos.endereco` */
    endereco: string | null;
    /** `unit_chatwoot.dados_modelos.mapa` */
    mapa: string | null;
    /** cidades das OUTRAS unidades da rede (citar uma delas como se fosse a nossa é endereço de outra unidade) */
    outrasCidades?: readonly string[];
    /** valores em reais que existem nos dados da unidade (o antecipado) */
    valores: readonly number[];
  };
  /** o motivo da mensagem é remarcar (falta, cancelamento): só nele a conversa pode falar de vaga/horário novo */
  podeFalarDeVaga: boolean;
  /** o texto PRONTO da régua (o que sairia se a Sofia não escrevesse): o que ele já traz (valor, link) não é invenção */
  textoPronto?: string | null;
  /**
   * Só o portão da régua do Kommo, e sem consulta marcada: a cidade de outra unidade que o PACIENTE citou passa nas formas NEUTRAS (`formasNeutras`).
   * Ausente (portão do CRM, degrau com consulta) = qualquer citação de outra cidade é recusada.
   */
  excecaoDaCidade?: { nossaCidade: string; falasDoPaciente: readonly string[] };
}

export interface Recusa {
  motivo: MotivoDeRecusa;
  /** todos os motivos achados, na ordem de `ORDEM` */
  todos: MotivoDeRecusa[];
}

const sem = (s: string): string =>
  s
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase();
const normalizar = (s: string): string => sem(s).replace(/[^a-z0-9]+/g, ' ').trim();
const MESES = ['janeiro', 'fevereiro', 'marco', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];
const DIAS = ['domingo', 'segunda', 'terca', 'quarta', 'quinta', 'sexta', 'sabado'];

const doisDigitos = (n: number): string => String(n).padStart(2, '0');
const diaDaSemana = (y: number, m: number, d: number): number => new Date(Date.UTC(y, m - 1, d)).getUTCDay();

// ── data, hora e dia da semana ────────────────────────────────────────────────────────────────────

export interface MencaoDeData {
  d: number;
  /** ausente em «dia 15» */
  m: number | null;
  y: number | null;
  /** posição no texto (para achar o dia da semana colado) */
  de: number;
  ate: number;
}

export function mencoesDeData(texto: string): MencaoDeData[] {
  const t = sem(texto);
  const saida: MencaoDeData[] = [];
  // 15/12, 15/12/2026 (24/7 é «24 horas, 7 dias», não data)
  for (const mt of t.matchAll(/(?<![\d/])(\d{1,2})\s*\/\s*(\d{1,2})(?:\s*\/\s*(\d{2,4}))?(?![\d/])/g)) {
    const [d, m] = [Number(mt[1]), Number(mt[2])];
    if (d === 24 && m === 7) continue;
    const y = mt[3] ? (mt[3].length === 2 ? 2000 + Number(mt[3]) : Number(mt[3])) : null;
    saida.push({ d, m, y, de: mt.index!, ate: mt.index! + mt[0].length });
  }
  // 15 de dezembro
  for (const mt of t.matchAll(new RegExp(`(?<!\\d)(\\d{1,2})\\s+de\\s+(${MESES.join('|')})\\b(?:\\s+de\\s+(\\d{4}))?`, 'g'))) {
    saida.push({ d: Number(mt[1]), m: MESES.indexOf(mt[2]!) + 1, y: mt[3] ? Number(mt[3]) : null, de: mt.index!, ate: mt.index! + mt[0].length });
  }
  // «dia 15» (sem mês)
  for (const mt of t.matchAll(/\bdia\s+(\d{1,2})\b(?!\s*(?:\/|h\b|:|de\b))/g)) saida.push({ d: Number(mt[1]), m: null, y: null, de: mt.index!, ate: mt.index! + mt[0].length });
  // «Rua 7 de Setembro», «Avenida 15 de Novembro», «Praça 21 de Abril»: nome de rua, não data
  return saida.filter((m) => !/\b(rua|av\.?|avenida|travessa|alameda|rodovia|praca|estrada|largo|beco)\s+$/.test(t.slice(Math.max(0, m.de - 14), m.de)));
}

export interface MencaoDeHora {
  hh: number;
  mm: number;
}

/** «a sessão dura 1h», «cerca de 1h», «sessões de 1h», «1h de duração»: é quanto tempo, não que horas. */
function ehDuracao(t: string, de: number, tamanho: number): boolean {
  const antes = t.slice(Math.max(0, de - 30), de);
  const depois = t.slice(de + tamanho, de + tamanho + 18);
  return (
    /\b(dura|duram|durara|duracao|durante|leva|levam|levara|aproximadamente|cerca de|em media|em torno de)\b[^.!?]*$/.test(antes) ||
    /\b(sessao|sessoes|atendimento|consulta|avaliacao)\s+(?:de|com)\s+$/.test(antes) ||
    /^\s*(?:de\s+(?:duracao|sessao|atendimento)|cada|por\s+(?:sessao|atendimento)|no\s+total)/.test(depois)
  );
}

export function mencoesDeHora(texto: string): MencaoDeHora[] {
  const t = sem(texto);
  const saida: MencaoDeHora[] = [];
  // 14:30 · 14h · 14h30 · 14 h (duração como «24 h» fica de fora: só 0–23 e «h» não seguido de letra)
  for (const mt of t.matchAll(/(?<![\d:/.,])([01]?\d|2[0-3])(?:\s*:\s*([0-5]\d)(?![\d])|\s*h\s*([0-5]\d)?(?![a-z\d]))/g)) {
    if (ehDuracao(t, mt.index!, mt[0].length)) continue;
    saida.push({ hh: Number(mt[1]), mm: Number(mt[2] ?? mt[3] ?? 0) });
  }
  // «às 14 horas»
  for (const mt of t.matchAll(/\bas\s+([01]?\d|2[0-3])\s+horas?\b/g)) saida.push({ hh: Number(mt[1]), mm: 0 });
  return saida;
}

const PALAVRAS_DE_CONSULTA = '(?:consulta|sessao|avaliacao|atendimento|horario|agendad[oa]|marcad[oa]|retorno)';

/** O ano em que a data cai: o do texto, senão o da consulta, senão o mais próximo de «agora». */
function anoDe(mencao: MencaoDeData, agora: Date, consulta: { data: string } | null): number {
  if (mencao.y) return mencao.y;
  const ano = Number((consulta?.data ?? diaEmBelem(agora)).slice(0, 4));
  return ano;
}

function conferirDatas(texto: string, f: FatosDoTexto, achados: Set<MotivoDeRecusa>): void {
  const c = f.consulta ? lerData(f.consulta.data) : null;
  const t = sem(texto);
  for (const m of mencoesDeData(texto)) {
    // sem consulta marcada, uma data concreta numa continuação é invenção; com consulta, tem de ser a dela
    const bate = !!c && m.d === c.d && (m.m === null || m.m === c.m) && (m.y === null || m.y === c.y);
    if (!bate) achados.add('data-errada');
    // o dia da semana colado à data (até ~22 caracteres de distância) tem de ser o da data
    if (m.m !== null && m.d >= 1 && m.d <= 31 && m.m >= 1 && m.m <= 12) {
      const real = diaDaSemana(anoDe(m, f.agora, f.consulta), m.m, m.d);
      const vizinhanca = t.slice(Math.max(0, m.de - 22), m.de) + ' | ' + t.slice(m.ate, m.ate + 22);
      for (const mt of vizinhanca.matchAll(/\b(domingo|segunda|terca|quarta|quinta|sexta|sabado)\b/g)) {
        if (DIAS.indexOf(mt[1]!) !== real && !/segunda\s*(?:-feira\s*)?a\s+(?:sexta|sabado)/.test(vizinhanca)) achados.add('dia-da-semana');
      }
    }
  }
  // «hoje» / «amanhã» perto de uma palavra de consulta: tem de ser o dia real da consulta
  const hoje = lerData(diaEmBelem(f.agora));
  if (hoje) {
    const dias = c ? Math.round((Date.UTC(c.y, c.m - 1, c.d) - Date.UTC(hoje.y, hoje.m - 1, hoje.d)) / 86_400_000) : null;
    const relativa = (palavra: string, esperado: number): void => {
      const perto = new RegExp(`(?:\\b${palavra}\\b.{0,40}${PALAVRAS_DE_CONSULTA}|${PALAVRAS_DE_CONSULTA}.{0,40}\\b${palavra}\\b)`);
      if (perto.test(t) && dias !== esperado) achados.add('data-errada');
    };
    relativa('amanha', 1);
    relativa('hoje', 0);
  }
  // o dia da semana sozinho («na quinta às 14h»): perto de uma hora ou de uma palavra de consulta, tem de ser o da consulta
  for (const mt of t.matchAll(/\b(domingo|segunda|terca|quarta|quinta|sexta|sabado)\b/g)) {
    const em = mt.index!;
    const arredor = t.slice(Math.max(0, em - 30), em + mt[0].length + 30);
    if (/segunda\s*(?:-feira\s*)?a\s+(?:sexta|sabado)|de\s+segunda|ate\s+(?:a\s+)?(?:sexta|sabado)/.test(arredor)) continue; // «de segunda a sexta»: horário de funcionamento
    const dataColada = mencoesDeData(texto).some((m) => em >= m.de - 24 && em <= m.ate + 24);
    if (dataColada) continue; // já conferido com a data
    const falaDeHorario = new RegExp(`\\d\\s*(?:h|:)|${PALAVRAS_DE_CONSULTA}`).test(arredor);
    if (!falaDeHorario) continue;
    if (!c || diaDaSemana(c.y, c.m, c.d) !== DIAS.indexOf(mt[1]!)) achados.add('dia-da-semana');
  }
}

function conferirHoras(texto: string, f: FatosDoTexto, achados: Set<MotivoDeRecusa>): void {
  const hora = f.consulta?.hora ? /^(\d{1,2}):(\d{2})/.exec(f.consulta.hora) : null;
  for (const h of mencoesDeHora(texto)) {
    if (!hora || h.hh !== Number(hora[1]) || h.mm !== Number(hora[2])) achados.add('hora-errada');
  }
}

// ── endereço, valor, vaga, link ───────────────────────────────────────────────────────────────────

const TIPOS_DE_VIA: Readonly<Record<string, string>> = { r: 'rua', rua: 'rua', av: 'avenida', avenida: 'avenida', travessa: 'travessa', tv: 'travessa', alameda: 'alameda', rodovia: 'rodovia', rod: 'rodovia', praca: 'praca', estrada: 'estrada' };

/**
 * As ÚNICAS formas em que a cidade de outra unidade passa (texto já normalizado, uma frase por vez; o que sobrar citando a cidade é recusado):
 *  - alternativa com a nossa: «[aqui [mesmo] em] Balsas [mesmo] ou [lá] [em] X», «entre Balsas e X»;
 *  - «lá em X» abrindo a frase, «temos unidade em X», «a unidade de X» — só em frase que não fala de consulta, atendimento, endereço, ir ou esperar.
 * Lista curta de propósito: fraseado novo é recusado. Não acrescente lista de proibidos para alargar; se uma destas deixar passar invenção, apague a exceção.
 */
function formasNeutras(nossa: string, cidade: string): { alternativa: RegExp; avulsas: RegExp } {
  // a alternativa não vale logo depois de «fica / ficamos / será / confirmada / te esperamos / atendemos [aqui] [em]»
  const semAfirmar = '(?<!\\b(?:fica|ficamos|estamos|sera|esta|confirmad[oa]|marcad[oa]|agendad[oa]|esperamos|atendemos) (?:(?:aqui|mesmo|em|para) )*)';
  return {
    alternativa: new RegExp(
      `${semAfirmar}\\b(?:${nossa}(?: mesmo)? ou (?:la )?(?:(?:em|na) )?${cidade}|entre ${nossa} (?:e|ou) ${cidade})\\b`,
      'g',
    ),
    avulsas: new RegExp(`(?:^(?:(?:ja|mas) )?la em|\\btemos (?:uma )?unidade em|\\ba unidade de) ${cidade}\\b`, 'g'),
  };
}
const FRASE_QUE_AFIRMA = /\b(?:consulta|avaliacao|sessao|atendimento|atende\w*|clinica|endereco|horario|fica\w*|estamos|sera|esper\w*|confirmad\w*|marc\w*|agend\w*|receb\w*|aguard\w*|vir|vem|venha|hoje|amanha)\b/;

/** A cidade só aparece nas formas neutras? */
function soEmFormaNeutra(texto: string, nossa: string, cidade: string): boolean {
  const { alternativa, avulsas } = formasNeutras(nossa, cidade);
  const citada = new RegExp(`\\b${cidade}\\b`);
  return texto.split(/[.!?\n]+/).every((bruta) => {
    let frase = normalizar(bruta).replace(alternativa, ' ');
    if (!FRASE_QUE_AFIRMA.test(frase)) frase = frase.replace(avulsas, ' ');
    return !citada.test(frase);
  });
}

function conferirEndereco(texto: string, f: FatosDoTexto, achados: Set<MotivoDeRecusa>): void {
  // o endereço cadastrado usa abreviação («R. das Flores», «Trav.», «Pç.»); o texto da Sofia escreve por extenso: compara os dois por extenso
  const enderecoNorm = normalizar(f.unidade.endereco ?? '')
    .replace(/\br\b/g, 'rua')
    .replace(/\bav\b/g, 'avenida')
    .replace(/\b(?:tv|trav)\b/g, 'travessa')
    .replace(/\brod\b/g, 'rodovia')
    .replace(/\b(?:pc|pca)\b/g, 'praca')
    .replace(/\bal\b/g, 'alameda');
  const t = sem(texto);
  // rua: «tipo + primeira palavra do nome» (pulando «da/de/do») tem de estar no endereço da unidade
  for (const mt of t.matchAll(/\b(rua|av\.?|avenida|travessa|alameda|rodovia|praca|estrada)\s+(?:(?:d[aeo]s?)\s+)?([a-z0-9]+)/g)) {
    const tipo = TIPOS_DE_VIA[mt[1]!.replace(/\.$/, '')] ?? mt[1]!;
    const nome = mt[2]!;
    // «de frente à Avenida dos Carajás», «perto da Rua X»: ponto de referência, não o endereço da unidade
    if (/\b(perto|proximo|prox|de frente|em frente|ao lado|esquina|referencia|atras|cruzamento|saindo|depois|apos|na altura)\b[^.!?\n]{0,30}$/.test(t.slice(Math.max(0, mt.index! - 40), mt.index!))) continue;
    if (!enderecoNorm || !new RegExp(`\\b${tipo}\\s+(?:d[aeo]s?\\s+)?${nome}\\b`).test(enderecoNorm)) achados.add('endereco-outro');
  }
  // CEP
  const digitosDoEndereco = (f.unidade.endereco ?? '').replace(/\D/g, '');
  for (const mt of t.matchAll(/(?<!\d)(\d{5})-?(\d{3})(?!\d)/g)) if (!digitosDoEndereco.includes(`${mt[1]}${mt[2]}`)) achados.add('endereco-outro');
  // cidade de outra unidade da rede (e que não é a desta); a exceção (`excecaoDaCidade`) não vale para rua nem CEP, acima
  const nossa = normalizar(f.excecaoDaCidade?.nossaCidade ?? '');
  const falas = (f.excecaoDaCidade?.falasDoPaciente ?? []).map(normalizar);
  for (const cidade of f.unidade.outrasCidades ?? []) {
    const c = normalizar(cidade);
    if (!c || enderecoNorm.includes(c)) continue;
    const citada = new RegExp(`\\b${c}\\b`);
    if (!citada.test(normalizar(texto))) continue;
    if (nossa && falas.some((fala) => citada.test(fala)) && soEmFormaNeutra(texto, nossa, c)) continue;
    achados.add('endereco-outro');
  }
}

/** Valores em reais citados: «R$ 150», «R$150,00», «150 reais». */
export function valoresCitados(texto: string): number[] {
  const saida: number[] = [];
  const numero = (inteiro: string, centavos?: string): number => Number(`${inteiro.replace(/\./g, '')}.${centavos ?? '0'}`);
  for (const mt of texto.matchAll(/R\$\s*(\d{1,3}(?:\.\d{3})+|\d+)(?:,(\d{1,2}))?/gi)) saida.push(numero(mt[1]!, mt[2]));
  for (const mt of texto.matchAll(/(?<![\d$])(\d{1,3}(?:\.\d{3})+|\d+)(?:,(\d{1,2}))?\s*reais\b/gi)) saida.push(numero(mt[1]!, mt[2]));
  return saida;
}

function conferirValores(texto: string, f: FatosDoTexto, achados: Set<MotivoDeRecusa>): void {
  const permitidos = [...f.unidade.valores, ...valoresCitados(f.textoPronto ?? '')];
  for (const v of valoresCitados(texto)) if (!permitidos.some((p) => Math.abs(p - v) < 0.005)) achados.add('valor-fora-dos-dados');
}

/** Promessa de VAGA (palavra «vaga», encaixe, reservar/garantir): vale em qualquer mensagem. */
const PROMESSA_DE_VAGA: readonly RegExp[] = [
  // oferta em 1ª pessoa («tenho/temos/consigo uma vaga…»); «tem alguma vaga?» é pergunta ao paciente e fica de fora
  /\b(tenho|temos|consigo|conseguimos|conseguiria|abriu|abrimos|abri|liberou|liberamos|liberei|surgiu|sobrou|restou|apareceu)\b.{0,40}\b(vagas?|encaixes?|disponibilidade|lugar)\b/,
  /\bha\s+(?:uma?\s+|algumas?\s+)?(?:vagas?|encaixes?)\b/,
  /\bvagas?\b.{0,25}\b(garantid[oa]s?|reservad[oa]s?|liberad[oa]s?)\b/,
  /\b(reservei|garanti|segurei|separei|guardei|encaixei)\b/,
  /\b(posso|podemos|vou|vamos|consigo|conseguimos)\s+(?:te\s+|lhe\s+)?(?:encaixar|reservar|garantir|segurar|separar)\b/,
];
/** Promessa de HORÁRIO novo: só onde NÃO há consulta marcada — num lembrete «seu horário está reservado» é o texto normal. */
const PROMESSA_DE_HORARIO: readonly RegExp[] = [
  /\b(tenho|temos|consigo|conseguimos|conseguiria|abriu|abrimos|liberou|liberamos|surgiu|sobrou|restou|apareceu)\b.{0,40}\bhorarios?\b/,
  /\bha\s+(?:um\s+|alguns?\s+)?horarios?\b/,
  /\bhorarios?\b.{0,25}\b(garantid[oa]s?|reservad[oa]s?|liberad[oa]s?)\b/,
];

function conferirVaga(texto: string, f: FatosDoTexto, achados: Set<MotivoDeRecusa>): void {
  if (f.podeFalarDeVaga) return;
  const t = sem(texto);
  if (PROMESSA_DE_VAGA.some((r) => r.test(t)) || (!f.consulta && PROMESSA_DE_HORARIO.some((r) => r.test(t)))) achados.add('promessa-de-vaga');
}

/** Sem protocolo, sem «www.», sem pontuação nem marcação colada no fim («**», «_», aspas, «)») e sem barra final. */
const semBarraFinal = (u: string): string => u.trim().toLowerCase().replace(/^https?:\/\//, '').replace(/^www\./, '').replace(/[\s.,;:!?)\]*_'"`>]+$/, '').replace(/\/+$/, '');
/** O mesmo link sem o que vem depois de «?» ou «#» (`?g_st=iw`, rastreio): quem escreve o mapa curto sem a consulta não está citando outro lugar. */
const semConsulta = (u: string): string => u.replace(/[?#].*$/, '').replace(/\/+$/, '');

function conferirLinks(texto: string, f: FatosDoTexto, achados: Set<MotivoDeRecusa>): void {
  const mapa = f.unidade.mapa ? semBarraFinal(f.unidade.mapa) : null;
  const permitidos = new Set([...(mapa ? [mapa] : []), ...[...(f.textoPronto ?? '').matchAll(/https?:\/\/\S+/gi)].map((m) => semBarraFinal(m[0]))]);
  // com endereço http(s):// ou «www.» ou domínio solto conhecido (wa.me, share.google, maps.app.goo.gl, bit.ly, …)
  const achados1 = [...texto.matchAll(/(?:https?:\/\/|www\.)\S+|\b(?:wa\.me|maps\.app\.goo\.gl|goo\.gl|bit\.ly|share\.google|g\.page|instagram\.com|linktr\.ee)\/?\S*/gi)].map((m) => semBarraFinal(m[0]));
  // com `?…` só vale se o link SEM a consulta for o permitido E o permitido não tiver consulta própria (o `?q=` de um link do Google Maps É o lugar)
  const ok = (u: string): boolean => permitidos.has(u) || (/[?#]/.test(u) && permitidos.has(semConsulta(u)));
  if (achados1.some((u) => !ok(u))) achados.add('link-de-fora');
}

/** O texto da Sofia afirma algo que o dado estruturado não sustenta? null = pode seguir. */
export function recusarTexto(texto: string, f: FatosDoTexto): Recusa | null {
  const achados = new Set<MotivoDeRecusa>();
  conferirLinks(texto, f, achados);
  conferirEndereco(texto, f, achados);
  conferirValores(texto, f, achados);
  conferirVaga(texto, f, achados);
  conferirDatas(texto, f, achados);
  conferirHoras(texto, f, achados);
  if (!achados.size) return null;
  const todos = ORDEM.filter((m) => achados.has(m));
  return { motivo: todos[0]!, todos };
}

/** O que cada regra pode conversar: só a de remarcar (falta, cancelamento) pode falar de vaga/horário novo. */
export function podeFalarDeVaga(regra: string): boolean {
  return /^(falta-|sessao-falta|cancelamento-)/.test(regra);
}

export const rotuloDaRecusa = (m: MotivoDeRecusa | string): string => `texto-recusado:${m}`;

/** `AAAA-MM-DD` + hora («14:30», «14h30») do campo da conversa/da franquia → o que `recusarTexto` espera. */
export function consultaParaTexto(data: string | null | undefined, hora: string | null | undefined): FatosDoTexto['consulta'] {
  const d = lerData(data);
  if (!d) return null;
  const h = lerHora(hora);
  return { data: d.iso, hora: h ? `${doisDigitos(h.hh)}:${doisDigitos(h.mm)}` : null };
}
