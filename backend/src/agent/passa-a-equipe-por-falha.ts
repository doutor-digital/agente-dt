/**
 * Quando o modelo está fora do ar (principal e reservas falharam), o paciente recebia "tive uma instabilidade… pode mandar de
 * novo?" e a Sofia ficava ligada nesse cartão. Medido em produção (25/11 a 02/12/2026): 120 turnos em 19.461 (0,6 %), todos com
 * esse texto e nenhuma pessoa avisada.
 *
 * CHAVE `erro-passa-a-equipe` (por unidade; env `ERRO_PASSA_A_EQUIPE_SLUGS`, padrão DESLIGADA):
 *  - `seco`      → registra «teria passado à equipe» no histórico da execução; o paciente recebe o texto de sempre e NADA é pausado;
 *  - `ligado`    → pausa a IA no cartão pelo MESMO caminho do handoff (`pausar_ia`: campo de pausa, carimbo, reativação) e
 *                  o paciente recebe a frase de passagem; se a pausa não pegar, fica o texto de sempre (nunca prometer o que não aconteceu);
 *                  com a chave `handoff-calado` TAMBÉM ligada (Salto) a frase não sai: a trava de antes de enviar a segura e deixa uma NOTA no
 *                  cartão dizendo que a IA não respondeu e que o paciente está sem resposta (`NOTA_DA_FALHA_CALADA`, pausa-equipe.ts);
 *  - `desligado` → como sempre.
 *
 * É o mesmo molde da trava de repetição (graph.ts: `trava.acao === 'passar_para_equipe'`) e do teto de gasto: pausa primeiro,
 * texto depois, e só troca o texto se a pausa pegou.
 */
import { estadoDaAutomacao, type Estado } from '../lib/automacoes-estado.js';

export const ID_ERRO_PASSA_A_EQUIPE = 'erro-passa-a-equipe';

export function erroPassaAEquipeEstado(slug: string, raw: string | undefined = process.env.ERRO_PASSA_A_EQUIPE_SLUGS): Estado {
  return estadoDaAutomacao(slug, ID_ERRO_PASSA_A_EQUIPE, raw);
}

/** O começo do passo que o vigia da rede conta (vigia-rede-banco.ts): o paciente recebe o texto da passagem, não a frase de queda. */
export const TITULO_DA_PASSAGEM_POR_FALHA = '🔁 A IA não conseguiu responder — IA pausada e conversa passada à equipe pelo código';

/**
 * O motivo que `pausar_ia` grava no campo «⬢ Motivo do handoff» (lib/motivo-handoff.ts: as regras são em ordem — fora do horário, escalonamento,
 * fechamento, pedido do lead, IA não soube). Este texto cai em «IA não soube» (`não conseguiu`) e NÃO leva palavra das regras de antes
 * («equipe», «humano», «pessoa», «pagamento», «cartão»…): por isso a causa (texto livre do erro) fica só no rastro.
 */
export const MOTIVO_DA_PASSAGEM_POR_FALHA = 'A IA não conseguiu responder agora: o modelo de IA ficou fora do ar';

export function motivoDaFalha(_causa?: string): string {
  return MOTIVO_DA_PASSAGEM_POR_FALHA;
}

export interface PassoDoRastro {
  kind: 'THINKING' | 'ERROR';
  title: string;
  payload?: unknown;
}

export interface DecisaoPorFalha {
  texto: string;
  /** A IA foi mesmo pausada e o texto é o da passagem. */
  passouAEquipe: boolean;
  passo: PassoDoRastro | null;
}

/**
 * Decide o que o paciente lê quando o modelo não respondeu — e, com a chave ligada, pausa a IA antes.
 * `pausar` é a ferramenta `pausar_ia` do turno (já presa ao cartão da conversa); sem ela não há como passar.
 * Nunca lança: erro na pausa vira o texto de sempre.
 */
