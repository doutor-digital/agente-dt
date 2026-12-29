/**
 * Organização do cartão pela IA (Salto e Tatuí, 22/12/2026, Dra. Luana: «leads ruins», cartão desorganizado, robô insistente).
 *
 * ESTE ARQUIVO É A DECISÃO, PURA (sem rede, sem banco, sem relógio). Quem lê a conversa e quem escreve no Kommo está em
 * `organizacao-ia-worker.ts`; o pedido à IA e a leitura da resposta, em `organizacao-ia-leitura.ts`; os parâmetros que a Dra. Luana
 * pode mudar (cidades, dores extras, prazos, hora da varredura), em `organizacao-ia-config.ts`.
 *
 * A DIVISÃO QUE IMPORTA: a IA só EXTRAI FATOS da conversa (onde mora, onde dói, se quer marcar, se disse «vou pensar»…), cada um com
 * a frase que o prova. QUEM DECIDE é este arquivo, com regra escrita e testável. «Quente» não é humor do modelo: é a conta abaixo.
 *
 * QUENTE (decisão do João, 22/12) — os TRÊS juntos:
 *   1. mora numa cidade da lista da unidade (`config.cidades`); cidade não dita = Morno até aparecer;
 *   2. tem a dor que a clínica trata: coluna (cervical, torácica, lombar), hérnia de disco, ciático (+ lista extra opcional);
 *   3. mostrou intenção de marcar a AVALIAÇÃO: perguntou dia ou horário, aceitou horário, pediu endereço, mandou dados para o
 *      cadastro ou disse que quer marcar. Só perguntar o preço NÃO conta.
 *   Conversa por parente (filho, mãe): vale a mesma regra, olhando o paciente. Só o Quente deve virar aviso de lead quente à Meta.
 *
 * ETAPA (no máximo UMA mudança por leitura; só antes do agendamento, mais «avaliou e não fechou»):
 *   - diz que marcou e a franquia não tem a consulta → CONFERIR NA FRANQUIA;
 *   - vai pensar / se organizar / ver com a família, ou deu data → EM ESPERA + «Retomar em» (a data dita; senão +N dias);
 *   - sem dinheiro: «vou me organizar» → EM ESPERA «Financeiro agora não»; encerrou → PERDIDO «Sem condições financeira»;
 *   - só aceita plano de saúde → Frio + PERDIDO «Plano de Saúde»;
 *   - nunca disse nada além do anúncio, 24 h depois da última fala dele → PERDIDO «Não interagiu» (quem nunca escreveu não é tocado);
 *   - conversou e parou há N dias → PERDIDO «Não deu continuidade ao atendimento» (esfria para Frio junto);
 *   - avaliou e não fechou: «decidindo agora» → EM NEGOCIAÇÃO; deu data → EM ESPERA + «Retomar em».
 *   AGENDADO, NÃO COMPARECEU, GANHO e TRATAMENTO são do CRM/franquia: nunca são tocados. Todo PERDIDO leva NO_FOLLOW_UP (régua de
 *   PERDIDO calada) e passa pela trava da perda automática do `parados` (Quente nunca é perdido por robô).
 *
 * NUNCA (decisão 2): apagar cartão, mandar mensagem, religar robô.
 */
import { ehRespostaDeCortesia } from './cortesia.js';
import { palavrasForaDaFala, aparecePorInteiro } from './captura-silenciosa.js';
import type { FalaDaConversa } from './sugestao-motivo.js';
import { normalizarTexto, type ConfigDaUnidade } from './organizacao-ia-config.js';

// ─── a região ────────────────────────────────────────────────────────────────────────────────────────────────

/**
 * A cidade (como o paciente ou o cartão a escreveu) é UMA das da lista? Compara a cidade INTEIRA, sem acento e caixa, tirando só o
 * «SP» do fim e o «moro em» do começo: «Salto/SP», «Itu - SP» e «moro em Indaiatuba» casam; «Salto de Pirapora» e «Salto Grande» NÃO
 * (são outras cidades, a ~90 km — Quente falso vai direto à Meta). Devolve a cidade da lista ou null.
 */
export function cidadeDaRegiao(cidades: readonly string[], cidade: string | null | undefined): string | null {
  const c = normalizarTexto(cidade)
    .replace(/^(eu )?(moro|mora|morando|resido|sou) (na |no |em |de )?/, '')
    .replace(/^(cidade|municipio) (de |do |da )?/, '')
    .replace(/ (sp|sao paulo)$/, '')
    .trim();
  if (!c) return null;
  return cidades.map((x) => normalizarTexto(x)).filter(Boolean).find((x) => x === c) ?? null;
}

// ─── os fatos que a IA extrai ────────────────────────────────────────────────────────────────────────────────

export const SITUACOES = [
  'nenhuma',
  'vai_pensar',
  'decidindo_agora',
  'volta_com_data',
  'sem_dinheiro_volta',
  'sem_dinheiro',
  'plano_de_saude',
  'viajando',
  'ja_em_tratamento',
  'outra_patologia',
  'outra_cidade',
  'engano_ou_spam',
  'curriculo',
  'ja_fechou_outro',
  'sem_interesse',
] as const;
export type Situacao = (typeof SITUACOES)[number];

export type SimNaoSei = 'sim' | 'nao' | 'nao_sei';
export type RegiaoDaDor = 'Lombar' | 'Cervical' | 'Torácica' | 'Outra' | 'Não informada';

/** O que a IA entendeu da conversa, JÁ CONFERIDO contra as falas (`conferirFatos`): fato sem prova virou «não sei». */
export interface Fatos {
  cidade: string | null;
  regiaoDaDor: RegiaoDaDor;
  /** tem a dor que a clínica trata (coluna, hérnia, ciático + extras da unidade) */
  dorTratada: SimNaoSei;
  queixa: string | null;
  querAvaliar: SimNaoSei;
  /** a conversa diz que a consulta foi marcada (dia/hora combinados) */
  marcou: SimNaoSei;
  /** epoch (s) da fala que prova o «marcou»; sem hora não dá para saber se ainda vale */
  marcouEm?: number | null;
  /** epoch (s) da fala do paciente que prova a situação: é o que diz se ela é NOVA para quem já saiu de EM ESPERA */
  situacaoEm?: number | null;
  /** o paciente escreveu um nome MAIOR que a cidade que a IA devolveu («Salto de Pirapora» × «Salto»): é outra cidade */
  cidadeIncerta?: string;
  situacao: Situacao;
  /** AAAA-MM-DD que o paciente deu para voltar a falar, ou null */
  dataParaVoltar: string | null;
  /** a frase que prova cada fato (literal, já conferida) */
  trechos: { cidade?: string; dor?: string; queixa?: string; intencao?: string; marcou?: string; situacao?: string };
}

