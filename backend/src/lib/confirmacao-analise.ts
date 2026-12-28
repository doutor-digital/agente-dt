/**
 * Confirmação da ANÁLISE agendada na agenda do Tramitação (Magalhães Advocacia) — as regras, sem rede e sem banco.
 *
 * A equipe marca a análise no Tramitação como atividade `Event`, título `Atendimento - <Nome> (Dr/Dra X)`, e escreve na
 * descrição, em linhas soltas, `remoto` ou `presencial` e `contato (63) 9xxxx-xxxx`. Este arquivo lê isso e decide; o worker
 * (`confirmacao-analise-worker.ts`) é quem fala com o Tramitação, o Kommo, a Meta e o grupo da equipe.
 *
 * Regra de ouro: na dúvida NÃO manda. Modalidade que só aparece no meio de uma frase ("confirmar se ele pode ser remoto"),
 * dois telefones diferentes, número que não é celular: tudo isso vira "não enviei: motivo", nunca palpite — a mensagem diz ao
 * cliente onde ir (ou que vem um link) e errar isso custa um cliente no endereço errado.
 */
import { telefoneWhatsapp, chaveDaPessoa } from './disparo/regras.js';

/** Config da unidade. Só as unidades listadas aqui rodam a automação (o worker recusa qualquer outro slug). */
export interface ConfigDaUnidade {
  /** funil Comercial no Kommo */
  pipelineId: number;
  /** etapa "4 - Análise agendada" */
  etapaAnaliseId: number;
  enderecoPresencial: string;
  fuso: string;
}

export const CONFIG_POR_UNIDADE: Readonly<Record<string, ConfigDaUnidade>> = {
  'magalhaes-advocacia': {
    pipelineId: 13964971,
    etapaAnaliseId: 108260511,
    enderecoPresencial: 'Rua Ademar Vicente Ferreira, 540, Setor Noroeste, Araguaína-TO',
    fuso: 'America/Sao_Paulo',
  },
};

/** O modelo aprovado na Meta (WABA da Magalhães). O texto é cópia: `conferirModeloNaMeta` recusa o envio se a Meta tem outro. */
export const MODELO = {
  template: 'confirmacao_analise_agendada',
  idioma: 'pt_BR',
  textoModelo: [
    'Parabéns pelo primeiro passo. 👏',
    'Sua consulta com a Magalhães Advocacia foi confirmada com sucesso.',
    '',
    'Muitas pessoas passam anos sofrendo com problemas de saúde ou dificuldades com o INSS sem saber que podem ter direitos.',
    'Hoje você já deu um passo importante para entender a sua situação.',
    '',
    '📅 Data: {{1}}',
    '⏰ Horário: {{2}}',
    '📍 Atendimento: {{3}}',
    '',
    'Nossa equipe irá analisar seu caso com atenção para verificar quais caminhos podem ser seguidos.',
    '',
    'Para garantir seu horário na agenda, responda aqui:',
    '',
    '✅ CONFIRMADO',
    '',
    'Estamos à disposição para qualquer dúvida.',
  ].join('\n'),
} as const;

export const TEXTO_ONLINE = 'Online — a equipe envia o link por aqui';

// ── a atividade do Tramitação ────────────────────────────────────────────────────────────────────────────────────────

/** O que a API devolve em `/v1/atividades` (só o que esta automação lê). */
export interface AtividadeBruta {
  id: number;
  title?: string | null;
  description?: string | null;
  type?: string | null;
  completed?: boolean;
  archived_at?: string | null;
  all_day?: boolean;
  start?: string | null;
  created_at?: string | null;
  updated_at?: string | null;
}

export type Modalidade = 'presencial' | 'online';

export type MotivoDeRecusa =
  | 'sem-telefone'
  | 'telefone-invalido'
  | 'telefones-diferentes'
  | 'telefone-de-outra-pessoa'
  | 'sem-modalidade'
  | 'modalidade-incerta'
  | 'modalidade-ambigua'
  | 'cancelamento-na-descricao';

