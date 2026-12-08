/**
 * SINAL DE ERRO (08/12/2026) — o paciente responde a uma mensagem AUTOMÁTICA nossa (Sofia, régua, portão, rotina) em até 48 h com algo que
 * mostra que a mensagem estava errada: «já fui», «já marquei», «quem é?», «não marquei nada», «parem», «de novo?»…
 *
 * É o jeito mais barato de achar erro em HORAS, antes de a clínica reclamar: o paciente é o primeiro a perceber. Aqui só a parte PURA (sem rede,
 * sem banco): a lista de frases e a regra de «a quem ele respondeu». Quem lê o Chatwoot e grava é `revisao-diaria-worker.ts`.
 *
 * O que NÃO é sinal de erro (de propósito): pedir para remarcar ou cancelar («desmarca minha sessão», «consigo mudar o horário»), «ok, obrigada»,
 * e qualquer resposta a uma fala de GENTE (a equipe, inclusive o eco do celular da unidade): o alvo aqui é a automação, não a atendente.
 *
 * A lista nasceu das frases que já existem no código (`pediuParaSair`, `PADROES_DO_PACIENTE.repetiu_info`, `ehRespostaDeCortesia`) e das
 * respostas reais de 30 dias de Parauapebas. Medido: 1.195 respostas a uma saída em ≤ 48 h; 300 a uma mensagem automática (248 da Sofia,
 * 52 da régua). O lexicon é CONSERVADOR de propósito: sinal que não é erro vira ruído na revisão, e ruído mata o hábito de ler.
 */
import { pediuParaSair } from './campanha/metricas.js';
import { ehRespostaDeCortesia } from './cortesia.js';
import { semAcento, sinaisDoPaciente } from './radar-erros.js';

export const CATEGORIAS_DO_SINAL = [
  'ja-fui',
  'ja-marquei',
  'ja-paguei',
  'ja-cancelei',
  'nao-sou-eu',
  'quem-e',
  'numero-errado',
  'de-novo',
  'parem',
  'ja-falei',
  'nao-marquei',
  'errado',
  'nao-e-paciente',
  'numero-automatico',
] as const;
export type CategoriaDoSinal = (typeof CATEGORIAS_DO_SINAL)[number];

/** O que cada categoria quer dizer, em palavras de quem lê a lista. */
export const ROTULO_DO_SINAL: Readonly<Record<CategoriaDoSinal, string>> = {
  'ja-fui': 'diz que já foi à consulta',
  'ja-marquei': 'diz que já marcou/confirmou',
  'ja-paguei': 'diz que já pagou',
  'ja-cancelei': 'diz que já cancelou',
  'nao-sou-eu': 'diz que não é a pessoa',
  'quem-e': 'pergunta quem está falando',
  'numero-errado': 'diz que o número está errado',
  'de-novo': 'reclama que recebeu de novo',
  parem: 'pede para parar de mandar',
  'ja-falei': 'diz que já informou isso',
  'nao-marquei': 'diz que não marcou nada',
  errado: 'diz que a mensagem está errada ou não entendeu',
  'nao-e-paciente': 'é candidato a vaga/RH, não paciente',
  'numero-automatico': 'o número que respondeu é uma resposta automática',
};

/**
 * Sobre o texto SEM ACENTO e em minúsculas. As expressões são de FRASE, não de palavra solta: «novamente» e «outra vez» sozinhas aparecem em
 * «pode me mandar novamente o endereço», que não é erro.
 */