export const FATOS_VAZIOS: Fatos = {
  cidade: null,
  regiaoDaDor: 'Não informada',
  dorTratada: 'nao_sei',
  queixa: null,
  querAvaliar: 'nao_sei',
  marcou: 'nao_sei',
  situacao: 'nenhuma',
  dataParaVoltar: null,
  trechos: {},
};

// ─── a conversa em números (calculado, não opinião) ──────────────────────────────────────────────────────────

/** O texto automático do anúncio («Olá! Tenho interesse e queria mais informações…»): quem só mandou isso não disse nada sobre si. */
const TEXTO_DO_ANUNCIO = /(tenho interesse|queria (mais )?informa|gostaria de (mais )?informa|estava navegando|vim pelo)/i;
// «Itu», «sim», «valor?» são resposta: quem responde interagiu (o cumprimento sai pela cortesia)
const MIN_CHARS_SUBSTANTIVA = 2;
const SO_CUMPRIMENTO = /^((oi+e?|ola|opa|bom|boa|dia|tarde|noite|tudo|bem|ok|okay) ?)+$/;
/** a frase fixa do anúncio (já normalizada) e quanto precisa SOBRAR dela para a fala contar */
const FRASE_DO_ANUNCIO = /\b(tenho interesse|e )?(queria|gostaria de) (mais )?informacoes?|estava navegando e gostaria de mais informacoes sobre tratamento|vim pelo (anuncio|site|instagram|facebook)|tenho interesse/g;
const MIN_SOBRA_DO_ANUNCIO = 4;

export interface ResumoDaConversa {
  falasDoPaciente: number;
  /** falas do paciente que dizem algo: não é cortesia, não é o texto do anúncio, não é vazia */
  falasSubstantivas: number;
  /** a clínica (Sofia, robô ou equipe) já falou nesta conversa */
  clinicaFalou: boolean;
  /** epoch (s) da 1ª mensagem de qualquer lado, ou null */
  primeiraEm: number | null;
  /** epoch (s) da última fala de qualquer lado, ou null */
  ultimaEm: number | null;
  /** epoch (s) da última fala do paciente, ou null */
  ultimaDoPacienteEm: number | null;
  ultimaFoiDoPaciente: boolean;
}

const maisNova = (a: FalaDaConversa | null, f: FalaDaConversa) => (!a || (f.em as number) >= (a.em as number) ? f : a);

/**
 * O relógio de quem não disse nada: a fala mais recente do PACIENTE (quem acabou de escrever não «não interagiu», mesmo que a clínica
 * tenha mandado um modelo dias antes ou o anúncio seja antigo). Quem nunca escreveu não chega aqui (`montarPlano` não mexe no cartão).
 */
const inicioDoPrazo = (c: ResumoDaConversa): number | null => c.ultimaDoPacienteEm ?? c.primeiraEm;

export function resumirConversa(falas: readonly FalaDaConversa[]): ResumoDaConversa {
  const doPaciente = falas.filter((f) => f.autor === 'PACIENTE');
  const comHora = falas.filter((f) => typeof f.em === 'number');
  const ultima = comHora.reduce<FalaDaConversa | null>(maisNova, null);
  const ultimaDoPaciente = comHora.filter((f) => f.autor === 'PACIENTE').reduce<FalaDaConversa | null>(maisNova, null);
  return {
    falasDoPaciente: doPaciente.length,
    falasSubstantivas: doPaciente.filter((f) => ehSubstantiva(f.texto)).length,
    clinicaFalou: falas.some((f) => f.autor !== 'PACIENTE'),
    primeiraEm: comHora.length ? Math.min(...comHora.map((f) => f.em as number)) : null,
    ultimaEm: ultima?.em ?? null,
    ultimaDoPacienteEm: ultimaDoPaciente?.em ?? null,
    ultimaFoiDoPaciente: !!ultima && ultima.autor === 'PACIENTE',
  };
}

export function ehSubstantiva(texto: string): boolean {
  const t = (texto ?? '').trim();
  if (!t) return false;
  // áudio (com ou sem transcrição) é «alguém disse algo»
  if (/\[áudio\]/i.test(t) || /\(áudio\)/i.test(t)) return true;
  // foto de exame, ressonância, arquivo: o paciente mandou algo («[imagem]», «[arquivo]», «[<tipo>]» que `lerFalasDoCartao` põe no lugar do anexo)
  if (/\[(imagem|arquivo|[a-z_]{3,20})\]/i.test(t)) return true;
  if (normalizarTexto(t).length < MIN_CHARS_SUBSTANTIVA) return false;
  if (ehRespostaDeCortesia(t) || SO_CUMPRIMENTO.test(normalizarTexto(t))) return false;
  // o texto do anúncio só é descartado se, tirada a frase dele, não sobra nada que o paciente tenha dito («Oi, queria informações sobre dor lombar, moro em Salto» é fala)
  if (TEXTO_DO_ANUNCIO.test(t) && normalizarTexto(t).replace(FRASE_DO_ANUNCIO, ' ').replace(/\b(ola|oi|bom dia|boa tarde|boa noite|por favor|favor|obrigado|obrigada)\b/g, ' ').trim().length < MIN_SOBRA_DO_ANUNCIO) return false;
  return true;
}

// ─── o cartão como ele está agora ────────────────────────────────────────────────────────────────────────────

export type EtapaDoCartao = 'ENTRADA' | 'QUALIFICACAO' | 'ESPERA' | 'CONFERIR' | 'AGENDADO' | 'NAO_COMPARECEU' | 'COMPARECEU' | 'NEGOCIACAO' | 'OUTRA';

export type CampoOrganizado = 'qualificacao' | 'queixa' | 'regiao_dor' | 'cidade';

