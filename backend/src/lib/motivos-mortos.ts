/**
 * Motivos de perda que a SDR ou a IA escolhem quando o caso ESTÁ ENCERRADO — insistir é spam. Os cinco do João (06/11/2026)
 * mais os de risco que o resto da casa já trata como intocáveis. "Sem condições financeiras" NÃO está aqui: a perda-ia a trata
 * como trabalhável (decisão de 02/10).
 *
 * Mora aqui (e não em `rotina-nucleo.ts`) para a Sofia do CRM perguntar à MESMA lista, sem puxar a rotina do Kommo inteira.
 */
import { normalizarNome } from './kommo-schema.js';
import { MOTIVOS_CANONICOS } from './motivos-canonicos.js';

/**
 * Sai da tabela canônica (`motivos-canonicos.ts`): as classes «encerra» e «precisa de gente», COM os aliases (as grafias de cada conta). Fica de fora
 * «Não perturbar», que a tabela já classifica como «encerra» mas que esta lista nunca teve: o lado Kommo/Sofia que a lê (rotina, recuperação da agenda,
 * resgate da Sofia) NÃO muda neste PR (a Sofia já trata «não perturbar» pela lista da equipe, `chatwoot-sofia.ts`); o lado Kommo é a fase seguinte.
 * ÚNICA diferença para a lista de antes: a grafia «Caso enviado à franquia» (alias do «Caso enviado para a franquia») agora também é morta aqui; a Sofia já a
 * tratava assim (`/caso enviado/` em `motivoSemResgate`), então só a rotina e a recuperação da agenda passam a deixar esse cartão em paz (menos ação, nunca mais).
 * O conteúdo é fixado por teste (`motivos-canonicos.test.ts`).
 */
export const MOTIVOS_MORTOS: readonly string[] = MOTIVOS_CANONICOS.filter((m) => (m.classe === 'encerra' || m.classe === 'precisa-de-gente') && m.id !== 'nao-perturbar')
  .flatMap((m) => [m.nome, ...(m.aliases ?? [])])
  .map(normalizarNome);

/** O motivo é «morto» (igualdade, como o Kommo compara)? */
export const ehMotivoMorto = (nome: string): boolean => MOTIVOS_MORTOS.includes(normalizarNome(nome));
