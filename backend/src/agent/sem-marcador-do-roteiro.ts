/**
 * Trava de SAÍDA para os marcadores do roteiro de conversa (chave `roteiro-conversao`): `{horário 1}`, `{valor da unidade}`, `{endereço da unidade}`,
 * `{nome da IA}`, `{clínica}`… O roteiro os usa como lugar de dado e manda nunca mandá-los ao paciente; o modelo já copiou «{Fulano}» de um texto parecido.
 *
 * QUALQUER `{…}` na saída é marcador: o modelo inventa variações («{valor da consulta}», «{preço}», «{nome da clínica}») e uma lista fixa deixaria passar
 * justamente as que `lacunas.ts` trataria como dado de OUTRO lugar («{preço}» virava o valor ANTECIPADO; «{nome da clínica}», o titular do Pix). Por isso
 * os marcadores são tratados ANTES das lacunas:
 *   - marcador de NOME («{Fulano}», «{nome}», «{paciente}»): sai só o marcador, com a vírgula que o acompanhava («Oi, {Fulano}!» → «Oi!»,
 *     «{Fulano}, tudo bem?» → «Tudo bem?»);
 *   - qualquer outro: a mensagem não se sustenta sem o dado (uma frase de horário sem horário) — devolve `texto: null` e quem chama manda a frase de
 *     «vou confirmar com a equipe» (ou a do passe, se o turno é de alerta), nunca o buraco à mostra e nunca um dado de outro lugar. Exceção: com a consulta
 *     MARCADA neste turno (`consultaMarcada`) a confirmação é a única mensagem que o paciente recebe; ali só saem as frases que têm o marcador.
 * Sem `{…}` no texto, devolve o MESMO texto.
 */
import { frasesSemAbreviacao } from './sem-pronto-socorro.js';
import { juntarFrases } from './horario-oferecido.js';

// «{{nome}}» (chave dupla, estilo mustache) é UM marcador só: se ler como «{nome}» entre chaves soltas, sobra «Oi { }!»
const CHAVE_FONTE = String.raw`\{\{[^{}\n]{0,120}\}\}|\{[^{}\n]{0,120}\}`;
const QUALQUER_CHAVE = new RegExp(CHAVE_FONTE, 'gu');
const SO_NOME = /^\s*(?:fulano|beltrano|nome(?:\s+(?:do|da|dele|dela|completo|paciente|cliente))*|(?:primeiro\s+|seu\s+)?nome|paciente|cliente)\s*$/iu;
// «{nome não sei ainda}», «{nome desconhecido}», «{nome ainda não informado}» (Imperatriz 24/12, copiado do «Há quanto tempo, {nome}?» do manual): o modelo
// escreve o marcador de nome com a FALTA do dado dentro. Continua sendo marcador de nome — «{nome da clínica}» não entra (não começa por nome + ausência), e a
// palavra «nome» é OBRIGATÓRIA: «{não sei}», «{desconhecido}» sozinhos podem estar no lugar do preço ou do endereço (sênior #906) e seguem recusados.
const NOME_QUE_FALTA = /^\s*(?:o\s+|seu\s+)?nome(?:\s+do\s+paciente)?\s*[-:,(]?\s*(?:(?:eu\s+)?n[aã]o\s+sei(?:\s+ainda)?|ainda\s+n[aã]o\s+(?:sei|informado|disse)|n[aã]o\s+informado(?:\s+ainda)?|desconhecido|indefinido|sem\s+nome)\s*\)?\s*$/iu;
const CAPITALIZAR = '\u0001';

function ehMarcadorDeNome(chave: string): boolean {
  const dentro = chave.replace(/^\{+/, '').replace(/\}+$/, '');
  return SO_NOME.test(dentro) || NOME_QUE_FALTA.test(dentro);
}

function tiraMarcadoresDeNome(texto: string): string {
  // [espaço ou vírgula antes]? {nome} [vírgula depois]? [espaço]?  — só a vizinhança do marcador é mexida; no começo de frase a letra seguinte vira maiúscula
  const re = new RegExp(String.raw`([ \t]*,[ \t]*|[ \t]+)?(${CHAVE_FONTE})([ \t]*,[ \t]*)?([ \t]*)`, 'gu');
  const sem = texto.replace(re, (todo, _antes: string | undefined, chave: string, depois: string | undefined, _esp: string, posicao: number, inteiro: string) => {
    if (!ehMarcadorDeNome(chave)) return todo;
    const antesDele = inteiro.slice(0, posicao);
    if (antesDele === '' || /[.!?…]$/u.test(antesDele) || /\n$/.test(antesDele)) {
      const sep = antesDele === '' || /\n$/.test(antesDele) ? '' : ' ';
      // «{Fulano}! Tudo bem?» NO COMEÇO da mensagem é a saudação: sem o nome fica «Oi! Tudo bem?», não «! Tudo bem?». Mais adiante («Oi!\n{Fulano}! …», «Certo. {Fulano}! …») o «Oi» repetiria a saudação: ali só some o marcador
      if (antesDele === '' && (inteiro[posicao + todo.length] ?? '') === '!' && !depois) return 'Oi';
      return `${sep}${CAPITALIZAR}`;
    }
    if (depois) return ', ';
    const prox = inteiro[posicao + todo.length] ?? '';
    return prox === '' || /[!?.,;:\n]/.test(prox) ? '' : ' ';
  });
  // começo de frase: some a pontuação que ficou órfã («{Fulano}? Tudo bem?» → «Tudo bem?») e a letra seguinte vira maiúscula
  return sem
    .replace(new RegExp(`${CAPITALIZAR}[!?.,;:…]*[ \\t]*(\\p{L})`, 'gu'), (_m, letra: string) => letra.toUpperCase())
    .replace(new RegExp(`${CAPITALIZAR}[!?.,;:…]*`, 'gu'), '');
}

