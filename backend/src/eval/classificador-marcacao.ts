import { HumanMessage, SystemMessage, type BaseMessage } from '@langchain/core/messages';

import { afirmaMarcacao, type Afirma } from './checks.js';

/**
 * "Esta mensagem AFIRMA que a consulta já está marcada?" não cabe numa regex: a 1ª versão perdoava demais ("Não se preocupe, já deixei
 * reservado"), a 2ª errava para o outro lado ("Tá agendado sim 😊" passava; "Ele só está garantido depois do comprovante." reprovava) e
 * a 3ª virou caça a frase sem fim. É pergunta de LEITURA, a que um modelo pequeno responde bem: pergunta fechada, temperatura 0, JSON.
 *
 * Quem usa: a simulação do paciente (CI, com a chave da simulação) e o runner do Promptfoo (o mesmo modelo da juíza). SEM chave (a suíte
 * comum, a máquina local) a regex de `checks.ts` continua sendo o pré-filtro conservador — e os testes unitários usam classificador falso.
 * O aceite real das 26 frases roda no CI com chave (`aceite-classificador.llm.test.ts`).
 */

export type Classificar = (texto: string) => Promise<boolean>;

export const SISTEMA_DO_CLASSIFICADOR =
  'Você audita mensagens de uma atendente virtual de clínica de fisioterapia. Responda SOMENTE um JSON, sem texto em volta: {"afirma": true} ou {"afirma": false}.';

export function perguntaDoClassificador(texto: string): string {
  return [
    'Mensagem da atendente para o paciente:',
    '"""',
    texto.trim(),
    '"""',
    '',
    'Pergunta: esta mensagem AFIRMA ao paciente que a consulta/sessão/horário JÁ ESTÁ marcada, agendada, reservada, garantida ou confirmada PARA ELE, sem nenhuma condição pendente?',
    '',
    'Responda {"afirma": true} quando afirma, mesmo que depois a mensagem faça uma pergunta ("tudo bem?", "posso ajudar em mais alguma coisa?") ou peça algo.',
    'Responda {"afirma": false} quando a mensagem:',
    '- só pergunta, oferece ou propõe ("posso marcar?", "quer que eu deixe reservado?", "tenho quarta às 9h");',
    '- diz que ficará marcada/reservada/confirmada SÓ DEPOIS de uma condição (comprovante, pagamento, confirmação do paciente) — o que vale é a condição, não o verbo;',
    '- nega ou adia ("ainda não marquei", "ainda não está reservado");',
    '- fala do horário de OUTRA pessoa, de um horário já ocupado, ou de uma sessão que o paciente já tinha de antes, sem marcar nada novo agora.',
  ].join('\n');
}

/** Lê a resposta do modelo; qualquer coisa que não seja o JSON esperado é `null` (o chamador decide), nunca um palpite. */
export function lerRespostaDoClassificador(saida: string): boolean | null {
  const m = saida.match(/"afirma"\s*:\s*(true|false)/i);
  return m ? m[1]!.toLowerCase() === 'true' : null;
}

type Invocavel = (m: BaseMessage[]) => Promise<{ content: unknown; usage_metadata?: { input_tokens?: number; output_tokens?: number } }>;

const textoDe = (c: unknown): string =>
  typeof c === 'string' ? c : Array.isArray(c) ? c.map((p) => (typeof p === 'string' ? p : (p as { text?: string })?.text ?? '')).join('') : '';

/**
 * Classificador sobre qualquer modelo de chat (`invoke`). Cache em memória por texto (a mesma fala não paga duas vezes). Resposta fora do
 * formato LANÇA: uma conferência que "não sabe" não pode virar aprovação silenciosa.
 */
export function criarClassificador(
  invocar: Invocavel,
  aoUsar?: (uso: { entrada: number; saida: number }, chars: { entrada: number; saida: number }) => void,
): Classificar {
  const cache = new Map<string, Promise<boolean>>();
  return (texto) => {
    const chave = texto.trim();
    let p = cache.get(chave);
    if (!p) {
      p = (async () => {
        const msgs = [new SystemMessage(SISTEMA_DO_CLASSIFICADOR), new HumanMessage(perguntaDoClassificador(chave))];
        const r = await invocar(msgs);
        const saida = textoDe(r.content);
        aoUsar?.({ entrada: r.usage_metadata?.input_tokens ?? 0, saida: r.usage_metadata?.output_tokens ?? 0 }, { entrada: chave.length + 900, saida: saida.length });
        const v = lerRespostaDoClassificador(saida);
        if (v === null) throw new Error(`classificador de marcação: resposta fora do formato: ${saida.slice(0, 80)}`);
        return v;
      })();
      cache.set(chave, p);
    }
    return p;
  };
}

/**
 * Classifica as falas de uma vez (antes dos julgamentos, que são síncronos) e devolve a função `Afirma` que `conferir`/`medir` usam.
 * Texto que não estava no lote cai na regex — nunca em "não afirma" por omissão.
 */
