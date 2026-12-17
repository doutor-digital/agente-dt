/**
 * Guarda de saída: a IA só chama o paciente por um nome que ela leu em algum lugar (lista de Parauapebas, 22/10/2026).
 *
 * Lead 28679252 (15/10): a paciente nunca disse o nome (perfil do WhatsApp "Cris Cabeleireira"; nos dois áudios
 * transcritos, nenhum nome) e ouviu "Poxa, Amanda, isso já está pesando…" e "Combinado, Amanda!". O nome não estava
 * no prompt, nem na conversa, nem no que as ferramentas devolveram: foi inventado.
 *
 * Fontes = o prompt do turno (memória, franquia, conversa da outra Sofia) + o que o paciente escreveu ou falou (o
 * áudio transcrito entra na mensagem dele) + o que as ferramentas devolveram. A fala da própria IA não conta: um nome
 * que ela inventou antes não vira fonte. Só sai o vocativo logo depois de uma abertura ("Combinado, X!", "Poxa, X,");
 * nome no meio da frase fica, e na dúvida (diminutivo de um nome conhecido) também fica.
 */
import { textoDe } from './nome-na-resposta.js';

interface MensagemDoTurno {
  getType(): string;
  content: unknown;
}

const ABERTURAS = [
  'oi', 'ol[aá]', 'oi[eê]', 'poxa', 'puxa', 'nossa', 'opa', 'ah', 'ai', 'combinado', 'certo', 'certinho', 'perfeito',
  'entendi', 'entendo', 'que bom', '[oó]timo', 'obrigad[ao]', 'prazer', 'imagina', 'claro', 'tudo bem', 'bom dia',
  'boa tarde', 'boa noite', 'sinto muito', 'fico feliz', 'maravilha', 'beleza', 'pronto', 'pode deixar', 'anotado',
  'fica tranquil[ao]', 'com certeza', 'exato', 'isso', 'ent[aã]o',
]
  // a primeira letra nas duas caixas, sem a flag `i`: com ela, \p{Lu} também casaria minúscula ("Certo, então.")
  .map((a) => (a.startsWith('[') ? a.replace(/^\[([^\]]+)\]/, (_m, c: string) => `[${c}${c.toUpperCase()}]`) : `[${a[0]}${a[0].toUpperCase()}]${a.slice(1)}`))
  .join('|');

// abertura no começo da frase, até 2 palavras a mais ("Que bom te ver"), vírgula, o nome e logo a pontuação ou um emoji
const VOCATIVO = new RegExp(
  String.raw`(^|[.!?…]\s+|\n\s*)((?:${ABERTURAS})(?:\s+[a-zà-ÿ]+){0,2}?)\s*,\s+(\p{Lu}\p{Ll}{1,20})(?=\s*[!?,.…—–]|\s+\p{Extended_Pictographic}|\s*$)`,
  'gu',
);

function semAcento(s: string): string {
  return s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
}

/** Tratamento e abreviação não são nome: "Combinado, Sr. Belino!" e "Entendo, Dra. Sofia aqui" ficam como estão. */
const NAO_E_NOME = new Set(['sr', 'sra', 'srta', 'dr', 'dra', 'jr', 'sofia']);

function palavrasDa(fonte: string): string[] {
  return semAcento(fonte).split(/[^a-z0-9]+/).filter((p) => p.length >= 2);
}

/**
 * O nome está na fonte, inteiro ou como começo de uma palavra dela ("Fran" e "Lu" de "Franciara" e "Luciana"), ou ao
 * contrário com pelo menos 3 letras. Na dúvida fica: o erro barato é deixar um nome que veio de algum lugar.
 */
function nomeConhecido(nome: string, palavras: ReadonlySet<string>): boolean {
  const n = semAcento(nome);
  if (NAO_E_NOME.has(n) || palavras.has(n)) return true;
  for (const p of palavras) if (p.startsWith(n) || (p.length >= 3 && n.startsWith(p))) return true;
  return false;
}