/** O que a equipe lê: curto, sem jargão. Usado no grupo e na nota do cartão. */
export const TEXTO_DO_MOTIVO: Readonly<Record<MotivoDeRecusa | 'nome-duvidoso' | 'nome-nao-bate' | 'cartao-adiante' | 'cartao-adiante-outro-nome' | 'conflito-tramitacao' | 'nao-contatar' | 'modelo' | 'meta-recusou' | 'incerto', string>> = {
  'sem-telefone': 'sem telefone',
  'telefone-invalido': 'telefone inválido (não é celular com DDD)',
  'telefones-diferentes': 'mais de um telefone na descrição',
  'telefone-de-outra-pessoa': 'telefone de outra pessoa (esposa, filho, recado…)',
  'sem-modalidade': 'sem modalidade (remoto ou presencial)',
  'modalidade-incerta': 'modalidade não clara',
  'modalidade-ambigua': 'remoto e presencial ao mesmo tempo',
  'nome-duvidoso': 'sem cartão aberto no Kommo e o nome do título não está claro',
  'nome-nao-bate': 'nome do Tramitação não bate com o do cartão',
  'conflito-tramitacao': 'duas análises para o mesmo cliente no Tramitação: confira',
  'cancelamento-na-descricao': 'a descrição fala em cancelamento/falta — confira',
  'cartao-adiante': 'o cliente já tem cartão adiante da análise (Compareceu, Contrato, ganho ou em outro funil)',
  'cartao-adiante-outro-nome': 'o telefone tem cartão ganho ou de outro funil com outro nome: confira',
  'nao-contatar': 'o cliente pediu para não receber mensagens (etiqueta ou opt-out no cartão)',
  modelo: 'modelo não aprovado',
  'meta-recusou': 'a Meta recusou o envio',
  incerto: 'não sei se saiu (a Meta não respondeu)',
};

/** Um motivo de não envio: o `codigo` identifica (marca, dedupe); o `texto` é o que a equipe lê. */
export interface Motivo {
  codigo: keyof typeof TEXTO_DO_MOTIVO;
  texto: string;
}
export const motivo = (codigo: Motivo['codigo']): Motivo => ({ codigo, texto: TEXTO_DO_MOTIVO[codigo] });

export interface AnaliseLida {
  id: number;
  inicio: Date;
  /** segundos desde 1970: identifica a marcação (remarcar muda) */
  epoch: number;
  nome: string;
  doutor: string | null;
  /** celular de 13 dígitos (55 + DDD + 9 + 8) */
  telefone: string | null;
  /** DDD + 8 últimos dígitos */
  chave: string | null;
  modalidade: Modalidade | null;
  /** o que falta para poder enviar; vazio = pode */
  recusas: MotivoDeRecusa[];
  /** quando a atividade foi criada/alterada pela última vez (ms): decide quem vale quando duas atividades são do mesmo telefone */
  atualizadaEm: number;
}

export type Leitura = { tipo: 'ignorar'; porque: string; /** vale um registro no log (cancelada/desmarcada) */ registrar?: boolean } | { tipo: 'analise'; analise: AnaliseLida };

const SEM_ACENTO = (s: string): string => s.normalize('NFD').replace(/[̀-ͯ]/g, '');

export interface TituloLido {
  nome: string;
  doutor: string | null;
  /** quando o título já diz, e SÓ no fim, sem dúvida: "Atendimento Marcelo - remoto (Dr Victor)" */
  modalidade: Modalidade | null;
  /** o título fala de modalidade mas sem decidir ("- presencial ou remoto", "- remoto?", "remoto - confirmar"): não vale */
  modalidadeIncerta: boolean;
}

const PALAVRA_NO_TITULO = /\b(presencial|remot[oa]|on-?line|virtual)\b/i;

/**
 * `Atendimento - Nome (Dra Amanda)`, `Atendimento Nome - remoto (Dr Victor)` e variações → nome, doutor e (se o título disser) modalidade.
 * Aceita com ou sem hífen depois de "Atendimento", espaços sobrando e "Dr." com ponto. A equipe mudou o jeito de escrever o título
 * no meio de novembro; os dois formatos existem na agenda. A modalidade do título só vale como "- remoto" / "- presencial" no FIM
 * (depois de tirar o médico); qualquer outra menção a modalidade no título é dúvida e recusa.
 */
