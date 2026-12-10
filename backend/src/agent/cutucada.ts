/**
 * A Sofia escreve a CUTUCADA depois da equipe (ver `lib/cutucada-apos-equipe.ts`).
 *
 * Diferente da régua (`follow-up.ts`): a régua lê só o que passou pelo nosso banco, onde a fala da SDR pelo celular NUNCA está. Aqui a
 * conversa vem do Kommo (paciente, Sofia e equipe, já separados), porque o assunto a retomar é justamente o da fala da equipe.
 * Depois do modelo, o texto passa pelas MESMAS travas da régua (`tratarTextoDaRegua`) e pelas regras próprias do pedido.
 */
import { HumanMessage, SystemMessage } from '@langchain/core/messages';
import type { Unit } from '@prisma/client';
import { logger } from '../lib/logger.js';
import { createChatModel, invokeChatModel, resolveModelName } from '../services/openai.service.js';
import { composeFollowUpSystemPrompt } from './prompt-composer.js';
import { carregarRede, type UnidadeDaRede } from './rede-doutor-hernia.js';
import { nomeAplicadoNaUnidade, nomeParaTextoFixo } from '../lib/nome-da-ia.js';
import { unidadeComNomeDoTurno } from '../lib/nome-da-ia-conversa.js';
import { cortarSeEstourou } from './teto-mensal.js';
import { regraDoNome, tratarTextoDaRegua } from './follow-up.js';
import { nomeApresentavel } from '../lib/nome-apresentavel.js';
import { conversaParaOModelo, porQueOTextoNaoSai, sofiaJaFalou, type Fala } from '../lib/cutucada-apos-equipe.js';

/** `transitorio`: falha de infraestrutura (modelo fora do ar, conta no teto) — não é texto reprovado e não gasta a tentativa. */
export type ResultadoDoTexto = { texto: string; conversa: string } | { texto: null; porque: string; transitorio?: boolean };

/** A instrução inteira, pura (testável): o que a mensagem precisa fazer e o que ela nunca faz. */
export function instrucaoDaCutucada(o: { conversa: string; sofiaJaFalou: boolean; ultimaDaEquipeSemTexto: boolean; nome: string | null; clinica: string; nomeIa?: string }): string {
  // `nomeIa` só chega com a chave `nome-por-turno` ligada; sem ele o texto é o de sempre, byte a byte («Sofia» fixo escondia o nome da faixa).
  const ia = o.nomeIa ?? 'Sofia';
  return `
Uma ATENDENTE HUMANA da clínica escreveu por último nesta conversa e o paciente ainda não respondeu. Você é a ${ia} e vai dar um
empurrãozinho gentil NA MESMA CONVERSA. Use a MESMA identidade que o seu prompt de sistema define para você: nome ${ia}, da ${o.clinica}.
Você NÃO é a atendente e NÃO é "da equipe": depois de uma atendente se apresentar com o nome dela, dizer "da equipe da clínica" ou "faço parte
da equipe" parece uma segunda atendente humana. Não finja ser humana; se algum dia perguntarem, siga o que o seu prompt manda.

O QUE ESTA MENSAGEM PRECISA FAZER:
- UMA mensagem só, de 1 ou 2 frases curtas (no máximo 220 caracteres).
- Retome o assunto da última fala da ATENDENTE (a pergunta que ela fez, o que ela ofereceu), sem repetir o texto dela.
- Termine com UMA pergunta simples, fácil de responder em uma palavra.
${o.sofiaJaFalou ? '- Você já falou nesta conversa: NÃO se reapresente.' : `- Você ainda não falou nesta conversa: apresente-se em poucas palavras, do jeito do seu prompt ("Aqui é a ${ia}, da ${o.clinica}") e siga.`}
${o.ultimaDaEquipeSemTexto ? '- A última fala da atendente foi um áudio ou uma imagem e você NÃO sabe o que havia nele: não invente o conteúdo. Pergunte só se o paciente conseguiu ver/ouvir o que a equipe mandou.\n' : ''}
REGRAS:
- NÃO fale de preço, valor, desconto, Pix, chave, sinal nem pagamento. Nada de "R$".
- NÃO invente fato, horário, dia, vaga, exame, profissional nem ligação. Use só o que está na conversa abaixo.
- NÃO diga que ligou, que vai ligar nem que a atendente tentou ligar, a menos que a conversa já diga isso.
- NÃO se passe pela atendente e NÃO use o nome dela: quem escreve é a ${ia}. Fale dela como "a atendente que falou com você" (nunca "nossa equipe" como se você fosse parte dela).
- NÃO cobre resposta ("você sumiu", "ainda está aí?"). Cobrança afasta. Seja leve.
- NÃO prometa guardar horário nem marque nada: esta mensagem não marca consulta.
- NÃO use saudação de turno ("bom dia", "boa tarde", "boa noite"): você não sabe a hora em que o paciente vai ler. Use só "Oi".
- NÃO use palavra de tempo relativo ("hoje", "amanhã", "ontem", "agora", "mais tarde"): a fala da atendente pode ser de outro dia e a data
  ficaria errada. Se ela ofereceu um horário, pergunte se "o horário que a atendente te ofereceu" serve, SEM repetir dia nem hora.
- PROIBIDO deixar lacuna: nada de "[valor]", "{nome}", "XXX".
${regraDoNome(o.nome)}

Responda APENAS com o texto da mensagem, sem aspas e sem explicação.

CONVERSA ATÉ AGORA:
${o.conversa}`.trim();
}

