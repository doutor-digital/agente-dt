/**
 * A CONDUTA da Sofia do CRM (auditoria de 17/12/2026, conta 1 = Parauapebas): quatro erros que estragam a conversa, medidos em conversas reais.
 *
 *  1. NOME INVENTADO (conversa 3083): «Sinto muito, Ana… ops, desculpe, ainda não sei seu nome» — a paciente nunca disse nome nenhum. A trava do Kommo (`vocativo-inventado.ts`) nunca
 *     rodou no CRM, e, quando rodasse com o prompt inteiro como fonte, deixaria «Ana» passar (começo de «análise»). Na 3084 a transcrição do áudio escreveu «Yara» e o contato é
 *     «Iara»: o nome gravado manda na grafia.
 *  2. MAPA DE OUTRA UNIDADE (conversa 3083): a Sofia de Parauapebas deu o endereço e o link de Marabá (do cadastro dela) e a troca de link de mapa (`link-de-mapa.ts`) pôs o de
 *     Parauapebas no lugar, duas vezes. Resolvido em `link-de-mapa.ts` (o link cadastrado de outra unidade passa); aqui só se monta a lista das outras unidades.
 *  3. PROMESSA DA EQUIPE SEM PASSAR A CONVERSA (7 de 14 respostas que citam a equipe, em 14 dias, não tinham passagem; a 3086 é uma delas): quando a resposta cita a equipe e a
 *     conversa não foi passada, o MODELO é perguntado uma vez (ferramenta `conferir_promessa_de_equipe`) se prometeu algo — quem julga é ele, não uma lista de palavras. E o que é
 *     sinal estrutural vai sem perguntar: o comprovante de pagamento (a leitura da imagem, que é do servidor, começa com «COMPROVANTE:»).
 *  4. COMPROVANTE NUNCA É «PERDIDO» (conversa 3086): a Sofia não move para «Perdido» uma conversa em que o paciente mandou comprovante (`mover_etapa` recusa) e o comprovante passa a
 *     conversa para a equipe.
 *
 * Desliga tudo com `CHATWOOT_SOFIA_CONDUTA=0` (o mesmo desenho de `CHATWOOT_SOFIA_RESGATE=0`: sem chave por unidade, nasce ligado onde a Sofia do CRM roda).
 */
import { AIMessage } from '@langchain/core/messages';
import { DynamicStructuredTool } from '@langchain/core/tools';
import { z } from 'zod';
import { comAGrafiaGravada, semVocativoInventado } from '../agent/vocativo-inventado.js';
import type { OutraUnidadeParaMapa } from '../agent/link-de-mapa.js';
import { ferramentasDoTurno } from '../agent/repeticao.js';
import type { UnidadeDaRede } from '../agent/rede-doutor-hernia.js';
import { unidadeDona } from '../agent/rede-doutor-hernia.js';
import { ehTranscricaoDeComprovante } from './pagamento-antecipado.js';
import { soODigitado } from './chatwoot-leitura-de-anexo.js';
import { escritoDe } from './chatwoot-fala-escrita.js';
import { nomeProvisorio } from './chatwoot-nome-do-paciente.js';
import type { CodigoDoMotivo } from './motivo-da-passagem.js';
import type { TravaDaResposta } from './chatwoot-trava-horario.js';
import { logger } from './logger.js';

export const ID_CONDUTA = 'chatwoot-sofia-conduta';

/** Vale em toda unidade em que a Sofia do CRM roda; `CHATWOOT_SOFIA_CONDUTA=0` desliga (sem reiniciar nada além do serviço). */
export const condutaLigada = (env: NodeJS.ProcessEnv = process.env): boolean => env.CHATWOOT_SOFIA_CONDUTA !== '0';

type FalaSimples = { role: string; content: string; digitado?: string };

// ── 1. o nome ────────────────────────────────────────────────────────────────────────────────────