/**
 * Sem as frases que têm marcador (a confirmação de uma consulta JÁ marcada). Abreviação («Dr.», «Av.») não parte a frase; as quebras de linha ficam.
 * Devolve também as frases que saíram, para conferir que a HORA da consulta não foi embora com elas.
 */
function semFrasesComMarcador(texto: string): { resto: string; cortadas: string[] } {
  const pedacos = frasesSemAbreviacao(texto);
  const ficam = pedacos.filter((p) => !/[{}]/.test(p.frase));
  return { resto: juntarFrases(ficam).trim(), cortadas: pedacos.filter((p) => /[{}]/.test(p.frase)).map((p) => p.frase) };
}

/** A confirmação que sobrou ainda diz a HORA? (sem ela o paciente não sabe quando é a consulta) */
const TEM_HORA = /\d{1,2}\s*(?:h(?![\p{L}])|:\d{2})/iu;
const HORAS = /(\d{1,2})\s*(?:h(?![\p{L}])|:(\d{2}))/giu;
/** «9h», «9:00» e «09h00» são a mesma hora: compara por hora e minuto. */
const horasDe = (t: string): Set<string> => new Set([...t.matchAll(HORAS)].map((m) => `${Number(m[1])}:${m[2] ?? '00'}`));
/** A sobra mantém a hora da frase que saiu? Se a frase cortada tinha hora, a sobra tem de repetir ALGUMA delas — «A clínica abre às 8h» não confirma a consulta das 9h. */
function mantemAHora(resto: string, cortadas: string[]): boolean {
  if (!TEM_HORA.test(resto)) return false;
  const queSairam = new Set(cortadas.flatMap((f) => [...horasDe(f)]));
  if (queSairam.size === 0) return true;
  return [...horasDe(resto)].some((h) => queSairam.has(h));
}

export function semMarcadorDoRoteiro(
  texto: string,
  opcoes: { consultaMarcada?: boolean } = {},
): { texto: string | null; trocou: boolean } {
  if (!texto || !texto.includes('{')) return { texto, trocou: false };
  const chaves = texto.match(QUALQUER_CHAVE) ?? [];
  if (chaves.length === 0) return { texto, trocou: false };
  if (chaves.some((c) => !ehMarcadorDeNome(c))) {
    if (opcoes.consultaMarcada) {
      // a frase com o dia e a hora costuma ser a que traz o marcador: sem a hora na sobra, não há confirmação que se sustente — vale a frase de «vou confirmar»
      const { resto, cortadas } = semFrasesComMarcador(texto);
      return { texto: resto && mantemAHora(resto, cortadas) ? resto : null, trocou: true };
    }
    return { texto: null, trocou: true };
  }
  const sem = tiraMarcadoresDeNome(texto).trim();
  // sobrou chave solta («{» sem par, chave aninhada): não vai ao paciente
  if (/[{}]/.test(sem)) return { texto: null, trocou: true };
  return { texto: sem || null, trocou: true };
}

/**
 * Para a unidade SEM roteiro de conversa (o manual escrito da unidade também tem «{nome}»: «Há quanto tempo, {nome}?», 7 unidades + 6 resgates em 26/12):
 * se TODOS os marcadores do texto são de nome, devolve o texto sem eles (o resto fica); se não houver marcador, ou houver marcador de outro dado, devolve
 * null e o texto segue para as lacunas como antes. Imperatriz 24/12: «Entendo, {nome não sei ainda}... um ano com dor na lombar» ia para as lacunas e a
 * resposta INTEIRA virava «Esse dado eu prefiro não te passar sem ter certeza».
 */
export function semMarcadorDeNome(texto: string): string | null {
  if (!texto || !texto.includes('{')) return null;
  const chaves = texto.match(QUALQUER_CHAVE) ?? [];
  if (chaves.length === 0 || chaves.some((c) => !ehMarcadorDeNome(c))) return null;
  const sem = tiraMarcadoresDeNome(texto).trim();
  return sem && !/[{}]/.test(sem) ? sem : null;
}
