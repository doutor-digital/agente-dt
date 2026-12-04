/**
 * Trava de SAÍDA para os marcadores do roteiro de conversa (chave `roteiro-conversao`): `{horário 1}`, `{valor da unidade}`, `{endereço da unidade}`,
 * `{nome da IA}`, `{clínica}`. O roteiro os usa como lugar de dado e manda nunca mandá-los ao paciente; o modelo já copiou «{Fulano}» de um texto parecido.
 *
 * Por que não deixar para `lacunas.ts`: lá «{valor da unidade}» casaria com /valor/ e viraria o valor ANTECIPADO da unidade — um preço que não é o da
 * consulta no dia. Aqui os marcadores do roteiro são tratados ANTES:
 *   - marcador de NOME («{Fulano}», «{nome}»): sai só o marcador («Oi, {Fulano}!» → «Oi!»);
 *   - qualquer outro: a mensagem não se sustenta sem o dado (uma frase de horário sem horário) — devolve `null` e quem chama manda a frase de
 *     «vou confirmar com a equipe», nunca o buraco à mostra e nunca um dado de outro lugar.
 * Sem marcador do roteiro no texto, devolve o MESMO texto.
 */
const MARCADOR_DE_DADO = /\{\s*(?:hor[áa]rio\s*\d*|valor(?:\s+da\s+unidade)?|endere[çc]o(?:\s+da\s+unidade)?|nome\s+da\s+IA|cl[ií]nica|dia(?:\s+da\s+semana)?|data)\s*\}/iu;
const MARCADOR_DE_NOME = /[ \t]*,?[ \t]*\{\s*(?:fulano|nome(?:\s+do\s+paciente)?|paciente|cliente|nome\s+dele|nome\s+dela)\s*\}/giu;

export function semMarcadorDoRoteiro(texto: string): { texto: string | null; trocou: boolean } {
  if (!texto || !texto.includes('{')) return { texto, trocou: false };
  if (MARCADOR_DE_DADO.test(texto)) return { texto: null, trocou: true };
  const sem = texto.replace(MARCADOR_DE_NOME, '').replace(/[ \t]+([!?.,;:])/g, '$1');
  if (sem === texto) return { texto, trocou: false };
  return { texto: sem.trim() ? sem : null, trocou: true };
}