export function lerTitulo(titulo: string | null | undefined): TituloLido | null {
  const m = /^\s*atendimento\b\s*[-–—:]?\s*(.*)$/i.exec(limparTextoColado(titulo ?? ''));
  if (!m) return null;
  let resto = m[1] ?? '';
  let doutor: string | null = null;
  const p = /\(\s*(dra?\b\.?\s*[^()]*?)\s*\)/i.exec(resto);
  if (p) {
    const d = /^(dra?)\b\.?\s*(\S.*)?$/i.exec(p[1]!.replace(/\s+/g, ' ').trim());
    if (d) {
      doutor = `${d[1]![0]!.toUpperCase()}${d[1]!.slice(1).toLowerCase()}${d[2] ? ` ${d[2]}` : ''}`; // "Dr. Victor" → "Dr Victor"
      resto = `${resto.slice(0, p.index)} ${resto.slice(p.index + p[0].length)}`;
    }
  }
  let modalidade: Modalidade | null = null;
  let modalidadeIncerta = false;
  const fim = /\s*[-–—]\s*(presencial|remot[oa]|on-?line|virtual)\s*$/i.exec(resto);
  if (fim) {
    modalidade = /presencial/i.test(fim[1]!) ? 'presencial' : 'online';
    resto = resto.slice(0, fim.index);
  }
  if (PALAVRA_NO_TITULO.test(resto)) {
    // sobrou menção a modalidade fora do formato limpo (ou duas): dúvida
    modalidade = null;
    modalidadeIncerta = true;
  }
  return { nome: resto.replace(/\s+/g, ' ').replace(/^[\s\-–—:]+|[\s\-–—:]+$/g, ''), doutor, modalidade, modalidadeIncerta };
}