export interface CartaoParaOrganizar {
  slug: string;
  etapa: EtapaDoCartao;
  /** nome da etapa como o Kommo mostra (para o registro) */
  etapaNome: string;
  qualificacao: string | null;
  queixa: string | null;
  regiaoDaDor: string | null;
  cidade: string | null;
  /** o cartão tem o campo (Tatuí não tem ⌂ Cidade) */
  temCampoCidade: boolean;
  /** ◷ Retomar em já preenchido (epoch s), ou null */
  retomarEmEpoch: number | null;
  /** ⊘ Motivo da espera já preenchido, ou null/ausente */
  motivoDaEspera?: string | null;
  /** até que mensagem (epoch s) a conversa ia na última vez em que o diário viu o cartão em EM ESPERA, sem limite de idade; null/ausente = nunca viu */
  vistoNaEsperaEm?: number | null;
  /** opções do ⊘ Motivo da espera que a conta aceita ([] = a conta não tem o campo); ausente = não sei */
  opcoesDoMotivoDaEspera?: readonly string[];
  /** o que ESTA automação gravou por último em cada campo (do registro): alguém mexer depois dela = respeitar */
  ultimosMeus: Partial<Record<CampoOrganizado, string>>;
  /** há consulta de pé no cartão (data futura e situação viva) */
  temConsultaMarcada: boolean;
  /** etiqueta de «não mexer»: NO_FOLLOW_UP, currículo, cartão já tratado */
  etiquetaQueSegura: string | null;
  /** «Pausar IA» marcado: tem gente com o paciente */
  pausarIa: boolean;
  /** a conta tem a etiqueta NO_FOLLOW_UP (PERDIDO só anda com ela: sem ela a régua de PERDIDO mandaria mensagem) */
  contaTemNoFollowUp: boolean;
  /**
   * A franquia (CRM) tem consulta por vir deste paciente? `null` = não consegui conferir (franquia fora do ar, ou ainda não
   * perguntei): nada que dependa disso é decidido.
   */
  consultaNaFranquia: boolean | null;
}

export interface Calendario {
  /** hoje no fuso da clínica, AAAA-MM-DD */
  hoje: string;
  /** agora (epoch s) */
  agora: number;
  /** dias da semana em que a clínica atende (0 = domingo … 6 = sábado), de `spine_agenda_days` */
  diasDaAgenda: readonly number[];
}

// ─── Quente, Morno, Frio ─────────────────────────────────────────────────────────────────────────────────────

export type Temperatura = 'Quente' | 'Morno' | 'Frio';
export type MoraNaRegiao = 'sim' | 'fora_da_lista' | 'nao_sei';

export interface ResultadoDaTemperatura {
  temperatura: Temperatura;
  porque: string;
  /** o que ficou faltando para Quente (vazio quando é Quente ou Frio) */
  faltou: string[];
  /** Frio só porque o paciente ainda não disse nada: antes de `horasNaoInteragiu` não é gravado */
  semResposta?: true;
}

export function moraNaRegiao(cidades: readonly string[], cidadeDita: string | null, cidadeDoCartao: string | null): MoraNaRegiao {
  const cidade = cidadeDita ?? cidadeDoCartao;
  if (!cidade || !normalizarTexto(cidade)) return 'nao_sei';
  return cidadeDaRegiao(cidades, cidade) ? 'sim' : 'fora_da_lista';
}

const FRIO_POR_SITUACAO: ReadonlySet<Situacao> = new Set(['engano_ou_spam', 'curriculo', 'sem_interesse', 'outra_patologia', 'ja_fechou_outro', 'outra_cidade', 'sem_dinheiro', 'plano_de_saude']);

function rotuloDaSituacao(s: Situacao): string {
  const r: Partial<Record<Situacao, string>> = {
    engano_ou_spam: 'engano ou spam',
    curriculo: 'currículo',
    sem_interesse: 'sem interesse',
    outra_patologia: 'outra patologia',
    ja_fechou_outro: 'já fechou com outro',
    outra_cidade: 'mora em outra cidade e não vai viajar',
    sem_dinheiro: 'sem condição financeira',
    plano_de_saude: 'só aceita plano de saúde',
  };
  return r[s] ?? s;
}

/** A regra. Puro: mesmos fatos, mesma resposta. `avancou` = o cartão está em AGENDADO ou além, ou tem consulta marcada. */
export function classificarTemperatura(
  config: Pick<ConfigDaUnidade, 'cidades'>,
  f: Fatos,
  conversa: Pick<ResumoDaConversa, 'falasSubstantivas'>,
  cidadeDoCartao: string | null,
  avancou = false,
): ResultadoDaTemperatura {
  if (avancou) return { temperatura: 'Quente', porque: 'tem consulta marcada (ou já passou pela avaliação)', faltou: [] };
  if (FRIO_POR_SITUACAO.has(f.situacao)) return { temperatura: 'Frio', porque: `a conversa mostra que não é caso agora (${rotuloDaSituacao(f.situacao)})`, faltou: [] };
  if (f.querAvaliar === 'nao') return { temperatura: 'Frio', porque: 'o paciente disse que não quer marcar a avaliação', faltou: [] };
  if (f.dorTratada === 'nao') return { temperatura: 'Frio', porque: 'a dor que ele descreve não é a que a clínica trata', faltou: [] };
  if (conversa.falasSubstantivas === 0) return { temperatura: 'Frio', porque: 'não disse nada além do texto do anúncio ou de um cumprimento', faltou: [], semResposta: true };

  // a cidade escrita por inteiro vale mais que o cartão (que pode ter saído da mesma frase, cortada)
  const mora = config.cidades.length === 0 ? 'nao_sei' : moraNaRegiao(config.cidades, f.cidadeIncerta ?? f.cidade, cidadeDoCartao);
  const faltou: string[] = [];
  if (config.cidades.length === 0) faltou.push('cidade (a clínica ainda não definiu a região)');
  else if (mora === 'nao_sei') faltou.push('cidade (não disse onde mora)');
  else if (mora === 'fora_da_lista') faltou.push(`cidade «${f.cidadeIncerta ?? f.cidade ?? cidadeDoCartao}» fora da lista da clínica (confirmar)`);
  if (f.dorTratada !== 'sim') faltou.push('dor que a clínica trata (não ficou claro)');
  if (f.querAvaliar !== 'sim') faltou.push('intenção de marcar a avaliação (só pergunta/conversa)');
  if (!faltou.length) return { temperatura: 'Quente', porque: 'mora na região, tem a dor que a clínica trata e quer marcar a avaliação', faltou };
  return { temperatura: 'Morno', porque: `engajou, mas falta: ${faltou.join('; ')}`, faltou };
}