export interface EntradaDoNome {
  /** a resposta do modelo (já sem as marcas internas) */
  resposta: string;
  /** o prompt COMPLETO do turno (só vale com a palavra inteira) */
  prompt: string;
  falas: readonly FalaSimples[];
  /** o que as ferramentas devolveram neste turno (busca de paciente: o nome do cadastro da franquia) */
  resultadosDasFerramentas: readonly string[];
  /** o nome do contato no CRM (provisório — `.`, emoji, telefone — não vale) */
  nomeDoContato?: string | null;
  /** o nome da própria IA («Sofia»): nunca é trocado pela grafia de um contato que soa igual («Sophia») */
  nomeDaIa?: string | null;
}

/**
 * A resposta só chama o paciente por um nome que ele disse nesta conversa, que o sistema já tem dele ou que a agenda devolveu; o resto do vocativo sai («na dúvida, sem nome»).
 * Antes disso, a grafia do nome do contato manda sobre a do áudio (Yara → Iara). O que o paciente disse conta como ele DISSE: a leitura de uma imagem (o nome de quem pagou num
 * comprovante, de um exame) não é fonte.
 */
export function guardaDoNome(a: EntradaDoNome): { texto: string; removidos: number; respelhados: number } {
  const gravados = a.nomeDoContato && !nomeProvisorio(a.nomeDoContato) ? [a.nomeDoContato] : [];
  // a grafia do cadastro só vale contra a do ÁUDIO: o que ele ESCREVEU (a fala sem a transcrição) é dele («Taís» digitada com contato «Thaís» fica «Taís»)
  const escrito = a.falas.filter((f) => f.role === 'user').map((f) => escritoDe(f)).join('\n');
  const comGrafia = comAGrafiaGravada(a.resposta, gravados, ['Sofia', a.nomeDaIa ?? ''], escrito);
  const doPaciente = soODigitado(a.falas).filter((f) => f.role === 'user').map((f) => ({ getType: () => 'human' as const, content: f.content }));
  const dasFerramentas = a.resultadosDasFerramentas.map((r) => ({ getType: () => 'tool' as const, content: r }));
  const limpa = semVocativoInventado(comGrafia.texto, a.prompt, [...doPaciente, ...dasFerramentas], { promptSoComPalavraInteira: true, nomesGravados: gravados });
  return { texto: limpa.texto, removidos: limpa.removidos.length, respelhados: comGrafia.trocados.length };
}

// ── 2. o mapa de outra unidade ───────────────────────────────────────────────────────────────────

/**
 * As OUTRAS unidades da rede, como a trava do link de mapa as lê. Ficam de fora a própria unidade, a conta que ela divide (`acailandia-resgate`) e as que dividem a MESMA equipe
 * no CRM dela (Caxias e Petrópolis): para o paciente, não são outra clínica.
 */
export function outrasUnidadesParaMapa(rede: ReadonlyArray<UnidadeDaRede>, unit: { id?: string | null; slug: string }): OutraUnidadeParaMapa[] {
  const dona = unidadeDona(unit.slug);
  const propria = rede.find((r) => r.id === unit.id || r.slug === dona);
  const minhaEquipe = propria ? (propria.contaDoCrm ?? propria.id) : null;
  return rede
    .filter((r) => r.id !== unit.id && r.slug !== dona && !(minhaEquipe && (r.contaDoCrm ?? r.id) === minhaEquipe))
    .map((r) => ({ cidade: r.cidade, endereco: r.endereco, mapa: r.mapa ?? null }));
}

// ── 3 e 4. o comprovante ─────────────────────────────────────────────────────────────────────────

/** As falas do paciente desde a última resposta nossa. */
function falasDesdeAUltimaResposta(falas: readonly FalaSimples[]): string[] {
  const saida: string[] = [];
  for (let i = falas.length - 1; i >= 0; i--) {
    const f = falas[i]!;
    if (f.role === 'assistant') break;
    if (f.role === 'user') saida.unshift(f.content);
  }
  return saida;
}

