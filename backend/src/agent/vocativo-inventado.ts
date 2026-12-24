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
   * Modo do CRM: o nome só vale com a PALAVRA INTEIRA, em qualquer fonte (o prompt, o que o paciente disse, o que a ferramenta devolveu). O prompt do CRM tem milhares de palavras: «Ana» é
   * começo de «análise», «Lu» de «luz»; e «tomo analgésico» do paciente dá o mesmo («Ana» de «analgésico»). Única exceção: o diminutivo («Fran», «Lu») de um nome ESCRITO COM INICIAL
   * MAIÚSCULA pelo paciente, pelo cadastro ou pela ferramenta («Franciara», «Luciana»). Ausente = o comportamento de sempre (o do Kommo).
   */
  promptSoComPalavraInteira?: boolean;
  /** Nomes que o sistema JÁ tem do paciente (nome do contato no CRM): valem como fonte (o diminutivo também). */
  nomesGravados?: readonly string[];
}

/**
 * As palavras que são NOME PRÓPRIO no texto (sem acento, minúsculas): com inicial maiúscula no MEIO da frase. A 1ª palavra da frase tem maiúscula por ser a 1ª («Analgésico não
 * resolve mais» não prova «Ana»): só conta quando é a frase inteira («Luciana») ou vem junto de outra palavra com maiúscula («Luciana Souza»).
 */
function palavrasComInicialMaiuscula(fonte: string): string[] {
  const nomes: string[] = [];
  for (const frase of fonte.split(/(?<=[.!?…])\s+|\n+/)) {
    const palavras = frase.split(/\s+/).map((p) => p.replace(/^[^\p{L}]+|[^\p{L}]+$/gu, '')).filter(Boolean);
    palavras.forEach((p, i) => {
      if (!/^\p{Lu}\p{Ll}{2,}$/u.test(p)) return;
      if (i === 0 && palavras.length > 1 && !/^\p{Lu}/u.test(palavras[1]!)) return;
      nomes.push(semAcento(p));
    });
  }
  return nomes;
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
  const removidos: string[] = [];
  if (opcoes.promptSoComPalavraInteira) {
    const fontes = [...doPaciente, ...gravados].join('\n');
    const inteiras = new Set([...palavrasDa(promptDoTurno), ...palavrasDa(fontes)]);
    const proprios = new Set(palavrasComInicialMaiuscula(fontes));
    const texto = resposta.replace(VOCATIVO, (inteiro: string, antes: string, abertura: string, nome: string) => {
      const n = semAcento(nome);
      // inteira em qualquer fonte, ou diminutivo de um nome próprio que o paciente/o cadastro/a ferramenta escreveram (nunca de palavra comum em minúscula)
      if (NAO_E_NOME.has(n) || inteiras.has(n) || nomeConhecido(nome, proprios)) return inteiro;
      removidos.push(nome);
      return antes + abertura;
    });
    return { texto, removidos };
  }
  const palavras = new Set(palavrasDa([promptDoTurno, ...doPaciente, ...gravados].join('\n')));
  const texto = resposta.replace(VOCATIVO, (inteiro: string, antes: string, abertura: string, nome: string) => {
    if (nomeConhecido(nome, palavras)) return inteiro;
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
 * O nome que o paciente tem NO CADASTRO (contato do CRM) manda na grafia: a transcrição do áudio escreve «Yara» e o contato é «Iara» (conversa 3084, 16/12/2026). O NOME NO VOCATIVO da resposta que SOA como o primeiro nome gravado e é escrita diferente, volta à grafia gravada. Quem soa diferente (Lia × Léa, Ana × Aline) não é tocado.
 */
export function comAGrafiaGravada(resposta: string, nomesGravados: readonly string[], protegidos: readonly string[] = [], escritoPeloPaciente = ''): { texto: string; trocados: string[] } {
  const grafias = new Map<string, string>(); // chave de som → grafia gravada (1º nome)
  for (const completo of nomesGravados) {
    const primeiro = /^\s*(\p{L}{3,20})(?![\p{L}])/u.exec(String(completo ?? ''))?.[1];
    if (!primeiro) continue;
    const grafia = primeiro.charAt(0).toUpperCase() + primeiro.slice(1).toLowerCase();
    const chave = chaveDeSom(grafia);
    if (chave.length >= 3 && !grafias.has(chave)) grafias.set(chave, grafia);
  }
  if (!grafias.size) return { texto: resposta, trocados: [] };
  // o nome da própria IA («Sofia» para o contato «Sophia») nunca é trocado; o que o paciente ESCREVEU também não (a grafia dele é a dele; só a do áudio vem do reconhecedor de voz)
  const intocaveis = new Set([...protegidos.map((n) => semAcento(n)), ...(semAcento(escritoPeloPaciente).match(/[a-z]+/g) ?? [])]);
  const trocados: string[] = [];
  // só o VOCATIVO: o nome depois de vírgula («…por aqui, Yara!») ou de «Oi»/«Olá»/«Prazer». «Dra. Taís», «a Sofia» e nome no meio da frase não são tocados
  const VOCATIVO_DA_GRAFIA = /(?<=,\s+|(?:^|[\s.!?…])(?:Oi|Oie|Olá|Ola|Prazer)\s+)(\p{Lu}\p{Ll}{2,19})(?=\s*[!?,.…—–]|\s+\p{Extended_Pictographic}|\s*$)/gu;
  const texto = resposta.replace(VOCATIVO_DA_GRAFIA, (palavra) => {
    const gravada = grafias.get(chaveDeSom(palavra));
    // só a ACENTUAÇÃO muda («Joao» no perfil, «João» na fala certa da Sofia): não é grafia errada, é perfil sem acento
    if (!gravada || gravada === palavra || semAcento(gravada) === semAcento(palavra) || intocaveis.has(semAcento(palavra))) return palavra;
    trocados.push(palavra);
    return gravada;
  });
  return { texto, trocados };
}