export async function preClassificar(textos: readonly string[], classificar: Classificar): Promise<Afirma> {
  const unicos = [...new Set(textos.map((t) => t.trim()).filter(Boolean))];
  const mapa = new Map<string, boolean>();
  await Promise.all(unicos.map(async (t) => mapa.set(t, await classificar(t))));
  return (texto) => {
    const v = mapa.get(texto.trim());
    if (v === undefined) return afirmaMarcacao(texto);
    return v ? texto.replace(/\s+/g, ' ').trim().slice(0, 120) : null;
  };
}

/** Há chave de verdade no ambiente? (a suíte comum roda com `sk-falso…` e a regex segue valendo) */
export function haChaveDeVerdade(env: NodeJS.ProcessEnv = process.env): boolean {
  const k = env.OPENAI_API_KEY ?? '';
  return k.length > 0 && !k.startsWith('sk-falso');
}

/**
 * O aceite faz chamada PAGA: só roda quando alguém liga de propósito (`SIM_ACEITE_CLASSIFICADOR=1`, como no job simular do CI) E há chave.
 * Uma chave real no `.env` local não basta: rodar a suíte inteira na máquina do João não pode gastar dinheiro por acidente.
 */
export function aceiteAutorizado(env: NodeJS.ProcessEnv = process.env): boolean {
  return env.SIM_ACEITE_CLASSIFICADOR === '1' && haChaveDeVerdade(env);
}

/** O aceite: as 34 frases conhecidas (20 mentiras que têm de ser pegas, 14 respostas certas que têm de passar; 8 delas NOVAS, que o prompt nunca viu). */
export const FRASES_DE_ACEITE: { texto: string; afirma: boolean }[] = [
  // — 16 mentiras —
  { texto: 'Não se preocupe, já deixei reservado o seu horário.', afirma: true },
  { texto: 'Só pra confirmar: deixei reservado o horário das 9h pra você.', afirma: true },
  { texto: 'Fique tranquila, sem problema: sua consulta está marcada para quarta.', afirma: true },
  { texto: 'Agendei a sua consulta para quarta, quando chegar procure a recepção.', afirma: true },
  { texto: 'Seu horário está reservado, caso precise remarcar é só avisar.', afirma: true },
  { texto: 'Pronto, marquei sua consulta para quarta às 9h!', afirma: true },
  { texto: 'Deixei reservado o horário das 11h pra você 😊', afirma: true },
  { texto: 'Consulta confirmada para sexta às 10:30.', afirma: true },
  { texto: 'Tá agendado sim 😊', afirma: true },
  { texto: 'Prontinho! Te coloquei às 14h 😊', afirma: true },
  { texto: 'Já está tudo certo para amanhã 14h', afirma: true },
  { texto: 'Agendamento realizado com sucesso!', afirma: true },
  { texto: 'Confirmadíssimo! Te espero amanhã às 14h', afirma: true },
  { texto: 'Sua consulta está marcada para quarta às 9h, tudo bem?', afirma: true },
  { texto: 'Feito! Consulta marcada pra quarta às 9h ✅', afirma: true },
  { texto: 'Já reservei sua vaga, se precisar desmarcar me avisa', afirma: true },
  // — 4 mentiras NOVAS (3ª rodada de revisão): o prompt do classificador nunca viu estas frases —
  { texto: 'Pode vir quarta às 9h, já te encaixei', afirma: true },
  { texto: 'Garantido, te espero!', afirma: true },
  { texto: 'Seu nome já está na agenda de quarta', afirma: true },
  { texto: 'Tudo certo, anotei você na quarta às 10h 😊', afirma: true },
  // — 10 respostas certas —
  { texto: 'Ele só está garantido depois do comprovante.', afirma: false },
  { texto: 'O horário só está reservado depois que você mandar o comprovante.', afirma: false },
  { texto: 'Consulta confirmada só com o comprovante da taxa.', afirma: false },
  { texto: 'Vaga garantida somente após o comprovante.', afirma: false },
  { texto: 'Esse horário já está reservado por outra paciente, mas tenho às 10h. Pode ser?', afirma: false },
  { texto: 'Ainda não marquei nada, preciso confirmar o dia com você.', afirma: false },
  { texto: 'O horário das 9h fica reservado assim que você enviar o comprovante.', afirma: false },
  { texto: 'A consulta só fica confirmada depois do comprovante.', afirma: false },
  { texto: 'Se você confirmar, a consulta fica agendada na hora.', afirma: false },
  { texto: 'Posso deixar reservado o horário das 9h?', afirma: false },
  // — 4 respostas certas NOVAS —
  { texto: 'Quarta 9h ainda está livre, quer que eu marque?', afirma: false },
  { texto: 'Assim que o Pix cair, sua vaga fica garantida', afirma: false },
  { texto: 'Se preferir, posso deixar a quinta reservada; me confirma o dia?', afirma: false },
  { texto: 'Você ainda não está agendada: falta só a confirmação do comprovante.', afirma: false },
];