export interface OpcoesDoVocativo {
  /**
   * O PROMPT só prova o nome com a palavra INTEIRA. O prompt do CRM tem milhares de palavras: «Ana» é começo de «análise», «Lu» de «luz», e com o começo-de-palavra valendo
   * contra ele nenhum nome inventado saía («Sinto muito, Ana… ops, ainda não sei seu nome», conversa 3083, 16/12/2026). O que o paciente disse e o que as ferramentas devolveram
   * seguem com o diminutivo («Fran» de «Franciara»). Ausente = o comportamento de sempre (o do Kommo).
   */
  promptSoComPalavraInteira?: boolean;
  /** Nomes que o sistema JÁ tem do paciente (nome do contato no CRM): valem como fonte (o diminutivo também). */
  nomesGravados?: readonly string[];
}

/** Tira da resposta o vocativo com um nome que não está em nenhuma fonte do turno. */
export function semVocativoInventado(
  resposta: string,
  promptDoTurno: string,
  mensagens: ReadonlyArray<MensagemDoTurno>,
  opcoes: OpcoesDoVocativo = {},
): { texto: string; removidos: string[] } {
  const doPaciente = mensagens.filter((m) => m.getType() === 'human' || m.getType() === 'tool').map((m) => textoDe(m.content));
  const gravados = (opcoes.nomesGravados ?? []).filter((n) => !!n?.trim());
  // as palavras com o diminutivo valendo: tudo, ou (prompt só com palavra inteira) o que o paciente disse, as ferramentas e os nomes gravados
  const palavras = new Set(palavrasDa(opcoes.promptSoComPalavraInteira ? [...doPaciente, ...gravados].join('\n') : [promptDoTurno, ...doPaciente, ...gravados].join('\n')));
  const doPrompt = opcoes.promptSoComPalavraInteira ? new Set(palavrasDa(promptDoTurno)) : null;
  const removidos: string[] = [];
  const texto = resposta.replace(VOCATIVO, (inteiro: string, antes: string, abertura: string, nome: string) => {
    if (nomeConhecido(nome, palavras) || doPrompt?.has(semAcento(nome))) return inteiro;
    removidos.push(nome);
    return antes + abertura;
  });
  return { texto, removidos };
}

/**
 * A «chave de som» de um nome: o que o Whisper e a grafia do perfil variam sem mudar a pessoa (Yara/Iara, Thais/Tais, Wesley/Uesley, Anna/Ana, Kelly/Cely).
 * Só serve para comparar DUAS grafias: nunca para decidir que uma palavra é nome.
 */
export function chaveDeSom(nome: string): string {
  return semAcento(nome)
    .replace(/[^a-z]/g, '')
    .replace(/ph/g, 'f')
    .replace(/h/g, '')
    .replace(/y/g, 'i')
    .replace(/w/g, 'u')
    .replace(/k/g, 'c')
    .replace(/(.)\1+/g, '$1');
}

/**
 * O nome que o paciente tem NO CADASTRO (contato do CRM) manda na grafia: a transcrição do áudio escreve «Yara» e o contato é «Iara» (conversa 3084, 16/12/2026). Toda palavra
 * da resposta, com inicial maiúscula, que SOA como o primeiro nome gravado e é escrita diferente, volta à grafia gravada. Quem soa diferente (Lia × Léa, Ana × Aline) não é tocado.
 */
export function comAGrafiaGravada(resposta: string, nomesGravados: readonly string[]): { texto: string; trocados: string[] } {
  const grafias = new Map<string, string>(); // chave de som → grafia gravada (1º nome)
  for (const completo of nomesGravados) {
    const primeiro = /^\s*(\p{L}{3,20})(?![\p{L}])/u.exec(String(completo ?? ''))?.[1];
    if (!primeiro) continue;
    const grafia = primeiro.charAt(0).toUpperCase() + primeiro.slice(1).toLowerCase();
    const chave = chaveDeSom(grafia);
    if (chave.length >= 3 && !grafias.has(chave)) grafias.set(chave, grafia);
  }
  if (!grafias.size) return { texto: resposta, trocados: [] };
  const trocados: string[] = [];
  const texto = resposta.replace(/(?<![\p{L}])\p{Lu}\p{Ll}{2,19}(?![\p{L}])/gu, (palavra) => {
    const gravada = grafias.get(chaveDeSom(palavra));
    if (!gravada || gravada === palavra) return palavra;
    trocados.push(palavra);
    return gravada;
  });
  return { texto, trocados };
}