const FRASES: Readonly<Record<CategoriaDoSinal, RegExp>> = {
  'ja-fui': /\bja (fui|estive|compareci|passei ai|cheguei)\b|\bja fiz (a )?(consulta|avaliacao)\b|\bfui (ontem|hoje|la)\b/,
  'ja-marquei': /\bja (marquei|agendei|marcou|agendou|confirmei|marcaram|agendaram|tenho (consulta|horario|agendamento))\b|\bja (esta|ta) (marcad|agendad|confirmad)/,
  'ja-paguei': /\bja (paguei|fiz o pix|fiz pix|transferi|mandei o comprovante|enviei o comprovante|efetuei|quitei)\b|\bpix (ja )?(feito|enviado)\b/,
  'ja-cancelei': /\bja (cancelei|desmarquei|cancelaram|desmarcaram)\b|\bcancelei (a|minha|essa|aquela)\b/,
  'nao-sou-eu': /\bnao sou (eu|a |o |ela|ele)\b|\bpessoa errada\b|\bengano\b|\bnao e comigo\b|\bnao conheco\b|\bnao tenho (esse|nenhum) (cadastro|contato)\b/,
  'quem-e': /\bquem (e|eh) (voce|vc|ai|esse|essa|isso)\b|\bquem (esta|ta) (falando|ai)\b|\bcom quem (falo|eu falo|estou falando)\b|\bquem (te|lhe|vcs|voces) (deu|passou)\b|^quem (e|eh|fala|sao)[?!.,]/,
  'numero-errado': /\bnumero errado\b|\bnumero (nao|n) (e|eh)\b|\bwhatsapp errado\b|\b(este|esse) numero nao\b/,
  'de-novo': /\bde novo (essa|esta|a mesma|isso|mensagem)\b|\bmensagem de novo\b|^de novo[?! .]*$|\bja recebi\b|\brecebi (essa|esta|a mesma|isso)\b|\bmesma mensagem\b/,
  parem: /\b(pare|parem|parar) (de )?(me )?(mandar|enviar|ligar|chamar|encher)\b|\bnao quero mais (receber|mensagem|msg)\b|\bchega de mensagem\b|\bdescadastr/,
  'ja-falei': /\bja (foi )?(falado|dito|informado)\b|\bja falei isso\b|\bja (te |lhe |)(avisei|expliquei)\b/,
  'nao-marquei': /\bnao (marquei|agendei|fiz (nenhum )?agendamento|tenho (nada )?(consulta|marcad|agendad|horario|agendamento))\b|\bnada marcado\b|\bnunca (marquei|agendei|pedi)\b|\beu nao marquei\b/,
  errado: /\berrad[oa]\b|\bnao e isso\b|\bnao foi isso\b|\bnao era isso\b|^(que|qual) consulta[?! .]*$/,
  'nao-e-paciente': /\bcurriculo\b|\bcandidat[oa]\b|\bvaga de (emprego|trabalho)\b|\bprocesso seletivo\b|\bquero trabalhar\b/,
  'numero-automatico': /\b(apenas|somente|so) (para|pra) envio automatico\b|\bresposta automatica\b|\bnumero (nao e )?monitorado\b|\bnao (e )?monitorad[oa]\b/,
};

/** As categorias que a mensagem do paciente toca (vazia = não é sinal). `ehResposta…`: «ok, obrigada» nunca é sinal. */
export function detectarSinais(texto: string | null | undefined): CategoriaDoSinal[] {
  const bruto = String(texto ?? '').trim();
  if (!bruto || ehRespostaDeCortesia(bruto)) return [];
  const sem = semAcento(bruto).toLowerCase();
  const achadas = new Set<CategoriaDoSinal>();
  for (const c of CATEGORIAS_DO_SINAL) if (FRASES[c].test(sem)) achadas.add(c);
  // as listas que o código já tinha — a fonte única de «pediu para sair» e «já te falei»
  if (pediuParaSair(bruto)) achadas.add('parem');
  if (sinaisDoPaciente(bruto).includes('repetiu_info')) achadas.add('ja-falei');
  return CATEGORIAS_DO_SINAL.filter((c) => achadas.has(c));
}

// ── a quem o paciente respondeu ──────────────────────────────────────────────────────────────────────────────────

/** Uma mensagem pública da conversa, já classificada (`classificarMensagem` do `crm-demora/regras.ts`: quem é quem). */
export interface MensagemDaConversa {
  id: number;
  papel: 'paciente' | 'sofia' | 'robo' | 'humano';
  em: Date;
  texto: string;
}

export interface SinalDeErro {
  respostaId: number;
  respostaEm: Date;
  textoResposta: string;
  categorias: CategoriaDoSinal[];
  automaticaId: number;
  automaticaPapel: 'sofia' | 'robo';
  textoAutomatico: string;
  automaticaEm: Date;
  minutosDepois: number;
}

/** O paciente tem até 48 h para reagir à mensagem automática; depois disso a resposta já é conversa nova. */
export const JANELA_DO_SINAL_MS = 48 * 60 * 60_000;

/**
 * Cada resposta do paciente é ligada à ÚLTIMA fala nossa antes dela. Se essa fala foi da Sofia ou do conector (régua, portão, rotina) e foi há
 * menos de 48 h, e a resposta toca uma frase da lista, é um sinal. Se a última fala foi de GENTE, não é (a atendente pode ter errado, mas esse
 * não é o erro que esta lista procura). `desde`: só responde a partir deste instante (a varredura de hoje não relê o que já registrou).
 */