/** um «ficou agendado» mais velho que isto não manda mais o cartão para CONFERIR NA FRANQUIA */
export const MARCOU_VALE_H = 72;
/** textos normalizados. A clínica costuma avisar «se precisar remarcar»: dela só conta o que afirma que caiu */
const PACIENTE_DESMARCOU = /\b(desmarc|cancel|remarc|reagend)\w*|\badiar\b|\bnao (vou|irei|poderei|posso|consigo|conseguirei) (mais )?(poder |conseguir )?(ir|comparecer)\b|\bnao (vou|irei) (poder|conseguir)\b/;
const CLINICA_DESMARCOU = /\b(desmarcad[oa]|cancelad[oa]|desmarquei|cancelei|desmarcamos|cancelamos)\b/;

// ─── o plano ─────────────────────────────────────────────────────────────────────────────────────────────────

export interface MudancaDeCampo {
  tipo: 'campo';
  campo: CampoOrganizado;
  antes: string | null;
  depois: string;
  porque: string;
  trecho?: string;
}

export type AlvoDaEtapa = 'PERDIDO' | 'ESPERA' | 'NEGOCIACAO' | 'CONFERIR';

export interface MudancaDeEtapa {
  tipo: 'etapa';
  antes: string;
  depois: string;
  alvo: AlvoDaEtapa;
  porque: string;
  trecho?: string;
  /** só PERDIDO: o motivo (loss reason nativo E opção do ⊘ Motivo do não agendamento) */
  motivoDePerda?: string;
  /** só ESPERA: opção do ⊘ Motivo da espera */
  motivoDaEspera?: string;
  /** só ESPERA: AAAA-MM-DD; ausente com `origemDaData: 'sem_data'` */
  retomarEm?: string;
  origemDaData?: 'paciente' | 'padrao' | 'sem_data';
  /** só `sem_data`: a data (AAAA-MM-DD) que o paciente DEU e não vale (passada ou além de `max_dias_retomar`) */
  dataRecusada?: string;
  /** o cartão já está nesta etapa (EM ESPERA sem data): grava só os campos, não mexe na etapa */
  soCampos?: boolean;
}

export type Mudanca = MudancaDeCampo | MudancaDeEtapa;

export interface Pulo {
  oQue: string;
  porque: string;
}

export interface Plano {
  mudancas: Mudanca[];
  pulos: Pulo[];
  temperatura: ResultadoDaTemperatura | null;
  /** no seco: o que o relatório ao grupo da secretária diria */
  relatorio?: string;
}

export const NOME_DO_CAMPO: Record<CampoOrganizado, string> = { qualificacao: '★ Qualificação', queixa: '✎ Queixa', regiao_dor: '⚕ Região da dor', cidade: '⌂ Cidade' };

