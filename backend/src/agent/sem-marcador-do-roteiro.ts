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

const QUALQUER_CHAVE = /\{[^{}\n]{0,120}\}/gu;
const SO_NOME = /^\s*(?:fulano|beltrano|nome(?:\s+(?:do|da|dele|dela|completo|paciente|cliente))*|(?:primeiro\s+|seu\s+)?nome|paciente|cliente)\s*$/iu;
const CAPITALIZAR = '\u0001';

function ehMarcadorDeNome(chave: string): boolean {
  return SO_NOME.test(chave.slice(1, -1));
}

function tiraMarcadoresDeNome(texto: string): string {
  // [espaço ou vírgula antes]? {nome} [vírgula depois]? [espaço]?  — só a vizinhança do marcador é mexida; no começo de frase a letra seguinte vira maiúscula
  const re = /([ \t]*,[ \t]*|[ \t]+)?(\{[^{}\n]{0,120}\})([ \t]*,[ \t]*)?([ \t]*)/gu;
  const sem = texto.replace(re, (todo, _antes: string | undefined, chave: string, depois: string | undefined, _esp: string, posicao: number, inteiro: string) => {
    if (!ehMarcadorDeNome(chave)) return todo;
    const antesDele = inteiro.slice(0, posicao);
    if (antesDele === '' || /[.!?…]$/u.test(antesDele) || /\n$/.test(antesDele)) return `${antesDele === '' || /\n$/.test(antesDele) ? '' : ' '}${CAPITALIZAR}`;
    if (depois) return ', ';
    const prox = inteiro[posicao + todo.length] ?? '';
    return prox === '' || /[!?.,;:\n]/.test(prox) ? '' : ' ';
  });
  return sem.replace(new RegExp(`${CAPITALIZAR}(\\p{L})`, 'gu'), (_m, letra: string) => letra.toUpperCase()).replace(new RegExp(CAPITALIZAR, 'g'), '');
}

/** Sem as frases que têm marcador (a confirmação de uma consulta JÁ marcada). Abreviação («Dr.», «Av.») não parte a frase; as quebras de linha ficam. */
function semFrasesComMarcador(texto: string): string {
  const ficam = frasesSemAbreviacao(texto).filter((p) => !new RegExp(QUALQUER_CHAVE.source, 'u').test(p.frase));
  return juntarFrases(ficam).trim();
}

/** A confirmação que sobrou ainda diz a HORA? (sem ela o paciente não sabe quando é a consulta) */
const TEM_HORA = /\d{1,2}\s*(?:h(?![\p{L}])|:\d{2})/iu;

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
      const resto = semFrasesComMarcador(texto);
      return { texto: resto && TEM_HORA.test(resto) ? resto : null, trocou: true };
    }
    return { texto: null, trocou: true };
  }
  const sem = tiraMarcadoresDeNome(texto).trim();
  return { texto: sem || null, trocou: true };
}