const ROTULO_DE_TELEFONE = /^\s*(?:conta?to|conato|telefone|tel|cel|celular|whats(?:app)?|zap)\b(.*)$/i;
const SO_TELEFONE = /^\s*(\+?\(?\d[\d\s().\-]{6,}\d)\s*$/;
/** Um número de telefone dentro de um texto: dígitos com espaço, parêntese, ponto ou hífen. "/", ";", "," e letras separam. */
const NUMERO = /\+?\(?\d[\d\s().\-]{6,}\d/g;
/** Palavra que diz que o número é de OUTRA pessoa ("63 99274-2179 esposa", "contato do filho", "recado"). */
const DE_TERCEIRO = /\b(esposa|marido|filh[oa]s?|mae|pai|irma[o]?|sobrinh[oa]|vizinh[oa]|recado|sogr[oa]|neto|neta|tio|tia|cunhad[oa]|namorad[oa]|conjuge|companheir[oa]|empresa|advogad[oa]|patrao|patroa|chefe|trabalho|clinica|escritorio|hospital|inss|posto)\b/;
/** Palavras antes de "Filho"/"Neto"… que mostram parentesco e não nome próprio ("contato Filho", "do Filho", "recado Neto"). */
const NAO_E_NOME = new Set(['contato', 'telefone', 'tel', 'cel', 'celular', 'whatsapp', 'zap', 'recado', 'fone', 'ligar', 'ligacao', 'numero', 'obs', 'observacao', 'outro', 'outra', 'falar', 'chamar', 'ver', 'do', 'da', 'de', 'dos', 'das', 'o', 'a', 'e', 'com', 'pelo', 'pela', 'meu', 'minha', 'seu', 'sua', 'para', 'pra', 'nosso', 'nossa', 'pro', 'ao', 'no', 'na', 'teu', 'tua', 'dele', 'dela']);
/** "João Pereira Filho", "Carlos Neto", "Pedro Sobrinho", "José Júnior": depois de um nome próprio (maiúscula) é SOBRENOME, não parente. */
function semSobrenomeDeParentesco(linha: string): string {
  return linha.replace(/(\p{Lu}[\p{L}'-]+)(\s+)(Filho|Neto|Sobrinho|Júnior|Junior)\b/gu, (inteiro, antes: string) => (NAO_E_NOME.has(SEM_ACENTO(antes).toLowerCase()) ? inteiro : antes));
}
const FORMATO_DE_CPF = /\d{3}\.\d{3}\.\d{3}-\d{2}/;

/**
 * Celular brasileiro de um texto qualquer → 13 dígitos, ou null. Aceita DDD + 9 + 8 (11), DDD + 8 sem o nono dígito (10: o
 * jeito que a equipe digita, `63 9274-2179`) e com 55 na frente. Fixo (o 1º dígito depois do DDD é 2 a 5) continua recusado.
 */
export function celularDe(texto: string): string | null {
  const d = texto.replace(/\D/g, '');
  if (d.length === 10) return telefoneWhatsapp(`55${d}`); // DDD + 8: o nono dígito entra só se a faixa era de celular
  return telefoneWhatsapp(d);
}

/**
 * Texto colado do WhatsApp/celular traz marcas invisíveis de direção (U+202A…U+202E, U+2066…U+2069, U+200E/U+200F), espaço
 * sem quebra e hífen "não separável" (U+2011) — "‪+55 63 99118‑0930‬" (Tramitação 1667, 01/12). Vira texto comum antes de ler.
 */
export function limparTextoColado(s: string): string {
  return s
    .replace(/[​-‏‪-‮⁠-⁩﻿]/g, '')
    .replace(/[‐-―−﹘﹣－]/g, '-')
    .replace(/[  -   　]/g, ' ');
}

export function lerTelefone(descricao: string | null | undefined): { telefone: string | null; recusa: MotivoDeRecusa | null } {
  const validos = new Set<string>();
  let invalidos = 0;
  let deTerceiro = 0;
  for (const linha of limparTextoColado(descricao ?? '').split(/\r?\n/)) {
    if (FORMATO_DE_CPF.test(linha)) continue; // CPF solto numa linha não é telefone
    // número de celular na mesma linha de "esposa", "filho", "recado"…: é de outra pessoa, nunca do cliente
    if (DE_TERCEIRO.test(SEM_ACENTO(semSobrenomeDeParentesco(linha)).toLowerCase()) && (linha.match(NUMERO) ?? []).some((n) => celularDe(n))) {
      deTerceiro++;
      continue;
    }
    const rotulada = ROTULO_DE_TELEFONE.exec(linha);
    // o rótulo vale só se o número vem logo depois dele ("contato 63 9274-2179", "contato: (63) 9…"), não no fim de uma frase
    // entre o rótulo e o número cabem até 4 palavras / 40 letras ("contato João Pereira Filho 63…"); uma frase inteira não é rótulo de telefone
    const entre = rotulada ? /^([^\d\n]*?)(?=\+?\(?\d)/.exec(rotulada[1] ?? '')?.[1] : undefined;
    const resto = rotulada && entre !== undefined && entre.length <= 40 && entre.split(/\s+/).filter((w) => /[\p{L}]/u.test(w)).length <= 4 ? (rotulada[1] ?? '') : null;
    const so = resto === null ? SO_TELEFONE.exec(linha) : null;
    const numeros = resto !== null ? (resto.match(NUMERO) ?? []) : so ? [so[1]!] : [];
    for (const n of numeros) {
      const t = celularDe(n);
      if (t) validos.add(t);
      else invalidos++;
    }
  }
  if (validos.size > 1 && new Set([...validos].map(chaveDaPessoa)).size > 1) return { telefone: null, recusa: 'telefones-diferentes' };
  const unico = [...validos][0];
  if (unico) return { telefone: unico, recusa: null };
  if (deTerceiro > 0) return { telefone: null, recusa: 'telefone-de-outra-pessoa' };
  return { telefone: null, recusa: invalidos > 0 ? 'telefone-invalido' : 'sem-telefone' };
}

const PALAVRA_DE_MODALIDADE = /\b(presencial|remot[oa]|on-?line|virtual)\b/;
/** A linha É a modalidade: começa por ela (ou por "modalidade:", "atendimento"…), sem pergunta, dúvida ou alternativa depois. */
const LINHA_DE_MODALIDADE = /^(?:(?:modalidade|tipo|atendimento|consulta|analise)\s*[:\-–]?\s*)?(presencial|remot[oa]|on-?line|virtual)\b(.*)$/;
const DUVIDA = /\?|\b(confirmar|verificar|ver se|talvez|ou|se|caso|ainda|nao sei|a definir|sera|mas|pode ser|podera|prefere|preferiu|pediu|quer|avisou|trocou|mudou|remarc\w*)\b|\b(presencial|remot[oa]|on-?line|virtual)\b/;

export function lerModalidade(descricao: string | null | undefined): { modalidade: Modalidade | null; recusa: MotivoDeRecusa | null } {
  const achadas = new Set<Modalidade>();
  let mencionou = false;
  for (const bruta of limparTextoColado(descricao ?? '').split(/\r?\n/)) {
    const linha = SEM_ACENTO(bruta).toLowerCase().trim();
    if (!linha) continue;
    if (PALAVRA_DE_MODALIDADE.test(linha)) mencionou = true;
    const m = LINHA_DE_MODALIDADE.exec(linha);
    if (!m || DUVIDA.test(m[2] ?? '')) continue;
    achadas.add(m[1] === 'presencial' ? 'presencial' : 'online');
  }
  if (achadas.size > 1) return { modalidade: null, recusa: 'modalidade-ambigua' };
  const unica = [...achadas][0];
  if (unica) return { modalidade: unica, recusa: null };
  return { modalidade: null, recusa: mencionou ? 'modalidade-incerta' : 'sem-modalidade' };
}

/**
 * Os tipos de atividade que valem. A equipe marcava como Event (6 a 18/11) e depois passou a marcar como Task (de 18/11 em diante: 29 das 36
 * atividades «Atendimento» de outubro e novembro são Task). Só o título começando com "Atendimento" decide se é análise.
 */
export const TIPOS_DA_AGENDA: readonly string[] = ['Event', 'Task'];

const CANCELADA_NO_TITULO = /cancel/;
const CANCELADA_NA_DESCRICAO = /nao compareceu|(?<!nao )(?<!nunca )(?:cancelou|desmarcou|desistiu)|(?<!nao )cancelad[oa]|(?<!nao )desmarcad[oa]/;

export interface OpcoesDaLeitura {
  /** só olha atividade criada ou alterada nas últimas N horas (padrão 72) */
  janelaHoras?: number;
  tipos?: readonly string[];
}

/** A atividade é uma análise a confirmar? `ignorar` = não é da automação (silencioso); `analise` = é, com o que falta (se faltar). */
export function lerAtividade(a: AtividadeBruta, agora: Date, opc: OpcoesDaLeitura = {}): Leitura {
  if (!(opc.tipos ?? TIPOS_DA_AGENDA).includes(a.type ?? '')) return { tipo: 'ignorar', porque: `tipo ${a.type ?? '?'} não é da agenda de análises` };
  const titulo = lerTitulo(a.title);
  // "CANCELADO - Atendimento - Maria": a palavra vem antes de "Atendimento" e o título não começa por ele; é análise cancelada, não "outra coisa"
  if (!titulo && /atendimento/i.test(a.title ?? '') && CANCELADA_NO_TITULO.test(SEM_ACENTO(a.title ?? '').toLowerCase())) return { tipo: 'ignorar', porque: 'cancelada, desmarcada ou falta', registrar: true };
  if (!titulo) return { tipo: 'ignorar', porque: 'título não começa com "Atendimento"' };
  if (a.completed) return { tipo: 'ignorar', porque: 'já concluída' };
  if (a.archived_at) return { tipo: 'ignorar', porque: 'arquivada' };
  if (a.all_day) return { tipo: 'ignorar', porque: 'dia inteiro' };
  const inicio = a.start ? new Date(a.start) : null;
  if (!inicio || Number.isNaN(inicio.getTime())) return { tipo: 'ignorar', porque: 'sem data de início' };
  if (inicio.getTime() <= agora.getTime()) return { tipo: 'ignorar', porque: 'já passou' };
  const mexida = Math.max(Date.parse(a.updated_at ?? '') || 0, Date.parse(a.created_at ?? '') || 0);
  const corte = agora.getTime() - (opc.janelaHoras ?? 72) * 3600_000;
  if (mexida < corte) return { tipo: 'ignorar', porque: 'criada e alterada antes da janela' };

  // título cancelado: não há o que confirmar, só registra (o grupo não precisa de aviso)
  if (CANCELADA_NO_TITULO.test(SEM_ACENTO(a.title ?? '').toLowerCase())) return { tipo: 'ignorar', porque: 'cancelada, desmarcada ou falta', registrar: true };
  // a DESCRIÇÃO fala em cancelamento/falta: pode ser a análise ("cliente cancelou") ou outro assunto ("teve o BPC cancelado pelo INSS"). Em silêncio
  // ninguém descobre o engano, então não envia e a equipe é avisada no grupo para conferir.
  if (CANCELADA_NA_DESCRICAO.test(SEM_ACENTO(a.description ?? '').toLowerCase())) {
    return {
      tipo: 'analise',
      analise: { id: a.id, inicio, epoch: Math.floor(inicio.getTime() / 1000), nome: titulo.nome, doutor: titulo.doutor, telefone: null, chave: null, modalidade: null, recusas: ['cancelamento-na-descricao'], atualizadaEm: mexida },
    };
  }

  const tel = lerTelefone(a.description);
  const mod = lerModalidade(a.description);
  // Modalidade: o título só vale quando a descrição não diz nenhuma; dúvida em qualquer dos dois, ou os dois discordando, recusa.
  let modalidade: Modalidade | null = null;
  let recusaDeModalidade: MotivoDeRecusa | null = null;
  if (titulo.modalidadeIncerta) recusaDeModalidade = 'modalidade-incerta';
  else if (mod.modalidade) {
    if (titulo.modalidade && titulo.modalidade !== mod.modalidade) recusaDeModalidade = 'modalidade-ambigua';
    else modalidade = mod.modalidade;
  } else if (mod.recusa === 'modalidade-incerta' || mod.recusa === 'modalidade-ambigua') recusaDeModalidade = mod.recusa; // a descrição fala e não decide: o título não resolve
  else if (titulo.modalidade) modalidade = titulo.modalidade;
  else recusaDeModalidade = 'sem-modalidade';
  const recusas = [tel.recusa, recusaDeModalidade].filter((r): r is MotivoDeRecusa => r !== null);
  return {
    tipo: 'analise',
    analise: {
      id: a.id,
      inicio,
      epoch: Math.floor(inicio.getTime() / 1000),
      nome: titulo.nome,
      doutor: titulo.doutor,
      telefone: tel.telefone,
      chave: tel.telefone ? chaveDaPessoa(tel.telefone) : null,
      modalidade,
      recusas,
      atualizadaEm: mexida,
    },
  };
}

// ── data, hora e janela ──────────────────────────────────────────────────────────────────────────────────────────────

function partes(d: Date, fuso: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const p of new Intl.DateTimeFormat('pt-BR', { timeZone: fuso, day: '2-digit', month: '2-digit', weekday: 'long', hour: 'numeric', minute: '2-digit', hourCycle: 'h23' }).formatToParts(d)) {
    if (p.type !== 'literal') out[p.type] = p.value;
  }
  return out;
}

/** `{{1}}` "05/12 (sexta-feira)" e `{{2}}` "10h00", no fuso da unidade. */
export function dataEHora(d: Date, fuso: string): { data: string; hora: string } {
  const p = partes(d, fuso);
  return { data: `${p.day}/${p.month} (${p.weekday})`, hora: `${Number(p.hour)}h${p.minute}` };
}

/** Só 8h às 20h (exclusive) no fuso da unidade: fora disso espera a próxima rodada. */
export function dentroDaJanelaDeEnvio(agora: Date, fuso: string, de = 8, ate = 20): boolean {
  const h = Number(partes(agora, fuso).hour);
  return h >= de && h < ate;
}

/** `{{3}}` */
export function textoDoAtendimento(m: Modalidade, cfg: Pick<ConfigDaUnidade, 'enderecoPresencial'>): string {
  return m === 'presencial' ? `Presencial — ${cfg.enderecoPresencial}` : TEXTO_ONLINE;
}

/** As 3 variáveis do modelo, na ordem. */
export function variaveisDoModelo(a: Pick<AnaliseLida, 'inicio' | 'modalidade'>, cfg: ConfigDaUnidade): string[] {
  if (!a.modalidade) throw new Error('variaveisDoModelo: sem modalidade');
  const { data, hora } = dataEHora(a.inicio, cfg.fuso);
  return [data, hora, textoDoAtendimento(a.modalidade, cfg)];
}

// ── etapa do cartão ──────────────────────────────────────────────────────────────────────────────────────────────────

const GANHO = 142;
const PERDIDO = 143;

/**
 * O cartão está ANTES da etapa de análise agendada? Só então move. Nunca volta quem já está na etapa ou depois dela
 * (Compareceu, Contrato assinado), nem quem está em ganho/perdido. Etapa que não consta no funil = não move.
 */
export function etapaPodeAvancar(statusDoCartao: number, statuses: ReadonlyArray<{ id: number; sort?: number }>, alvo: number): boolean {
  if (statusDoCartao === GANHO || statusDoCartao === PERDIDO || statusDoCartao === alvo) return false;
  const ordem = statuses.filter((s) => s.id !== GANHO && s.id !== PERDIDO).sort((a, b) => (a.sort ?? 0) - (b.sort ?? 0));
  const i = ordem.findIndex((s) => s.id === statusDoCartao);
  const j = ordem.findIndex((s) => s.id === alvo);
  return i >= 0 && j >= 0 && i < j;
}

/** O cartão já está DEPOIS da etapa de análise (Compareceu, Contrato assinado…)? Quem já foi atendido não recebe «parabéns pelo primeiro passo». */
export function etapaJaPassou(statusDoCartao: number, statuses: ReadonlyArray<{ id: number; sort?: number }>, alvo: number): boolean {
  const ordem = statuses.filter((s) => s.id !== GANHO && s.id !== PERDIDO).sort((a, b) => (a.sort ?? 0) - (b.sort ?? 0));
  const i = ordem.findIndex((s) => s.id === statusDoCartao);
  const j = ordem.findIndex((s) => s.id === alvo);
  return i >= 0 && j >= 0 && i > j;
}

// ── textos ───────────────────────────────────────────────────────────────────────────────────────────────────────────

const rotuloModalidade = (m: Modalidade | null): string => (m === 'presencial' ? 'presencial' : m === 'online' ? 'remoto' : 'modalidade não informada');

/** "24/11 (terça-feira) 14h00" */
export const quando = (a: Pick<AnaliseLida, 'inicio'>, cfg: Pick<ConfigDaUnidade, 'fuso'>): string => {
  const { data, hora } = dataEHora(a.inicio, cfg.fuso);
  return `${data} ${hora}`;
};

/** A nota do cartão quando a confirmação saiu. É o "sinalizar": o que sai pela API não aparece no chat do Kommo. */
export function notaEnviada(a: AnaliseLida, cfg: ConfigDaUnidade, extra: { remarcada?: boolean; movido?: boolean; cartoes?: number } = {}): string {
  const base = `${extra.remarcada ? '🔁 Análise REMARCADA' : '📅 Análise agendada'} (Tramitação #${a.id}): ${quando(a, cfg)}, ${rotuloModalidade(a.modalidade)}, ${a.doutor ?? 'sem Dr/Dra no título'}. Confirmação enviada pelo WhatsApp.`;
  const partes = [base];
  if (extra.movido) partes.push('Cartão movido para «4 - Análise agendada».');
  if (extra.cartoes && extra.cartoes > 1) partes.push(`Atenção: este telefone tem ${extra.cartoes} cartões abertos no Comercial; usei o mais recente com o mesmo nome.`);
  return partes.join(' ');
}

/** Por que a nota "não enviei" existe: o que a equipe deve fazer muda (completar a descrição, conferir com o cliente, avisar à mão). */
export type TipoDeNotaNaoEnviada = 'completar' | 'incerto' | 'recusada';

/** A nota do cartão quando a confirmação NÃO saiu e a equipe precisa agir. */
export function notaNaoEnviada(a: AnaliseLida, cfg: ConfigDaUnidade, motivos: string[], tipo: TipoDeNotaNaoEnviada = 'completar'): string {
  const abre = `⚠️ Análise marcada na agenda (Tramitação #${a.id}): ${quando(a, cfg)}.`;
  if (tipo === 'incerto') return `${abre} Não sei se a confirmação saiu (a Meta não respondeu). NÃO reenviei, para não mandar em dobro: confira com o cliente.`;
  if (tipo === 'recusada') return `${abre} A Meta recusou o envio da confirmação. Avise o cliente à mão.`;
  return `${abre} NÃO enviei a confirmação ao cliente: ${motivos.join('; ')}. Se faltar dado, complete a descrição da atividade no Tramitação (uma linha "remoto" ou "presencial" e uma linha "contato (DDD) número") que eu tento de novo; senão, avise o cliente à mão.`;
}

// ── nome: o primeiro nome do título tem de bater com o cartão ───────────────────────────────────────────────────────

/** Palavras do nome, sem acento e em minúsculo ("Maria de Jesus" → maria, de, jesus). */
const palavrasDoNome = (n: string): string[] => SEM_ACENTO(n).toLowerCase().split(/[^a-z]+/).filter((t) => t.length >= 2);

const TITULOS = ['dr', 'dra', 'doutor', 'doutora', 'sr', 'sra', 'srta', 'senhor', 'senhora', 'seu', 'dona'];
const primeiroNome = (n: string | null | undefined): string | null => palavrasDoNome(n ?? '').find((t) => !TITULOS.includes(t)) ?? null;

/**
 * Títulos genéricos que a equipe digita no lugar do nome ("Paciente nova", "Retorno", "Cliente"): não são nome de ninguém. Comparados com o
 * PRIMEIRO nome do título (sem acento, minúsculo). Um cartão chamado "Paciente nova" não pode "bater" com um título "Paciente nova": seriam duas
 * pessoas diferentes.
 */
export const NOMES_GENERICOS: ReadonlySet<string> = new Set([
  'paciente', 'pacientes', 'cliente', 'clientes', 'lead', 'leads', 'contato', 'pessoa', 'nova', 'novo', 'novas', 'novos', 'retorno', 'retornos',
  'reuniao', 'consulta', 'analise', 'atendimento', 'avaliacao', 'agendamento', 'remarcacao', 'remarcada', 'remarcado', 'cancelada', 'cancelado',
  'teste', 'sem', 'nome', 'definir', 'desconhecido', 'desconhecida', 'whatsapp', 'zap', 'ligacao', 'viabilidade', 'duvida', 'outro', 'outra',
  // papéis e parentescos no lugar do nome ("Esposa do Carlos", "Filho", "Particular"): a pessoa do título não é quem recebe a mensagem
  'esposa', 'esposo', 'marido', 'mulher', 'mae', 'pai', 'filho', 'filha', 'irmao', 'sogra', 'sogro', 'genro', 'cunhado', 'cunhada', 'tio', 'tia', 'avo',
  'neto', 'neta', 'parente', 'familiar', 'amigo', 'amiga', 'responsavel', 'particular', 'convenio', 'orcamento', 'contrato', 'processo',
]);

/** O primeiro nome do título é uma pessoa de verdade (não um título genérico como "Paciente nova")? */
const primeiroNomeDePessoa = (n: string | null | undefined): string | null => {
  const p = primeiroNome(n);
  return p !== null && !NOMES_GENERICOS.has(p) ? p : null;
};

/**
 * O nome do título (`Maria Silva`) bate com o do cartão ou o do contato? O PRIMEIRO nome do título tem de ser IGUAL ao PRIMEIRO nome de algum deles
 * (sem acento, sem diferença de maiúscula; nome do meio não conta). Prefixo NÃO vale: "Maria" não bate com "Mariana" (a filha no telefone da mãe é
 * exatamente o caso que esta conferência existe para barrar); apelido ("Dani") não bate com "Daniela" e cai no aviso do grupo, onde a equipe resolve.
 * Sem nome no título, com título genérico ("Paciente nova") ou sem nada para comparar = não bate: na dúvida, não envia.
 */
export function nomeBate(nomeDoTitulo: string, nomes: ReadonlyArray<string | null | undefined>): boolean {
  const primeiro = primeiroNomeDePessoa(nomeDoTitulo);
  return primeiro !== null && nomes.some((n) => primeiroNome(n) === primeiro);
}

/**
 * O nome do título é claro o bastante para confirmar SEM cartão aberto? Sem cartão aberto não há contra o que conferir o nome (o filtro mãe/filha do
 * telefone de família), então o título tem de trazer um primeiro nome legível (letras, sem número nem "?" no meio) e que não seja um título genérico
 * ("Paciente nova", "Retorno") — na dúvida, não envia.
 */
export function nomeClaro(nomeDoTitulo: string | null | undefined): boolean {
  return primeiroNomeDePessoa(nomeDoTitulo) !== null && !/[\d?]/.test(nomeDoTitulo ?? '');
}

/** WhatsApp quebra com *, _ e ~ no meio do nome. */
const limpoParaZap = (s: string): string => s.replace(/[*_~`]/g, '').replace(/\s+/g, ' ').trim();

/** `semCartao`: o cliente não tem cartão ABERTO no funil. 'nenhum' = nem cartão fechado; 'so-perdido' = só tem cartão perdido (cliente antigo que voltou). */
export type DesfechoDoAviso = { enviada: true; semCartao?: 'nenhum' | 'so-perdido' } | { enviada: false; motivos: string[] };

/**
 * O aviso do GRUPO da equipe, uma mensagem por análise. Sai também quando a confirmação NÃO saiu: é aí que a equipe precisa agir.
 * Sem telefone do cliente, sem CPF, sem nada clínico: só o que a agenda já mostra.
 */
export function avisoDoGrupo(a: AnaliseLida, cfg: Pick<ConfigDaUnidade, 'fuso'>, d: DesfechoDoAviso, remarcada = false): string {
  const { data, hora } = dataEHora(a.inicio, cfg.fuso);
  const modo = a.modalidade === 'presencial' ? 'Presencial' : a.modalidade === 'online' ? 'Online' : 'Modalidade não informada';
  const linha1 = [`📅 *${remarcada ? 'Análise remarcada' : 'Análise agendada'}* — ${limpoParaZap(a.nome) || 'sem nome'}`, `${data} às ${hora}`, modo, ...(a.doutor ? [a.doutor] : [])].join(' · ');
  const linha2 = d.enviada ? `✅ Confirmação enviada ao cliente pelo WhatsApp${d.semCartao === 'so-perdido' ? ' (cliente sem cartão aberto: só tem cartão perdido no Kommo)' : d.semCartao ? ' (cliente sem cartão no Kommo)' : ''}` : `⚠️ Confirmação NÃO enviada: ${d.motivos.join('; ')}`;
  return `${linha1}\n${linha2}`;
}