/**
 * O paciente MANDOU comprovante de pagamento? Sinal estrutural, não leitura do que ele escreveu: a leitura de foto/PDF é do servidor e começa com «COMPROVANTE:» quando a visão reconhece
 * um recibo (`[imagem do cliente]: COMPROVANTE: …`); o que o paciente digita não se passa por ela (as marcas perdem o colchete, `neutralizarMarcasDoSistema`).
 */
export const comprovanteNoUltimoTurno = (falas: readonly FalaSimples[]): boolean => falasDesdeAUltimaResposta(falas).some(ehTranscricaoDeComprovante);
/** O paciente mandou comprovante em ALGUM momento desta conversa? (para a Sofia nunca dar a conversa dele como «Perdido») */
export const comprovanteNaConversa = (falas: readonly FalaSimples[]): boolean => falas.some((f) => f.role === 'user' && ehTranscricaoDeComprovante(f.content));

export interface PassagemObrigatoria {
  motivo: string;
  codigo: CodigoDoMotivo;
}

/**
 * O que NÃO se pergunta ao modelo: o comprovante de pagamento vai para a equipe (financeiro), com a Sofia respondendo que a equipe confere. Fora: a unidade em que o CÓDIGO aceita o
 * comprovante e marca a consulta (`spineBookingRequiresPayment`, Boa Vista): ali o comprovante é o fluxo, não o desvio.
 */
export function passagemObrigatoria(a: { falas: readonly FalaSimples[]; unit: { spineBookingRequiresPayment?: boolean | null }; env?: NodeJS.ProcessEnv }): PassagemObrigatoria | null {
  if (!condutaLigada(a.env)) return null;
  if (a.unit.spineBookingRequiresPayment) return null;
  if (comprovanteNoUltimoTurno(a.falas)) return { codigo: 'valor-pagamento', motivo: 'o paciente mandou comprovante de pagamento — a equipe (financeiro) confere no extrato; a Sofia nunca confirma pagamento' };
  return null;
}

// ── 3. a promessa da equipe ──────────────────────────────────────────────────────────────────────

export const FERRAMENTA_DA_CONFERENCIA = 'conferir_promessa_de_equipe';

/**
 * A pergunta que o modelo lê no lugar da resposta reprovada. O laço TIRA a resposta do histórico (o modelo não a vê como dele), então ela vai DENTRO do resultado da ferramenta:
 * sem isso «escreva a mesma resposta de novo» seria pedir de memória e ele reescreveria do zero (e sairia sem nova conferência).
 */
export function textoDaConferencia(resposta: string): string {
  return (
    'O sistema leu a resposta abaixo, que AINDA NÃO foi enviada, e ela cita a equipe.\n\n' +
    `SUA RESPOSTA:\n«${resposta.trim().slice(0, 1500)}»\n\n` +
    'Confira com honestidade: ela PROMETE que alguém da equipe vai responder, conferir, ligar, retornar ou resolver algo? ' +
    'Se SIM — ou se quem escreve JÁ É ou JÁ FOI paciente e o assunto é pagamento, cobrança, reembolso, nota fiscal ou reclamação, ou se é uma unidade de que você não tem endereço nem WhatsApp — ' +
    'chame pausar_ia AGORA, com o motivo em uma frase, e depois escreva o recado ao paciente. ' +
    'NÃO CONTA como promessa: dizer o preço da consulta, o pagamento antecipado por Pix ou o sinal que VOCÊ mesma gera para quem está marcando (ex.: «o pagamento antecipado por Pix é R$ 250, e a equipe confere o comprovante»); ' +
    'o comprovante de pagamento o sistema já passa à equipe sozinho. ' +
    'Se NÃO promete nada, envie EXATAMENTE a resposta acima, palavra por palavra, sem mudar nada. Nunca prometa retorno da equipe sem chamar pausar_ia.'
  );
}

/**
 * A ferramenta que só o SISTEMA chama (a trava abaixo põe a chamada no lugar da resposta que cita a equipe): devolve a pergunta, com a resposta dentro. Fica FORA de
 * `montarFerramentas` e de `FERRAMENTAS_DO_CHATWOOT` de propósito: não é do canal do paciente, e o prompt não a cita.
 */
