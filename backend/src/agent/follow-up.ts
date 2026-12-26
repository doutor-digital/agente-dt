import { HumanMessage } from '@langchain/core/messages';
import { sistemaComCache } from '../lib/system-com-cache.js';
import { prisma } from '../lib/prisma.js';
import { logger } from '../lib/logger.js';
import { createChatModel, invokeChatModel, resolveModelName } from '../services/openai.service.js';
import { composeFollowUpSystemPrompt, fraseDePrecoComSinal, sinalDaUnidade } from './prompt-composer.js';
import { carregarRede, semDraSofiaNaDH, type UnidadeDaRede } from './rede-doutor-hernia.js';
import { unidadeComNomeDoTurno } from '../lib/nome-da-ia-conversa.js';
import { nomeAplicadoNaUnidade, nomeNaIntencao } from '../lib/nome-da-ia.js';
import { extrairBotoes } from '../lib/botoes.js';
import type { Unit } from '@prisma/client';
import { aplicarGuardrail } from './guardrail.js';
import { registrarDaSaudacao } from './saudacao-pela-hora.js';
import { registrarDoDia } from './dia-da-semana-pela-data.js';
import { semEmojiDaUnidade } from './emoji-da-unidade.js';
import { regrasEnsinadasParaATrava } from './sem-promessa-de-reembolso.js';
import { ofertaDoLead } from '../lib/disparo/oferta.js';
import { explicarVazamento } from '../services/vazamento.js';
import { verificarSaida } from '../lib/verificar-saida.js';
import { semDiminutivo } from '../lib/sem-diminutivo.js';
import { semIntimidade } from '../lib/sem-intimidade.js';
import { nomeEstaNaFonte, semNomeDeProfissional } from '../lib/nome-do-profissional.js';
import { JANELA_FALAS, LIMITE_TENTATIVAS, pedeNome } from './repeticao.js';
import { cortarSeEstourou } from './teto-mensal.js';
import { agendamentoDoVinculo, reservaAfirmada } from './reserva-sem-marcar.js';
import { fusoDaUnidade, partesNoFuso } from '../lib/fuso.js';
import { acharCumprimentoForaDeHora, cumprimentoQueServeAHora, type Cumprimento } from '../lib/revisora-de-saida.js';
import { horariosOferecidos, horariosQueJaPassaram, perguntaTurnoSemHorario } from './horario-oferecido.js';
import { agoraLocalISO } from './consulta-que-passou.js';
import { REGRA_SEM_ANTECIPADO, intencaoDoDegrauParaAUnidade, unidadeSemAntecipado } from './pagamento-da-unidade.js';
import { createKommoClient } from '../services/kommo.service.js';
import { nomeApresentavel, semNomeDoPerfil } from '../lib/nome-apresentavel.js';
import { intencaoSemPromessa } from './sem-promessa-de-retorno.js';

/**
 * A régua dizendo "deixo um horário guardado pra você" sem consulta nenhuma.
 *
 * A trava "reservado sem marcar" (PR #87) mora no grafo da conversa; a régua gera o texto por fora dele e
 * seguia livre: em 14 dias (06–20/10/2026), 47 de 3.530 degraus afirmaram reserva que não existia —
 * "Deixo guardado um horário na sexta pra você" (Teresinha, Boa Vista 20951523, 20/10 08:12),
 * "Seu horário de quinta às 13h fica guardado esperando por você", "deixei dois horários guardados pra
 * quinta". Paciente que lê isso acha que tem consulta e não volta pra marcar.
 *
 * Devolve o trecho que promete, ou `null`. Consulta de verdade no vínculo com a franquia libera (a
 * régua de quem tem consulta pode falar dela). O detector é o mesmo da trava: oferta, pergunta e
 * condição ("quando quiser, deixo um horário guardado") não contam.
 */
export async function reservaFalsaNoDegrau(
  texto: string,
  args: { unitId: string; leadId: number; fuso: string },
  vinculo: (unitId: string, leadId: number, fuso: string) => Promise<string | null> = agendamentoDoVinculo,
): Promise<string | null> {
  const promessa = reservaAfirmada(texto);
  if (!promessa) return null;
  if (await vinculo(args.unitId, args.leadId, args.fuso)) return null;
  return promessa.trecho;
}

/**
 * A régua oferecendo dia e hora sem consultar a agenda — ela gera o texto por fora das ferramentas, então qualquer
 * horário que cita é inventado. Bebedouro, 22/10/2026 11:04 (lead 6564047, sem resposta desde 07:23): "tenho
 * horário terça às 14h ou quarta às 10h" — ocupados nas duas semanas possíveis (Sandra/Norman, Agenor/Ivonete). O
 * prompt já proíbe ("NÃO invente horário"); o modelo inventou assim mesmo.
 *
 * Devolve os horários citados, ou `null`. Quem tem consulta no vínculo com a franquia pode ouvir o horário dela.
 * "Quer que eu veja os horários de quinta?" não é oferta (sem hora) e sai.
 */