export function acharSinais(mensagens: readonly MensagemDaConversa[], o: { desde?: Date } = {}): SinalDeErro[] {
  const ordem = [...mensagens].sort((a, b) => a.em.getTime() - b.em.getTime());
  const saida: SinalDeErro[] = [];
  let ultimaNossa: MensagemDaConversa | null = null;
  for (const m of ordem) {
    if (m.papel !== 'paciente') {
      ultimaNossa = m;
      continue;
    }
    if (!ultimaNossa || (ultimaNossa.papel !== 'sofia' && ultimaNossa.papel !== 'robo')) continue;
    if (o.desde && m.em.getTime() < o.desde.getTime()) continue;
    const dt = m.em.getTime() - ultimaNossa.em.getTime();
    if (dt < 0 || dt > JANELA_DO_SINAL_MS) continue;
    const categorias = detectarSinais(m.texto);
    if (categorias.length === 0) continue;
    saida.push({
      respostaId: m.id,
      respostaEm: m.em,
      textoResposta: m.texto,
      categorias,
      automaticaId: ultimaNossa.id,
      automaticaPapel: ultimaNossa.papel,
      textoAutomatico: ultimaNossa.texto,
      automaticaEm: ultimaNossa.em,
      minutosDepois: Math.round(dt / 60_000),
    });
  }
  return saida;
}

// ── sinal confirmado → caso de teste do portão ───────────────────────────────────────────────────────────────────

/**
 * Tira o que identifica gente de um texto de conversa: telefone/dígitos longos, e-mail, link, e o nome logo depois de uma saudação
 * («Olá, Maria», «Bom dia, João»). NÃO basta para publicar sozinho: quem confirma o sinal lê o resultado antes de guardar (nome no meio da frase
 * escapa). Por isso o script que usa isto só IMPRIME — nunca grava arquivo no repositório.
 */
export function anonimizar(texto: string): string {
  // «Olá Tudo bem» não é nome: palavras de abertura de frase que vêm depois de uma saudação ficam como estão
  const NAO_E_NOME = new Set(['Tudo', 'Sua', 'Seu', 'Aqui', 'Como', 'Que', 'Estou', 'Estamos', 'Passando', 'Gostaria', 'Obrigado', 'Obrigada']);
  return String(texto ?? '')
    .replace(/https?:\/\/\S+|\bwa\.me\/\S+|\bwww\.\S+/gi, '<link>')
    .replace(/[\w.+-]+@[\w-]+\.[\w.-]+/g, '<email>')
    // telefone: 8+ dígitos com separadores, MENOS data (2026-12-08, 08/12/2026): a data errada é justamente o que o caso de teste precisa mostrar
    .replace(/\+?\d[\d\s().-]{6,}\d/g, (m) => {
      const t = m.trim();
      if (/^\d{4}-\d{2}-\d{2}/.test(t) || /^\d{1,2}[/.-]\d{1,2}[/.-]\d{2,4}\b/.test(t)) return m;
      return m.replace(/\D/g, '').length >= 8 ? '<numero>' : m;
    })
    .replace(/\b([Oo]l[aá]|[Oo]i|[Bb]om dia|[Bb]oa tarde|[Bb]oa noite|[Pp]rezad[oa]|[Qq]uerid[oa])[,!]?\s+([A-ZÁÉÍÓÚÂÊÔÃÕÇ][\p{L}'-]+)(\s+[A-ZÁÉÍÓÚÂÊÔÃÕÇ][\p{L}'-]+)?/gu, (m, saud: string, n1: string) => (NAO_E_NOME.has(n1) ? m : `${saud}, <nome>`));
}

export interface CasoDeTeste {
  /** a regra da régua (ou `sofia`/`robo`) que gerou a mensagem errada */
  regra: string;
  mensagemAutomatica: string;
  respostaDoPaciente: string;
  categorias: CategoriaDoSinal[];
  /** o que o teste do portão deve provar: nunca mais sair assim */
  esperado: 'nao-repetir-este-erro';
}

export function casoDeTeste(s: { regra: string | null; automaticaPapel: string; textoAutomatico: string; textoResposta: string; categorias: readonly string[] }): CasoDeTeste {
  const validas = s.categorias.filter((c): c is CategoriaDoSinal => (CATEGORIAS_DO_SINAL as readonly string[]).includes(c));
  return {
    regra: s.regra ?? s.automaticaPapel,
    mensagemAutomatica: anonimizar(s.textoAutomatico),
    respostaDoPaciente: anonimizar(s.textoResposta),
    categorias: validas,
    esperado: 'nao-repetir-este-erro',
  };
}