export async function decidirPorFalhaDoModelo(args: {
  estado: Estado;
  origem: 'modelo-fora' | 'excecao-no-no';
  /** O que de fato falhou (nome/mensagem curta do erro, ou «o modelo não respondeu»): vai ao motivo da pausa e ao rastro. */
  causa: string;
  textoDeSempre: string;
  textoDaPassagem: string;
  pausar: ((motivo: string) => Promise<string>) | null;
  /** A caixinha de pausa do cartão está marcada (a equipe já atende)? Lida ANTES de pausar; erro na leitura = segue (pausar é idempotente). */
  equipeJaAtende?: (() => Promise<boolean>) | null;
  /**
   * A unidade tem o `handoff-calado` ligado: pelo Kommo (webhook e Salesbot) a trava de antes de enviar segura a frase e deixa a nota.
   * Só descreve o rastro e liga `registrarFalha`; quem segura a frase e escreve a nota é `travaAntesDeEnviar`.
   */
  handoffCalado?: boolean;
  /** Chamado só quando a pausa pegou: marca, para a trava de antes de enviar, que esta passagem foi por falha da IA (a nota diz o que houve). */
  registrarFalha?: (() => void) | null;
}): Promise<DecisaoPorFalha> {
  const { estado, origem, causa, textoDeSempre, textoDaPassagem, pausar, equipeJaAtende, handoffCalado, registrarFalha } = args;
  if (estado === 'desligado') return { texto: textoDeSempre, passouAEquipe: false, passo: null };

  if (estado === 'seco') {
    return {
      texto: textoDeSempre,
      passouAEquipe: false,
      passo: {
        kind: 'THINKING',
        title: '🧪 erro-passa-a-equipe (só no papel): a IA não respondeu e teria passado à equipe — o paciente recebeu o texto de sempre',
        payload: { origem, causa },
      },
    };
  }

  if (!pausar) {
    return {
      texto: textoDeSempre,
      passouAEquipe: false,
      passo: { kind: 'ERROR', title: '🔁 erro-passa-a-equipe: sem a ferramenta pausar_ia nesta unidade — saiu o texto de sempre', payload: { origem } },
    };
  }

  let atendida = false;
  try {
    atendida = equipeJaAtende ? await equipeJaAtende() : false;
  } catch {
    atendida = false;
  }
  if (atendida) {
    return {
      texto: textoDeSempre,
      passouAEquipe: false,
      passo: { kind: 'THINKING', title: '🔁 erro-passa-a-equipe: a equipe já está atendendo (cartão pausado) — não pausa de novo nem manda a frase de passagem', payload: { origem, causa } },
    };
  }

  let resultado: string;
  try {
    resultado = String(await pausar(motivoDaFalha(causa)));
  } catch (err) {
    resultado = `falhou: ${err instanceof Error ? err.message : String(err)}`;
  }
  const pausou = resultado.startsWith('OK');
  if (!pausou) {
    return {
      texto: textoDeSempre,
      passouAEquipe: false,
      passo: {
        kind: 'ERROR',
        title: '🔁 erro-passa-a-equipe: a IA não respondeu e a pausa pelo código não pegou — saiu o texto de sempre',
        payload: { origem, causa, pausa: resultado.slice(0, 300) },
      },
    };
  }
  if (handoffCalado) {
    try {
      registrarFalha?.();
    } catch {
      // a marca só troca o texto da nota; sem ela a trava ainda segura a frase e deixa a nota de sempre do handoff calado
    }
  }
  return {
    texto: textoDaPassagem,
    passouAEquipe: true,
    passo: {
      kind: 'THINKING',
      title: handoffCalado ? `${TITULO_DA_PASSAGEM_POR_FALHA} (handoff calado ligado: pelo Kommo a frase é segurada e a equipe recebe a nota)` : TITULO_DA_PASSAGEM_POR_FALHA,
      payload: { origem, causa, pausa: resultado.slice(0, 300), ...(handoffCalado ? { handoffCalado: true } : {}) },
    },
  };
}

/**
 * O texto do paciente quando a IA não respondeu. Ordem que NÃO muda com a chave desligada:
 *  1. o aviso do SINAL DE ALERTA pelo código (`passe`): a frase do passe vale — inclusive quando a pausa do alerta falha (avisou:false) e a frase
 *     fica mesmo assim (§ achado 1 do #559: antes a frase de instabilidade a trocava);
 *  2. só se ninguém pausou neste turno (nem o passe, nem o modelo antes de cair), a chave `erro-passa-a-equipe` decide — e só TROCA o texto
 *     quando a conversa de fato passou à equipe (`passouAEquipe`) E o texto ainda é o de sempre (a frase do alerta nunca é trocada).
 */
export async function textoQuandoAIANaoRespondeu(args: {
  textoDeSempre: string;
  /** O modelo chamou `pausar_ia` antes de cair? */
  modeloJaPausou: boolean;
  passe: () => Promise<{ texto: string; avisou: boolean }>;
  decidir: () => Promise<DecisaoPorFalha>;
  aoFalharOPasse?: (err: unknown) => void;
}): Promise<string> {
  let texto = args.textoDeSempre;
  let jaPausado = args.modeloJaPausou;
  try {
    const passe = await args.passe();
    texto = passe.texto;
    jaPausado = jaPausado || passe.avisou;
  } catch (err) {
    args.aoFalharOPasse?.(err);
  }
  if (jaPausado) return texto;
  const decisao = await args.decidir();
  // Só troca quando a conversa passou à equipe E o texto ainda é o de sempre: se o passe de alerta falhou 2x e deixou a frase DELE (que pode trazer
  // orientação de pronto-socorro), uma pausa comum que pegou depois não a substitui pela frase de passagem.
  return decisao.passouAEquipe && texto === args.textoDeSempre ? decisao.texto : texto;
}