export const ferramentaDaConferencia = (): DynamicStructuredTool =>
  new DynamicStructuredTool({
    name: FERRAMENTA_DA_CONFERENCIA,
    description: 'USO DO SISTEMA: o sistema chama esta ferramenta quando a sua resposta cita a equipe. Nunca a chame por conta própria.',
    schema: z.object({ resposta: z.string().optional() }),
    func: async ({ resposta }: { resposta?: string }) => textoDaConferencia(resposta ?? ''),
  });

const semAcento = (t: string): string => t.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
/**
 * Quem a resposta pode prometer que vai retornar: a palavra SOZINHA já é gatilho («a equipe», «a atendente», «a secretária», «o gerente», «a consultora»…).
 * «Recepção», «o pessoal» e «a clínica» NÃO bastam sozinhos («confirme na recepção quando chegar» é a chegada, não promessa de retorno): só valem quando fazem a ação («a recepção vai te ligar»,
 * «o pessoal da recepção vai conferir», «a clínica irá retornar»).
 */
const QUEM_RETORNA = /\b(?:equipe|atendentes?|recepcionistas?|secretaria(?!\s+d[aeo]s?\s+(?:saude|educacao|fazenda|estado|municipio))|consultor(?:a|es|as)?|gerentes?)\b/;
const QUEM_RETORNA_SE_AGIR = /\b(?:(?:a\s+|nossa\s+|a\s+nossa\s+|alguem\s+da\s+)recepcao|o\s+(?:nosso\s+)?pessoal|(?:a\s+|nossa\s+|a\s+nossa\s+)clinica)(?:\s+d[aeo]s?\s+\w+)?\s+(?:(?:ja|logo)\s+)?(?:(?:vai|vao|ira|irao|entra|entrara|retorna|retornara|liga|ligara|avisa|avisara)\b|(?:te|lhe)\s+(?:liga|chama|avisa|retorna|responde|confere|procura|envia))/;
/** A resposta CITA quem vai retornar? Só gatilho para o modelo conferir (uma pergunta a mais: o regex antigo, só «equipe/atendente», já pega ~9 saídas da Sofia por dia antes do filtro do `pausar_ia` — 66 em 7 dias; os sinônimos novos não somaram nenhuma nessa medida): quem decide se é promessa é ele. */
export const citaAEquipe = (texto: string): boolean => {
  const t = semAcento(texto);
  return QUEM_RETORNA.test(t) || QUEM_RETORNA_SE_AGIR.test(t);
};

/**
 * A trava da resposta pronta: a resposta cita a equipe e a Sofia não chamou `pausar_ia` neste turno → UMA volta para o modelo conferir (o laço executa a ferramenta de conferência e
 * o modelo escreve de novo, passando a conversa ou mantendo a resposta). Nunca derruba a resposta: sem voltas sobrando, a que já temos sai. Desligada = null.
 */
export function criarTravaDaPromessa(d: { conversa: number; slug: string; ligada: boolean }): TravaDaResposta | null {
  if (!d.ligada) return null;
  let perguntou = false;
  return ({ texto, historico, voltasRestantes }) => {
    const seguir = { acao: 'seguir' as const, texto };
    try {
      if (perguntou || !citaAEquipe(texto)) return seguir;
      if (ferramentasDoTurno(historico).includes('pausar_ia')) return seguir;
      // uma volta para a ferramenta, uma para o `pausar_ia`, uma para o modelo escrever o recado (e a de folga conta): sem isso o laço acabaria sem resposta final
      if (voltasRestantes < 3) {
        logger.warn({ conversa: d.conversa, unit: d.slug, voltasRestantes }, `${ID_CONDUTA}: a resposta cita a equipe sem passar a conversa, mas não há voltas para conferir`);
        return seguir;
      }
      perguntou = true;
      logger.info({ conversa: d.conversa, unit: d.slug }, `${ID_CONDUTA}: a resposta cita a equipe sem passar a conversa — o modelo confere uma vez`);
      return { acao: 'consultar' as const, chamada: new AIMessage({ content: '', tool_calls: [{ id: `conferir_equipe_${Date.now()}`, name: FERRAMENTA_DA_CONFERENCIA, args: { resposta: texto }, type: 'tool_call' }] }) };
    } catch (err) {
      logger.warn({ err: String(err), conversa: d.conversa }, `${ID_CONDUTA}: a trava da promessa falhou — a resposta sai como veio`);
      return seguir;
    }
  };
}