export async function horarioInventadoNoDegrau(
  texto: string,
  args: { unitId: string; leadId: number; fuso: string },
  vinculo: (unitId: string, leadId: number, fuso: string) => Promise<string | null> = agendamentoDoVinculo,
  agora: Date = new Date(),
): Promise<string | null> {
  const ofertas = horariosOferecidos(texto, agoraLocalISO(args.fuso, agora));
  if (ofertas.length === 0) return null;
  // só o horário da própria consulta é liberado; outro dia ou hora é oferta inventada mesmo com consulta (achado do Codex)
  const consulta = await vinculo(args.unitId, args.leadId, args.fuso);
  const inventadas = ofertas.filter(
    (o) => !consulta || o.hora !== consulta.slice(11, 16) || (o.data !== null && o.data !== consulta.slice(0, 10)),
  );
  return inventadas.length ? inventadas.map((o) => `${o.data ?? 'sem data'} ${o.hora}`).join(', ') : null;
}

export interface FollowUpArgs {
  unitId: string;
  leadId: number;
  conversationId: string;
  intencao: string;
  ultimoDegrau: boolean;
  /** Título do cartão (a régua lê de graça na listagem das etapas): é dele que sai o nome do paciente. */
  tituloDoCartao?: string | null;
  /** Chave `follow-up-um-cerebro`: o motivo por que o texto anterior deste degrau foi recusado (`texto-recusado:<motivo>`); só na nova tentativa. */
  evitar?: string | null;
  /** O degrau é da escada de pagamento (a consulta JÁ está marcada): a nova tentativa não oferece ver horários. */
  escadaDePagamento?: boolean;
  /** o modelo RESPONDEU e nada passou pelas travas da régua (inclui resposta vazia: a chamada foi paga do mesmo jeito). O retorno é `null` como nos outros casos (modelo fora do ar, teto do mês…): é isto que os separa. */
  aoBarrar?: (motivo: MotivoDaBarrada) => void;
}

/** Qual trava barrou, nas chaves que `instrucaoParaEvitar` entende (vai para o modelo na nova tentativa da escada). */
export type MotivoDaBarrada = 'tamanho' | 'bastidor' | 'promessa-de-vaga' | 'hora-errada' | 'preco-ou-lacuna';

/**
 * A linha da instrução sobre o NOME (item 15 da lista da rede, 21/10/2026). O modelo só vê a conversa; o nome
 * certo é o do título do cartão ou, sem ele, o do perfil do WhatsApp quando parece nome próprio
 * (`nomeApresentavel`). Sem nome bom, a régua não chama ninguém pelo nome.
 */
export function regraDoNome(nome: string | null): string {
  return nome
    ? `- Se chamar o paciente pelo nome, use só "${nome}". Nenhum outro nome, apelido ou nome de perfil.`
    : '- NÃO chame o paciente pelo nome nem por apelido: não sabemos como ele se chama. Cumprimente sem nome ("Oi!").';
}

async function historico(conversationId: string, limite = 12): Promise<{ texto: string; pedidosDeNome: number; falasDaIa: FalaDaIa[] }> {
  // Lê a mesma janela que o agente usa para contar os pedidos de nome (JANELA_FALAS); o texto vai só com as últimas.
  const msgs = await prisma.message.findMany({
    where: { conversationId },
    orderBy: { createdAt: 'desc' },
    take: Math.max(limite, JANELA_FALAS),
    select: { role: true, content: true, createdAt: true },
  });
  msgs.reverse();
  return {
    // as falas da Sofia com o INSTANTE em que foram ditas: «amanhã às 10h» e «terça» se leem a partir daí, não de hoje (`ofertaVigente`)
    falasDaIa: msgs.slice(-limite).filter((m) => m.role !== 'user').map((m) => ({ texto: m.content, em: m.createdAt })),
    texto: msgs
      .slice(-limite)
      .map((m) => `${m.role === 'user' ? 'PACIENTE' : 'VOCÊ'}: ${m.content}`)
      .join('\n'),
    // A régua também pedia o nome ("Posso saber seu nome pra te ajudar?") a quem já tinha ignorado o pedido.
    pedidosDeNome: msgs.filter((m) => m.role === 'assistant' && pedeNome(m.content)).length,
  };
}

/** O guardrail da régua: com a oferta do disparo que o paciente recebeu (se houver), e se ele RECUSA o degrau (preço, lacuna, clínico). */
export function guardrailDaRegua(tratado: string, unit: Unit, ofertaDaCampanha: string | null, regrasEnsinadas: ReadonlyArray<string> = []) {
  const guard = aplicarGuardrail(tratado, unit, { ofertaDaCampanha, regrasEnsinadas });
  return { guard, recusou: guard.triggered.some((t) => /^(lacuna|preco|clinico):/.test(t)) };
}

/**
 * Unidade sem pagamento antecipado (Timbó): os degraus da régua são genéricos e alguns falam de Pix, de pagar antes e
 * de desconto ("oferecendo o antecipado de R$ 150"). Aqui a regra da unidade vence o degrau. Vazio nas demais.
 */