/**
 * Gera o texto. `texto: null` + `porque` quando nada sai (modelo falhou, travas, regras do pedido) — o worker registra o motivo.
 * Nunca lança: falha do modelo é "não sai agora", e o worker tenta de novo na próxima varredura (com teto de tentativas).
 */
export async function escreverCutucada(args: {
  unit: Unit;
  leadId: number;
  falas: readonly Fala[];
  tituloDoCartao: string | null;
  contato: string | null;
}): Promise<ResultadoDoTexto> {
  const { unit, leadId, falas } = args;
  try {
    if (await cortarSeEstourou(unit)) return { texto: null, porque: 'conta no teto do mês', transitorio: true };
    const ultima = falas[falas.length - 1];
    if (!ultima || !conversaParaOModelo(falas).trim()) return { texto: null, porque: 'conversa vazia' };
    const agora = new Date();
    // Chave `nome-por-turno`: a cutucada se apresenta com o nome da faixa em que esta conversa COMEÇOU (ou a de agora, se esfriou). Desligada = a mesma unidade.
    const unidadeDoTurno: Unit = await unidadeComNomeDoTurno(unit, { leadId, agora });
    const nomeIa = nomeParaTextoFixo(unit, nomeAplicadoNaUnidade(unidadeDoTurno));
    const conversa = conversaParaOModelo(falas, undefined, nomeIa !== undefined);

    const rede = await carregarRede().catch(() => [] as UnidadeDaRede[]);
    let base = '';
    try {
      base = composeFollowUpSystemPrompt(unidadeDoTurno, agora, rede);
    } catch (err) {
      logger.warn({ err: String(err), unit: unit.slug }, 'cutucada: persona indisponível, usando genérica');
    }
    const instrucao = instrucaoDaCutucada({
      conversa,
      sofiaJaFalou: sofiaJaFalou(falas),
      ultimaDaEquipeSemTexto: !ultima.texto.trim(),
      nome: nomeApresentavel(args.tituloDoCartao, args.contato),
      clinica: unit.name,
      nomeIa,
    });

    const model = createChatModel(unit, { maxTokens: 300 });
    const saida = await invokeChatModel({
      model: model as unknown as Parameters<typeof invokeChatModel>[0]['model'],
      messages: [new SystemMessage(base || 'Você é uma atendente de clínica.'), new HumanMessage(instrucao)],
      unitId: unit.id,
      traceId: null,
      modelName: resolveModelName(unit),
      provider: unit.llmProvider ?? 'openai',
    });
    const bruto = (saida as { content?: unknown })?.content;
    const texto =
      typeof bruto === 'string'
        ? bruto
        : Array.isArray(bruto)
          ? bruto.map((p) => (typeof p === 'string' ? p : ((p as { text?: string }).text ?? ''))).join('')
          : '';

    const tratado = await tratarTextoDaRegua(texto, { unit, base, contato: args.contato, rede, leadId, rotulo: 'cutucada' });
    if (!tratado) return { texto: null, porque: 'as travas da régua barraram o texto (vazamento, preço, horário inventado, tom)' };
    const reprovado = porQueOTextoNaoSai(tratado, conversa);
    if (reprovado) return { texto: null, porque: `texto reprovado: ${reprovado}` };
    return { texto: tratado, conversa };
  } catch (err) {
    logger.warn({ err: String(err), unit: unit.slug, leadId }, 'cutucada: o modelo falhou');
    return { texto: null, porque: 'o modelo falhou', transitorio: true };
  }
}