/** Junta travas de resposta pronta: a primeira que pede outra volta vale; senão o texto passa de uma para a outra. */
export function comporTravas(...travas: ReadonlyArray<TravaDaResposta | null | undefined>): TravaDaResposta | undefined {
  const lista = travas.filter((t): t is TravaDaResposta => !!t);
  if (lista.length <= 1) return lista[0];
  return (p) => {
    let texto = p.texto;
    for (const t of lista) {
      const v = t({ ...p, texto });
      if (v.acao === 'consultar') return v;
      texto = v.texto;
    }
    return { acao: 'seguir', texto };
  };
}

// ── o que o modelo lê ────────────────────────────────────────────────────────────────────────────

/**
 * As regras de conduta que vão no fim do preâmbulo do CRM (vazio com `CHATWOOT_SOFIA_CONDUTA=0`).
 * `nomeSoDepois`: a unidade tem a regra do preço (<valor_e_horario>) e o nome só vem depois do horário (`'horario'`) ou na hora de marcar (`'marcar'`, sem agenda). A linha NOME é a
 * última coisa do prompt («vale mais que qualquer roteiro») e mandava perguntar «como posso te chamar?», contra o «NÃO pergunte o nome» do <primeiro_turno> (sênior, #882). Sem a
 * opção (as outras unidades, inclusive as da chave `nome-na-hora-de-marcar`) o texto é o de sempre, byte a byte.
 */
export function regrasDeCondutaNoPreambulo(env: NodeJS.ProcessEnv = process.env, opcoes: { nomeSoDepois?: 'horario' | 'marcar' | 'taxa' | null } = {}): string {
  if (!condutaLigada(env)) return '';
  const linhaDoNome = opcoes.nomeSoDepois
    ? `- NOME: chame o paciente só pelo nome que ELE disse nesta conversa. Não sabe? Não use nome e NÃO pergunte «como posso te chamar?»: o nome completo você pede só ${opcoes.nomeSoDepois === 'marcar' ? 'na hora de marcar' : opcoes.nomeSoDepois === 'taxa' ? 'depois do comprovante da taxa de agendamento (escolhido o horário, a mensagem seguinte é só sobre a taxa: Pix e comprovante, sem pedir nome e sem dizer que a vaga está garantida)' : 'depois que ele escolher o horário'}. Nunca escreva um palpite e nunca se corrija no meio da frase («Ana… ops»).`
    : `- NOME: chame o paciente só pelo nome que ELE disse nesta conversa. Não sabe? Não use nome — pergunte «como posso te chamar?». Nunca escreva um palpite e nunca se corrija no meio da frase («Ana… ops»).`;
  return `

# CONDUTA (vale mais que qualquer roteiro de venda)
${linhaDoNome}
- OUTRA UNIDADE: endereço, WhatsApp e mapa de outra unidade só como estão na linha DELA na lista da rede. O «Mapa» do bloco da sua unidade é SÓ da sua: nunca o mande como se fosse de outra. Unidade sem endereço nem contato na lista: diga que não tem esse dado aqui e chame pausar_ia.
- EQUIPE: sempre que você disser que a equipe vai responder, conferir, ligar ou retornar, chame pausar_ia NO MESMO TURNO. Vão direto para a equipe, sem vender nem qualificar: quem já é ou já foi paciente (ele diz, a ficha ou o histórico mostram) falando de pagamento, cobrança, reembolso, nota fiscal ou reclamação; e todo comprovante de pagamento (a equipe confere; você nunca confirma).
- COMPROVANTE de pagamento nunca é «Perdido» nem «não perturbar»: não use mover_etapa por causa dele.`;
}