export function regraDePagamento(unit: Pick<Unit, 'acceptsAdvancePayment' | 'spineBookingRequiresPayment'> & { sinalPixCentavos?: number | null; sourceProdutos?: string | null; systemPrompt?: string | null }): string {
  if (unidadeSemAntecipado(unit)) {
    return `\n- ${REGRA_SEM_ANTECIPADO} Se o objetivo acima falar de Pix, de pagar antes ou de desconto, ignore essa parte.`;
  }
  // Sofia 2.0: unidade com sinal por Pix. A régua é só texto (não gera o link): nada de chave, de "antecipado" nem de valor inventado.
  const sinal = sinalDaUnidade(unit);
  if (sinal) {
    return (
      `\n- Nesta unidade não existe chave Pix nem "pagamento antecipado". A consulta é ${fraseDePrecoComSinal(sinal)}. ` +
      'NUNCA escreva uma chave Pix nem diga que a equipe envia a chave. Se o paciente quiser garantir a vaga com o sinal, diga que você envia o Pix do sinal em seguida, ' +
      'quando ele escolher o horário. Se o objetivo acima falar de chave Pix ou de valor antecipado, ignore essa parte.'
    );
  }
  return '';
}

/**
 * O que acontece com o texto que o modelo escreveu antes de ele poder sair numa mensagem AUTOMÁTICA (régua e cutucada): limpeza,
 * travas de tom, vazamento, reserva e horário inventados, guardrail de preço/lacuna. `null` = nada sai (o motivo vai para o log).
 * Extraída de `runAgentFollowUp` sem mudar uma linha do comportamento: a cutucada depois da equipe passa pelas MESMAS travas.
 */