function diaDaSemana(iso: string): number {
  return new Date(`${iso}T12:00:00Z`).getUTCDay();
}
function somarDias(iso: string, n: number): string {
  const d = new Date(`${iso}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}
/** `n` dias depois de hoje; se cair num dia em que a clínica não atende, o próximo em que atende */
export function diaDeRetomar(hoje: string, n: number, diasDaAgenda: readonly number[]): string {
  let dia = somarDias(hoje, n);
  for (let i = 0; i < 7 && diasDaAgenda.length > 0 && !diasDaAgenda.includes(diaDaSemana(dia)); i++) dia = somarDias(dia, 1);
  return dia;
}
function diasEntre(de: string, ate: string): number {
  return Math.round((Date.parse(`${ate}T12:00:00Z`) - Date.parse(`${de}T12:00:00Z`)) / 86_400_000);
}

/** A data do «Retomar em»: a do paciente (futura e razoável) ou o padrão da unidade. null = nem uma nem outro: não se inventa data. */
export function escolherRetomarEm(f: Pick<Fatos, 'dataParaVoltar'>, cal: Calendario, c: Pick<ConfigDaUnidade, 'diasRetomarPadrao' | 'maxDiasRetomar'>): { data: string; origem: 'paciente' | 'padrao' } | null {
  const d = f.dataParaVoltar;
  if (d && /^\d{4}-\d{2}-\d{2}$/.test(d)) {
    const n = diasEntre(cal.hoje, d);
    if (n >= 1 && n <= c.maxDiasRetomar) return { data: d, origem: 'paciente' };
  }
  if (c.diasRetomarPadrao === null) return null;
  return { data: diaDeRetomar(cal.hoje, c.diasRetomarPadrao, cal.diasDaAgenda), origem: 'padrao' };
}

const VAZIO = (v: string | null | undefined) => v === null || v === undefined || String(v).trim() === '';

export interface EntradaDoPlano {
  cartao: CartaoParaOrganizar;
  fatos: Fatos;
  conversa: ResumoDaConversa;
  cal: Calendario;
  config: ConfigDaUnidade;
}

/** quem já passou da avaliação: a ★ Qualificação deixa de ser da conversa (não é gravada nem esfriada aqui) */
const JA_AVALIOU: ReadonlySet<EtapaDoCartao> = new Set(['COMPARECEU', 'NEGOCIACAO']);
const ANTES_DO_AGENDAMENTO: ReadonlySet<EtapaDoCartao> = new Set(['ENTRADA', 'QUALIFICACAO', 'ESPERA']);

/**
 * Tudo o que a automação faria neste cartão: campos (só os que ela pode mexer) e, no máximo, UMA mudança de etapa.
 * Nada aqui escreve; o worker aplica (ou, em seco, só registra).
 */
export function montarPlano(e: EntradaDoPlano): Plano {
  const { cartao, fatos, conversa, config } = e;
  const mudancas: Mudanca[] = [];
  const pulos: Pulo[] = [];
  const sem = (porque: string): Plano => ({ mudancas, pulos: [{ oQue: 'cartão', porque }], temperatura: null });

  // ── quem NUNCA é tocado ─────────────────────────────────────────────────────────────────────────────────────
  if (cartao.etapa === 'OUTRA') return sem(`etapa «${cartao.etapaNome}» fora do alcance da automação`);
  if (cartao.etiquetaQueSegura) return sem(`etiqueta ${cartao.etiquetaQueSegura}: cartão já tratado`);
  if (fatos.situacao === 'ja_em_tratamento') return sem('já é paciente em tratamento: quem cuida é a equipe e o `ja-e-paciente`');
  if (fatos.situacao === 'curriculo') return sem('currículo: não é paciente');
  // só a clínica falou = disparo, resgate, retomada: fechar calaria a régua (e uma leitura que perdeu as falas do paciente derrubaria cartões em massa)
  if (conversa.falasDoPaciente === 0) return sem('o paciente não escreveu nada');

  const avancou = cartao.etapa === 'AGENDADO' || cartao.temConsultaMarcada;
  const temp = classificarTemperatura(config, fatos, conversa, cartao.cidade, avancou);

  const meu = cartao.ultimosMeus.qualificacao;
  const atual = cartao.qualificacao;

  // ── a etapa primeiro. Só o FRIO parado vai a PERDIDO (João, 28/12): o que conta é como o cartão fica ─────────
  let etapa = decidirEtapa(e, temp, pulos);
  if (etapa?.alvo === 'PERDIDO') {
    // cartão vazio ou com o valor que EU gravei acompanha a regra; o de outro escritor só muda para subir
    const acompanhaARegra = VAZIO(atual) || atual === meu;
    const fica = atual === 'Quente' || temp.temperatura === 'Quente' ? 'Quente' : atual === 'Morno' || (acompanhaARegra && temp.temperatura === 'Morno') ? 'Morno' : null;
    if (fica) {
      pulos.push({ oQue: 'etapa', porque: `está ${fica}: ${fica} nunca vai a PERDIDO por robô` });
      etapa = null;
    }
  }

  // ── ★ Qualificação ──────────────────────────────────────────────────────────────────────────────────────────
  const trechoQ = fatos.trechos.intencao ?? fatos.trechos.dor;
  const escreveQ = (antes: string | null, porque: string) => mudancas.push({ tipo: 'campo', campo: 'qualificacao', antes, depois: temp.temperatura, porque, trecho: trechoQ });
  if (JA_AVALIOU.has(cartao.etapa)) {
    pulos.push({ oQue: 'qualificacao', porque: `já passou da avaliação (${cartao.etapaNome}): a temperatura da conversa não se aplica` });
  } else if (!VAZIO(atual) && !VAZIO(meu) && atual !== meu) {
    // alguém (SDR, Sofia, outro robô) mudou DEPOIS de mim: a decisão dele vale (dois escritores no mesmo campo = regravação eterna)
    pulos.push({ oQue: 'qualificacao', porque: `alguém mudou para «${atual}» depois que eu gravei «${meu}»: respeito` });
  } else if (temp.semResposta && e.cal.agora - (inicioDoPrazo(conversa) ?? e.cal.agora) < config.horasNaoInteragiu * 3600) {
    pulos.push({ oQue: 'qualificacao', porque: `ainda sem resposta do paciente: só vira Frio ${config.horasNaoInteragiu} h depois da última mensagem dele` });
  } else if (VAZIO(atual)) {
    escreveQ(null, temp.porque);
  } else if (atual === temp.temperatura) {
    // já está certo
  } else if (temp.temperatura === 'Quente') {
    escreveQ(atual, `sobe: ${temp.porque}`); // a conversa PROVA os três critérios
  } else if (atual === 'Quente') {
    // vale também para o Quente que EU gravei: sem isso a rodada seguinte o esfriava e a outra o perdia
    if (config.rebaixaQuente) escreveQ(atual, `desce: ${temp.porque}`);
    else pulos.push({ oQue: 'qualificacao', porque: `está Quente e a regra daria ${temp.temperatura} (${temp.porque}); não rebaixo sem ordem do João` });
  } else if (atual === 'Morno') {
    pulos.push({ oQue: 'qualificacao', porque: `está Morno e a regra daria ${temp.temperatura} (${temp.porque}); Morno fica Morno: robô não esfria` });
  } else if (!VAZIO(meu) && atual === meu) {
    escreveQ(atual, `revisão: ${temp.porque}`); // é a minha e a conversa mudou
  } else {
    pulos.push({ oQue: 'qualificacao', porque: `já tem «${atual}» de outro escritor; a regra daria ${temp.temperatura}: só subo para Quente` });
  }

  // ── campos de texto/lista: SÓ preenche vazio, e só com prova ────────────────────────────────────────────────
  if (VAZIO(cartao.queixa) && fatos.queixa && fatos.trechos.queixa) {
    mudancas.push({ tipo: 'campo', campo: 'queixa', antes: null, depois: fatos.queixa, porque: 'o paciente descreveu o que sente', trecho: fatos.trechos.queixa });
  }
  if (VAZIO(cartao.regiaoDaDor) && fatos.regiaoDaDor !== 'Não informada' && fatos.trechos.dor) {
    mudancas.push({ tipo: 'campo', campo: 'regiao_dor', antes: null, depois: fatos.regiaoDaDor, porque: 'região da dor dita pelo paciente', trecho: fatos.trechos.dor });
  }
  if (VAZIO(cartao.cidade) && fatos.cidade && fatos.trechos.cidade) {
    if (cartao.temCampoCidade) mudancas.push({ tipo: 'campo', campo: 'cidade', antes: null, depois: fatos.cidade, porque: 'cidade dita pelo paciente', trecho: fatos.trechos.cidade });
    else pulos.push({ oQue: 'cidade', porque: `o cartão desta conta não tem o campo ⌂ Cidade (o paciente disse «${fatos.cidade}»; vale só para a regra do Quente)` });
  }

  if (etapa) mudancas.push(etapa);
  return { mudancas, pulos, temperatura: temp };
}

function decidirEtapa(e: EntradaDoPlano, temp: ResultadoDaTemperatura, pulos: Pulo[]): MudancaDeEtapa | null {
  const { cartao, fatos, conversa, cal, config } = e;
  const nao = (porque: string) => {
    pulos.push({ oQue: 'etapa', porque });
    return null;
  };
  const horasDesde = (epoch: number | null) => (epoch === null ? null : (cal.agora - epoch) / 3600);
  // saiu de EM ESPERA (alguém decidiu): só volta se o paciente falar de novo em esperar, DEPOIS de o cartão ter estado lá
  const vistoNaEspera = cartao.vistoNaEsperaEm ?? null;
  const disseDeNovo = vistoNaEspera !== null && (fatos.situacaoEm ?? 0) > vistoNaEspera;
  const respeitoQuemTirou = () => nao('o cartão já esteve em EM ESPERA e saiu: só volta se o paciente disser algo novo sobre esperar');

  // AGENDADO, NÃO COMPARECEU, GANHO e TRATAMENTO vêm do CRM/franquia: nunca são tocados
  if (cartao.etapa === 'AGENDADO' || cartao.etapa === 'NAO_COMPARECEU' || cartao.etapa === 'NEGOCIACAO' || cartao.etapa === 'CONFERIR') return null;
  if (cartao.temConsultaMarcada) return nao('tem consulta marcada: não mexo na etapa');
  if (cartao.pausarIa) return nao('«Pausar IA» marcado: tem gente com o paciente');

  // quem avaliou e não fechou
  if (cartao.etapa === 'COMPARECEU') {
    if (cartao.retomarEmEpoch !== null) return nao('já existe «Retomar em»: alguém decidiu esperar');
    if (fatos.situacao === 'decidindo_agora') {
      return { tipo: 'etapa', antes: cartao.etapaNome, depois: 'EM NEGOCIAÇÃO', alvo: 'NEGOCIACAO', porque: 'avaliou, não fechou e diz que está decidindo agora', trecho: fatos.trechos.situacao };
    }
    if ((fatos.situacao === 'volta_com_data' || fatos.situacao === 'vai_pensar') && fatos.dataParaVoltar) {
      const r = escolherRetomarEm(fatos, cal, config);
      // aqui o motivo preenchido não conta: pode ser sobra de uma espera de ANTES da consulta
      if (r?.origem === 'paciente' && vistoNaEspera !== null && !disseDeNovo) return respeitoQuemTirou();
      if (r?.origem === 'paciente') return { tipo: 'etapa', antes: cartao.etapaNome, depois: 'EM ESPERA', alvo: 'ESPERA', porque: 'avaliou, não fechou e deu data para voltar', trecho: fatos.trechos.situacao, motivoDaEspera: config.motivosDaEspera.vaiDecidir, retomarEm: r.data, origemDaData: 'paciente' };
    }
    return null;
  }
  if (!ANTES_DO_AGENDAMENTO.has(cartao.etapa)) return null;

  // a conversa diz que marcou e a franquia CONFIRMA a consulta: o cartão é do CRM (o `franquia-move` leva a AGENDADO); nada a fechar nem a esperar aqui
  if (fatos.marcou === 'sim' && cartao.consultaNaFranquia === true) return nao('a franquia tem a consulta marcada: o cartão é do CRM, não mexo na etapa');
  // 7. a conversa diz que marcou e a franquia não tem a consulta → CONFERIR NA FRANQUIA
  const marcouVale = typeof fatos.marcouEm === 'number' && cal.agora - fatos.marcouEm <= MARCOU_VALE_H * 3600;
  if (fatos.marcou === 'sim' && !marcouVale) pulos.push({ oQue: 'etapa', porque: `a conversa falou em consulta marcada há mais de ${MARCOU_VALE_H} h (ou sem hora): não mando conferir` });
  if (fatos.marcou === 'sim' && marcouVale && cartao.etapa !== 'ESPERA') {
    if (cartao.consultaNaFranquia === null) return nao('a conversa diz que marcou, mas não consegui conferir a agenda da franquia agora');
    if (cartao.consultaNaFranquia === false) {
      return { tipo: 'etapa', antes: cartao.etapaNome, depois: 'CONFERIR NA FRANQUIA', alvo: 'CONFERIR', porque: 'a conversa diz que a consulta foi marcada e a franquia não tem consulta por vir', trecho: fatos.trechos.marcou };
    }
  }

  // 6 e 8 (volta). vai pensar / se organizar / ver com a família / deu data → EM ESPERA + «Retomar em»
  const espera: Partial<Record<Situacao, { porque: string; motivo: string }>> = {
    vai_pensar: { porque: 'o paciente disse que vai pensar, se organizar ou falar com a família', motivo: config.motivosDaEspera.vaiDecidir },
    volta_com_data: { porque: 'o paciente deu uma data para voltar', motivo: config.motivosDaEspera.vaiDecidir },
    ...(config.regraDinheiro.voltando === 'espera' ? { sem_dinheiro_volta: { porque: 'sem dinheiro agora, mas disse que vai se organizar', motivo: config.motivosDaEspera.financeiro } } : {}),
  };
  const esp = espera[fatos.situacao];
  if (esp) {
    if (cartao.etapa === 'ESPERA' && cartao.retomarEmEpoch !== null) return null; // a espera já tem data: decisão de gente ou de outro robô
    if (cartao.etapa !== 'ESPERA' && cartao.retomarEmEpoch !== null) return nao('já existe «Retomar em»: alguém decidiu esperar');
    const r = escolherRetomarEm(fatos, cal, config);
    // o motivo preenchido fora de EM ESPERA dura no cartão: vale mesmo que o diário nunca o tenha visto lá
    if (cartao.etapa !== 'ESPERA' && (vistoNaEspera !== null || !VAZIO(cartao.motivoDaEspera)) && !disseDeNovo) return respeitoQuemTirou();
    if (!r && VAZIO(cartao.motivoDaEspera)) {
      // sem data, o motivo é a única coisa que explica a espera: se a conta não o aceita, o cartão não anda
      const opcoes = cartao.opcoesDoMotivoDaEspera;
      if (opcoes && !opcoes.some((o) => normalizarTexto(o) === normalizarTexto(esp.motivo))) return nao(`sem data para retomar e a conta não aceita o motivo da espera «${esp.motivo}»: não mexo`);
    }
    // sem data a gravar e já em EM ESPERA com motivo: não sobra nada para completar
    if (!r && cartao.etapa === 'ESPERA' && !VAZIO(cartao.motivoDaEspera)) return null;
    const recusada = r ? undefined : fatos.dataParaVoltar;
    const semData = recusada ? `a data que o paciente deu (${recusada}) está fora do prazo aceito` : 'sem data combinada';
    return {
      tipo: 'etapa', antes: cartao.etapaNome, depois: 'EM ESPERA', alvo: 'ESPERA', porque: r ? esp.porque : `${esp.porque}; ${semData}: não preencho «Retomar em»`, trecho: fatos.trechos.situacao,
      motivoDaEspera: esp.motivo, ...(r ? { retomarEm: r.data, origemDaData: r.origem } : { origemDaData: 'sem_data' as const, ...(recusada ? { dataRecusada: recusada } : {}) }), ...(cartao.etapa === 'ESPERA' ? { soCampos: true } : {}),
    };
  }

  // daqui para baixo só PERDIDO, e só de entrada/qualificação (EM ESPERA é do `parados` e da `perda-ia`)
  if (cartao.etapa === 'ESPERA') return null;
  const perder = (motivo: string, porque: string, trecho?: string): MudancaDeEtapa | null => {
    if (!cartao.contaTemNoFollowUp) return nao('a conta não tem a etiqueta NO_FOLLOW_UP: sem ela a régua de PERDIDO poderia mandar mensagem');
    return { tipo: 'etapa', antes: cartao.etapaNome, depois: 'PERDIDO', alvo: 'PERDIDO', porque, trecho, motivoDePerda: motivo };
  };
  const horasCalado = horasDesde(conversa.ultimaDoPacienteEm);

  // 8 (encerrou) e 9: sem condições / só plano de saúde — depois de o paciente ficar calado, para não fechar no meio da conversa
  if (fatos.situacao === 'sem_dinheiro' || fatos.situacao === 'plano_de_saude') {
    if (horasCalado === null || horasCalado < config.horasEncerrado) return nao(`${fatos.situacao === 'sem_dinheiro' ? 'sem condições' : 'só plano de saúde'}: espero ${config.horasEncerrado} h sem o paciente falar antes de fechar (calado há ${horasCalado === null ? '?' : Math.floor(horasCalado)} h)`);
    if (conversa.ultimaFoiDoPaciente) return nao('o paciente falou por último e ninguém respondeu: a clínica está devendo a resposta');
    if (fatos.situacao === 'sem_dinheiro') return config.regraDinheiro.encerrou === 'perdido' ? perder(config.motivos.semCondicoes, 'disse que não tem condição e não voltou a falar', fatos.trechos.situacao) : null;
    return config.regraPlano === 'perdido' ? perder(config.motivos.planoDeSaude, 'só aceita atendimento por plano de saúde e não voltou a falar', fatos.trechos.situacao) : null;
  }

  // outras situações que fecham a conversa (outra cidade, sem interesse, engano…) são da `perda-ia`, que tem as travas dela
  if (FRIO_POR_SITUACAO.has(fatos.situacao)) return null;

  // 5a. nunca disse nada além do anúncio, N h depois da última mensagem dele → «Não interagiu»
  if (conversa.falasSubstantivas === 0) {
    if (config.exigeRespostaDaClinica && !conversa.clinicaFalou) return nao('o paciente escreveu e NINGUÉM da clínica respondeu: isto é fila de atendimento, não «não interagiu»');
    const horas = horasDesde(inicioDoPrazo(conversa));
    if (horas === null) return nao('sem hora nas mensagens: não dá para contar as horas');
    if (horas < config.horasNaoInteragiu) return nao(`o prazo começou há ${Math.floor(horas)} h: «não interagiu» só depois de ${config.horasNaoInteragiu} h`);
    if (conversa.ultimaFoiDoPaciente) return nao('o paciente falou por último e ninguém respondeu: a clínica está devendo a resposta');
    return perder(config.motivos.naoInteragiu, `não disse nada além do anúncio, há ${Math.floor(horas)} h sem resposta`);
  }

  // 5b. conversou e parou há N dias → «Não deu continuidade ao atendimento» (esfria junto; Quente nunca)
  const diasParado = horasDesde(conversa.ultimaEm);
  if (diasParado !== null && diasParado / 24 >= config.diasNaoDeuContinuidade) {
    if (conversa.ultimaFoiDoPaciente) return nao('o paciente falou por último e ninguém respondeu: a clínica está devendo a resposta');
    if (temp.temperatura === 'Quente') return nao('Quente: nunca vai a PERDIDO por robô');
    return perder(config.motivos.naoDeuContinuidade, `conversou e parou: sem mensagem há ${Math.floor(diasParado / 24)} dias`);
  }
  return null;
}

// ─── a prova das frases (conferir o que a IA devolveu) ───────────────────────────────────────────────────────

/** A frase que a IA citou está, ao pé da letra (sem acento, caixa e pontuação), numa destas falas? Devolve a posição da fala, ou -1. */
export function achaTrecho(trecho: string | null | undefined, falas: readonly FalaDaConversa[]): number {
  const alvo = normalizarTexto(trecho ?? '');
  if (alvo.length < 6) return -1;
  for (let i = falas.length - 1; i >= 0; i--) if (` ${normalizarTexto(falas[i].texto)} `.includes(` ${alvo} `)) return i;
  return -1;
}

/**
 * «Salto de Pirapora», «Salto Grande»: a fala continua o nome depois da cidade que a IA devolveu. Devolve o nome maior ou null.
 * A pontuação separa («Salto, do lado do centro»); «de SP» é só o estado. Na dúvida é «outra cidade»: Morno, nunca Quente falso.
 */
export function nomeQueContinua(cidade: string, falas: readonly FalaDaConversa[]): string | null {
  const alvo = normalizarTexto(cidade);
  if (!alvo) return null;
  const continua = new RegExp(` ${alvo} ((?:de|do|da|das|dos) (?!(?:sp|sao paulo|manha|tarde|noite|segunda|terca|quarta|quinta|sexta|sabado|domingo|carro|onibus) )[a-z0-9]+|grande|veloso|paulista)(?= )`);
  for (const f of falas)
    for (const pedaco of f.texto.split(/[.,;:!?()\n/|–—-]+/)) {
      const achou = continua.exec(` ${normalizarTexto(pedaco)} `);
      if (achou) return `${alvo} ${achou[1]}`;
    }
  return null;
}

/** O que a IA devolve, antes de conferir. */
export interface FatosBrutos {
  cidade?: string | null;
  trecho_cidade?: string | null;
  regiao_da_dor?: string | null;
  dor_tratada?: string | null;
  trecho_dor?: string | null;
  queixa?: string | null;
  trecho_queixa?: string | null;
  quer_avaliar?: string | null;
  trecho_intencao?: string | null;
  marcou?: string | null;
  trecho_marcou?: string | null;
  situacao?: string | null;
  data_para_voltar?: string | null;
  trecho_situacao?: string | null;
}

/** As situações que envelhecem: a frase tem de estar entre as ÚLTIMAS falas do paciente («vou pensar» de ontem não vale se hoje ele pediu horário). */
const SITUACOES_QUE_ENVELHECEM: ReadonlySet<Situacao> = new Set(['vai_pensar', 'decidindo_agora', 'volta_com_data', 'sem_dinheiro_volta', 'sem_dinheiro', 'plano_de_saude', 'viajando']);
export const FALAS_DO_FIM = 3;

const simNaoSei = (v: unknown): SimNaoSei => (v === 'sim' || v === 'nao' ? v : 'nao_sei');

/**
 * Confere cada fato contra as falas. Fato sem prova vira «não sei» (ou vazio): a IA pode errar, o código não deixa o erro virar
 * Quente nem virar campo. Conversa por parente vale como a do paciente (decisão 4): a frase do parente prova.
 */
export function conferirFatos(b: FatosBrutos, falas: readonly FalaDaConversa[]): { fatos: Fatos; recusas: string[] } {
  const doPaciente = falas.filter((f) => f.autor === 'PACIENTE');
  const textoDoPaciente = doPaciente.map((f) => f.texto).join(' \n ');
  const recusas: string[] = [];
  const f: Fatos = { ...FATOS_VAZIOS, trechos: {} };
  const corta = (i: number) => doPaciente[i].texto.slice(0, 160);

  // cidade: o nome tem de aparecer por inteiro numa fala do paciente, e não ser o começo de um nome maior
  if (b.cidade && b.cidade.trim()) {
    const cidade = b.cidade.trim().slice(0, 60);
    const maior = nomeQueContinua(cidade, doPaciente);
    if (maior) {
      f.cidadeIncerta = maior;
      recusas.push(`cidade «${cidade}»: o paciente escreveu «${maior}», que é outro nome`);
    } else if (aparecePorInteiro(cidade, textoDoPaciente)) {
      // o nome solto numa fala não diz onde a pessoa mora («a clínica é em Salto?»): vale a frase citada que o contém, ou a resposta que É a cidade
      const alvo = normalizarTexto(cidade);
      let i = achaTrecho(b.trecho_cidade, doPaciente);
      if (i >= 0 && !` ${normalizarTexto(b.trecho_cidade)} `.includes(` ${alvo} `)) i = -1;
      if (i < 0) i = doPaciente.findIndex((x) => [alvo, `${alvo} sp`].includes(normalizarTexto(x.texto)));
      if (i >= 0) {
        f.cidade = cidade;
        f.trechos.cidade = corta(i);
      } else recusas.push(`cidade «${cidade}» sem frase do paciente que diga que mora lá`);
    } else recusas.push(`cidade «${cidade}» não está escrita pelo paciente`);
  }

  // a dor que a clínica trata
  const dor = simNaoSei(b.dor_tratada);
  const iDor = achaTrecho(b.trecho_dor ?? b.trecho_queixa, doPaciente);
  if (dor !== 'nao_sei') {
    if (iDor >= 0) {
      f.dorTratada = dor;
      f.trechos.dor = corta(iDor);
    } else recusas.push(`dor «${dor}» sem frase do paciente que a prove`);
  }

  // região da dor (campo do cartão): só com a frase da dor e só uma das opções
  const regiao = (['Lombar', 'Cervical', 'Torácica', 'Outra'] as RegiaoDaDor[]).find((r) => normalizarTexto(r) === normalizarTexto(b.regiao_da_dor ?? ''));
  if (regiao && f.trechos.dor) f.regiaoDaDor = regiao;

  // queixa: as palavras do valor têm de ter sido ditas pelo paciente
  if (b.queixa && b.queixa.trim()) {
    const q = b.queixa.trim().replace(/\s+/g, ' ').slice(0, 300);
    const iQ = achaTrecho(b.trecho_queixa ?? b.trecho_dor, doPaciente);
    const fora = palavrasForaDaFala(q, textoDoPaciente);
    if (iQ >= 0 && fora.length === 0) {
      f.queixa = q;
      f.trechos.queixa = corta(iQ);
    } else recusas.push(iQ < 0 ? 'queixa sem frase do paciente que a prove' : `queixa com palavra que o paciente não disse (${fora.slice(0, 3).join(', ')})`);
  }

  // intenção de marcar
  const quer = simNaoSei(b.quer_avaliar);
  if (quer !== 'nao_sei') {
    const iI = achaTrecho(b.trecho_intencao, doPaciente);
    if (iI >= 0) {
      f.querAvaliar = quer;
      f.trechos.intencao = corta(iI);
    } else recusas.push(`intenção «${quer}» sem frase do paciente que a prove`);
  }

  // «marcou»: a frase pode ser do paciente OU da clínica (é ela quem costuma dizer «ficou agendado para quinta, 15h»)
  if (simNaoSei(b.marcou) === 'sim') {
    const iM = achaTrecho(b.trecho_marcou, falas);
    const caiu = iM >= 0 && falas.some((x, i) => {
      const t = normalizarTexto(x.texto);
      if (x.autor === 'PACIENTE') return i >= iM && PACIENTE_DESMARCOU.test(t);
      return i > iM && CLINICA_DESMARCOU.test(t);
    });
    if (caiu) recusas.push('«marcou» superado: a conversa fala em desmarcar ou remarcar depois');
    else if (iM >= 0) {
      f.marcou = 'sim';
      f.marcouEm = falas[iM].em ?? null;
      f.trechos.marcou = falas[iM].texto.slice(0, 160);
    } else recusas.push('«marcou» sem frase da conversa que o prove');
  }

  // situação
  const sit = (SITUACOES as readonly string[]).includes(String(b.situacao)) ? (b.situacao as Situacao) : 'nenhuma';
  if (sit !== 'nenhuma') {
    const iS = achaTrecho(b.trecho_situacao, doPaciente);
    const ultimas = doPaciente.filter((x) => ehSubstantiva(x.texto)).slice(-FALAS_DO_FIM);
    if (iS < 0) recusas.push(`situação «${sit}» sem frase do paciente que a prove`);
    else if (SITUACOES_QUE_ENVELHECEM.has(sit) && !ultimas.includes(doPaciente[iS])) recusas.push(`situação «${sit}» dita antes e superada pelo que veio depois`);
    else {
      f.situacao = sit;
      f.situacaoEm = doPaciente[iS].em ?? null;
      f.trechos.situacao = corta(iS);
    }
  }
  if (b.data_para_voltar && /^\d{4}-\d{2}-\d{2}$/.test(b.data_para_voltar) && ['vai_pensar', 'volta_com_data', 'sem_dinheiro_volta'].includes(f.situacao)) f.dataParaVoltar = b.data_para_voltar;
  return { fatos: f, recusas };
}
