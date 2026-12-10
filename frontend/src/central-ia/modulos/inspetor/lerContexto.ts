/**
 * Lê o `requestBody` de uma chamada ao modelo e separa o que o modelo recebeu em partes: texto de sistema, mensagens e ferramentas.
 *
 * O corpo é Json livre e depende de quem gravou (ver `contratos.ts › CorpoDoContextoDoAgente`):
 *  - agente principal: `{ model, toolNames, messages: [{ role, content }] }`  → forma COMPLETA
 *  - chamada que falhou: `{ model, toolNames }`                               → sem mensagens
 *  - juiz / revisora de saída: `{ judge: true, ... }` / `{ revisora: true, ... }` → outro formato, sem contexto de conversa
 * Por isso nada aqui presume a forma: tudo é conferido, e o que não bate vira um motivo legível, nunca um erro de tela.
 */

export interface ParteDoContexto {
  papel: string;
  texto: string;
  caracteres: number;
  /** Estimativa: caracteres ÷ 4. */
  tokensAprox: number;
}

export type ContextoLido =
  | {
      tipo: 'completo';
      modelo: string | null;
      ferramentas: string[];
      sistema: ParteDoContexto[];
      mensagens: ParteDoContexto[];
    }
  | { tipo: 'sem_mensagens'; modelo: string | null; ferramentas: string[]; motivo: string }
  | { tipo: 'outro_formato'; motivo: string; chaves: string[] }
  | { tipo: 'vazio'; motivo: string };

const aproxN = (caracteres: number) => Math.ceil(caracteres / 4);
const aprox = (t: string) => aproxN(t.length);

function parte(papel: string, texto: string): ParteDoContexto {
  return { papel, texto, caracteres: texto.length, tokensAprox: aprox(texto) };
}

function ehObjeto(v: unknown): v is Record<string, unknown> {
  return v !== null && typeof v === 'object' && !Array.isArray(v);
}

export function lerContexto(requestBody: unknown): ContextoLido {
  if (requestBody == null) return { tipo: 'vazio', motivo: 'Esta chamada não guardou o corpo da requisição.' };
  const corpo = typeof requestBody === 'string' ? tentarJson(requestBody) : requestBody;
  if (!ehObjeto(corpo)) return { tipo: 'outro_formato', motivo: 'O corpo gravado não é um objeto JSON.', chaves: [] };

  const modelo = typeof corpo.model === 'string' ? corpo.model : null;
  const ferramentas = Array.isArray(corpo.toolNames) ? corpo.toolNames.filter((x): x is string => typeof x === 'string') : [];

  if (!Array.isArray(corpo.messages)) {
    if (corpo.judge === true) return { tipo: 'outro_formato', motivo: 'Chamada do avaliador de conversas (juiz): não carrega o contexto de uma conversa.', chaves: Object.keys(corpo) };
    if (corpo.revisora === true) return { tipo: 'outro_formato', motivo: 'Chamada da revisora de saída: guarda só os identificadores, não o texto enviado.', chaves: Object.keys(corpo) };
    if (modelo) return { tipo: 'sem_mensagens', modelo, ferramentas, motivo: 'Só o modelo e os nomes das ferramentas foram gravados. É o que acontece quando a chamada falhou antes de voltar uma resposta.' };
    return { tipo: 'outro_formato', motivo: 'O corpo não tem a lista de mensagens.', chaves: Object.keys(corpo) };
  }

  const sistema: ParteDoContexto[] = [];
  const mensagens: ParteDoContexto[] = [];
  for (const m of corpo.messages) {
    if (!ehObjeto(m)) continue;
    const papel = typeof m.role === 'string' ? m.role : 'desconhecido';
    const texto = typeof m.content === 'string' ? m.content : JSON.stringify(m.content ?? '', null, 2);
    (papel === 'system' ? sistema : mensagens).push(parte(papel, texto));
  }
  return { tipo: 'completo', modelo, ferramentas, sistema, mensagens };
}

function tentarJson(t: string): unknown {
  try {
    return JSON.parse(t);
  } catch {
    return t;
  }
}

export interface FatiaDoTamanho {
  chave: 'sistema' | 'mensagens' | 'ferramentas';
  rotulo: string;
  caracteres: number;
  tokensAprox: number;
}

/**
 * Tamanho de cada parte. Ferramentas: só os NOMES foram gravados (o esquema de parâmetros que o modelo recebe de verdade
 * não está no registro), então o tamanho delas aqui é um piso, não o valor real — a tela avisa.
 */
export function tamanhoDasPartes(c: Extract<ContextoLido, { tipo: 'completo' }>): FatiaDoTamanho[] {
  const car = (ps: ParteDoContexto[]) => ps.reduce((t, p) => t + p.caracteres, 0);
  const nomes = c.ferramentas.join(', ');
  const fatias: FatiaDoTamanho[] = [
    { chave: 'sistema', rotulo: 'Texto de sistema', caracteres: car(c.sistema), tokensAprox: aproxN(car(c.sistema)) },
    { chave: 'mensagens', rotulo: 'Mensagens', caracteres: car(c.mensagens), tokensAprox: aproxN(car(c.mensagens)) },
    { chave: 'ferramentas', rotulo: 'Ferramentas (só os nomes)', caracteres: nomes.length, tokensAprox: aprox(nomes) },
  ];
  return fatias;
}
