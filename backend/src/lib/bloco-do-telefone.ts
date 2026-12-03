/**
 * O bloco `<consulta_do_paciente>` achado SÓ pelo telefone (chave `consulta-pelo-telefone`) pode ser de OUTRA pessoa da família no mesmo WhatsApp.
 * Por isso quem decide se ele vale como «a consulta/o tratamento de quem está falando» é o CÓDIGO, não o modelo: o bloco só ganha dia, hora,
 * fisioterapeuta e a MARCA abaixo quando alguma fala do PACIENTE nesta conversa disse o primeiro nome do cadastro (`nomeConferido`).
 * Sem a marca, todas as travas de saída (comprovante, taxa, reserva sem marcar, validar, revisora) leem o prompt como se o bloco não existisse
 * (`semBlocoDoTelefoneNaoConferido`, aplicado uma vez no grafo) e, por segurança, as regex das travas só reconhecem o bloco COM a marca.
 * Sem dependências: qualquer módulo pode importar.
 */

/** Primeira linha do bloco do telefone quando o nome foi conferido. */
export const MARCA_NOME_CONFERIDO = '[nome_conferido=sim]';
/** Frase que identifica o bloco achado pelo telefone (a primeira linha de `renderPacienteDoTelefone`). */
export const FRASE_DO_BLOCO_DO_TELEFONE = 'pelo TELEFONE deste WhatsApp';

const BLOCO = /<consulta_do_paciente>([\s\S]*?)<\/consulta_do_paciente>/g;

/** O conteúdo do bloco achado pelo telefone COM a marca de nome conferido, ou '' (sem bloco, ou bloco sem a marca). */
export function blocoDoTelefoneConferido(prompt: string | null | undefined): string {
  for (const m of String(prompt ?? '').matchAll(BLOCO)) {
    if (m[1].includes(FRASE_DO_BLOCO_DO_TELEFONE) && m[1].includes(MARCA_NOME_CONFERIDO)) return m[1];
  }
  return '';
}

/** O prompt sem o bloco do telefone que NÃO tem a marca. Os outros blocos `<consulta_do_paciente>` ficam como estão. */
export function semBlocoDoTelefoneNaoConferido(prompt: string): string {
  return (prompt ?? '').replace(BLOCO, (todo, conteudo: string) =>
    conteudo.includes(FRASE_DO_BLOCO_DO_TELEFONE) && !conteudo.includes(MARCA_NOME_CONFERIDO) ? '' : todo,
  );
}

/** O conteúdo de um bloco vale como prova de consulta marcada? Bloco comum: sim. Bloco do telefone: só com a marca E com a data. */
export function blocoProvaConsulta(conteudo: string | null | undefined): boolean {
  const c = String(conteudo ?? '');
  if (!c.trim()) return false;
  if (!c.includes(FRASE_DO_BLOCO_DO_TELEFONE)) return true;
  return c.includes(MARCA_NOME_CONFERIDO) && /Há cadastro com este telefone com [^\n]*? marcada em \*\*/.test(c);
}