export async function tratarTextoDaRegua(
  texto: string,
  args: { unit: Unit; base: string; contato: string | null; rede: UnidadeDaRede[]; leadId: number; rotulo: string; aoBarrar?: (motivo: MotivoDaBarrada) => void },
): Promise<string | null> {
  const { unit, base, contato, rede } = args;
  // A régua sai pelo Salesbot, sem botões: a linha [[botoes: …]] da regra global
  // vazou como texto em Taubaté (12/09/2026). Aqui ela só é removida.
  // "Dra. Sofia" → "Sofia" nas clínicas Doutor Hérnia (decisão do João, 21/10) — ver rede-doutor-hernia.ts.
  const limpo = semDraSofiaNaDH(extrairBotoes(texto).texto.replace(/^["']|["']$/g, ''), unit, rede);
  const barrar = (motivo: MotivoDaBarrada): null => {
    args.aoBarrar?.(motivo);
    return null;
  };
  if (!limpo || limpo.length > 600) return barrar('tamanho');

  // A régua não passava pelo guardrail: ia do modelo direto pro Kommo, sem
  // checagem de preço nem de lacuna. Aqui ela passa — e com uma diferença do
  // caminho da conversa: quando o guardrail precisa RECUSAR (preço fora do
  // catálogo, lacuna que não deu pra preencher, regra clínica), a régua
  // simplesmente não sai. Mensagem de reengajamento que diz "deixa eu
  // confirmar" não reengaja ninguém — é melhor o silêncio e o próximo degrau.
  // As travas de tom (diminutivo, intimidade) valem aqui igual à conversa: a régua é
  // justamente onde mora a despedida, que é onde o tom escorrega. `tratado` tem de ser
  // o que retorna no fim — devolver `limpo` traria o texto cru de volta e anularia tudo.
  // A régua não tem agenda: nome de profissional aqui só pode ter vindo do histórico, de uma
  // consulta que talvez já tenha passado (08/10/2026, cartão 28088906). Sai — a não ser que a
  // própria ficha da unidade o cite.
  // Nome de perfil que não é nome ("Oi, Tricolor!") sai mesmo que o modelo o copie do histórico.
  const tratado = semNomeDoPerfil(
    semNomeDeProfissional(semIntimidade(semDiminutivo(limpo)), nomeEstaNaFonte(base)).texto,
    contato,
  );
  // Bastidor (anotação para a equipe, raciocínio, "o paciente…") nunca sai na régua — ver services/vazamento.ts.
  const vazou = verificarSaida(tratado).vazamento;
  if (vazou) {
    logger.warn(
      { unit: unit.slug, leadId: args.leadId, tipo: vazou.tipo, trecho: vazou.trecho },
      `${args.rotulo}: ${explicarVazamento(vazou)} — nada enviado`,
    );
    return barrar('bastidor');
  }
  // "Deixo um horário guardado pra você" sem consulta: silêncio e o próximo degrau, como no vazamento.
  const reservaFalsa = await reservaFalsaNoDegrau(tratado, { unitId: unit.id, leadId: args.leadId, fuso: fusoDaUnidade(unit) });
  if (reservaFalsa) {
    logger.warn(
      { unit: unit.slug, leadId: args.leadId, trecho: reservaFalsa },
      `${args.rotulo}: disse que deixou horário reservado e não há consulta — nada enviado`,
    );
    return barrar('promessa-de-vaga');
  }
  // Dia e hora oferecidos sem consulta: a régua não vê a agenda, então é inventado — silêncio e o próximo degrau.
  const inventado = await horarioInventadoNoDegrau(tratado, { unitId: unit.id, leadId: args.leadId, fuso: fusoDaUnidade(unit) });
  if (inventado) {
    logger.warn(
      { unit: unit.slug, leadId: args.leadId, horarios: inventado, texto: tratado },
      `${args.rotulo}: ofereceu horário sem consultar a agenda — nada enviado`,
    );
    return barrar('hora-errada');
  }
  // A régua também fala com quem recebeu o disparo de campanha: o R$ da oferta dele não pode virar o da ficha (o bug do R$ 150).
  const oferta = await ofertaDoLead(unit.id, args.leadId).catch((err) => {
    logger.warn({ err: String(err), unit: unit.slug, leadId: args.leadId }, `${args.rotulo}: ofertaDoLead falhou — guardrail segue só com a ficha`);
    return null;
  });
  const { guard, recusou } = guardrailDaRegua(tratado, unit, oferta?.oferta ?? null, await regrasEnsinadasParaATrava(unit));
  if (recusou) {
    logger.warn(
      { unit: unit.slug, leadId: args.leadId, motivos: guard.triggered, texto: tratado },
      `${args.rotulo}: guardrail barrou o degrau — nada enviado`,
    );
    return barrar('preco-ou-lacuna');
  }
  // O guardrail da régua não recebe lastro de data (buscá-lo seria uma consulta nova ao banco): a chave `dia-da-semana-pela-data` NÃO troca aqui, só anota `data_sem_lastro` (ver dia-da-semana-lastro.ts).
  // a troca da saudação pela hora e a do dia da semana pela data não contam como `rewritten` (guardrail.ts), mas o texto delas vale aqui; anotam (códigos, par e data, por cartão), no seco e no ligado
  if (guard.saudacao) registrarDaSaudacao(unit, args.leadId, guard.saudacao);
  for (const d of guard.diaDaSemana?.decisoes ?? []) registrarDoDia(unit, args.leadId, d);
  // Chave `emoji-da-unidade`: a régua também fala com a unidade que proíbe emoji (o filtro vem por último, sobre o texto que sai).
  return semEmojiDaUnidade(guard.rewritten || guard.saudacao?.trocou || guard.diaDaSemana?.decisoes.some((d) => d.trocou) ? guard.text : tratado, unit).texto;
}

/**
 * A linha da nova tentativa, que depende do MOTIVO da recusa e do TIPO de degrau:
 *  - escada de pagamento: a consulta já está marcada; nada de «ver os horários». O prazo para pagar (a véspera da consulta) é o que a intenção pede e continua valendo;
 *  - último degrau: o prompt manda NÃO fazer pergunta, então a nova tentativa também não oferece nada em forma de pergunta;
 *  - os demais: retoma pelo que o paciente contou e pergunta se quer que você veja os horários.
 */
export function instrucaoParaEvitar(rotulo: string, contexto: { ultimoDegrau?: boolean; escadaDePagamento?: boolean } = {}): string {
  const o: Record<string, string> = {
    'data-errada': 'uma data',
    'hora-errada': 'um horário',
    'dia-da-semana': 'um dia da semana',
    'promessa-de-vaga': 'uma vaga ou um horário disponível',
    'endereco-outro': 'um endereço ou cidade',
    'link-de-fora': 'um link',
    'preco-ou-lacuna': 'um preço ou um dado que você não tem, ou deixava uma lacuna',
  };
  // barradas da trava da régua que não são «afirmar dado»
  const frases: Record<string, string> = {
    bastidor: 'trazia bastidor (anotação para a equipe ou raciocínio) em vez de só a mensagem ao paciente',
    tamanho: 'vinha vazia ou longa demais (o limite é 600 caracteres)',
  };
  const motivo = rotulo.replace(/^texto-recusado:/, '');
  const porque = `Sua tentativa anterior foi descartada porque ${frases[motivo] ?? `afirmava ${o[motivo] ?? 'um dado que você não tem'}`}.`;
  // erro de FORMA (bastidor, tamanho): pede a mesma mensagem, limpa — sem mudar o que o degrau tem de fazer
  if (frases[motivo]) return `${porque} Escreva só a mensagem ao paciente, curta.${contexto.ultimoDegrau ? ' Não faça pergunta.' : ''}`;
  if (contexto.escadaDePagamento) {
    return `${porque} A consulta deste paciente JÁ está marcada: não ofereça ver horários. Fale só da consulta marcada e do prazo para pagar (a véspera da consulta); não cite outra data, outro horário, dia da semana, endereço, link nem vaga.${contexto.ultimoDegrau ? ' Não faça pergunta.' : ''}`;
  }
  const proibido = 'Não cite data, horário, dia da semana, endereço, link nem vaga.';
  if (contexto.ultimoDegrau) return `${porque} ${proibido} Retome só pelo que o paciente contou, despeça-se com a porta aberta e NÃO faça pergunta.`;
  return `${porque} ${proibido} Retome só pelo que o paciente contou e pergunte se ele quer que você veja os horários.`;
}

/**
 * O FOLLOW-UP COM CONTEXTO (bateria de 21/12/2026: 3 de 15 follow-ups da amostra erravam; João: «a IA agora é um cérebro operante que manda os follow-ups»).
 * Os três erros medidos, todos de contexto que a régua não tinha:
 *  1. Rio Verde, 08:03: «Te desejo uma ótima noite» — o prompt da régua tinha a DATA de hoje, não a HORA. Agora a hora local da unidade vai na instrução.
 *  2. Rio Verde: a Sofia já tinha oferecido 07:00 ou 14:30 e o follow-up voltou a perguntar «manhã ou tarde?».
 *  3. Balsas: o paciente mandou áudio que a Sofia não ouviu e ela pediu para escrever; o follow-up perguntou «manhã ou tarde?» em vez de retomar o pedido.
 * `contextoDoFollowUp` lê a conversa (pura) e devolve as linhas que entram nas REGRAS; `deslizeDoFollowUp` confere o texto pronto e pede UMA nova tentativa (só uma; nunca devolve null por isso).
 */
export interface ContextoDoFollowUp {
  /** «08:03» na hora da unidade. */
  horaLocal: string;
  /** A mesma hora, em números (para a janela do cumprimento). */
  hora: number;
  min: number;
  /** O cumprimento que serve a esta hora (mesma tabela da revisora de saída). */
  cumprimento: Cumprimento;
  /** A Sofia já ofereceu dia/hora nesta conversa. */
  jaOfereceuHorarios: boolean;
  /** A última fala da Sofia pediu para ele escrever/repetir um áudio ou arquivo que ela não ouviu/abriu. */
  pedidoDeAudioPendente: boolean;
  /** A consulta JÁ está marcada (degrau da escada de pagamento): os horários de antes foram ESCOLHIDOS, não estão em oferta. */
  consultaMarcada: boolean;
}

const FALA_DE_AUDIO = /(?<!\p{L})(?:[áa]udios?|arquivos?|anexos?|grava[cç][aã]o)(?!\p{L})/iu;
/**
 * A FALHA dita pela Sofia: «não consegui ouvir/escutar/abrir», «não deu pra abrir», «não foi possível ouvir», «não estou conseguindo ouvir».
 * Só «escreva» não basta: «Recebi seu arquivo! Pode me escrever seu nome completo?» não é áudio pendente (medido no banco: 35 de 213 falas do detector antigo nem falavam em ouvir/abrir).
 */
const FALHA_DE_OUVIR_OU_ABRIR = /n[aã]o\s+(?:consegui|consigo|conseguimos|pude|posso|deu(?:\s+(?:pra|para))?|foi\s+poss[ií]vel|estou\s+conseguindo)\s+(?:de\s+)?(?:ouvir|escutar|abrir)/i;

/** As falas da conversa no formato de `historico` («PACIENTE: …» / «VOCÊ: …»), cada uma inteira (pode ter várias linhas). */
function falasDoHistorico(conversa: string): Array<{ ia: boolean; texto: string }> {
  const falas: Array<{ ia: boolean; texto: string }> = [];
  for (const linha of (conversa ?? '').split('\n')) {
    const m = /^(PACIENTE|VOCÊ):\s?(.*)$/.exec(linha);
    if (m) falas.push({ ia: m[1] === 'VOCÊ', texto: m[2] });
    else if (falas.length) falas[falas.length - 1].texto += `\n${linha}`;
  }
  return falas;
}

/** Uma fala da Sofia e o instante em que foi dita. */
export interface FalaDaIa {
  texto: string;
  em: Date;
}

/** Horário SEM dia («às 10h») some depois disto: numa reativação dias depois ele não é mais uma oferta em aberto. */
const VALIDADE_DA_OFERTA_SEM_DIA_MS = 24 * 60 * 60 * 1000;

/**
 * A fala de agora ainda tem uma oferta de horário em aberto? Os dias relativos («amanhã», «terça») são lidos a partir do instante EM QUE A OFERTA FOI FEITA
 * (não de hoje: «amanhã às 10h» dito há 3 dias era há 2 dias), e horário sem dia vale 24 h. Oferta com dia só conta se esse dia/hora ainda não passou.
 */
export function ofertaVigente(fala: FalaDaIa, agora: Date, fuso: string): boolean {
  const ofertas = horariosOferecidos(fala.texto, agoraLocalISO(fuso, fala.em));
  if (ofertas.length === 0) return false;
  const agoraLocal = agoraLocalISO(fuso, agora);
  const idadeMs = agora.getTime() - fala.em.getTime();
  return ofertas.some((o) => (o.data === null ? idadeMs <= VALIDADE_DA_OFERTA_SEM_DIA_MS : horariosQueJaPassaram([o], agoraLocal).length === 0));
}

export function contextoDoFollowUp(
  conversa: string,
  agora: Date,
  fuso: string,
  falasDaIa?: readonly FalaDaIa[],
  opcoes: { consultaMarcada?: boolean } = {},
): ContextoDoFollowUp {
  const p = partesNoFuso(agora, fuso);
  const falas = falasDoHistorico(conversa);
  const daIa = falas.filter((f) => f.ia);
  const ultimaDaIa = daIa[daIa.length - 1]?.texto ?? '';
  // sem os instantes (só o texto da conversa) a fala vale como dita agora: o comportamento de antes
  const comInstante: FalaDaIa[] = falasDaIa ? [...falasDaIa] : daIa.map((f) => ({ texto: f.texto, em: agora }));
  return {
    horaLocal: `${String(p.hora).padStart(2, '0')}:${String(p.min).padStart(2, '0')}`,
    hora: p.hora,
    min: p.min,
    cumprimento: cumprimentoQueServeAHora({ hora: p.hora, min: p.min }),
    // Quem JÁ marcou (escada de pagamento, 5 min depois) escolheu um daqueles horários: não há oferta em aberto, e «veja se algum fica bom» seria perguntar de novo o que ele acabou de decidir.
    jaOfereceuHorarios: !opcoes.consultaMarcada && comInstante.some((f) => ofertaVigente(f, agora, fuso)),
    consultaMarcada: opcoes.consultaMarcada === true,
    pedidoDeAudioPendente: FALA_DE_AUDIO.test(ultimaDaIa) && FALHA_DE_OUVIR_OU_ABRIR.test(ultimaDaIa),
  };
}

/** As linhas do contexto que entram nas REGRAS da instrução da régua. */
export function regrasDoContexto(c: ContextoDoFollowUp): string {
  const linhas = [
    `- AGORA são ${c.horaLocal} no horário da clínica: se cumprimentar ou desejar algo, use «${c.cumprimento}» (bom dia de manhã, boa tarde à tarde, boa noite a partir do fim da tarde). Nunca deseje «boa noite» de manhã nem «bom dia» à noite.`,
  ];
  if (c.pedidoDeAudioPendente) {
    linhas.push('- A sua última mensagem pediu para ele escrever o que mandou no áudio/arquivo que você não conseguiu ouvir/abrir: retome ESSE pedido com gentileza. NÃO pergunte horário, turno nem outra coisa.');
  }
  // (áudio pendente: a ordem de retomar o pedido do áudio já proíbe falar de horário; duas ordens juntas se contradizem)
  if (c.consultaMarcada && !c.pedidoDeAudioPendente) {
    linhas.push('- A consulta deste paciente JÁ está marcada: NÃO pergunte de horário nem de turno e não ofereça ver outros. Fale só da consulta marcada e do que a intenção pede (o pagamento).');
  }
  // Mídia não lida pendente já leva os horários na própria frase («Se for sobre o horário: …»), mas a ordem é retomar o pedido do áudio: as duas linhas juntas se contradizem.
  if (c.jaOfereceuHorarios && !c.pedidoDeAudioPendente) {
    linhas.push('- Você JÁ ofereceu horários nesta conversa: NÃO pergunte «manhã ou tarde?» nem o turno de novo. Pergunte se algum daqueles horários fica bom ou se ele quer que você veja outros (sem repetir dia e hora).');
  }
  return linhas.join('\n');
}

/**
 * «boa/ótima noite» em qualquer lugar do texto: de manhã é erro (Rio Verde 08:03, «Te desejo uma ótima noite»). «bom dia» / «um ótimo dia» à tarde são despedida normal e não entram.
 * «Ter uma boa noite de sono» como assunto («a dor tem te deixado ter uma boa noite de sono?») NÃO é o período do dia e serve de manhã; como DESEJO direto («tenha», «espero que tenha», «te desejo») continua erro.
 * LIMITE CONHECIDO: «espero que você consiga ter uma boa noite de sono» passa (o «ter» o faz parecer assunto).
 */
const NOITE_DITA = /(?<!\p{L})(?:boa|[óo]tima|excelente|linda|aben[cç]oada)\s+noite(?!\p{L})/iu;
/** «ter/conseguir/dormir uma boa noite de sono» é o ASSUNTO (o sono dele), não o período. «Tenha/espero que tenha/te desejo uma boa noite de sono» não casa aqui (nem «tenha» é «ter»): segue sendo erro de manhã; «consiga ter uma boa noite de sono» casa e passa (limite conhecido). */
const NOITE_DE_SONO_COMO_ASSUNTO = /(?<!\p{L})(?:ter|tendo|tido|teve|tem|tinha|tive|conseguir|conseguindo|conseguiu|dormir)\s+(?:um[a]?\s+)?(?:boa|[óo]tima|excelente|linda|aben[cç]oada)\s+noite\s+de\s+sono(?!\p{L})/giu;

/** O texto pronto da régua escorregou no contexto? Devolve o motivo (para a nova tentativa) ou null. */
export function deslizeDoFollowUp(texto: string, c: ContextoDoFollowUp, agoraLocal: string): 'periodo-errado' | 'turno-de-novo' | null {
  const t = (texto ?? '').trim();
  // A saudação pelo MESMO detector da revisora de saída («Oi, Maria! Bom dia!», «Olá! Boa noite!», «Bom dia, tudo bem?»); despedida/desejo («tenha um bom dia») ele já descarta.
  if (acharCumprimentoForaDeHora(t, c)) return 'periodo-errado';
  if (c.hora >= 4 && c.hora < 12 && NOITE_DITA.test(t.replace(NOITE_DE_SONO_COMO_ASSUNTO, ' '))) return 'periodo-errado';
  // Consulta já marcada (escada de pagamento): «manhã ou tarde?» é erro igual, só que a correção é outra (ver `correcaoDoDeslize`).
  if ((c.jaOfereceuHorarios || c.pedidoDeAudioPendente || c.consultaMarcada) && perguntaTurnoSemHorario(texto, agoraLocal)) return 'turno-de-novo';
  return null;
}

/** A correção da nova tentativa, pelo motivo. */
export function correcaoDoDeslize(motivo: 'periodo-errado' | 'turno-de-novo', c: ContextoDoFollowUp): string {
  return motivo === 'periodo-errado'
    ? `Sua tentativa anterior foi descartada porque falou do período errado do dia: agora são ${c.horaLocal}, então é «${c.cumprimento}». Escreva de novo.`
    : c.consultaMarcada && !c.pedidoDeAudioPendente
      ? // quem acabou de marcar não foi perguntado antes: «de novo» não vale aqui
        'Sua tentativa anterior foi descartada porque perguntou «manhã ou tarde?» (ou o turno), e a consulta dele JÁ está marcada. Escreva de novo sem perguntar turno nem horário e sem oferecer ver outros: fale só da consulta marcada e do que a intenção pede (o pagamento).'
      : 'Sua tentativa anterior foi descartada porque perguntou «manhã ou tarde?» (ou o turno) de novo. Escreva de novo sem perguntar turno: ' +
        (c.pedidoDeAudioPendente
          ? 'retome o pedido de ele escrever o que mandou no áudio.'
          : 'pergunte se algum dos horários que você passou fica bom ou se ele quer que você veja outros.');
}

/** O contexto do degrau: a escada de pagamento (`escadaDePagamento`) é quem JÁ marcou (`consultaMarcada`). A ligação mora aqui para o teste pegar. */
export function contextoDoDegrau(
  conversa: string,
  agora: Date,
  fuso: string,
  falasDaIa: readonly FalaDaIa[] | undefined,
  args: Pick<FollowUpArgs, 'escadaDePagamento'>,
): ContextoDoFollowUp {
  return contextoDoFollowUp(conversa, agora, fuso, falasDaIa, { consultaMarcada: args.escadaDePagamento === true });
}

/** A instrução inteira do degrau (pura, para o teste conferir o texto: a escada de pagamento não oferece ver horários; os outros degraus ficam como sempre). */
export function montarInstrucaoDoFollowUp(p: {
  intencaoDoDegrau: string;
  contexto: ContextoDoFollowUp;
  regraDoNome: string;
  regraDePagamento: string;
  pedidosDeNome: number;
  ultimoDegrau: boolean;
  evitar?: string | null;
  escadaDePagamento?: boolean;
  conversa: string;
}): string {
  const { contexto, pedidosDeNome, conversa } = p;
  return `
VOCÊ ESTÁ RETOMANDO UMA CONVERSA QUE PAROU. O paciente não respondeu sua última
mensagem. Escreva UMA mensagem curta de reengajamento.

O QUE ESTA MENSAGEM PRECISA FAZER:
${p.intencaoDoDegrau}

REGRAS:
- UMA mensagem só, curta. Duas ou três linhas no máximo.
- NÃO se reapresente e NÃO recomece a conversa. Ele já sabe quem você é.
- NÃO repita literalmente o que você já disse — ele leu e não respondeu.
- NÃO cobre resposta ("você sumiu", "ainda está aí?"). Cobrança afasta.
- NÃO invente horário, preço, endereço nem disponibilidade.${contexto.consultaMarcada ? '' : ' Se precisar falar de\n  horário, fale no geral e ofereça verificar.'}
- NUNCA diga que deixou, deixa ou vai deixar horário reservado, guardado ou garantido:
  esta mensagem não marca nada.${contexto.consultaMarcada ? '' : ' Ofereça VER os horários quando ele quiser.'}
- PROIBIDO deixar lacuna: nada de "[chave]", "R$ [valor]", "{endereço}", "XXX".
  Ou você escreve o dado exato que está nas Fontes Oficiais, ou não fala dele.
- Retome pelo que ELE contou: a queixa, a preferência, o que ficou pendente.
${regrasDoContexto(contexto)}
${p.regraDoNome}${p.regraDePagamento}
${pedidosDeNome >= LIMITE_TENTATIVAS ? `- NÃO peça o nome: você já pediu ${pedidosDeNome} vezes e ele não deu. Siga sem.\n` : ''}${p.ultimoDegrau ? '- ESTA É A ÚLTIMA. Despeça-se com a porta aberta e NÃO faça pergunta.' : ''}${p.evitar ? `\n- ${instrucaoParaEvitar(p.evitar, { ultimoDegrau: p.ultimoDegrau, escadaDePagamento: p.escadaDePagamento })}` : ''}

Responda APENAS com o texto da mensagem, sem aspas e sem explicação.

CONVERSA ATÉ AGORA:
${conversa}`.trim();
}

export async function runAgentFollowUp(args: FollowUpArgs): Promise<string | null> {
  const unit = await prisma.unit.findUnique({ where: { id: args.unitId } });
  if (!unit) return null;

  // Conta no teto do mês (TETO_MENSAL_ACAO=pausar) não gasta nem com a régua — e já entra em pausa
  // aqui, sem esperar uma mensagem chegar ao agente; na próxima varredura o worker pula a unidade.
  // Antes de ler histórico e montar prompt: nada disso é preciso pra decidir.
  if (await cortarSeEstourou(unit)) {
    logger.warn({ unit: unit.slug, leadId: args.leadId }, 'follow-up: conta no teto do mês — degrau não gerado');
    return null;
  }

  const { texto: conversa, pedidosDeNome, falasDaIa } = await historico(args.conversationId);
  if (!conversa.trim()) return null;
  const contato = await prisma.conversation
    .findUnique({ where: { id: args.conversationId }, select: { contactName: true } })
    .then((c) => c?.contactName ?? null)
    .catch(() => null);
  // Quem não mandou o título (a reativação) paga uma leitura do cartão; falhou, segue só com o perfil.
  const titulo =
    args.tituloDoCartao !== undefined
      ? args.tituloDoCartao
      : await createKommoClient(unit)
          .getLead(args.leadId)
          .then((l) => l?.name ?? null)
          .catch(() => null);
  const nome = nomeApresentavel(titulo, contato);

  let base = '';
  // A rede (cache de 10 min) é o que reconhece um slug de resgate que divide o Kommo de uma clínica DH.
  const rede = await carregarRede().catch(() => [] as UnidadeDaRede[]);
  // Chave `nome-por-turno`: a régua assina com o nome da faixa de agora, ou com o que esta conversa já ouviu. Resolvido UMA vez: o prompt de
  // sistema e o exemplo de mensagem da intenção (que cita «Sofia» fixo, ex.: a reabertura) têm de dizer o mesmo nome. Desligada = a mesma unidade.
  const agora = new Date();
  const unidadeDoTurno = await unidadeComNomeDoTurno(unit, { conversationId: args.conversationId, agora });
  const nomeDoTurno = nomeAplicadoNaUnidade(unidadeDoTurno)?.nome;
  const intencao = nomeNaIntencao(args.intencao, nomeDoTurno);
  try {
    base = composeFollowUpSystemPrompt(unidadeDoTurno, agora, rede);
  } catch (err) {
    logger.warn({ err: String(err), unit: unit.slug }, 'follow-up: persona indisponível, usando genérica');
  }

  const fuso = fusoDaUnidade(unit);
  const contexto = contextoDoDegrau(conversa, agora, fuso, falasDaIa, args);
  const instrucao = montarInstrucaoDoFollowUp({
    intencaoDoDegrau: intencaoSemPromessa(intencaoDoDegrauParaAUnidade(intencao, unit, sinalDaUnidade(unit) !== null), unit.slug),
    contexto,
    regraDoNome: regraDoNome(nome),
    regraDePagamento: regraDePagamento(unit),
    pedidosDeNome,
    ultimoDegrau: args.ultimoDegrau,
    evitar: args.evitar,
    escadaDePagamento: args.escadaDePagamento,
    conversa,
  });

  try {
    const model = createChatModel(unit, { maxTokens: 300 });
    const gerar = async (pedido: string): Promise<string> => {
      const saida = await invokeChatModel({
        model: model as unknown as Parameters<typeof invokeChatModel>[0]['model'],
        // O sistema da régua é o mesmo para todo paciente da unidade no dia (persona, fatos, regras, a data de hoje): com a marca do cache a
        // Anthropic cobra o preço cheio só na primeira e ~10% nas seguintes dentro de 5 min (77% das chamadas de Boa Vista em nov/2026).
        messages: [sistemaComCache(unit, { estavel: base || 'Você é uma atendente de clínica.' }), new HumanMessage(pedido)],
        unitId: unit.id,
        traceId: null,
        modelName: resolveModelName(unit),
        provider: unit.llmProvider ?? 'openai',
      });
      const bruto = (saida as { content?: unknown })?.content;
      return typeof bruto === 'string' ? bruto : Array.isArray(bruto)
        ? bruto.map((p) => (typeof p === 'string' ? p : ((p as { text?: string }).text ?? ''))).join('')
        : '';
    };

    let texto = await gerar(instrucao);
    // Contexto (21/12/2026): período do dia errado ou «manhã ou tarde?» depois de já ter dado horários → UMA nova tentativa com a correção (nunca mais de uma).
    const agoraLocal = agoraLocalISO(fuso, agora);
    const deslize = deslizeDoFollowUp(texto, contexto, agoraLocal);
    if (deslize) {
      logger.warn({ unit: unit.slug, leadId: args.leadId, deslize, consultaMarcada: contexto.consultaMarcada }, 'follow-up: escorregou no contexto — nova tentativa');
      texto = await gerar(`${instrucao}\n\n${correcaoDoDeslize(deslize, contexto)}`);
      // Sem 3ª tentativa e sem devolver null: null faz o worker repor o MESMO degrau (varredura a cada 60 s) = laço de chamadas (sênior, 21/12).
      // A 2ª tentativa segue pelo caminho de sempre (tratarTextoDaRegua); o deslize repetido só fica no log para medir.
      const deNovo = deslizeDoFollowUp(texto, contexto, agoraLocal);
      if (deNovo) logger.warn({ unit: unit.slug, leadId: args.leadId, deslize: deNovo, consultaMarcada: contexto.consultaMarcada }, 'follow-up: escorregou de novo no contexto — segue a 2ª tentativa');
    }

    let motivo: MotivoDaBarrada = 'tamanho'; // sem trava que se anuncie, o que sobra é texto vazio
    const tratado = await tratarTextoDaRegua(texto, { unit, base, contato, rede, leadId: args.leadId, rotulo: 'follow-up', aoBarrar: (m) => void (motivo = m) });
    // `!tratado`, não `=== null`: se as travas esvaziarem o texto ('') nada sai e a chamada foi paga do mesmo jeito
    if (tratado) return tratado;
    args.aoBarrar?.(motivo);
    return null;
  } catch (err) {
    logger.warn({ err: String(err), unit: unit.slug, leadId: args.leadId }, 'follow-up: modelo falhou');
    return null;
  }
}
