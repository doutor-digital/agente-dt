/**
 * O QUE A SOFIA GRAVA NO CARTÃO DO CRM — auditoria de 17/12/2026 (Parauapebas, conta 1, 46 conversas em 72 h) e o conserto aprovado pelo João («pode corrigir!»).
 *
 * O que a auditoria achou, e onde cada achado é consertado:
 *  1. QUALIFICAÇÃO preenchida em 1 de 46: `registrar_qualificacao` era facultativa e o modelo quase não a chamava (0 em 77 turnos com rastro em 21 dias). Agora o SISTEMA decide ao
 *     fim de cada rodada (`qualificacaoDoTurno`, abaixo), sem depender de o modelo lembrar; a ferramenta segue valendo para o JULGAMENTO dele («não tenho interesse agora» = Frio).
 *  2. RETOMAR EM: a Sofia não tinha como guardar «só em janeiro»; e a conversa 3084 ficou em Frio com consulta marcada e Frio sem motivo. `mover_etapa` ganhou `retomar_em`,
 *     Frio exige motivo da lista da conta e Frio/Perdido são RECUSADOS com consulta de pé (`consultaDePe`, `validarRetorno`).
 *  3. NOME: ver `chatwoot-nome-formato.ts` (provisório, normalização, lastro) e a ferramenta `registrar_nome_do_paciente`.
 *  4. CIDADE, QUEIXA, IDADE: 0% porque o prompt dizia que não existia ferramenta. `registrar_dados_do_paciente` grava CIDADE e IDADE no CONTATO (são da pessoa; na conta do Trauma a chave
 *     `cidade` já existe no contato) e a QUEIXA na CONVERSA (é do episódio; `queixa` já está no molde do «cartão enxuto» da etapa «Sofia qualifica»).
 *     21/12: a prova em produção mostrou que gravar não bastava. (a) Sem a DEFINIÇÃO do atributo o painel não desenha a linha (4 queixas gravadas, invisíveis): `chatwoot-campos-do-cartao-sofia.ts`.
 *     (b) Cidade/idade no contato ficam escondidas da atendente no «modo WhatsApp» (contas 1 e 2): agora também vão ao cartão da conversa (`ESPELHO_NO_CARTAO`).
 *     (c) O Haiku da frente respondia sem chamar a ferramenta em 2 de 5 conversas em que o paciente contou a dor (3113, 3128): a orientação pede a chamada na mesma volta.
     (d) 21/12 (decisão do João, «só a cidade»): 0 de 20 pacientes diziam a cidade sozinhos, então a Sofia a PERGUNTA, uma vez e de forma natural (`ORIENTACAO_DA_CIDADE`); a idade segue só se o paciente contar.
         O contato que já tem cidade/idade a passa ao cartão da conversa no começo da rodada (`espelharDoContatoNaConversa`: o paciente que volta). A cidade só é gravada se o PACIENTE a escreveu: o lastro por «daqui mesmo» foi reprovado 2 vezes no #850 e APAGADO; a pergunta é «De qual cidade você é?».
 *
 * Esta é a ÚNICA fonte dos critérios. Nada aqui reconhece fala do paciente por lista de palavras: os sinais são ESTRUTURAIS (agenda, ferramentas chamadas, etapa, quantas vezes ele escreveu)
 * e o julgamento de linguagem é do modelo, por ferramenta. O que o modelo traz é conferido contra o que o paciente escreveu (`nomeTemLastroNasFalas`: não reconhece, só impede invenção).
 *
 *  5. 30/12 (regra do João, «pela vontade de marcar»): a Qualificação tem 3 valores, escritos em `REGRA_DA_QUALIFICACAO`. O Morno do sistema passou a exigir DOR (queixa no cartão, ou registrada
 *     nesta rodada): «falou 2 vezes» sozinho não é mais interesse. «Sumiu» (parte do Frio dele) NÃO é automático.
 *
 * Chave: `CHATWOOT_SOFIA_CAMPOS_DO_CARTAO=0` desliga tudo isto (as ferramentas novas recusam e a qualificação do sistema não grava). Padrão: ligado.
 */
import { z } from 'zod';
import { DynamicStructuredTool } from '@langchain/core/tools';
import { logger } from './logger.js';
import { texto, type PortaDoChatwoot } from './chatwoot-porta.js';
import { nomeParaGravar, nomeTemLastroNasFalas, normalizarNome, numeroTemLastroNasFalas, queixaTemLastroNasFalas } from './chatwoot-nome-formato.js';
import { NOTA_DO_NOME_DE_OUTRA_PESSOA, nomeProvisorio, podeGravarONome, anotarGravacaoDoNome, LIMITE_DE_GRAVACOES, type ControleDoNome, NOTA_DO_NOME } from './chatwoot-nome-do-paciente.js';
import { soODigitado } from './chatwoot-leitura-de-anexo.js';
import { valorNaoInformado } from './backfill-campos-regras.js';
import { dorNaConversa, dorNoCartao } from '../agent/preco-depois-da-dor.js';
import type { Estado } from './automacoes-estado.js';

export const camposDoCartaoLigado = (env: NodeJS.ProcessEnv = process.env): boolean => String(env.CHATWOOT_SOFIA_CAMPOS_DO_CARTAO ?? '').trim() !== '0';
/**
 * A Sofia pode gravar `retomar_em` (paciente que adiou)? `CHATWOOT_SOFIA_RETOMAR_EM=0` tira só isto: o `retomar_em` preenchido entra na régua do CRM («em espera»: a 2ª retomada sai ~3 dias depois da data),
 * então quem quiser medir antes de deixar a Sofia preenchê-lo desliga aqui, sem perder o resto. Padrão: ligado.
 */
export const retornoDaSofiaLigado = (env: NodeJS.ProcessEnv = process.env): boolean => camposDoCartaoLigado(env) && String(env.CHATWOOT_SOFIA_RETOMAR_EM ?? '').trim() !== '0';

/**
 * A Sofia PERGUNTA a cidade do paciente (decisão do João, 21/12/2026: «só a cidade»; a idade continua só se o paciente contar). Medido na véspera: 0 de 20 pacientes disseram a cidade sozinhos,
 * e ela tem uso comercial (a objeção «moro em outra cidade», a distância). `CHATWOOT_SOFIA_PERGUNTA_CIDADE=0` tira só esta pergunta (o resto do cartão segue). Padrão: ligado. É só do CRM:
 * o preâmbulo do Kommo não passa por aqui.
 */
export const perguntaDaCidadeLigada = (env: NodeJS.ProcessEnv = process.env): boolean => camposDoCartaoLigado(env) && String(env.CHATWOOT_SOFIA_PERGUNTA_CIDADE ?? '').trim() !== '0';

/**
 * A linha da cidade no preâmbulo. Só entra quando a cidade AINDA não é sabida (cartão, contato ou cadastro antigo: `espelharDoContatoNaConversa`); sabida, a linha some e o prompt sai como antes.
 * Ordem das regras da casa que ela respeita: preço depois da dor e valor primeiro na 2ª pergunta (`preco-depois-da-dor.ts`), uma pergunta por mensagem, sem lista, nada na 1ª mensagem.
 */
export const ORIENTACAO_DA_CIDADE =
  '- CIDADE (a ÚNICA exceção ao «sem perguntar só para preencher»; a idade segue só se ele contar): enquanto a cidade do paciente não estiver no cartão, no contexto nem na conversa, na PRIMEIRA vez que a conversa chegar a horário ou a endereço (ele pediu horário ou para marcar, ou é a hora de oferecê-lo) a sua mensagem é UMA pergunta de cidade, curta e natural, SEM horário nenhum (mesmo que ele peça para marcar), que termina em «De qual cidade você é?» (pode ter uma abertura natural antes, como «Pra eu ver o melhor jeito de te atender:»). Os horários vêm na mensagem seguinte, depois da resposta. Se ele pediu o valor, o valor vem primeiro, na mesma mensagem, e a pergunta da cidade a fecha. É a única pergunta da mensagem (nem «como posso te chamar» junto), nunca na 1ª mensagem e nunca em lista. Perguntou e ele não respondeu ou mudou de assunto: não repita. Se quem escreve é outra pessoa, pergunte onde o PACIENTE mora. Quando ele ESCREVER a cidade, chame registrar_dados_do_paciente (cidade) NA MESMA VOLTA (só a que ele escreveu: se disser só «daqui», não registre e siga a conversa); se for de fora, diga onde a clínica fica e pergunte se consegue vir.';

/**
 * A cidade que o cartão (ou o contato) JÁ tem, dita ao modelo: sem isto o paciente que volta (cidade só no contato ou no cartão antigo) podia ser perguntado de novo, porque o prompt só dizia
 * «não pergunte» sem mostrar o valor. Entra como DADO entre aspas (uma linha, sem marcação, no máximo 60 caracteres), nunca como instrução.
 */
export const CIDADE_JA_NO_CARTAO = (cidade: string): string => {
  // só nome de cidade (letras, espaço, hífen e apóstrofo, até 5 palavras): o valor vem do contato/cartão, que a equipe e o paciente preenchem — texto livre não entra no prompt
  const v = cidade.replace(/\s+/g, ' ').trim();
  return v.length <= 60 && v.split(' ').length <= 5 && /^[\p{L}][\p{L} '’-]*$/u.test(v) ? `- CIDADE DO PACIENTE: o cartão já traz «${v}». Não pergunte a cidade (a regra de perguntar não vale mais para este paciente).` : '';
};

// ── consulta de pé ─────────────────────────────────────────────────────────────────────────────────

/** Situações em que a consulta gravada no cartão NÃO está mais de pé. */
const SITUACOES_SEM_CONSULTA: ReadonlySet<string> = new Set(['Desmarcado', 'Atendido', 'Não compareceu', 'Remarcado']);

/**
 * O cartão tem uma consulta de pé? `data_consulta` de hoje em diante (AAAA-MM-DD na unidade) e situação que não seja desmarcada, atendida, falta ou remarcada.
 * Situação vazia com data futura conta como de pé (o campo pode ter sido preenchido à mão): errar para este lado só impede um Frio, nunca o cria.
 */
export function consultaDePe(attrs: Record<string, unknown> | null | undefined, hoje: string): boolean {
  const data = texto(attrs?.data_consulta).slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(data) || data < hoje) return false;
  return !SITUACOES_SEM_CONSULTA.has(texto(attrs?.situacao_consulta));
}

// ── qualificação ───────────────────────────────────────────────────────────────────────────────────

export type Temperatura = 'Quente' | 'Morno' | 'Frio';

/** A regra do João (30/12/2026), o mesmo texto para a ferramenta `registrar_qualificacao` e para o preâmbulo: duas redações da mesma regra divergem. */
export const REGRA_DA_QUALIFICACAO =
  'Quente = pediu horário, aceitou agendar, ou perguntou preço E dia; Morno = tem dor e interesse, mas está indeciso; Frio = só curiosidade, sem dor. Não ter contado a dor AINDA não é «sem dor»: na dúvida, não marque Frio.';

/** Etapas em que a conversa já é de quem marcou: a qualificação, se vazia, é Quente. */
const ETAPAS_DE_CONSULTA_MARCADA: ReadonlySet<string> = new Set(['Agendado', 'Confirmado']);

/**
 * As etapas em que o SISTEMA qualifica: o funil comercial ABERTO, até a consulta marcada. Fora dele (Compareceu, Fechou, Pós-consulta, Frio, Perdido) a Qualificação é história ou
 * decisão de quem fechou o caso: nem Morno em Fechou, nem Quente em Perdido/Frio (a conversa 3084: Frio com consulta ficaria «Frio e Quente»).
 */
const ETAPAS_QUE_QUALIFICAM: ReadonlySet<string> = new Set(['', 'Novo lead', 'Sofia qualifica', 'Esperando humano', 'Resgate', 'Agendado', 'Confirmado']);
export const etapaQualifica = (etapa: string): boolean => ETAPAS_QUE_QUALIFICAM.has(etapa);

/** Categorias da consulta que são do paciente em TRATAMENTO (sessões): a qualificação comercial não é delas. */
const CATEGORIAS_DE_TRATAMENTO: ReadonlySet<string> = new Set(['Sessão', 'Retorno após tratamento']);

/**
 * Com consulta marcada, a qualificação de agora deixa o sistema gravar «Quente»? Vazia ou «Morno» sim (contou a dor e falou 2 vezes → Morno do sistema; dias depois a atendente marca → Quente);
 * «Frio» não (julgamento de quem esfriou: fica como está) e «Quente» já é. Mesma regra nos 4 caminhos: rodada da Sofia, agenda da franquia, «Cadastrar e agendar» e menu/quadro da equipe.
 */
export const podeVirarQuenteComConsulta = (atual: unknown): boolean => ['', 'Morno'].includes(texto(atual));

/** O cartão é de um lead do funil COMERCIAL? Não: funil «Tratamento», etapa do tratamento preenchida ou consulta de Sessão / Retorno após tratamento. */
export function ehDoFunilComercial(attrs: Record<string, unknown> | null | undefined): boolean {
  if (texto(attrs?.funil) === 'Tratamento' || texto(attrs?.etapa_tratamento) !== '') return false;
  return !CATEGORIAS_DE_TRATAMENTO.has(texto(attrs?.categoria_consulta));
}

export interface SinaisDaQualificacao {
  /** a qualificação gravada AGORA no cartão ('' = vazia) */
  atual: string;
  /** a etapa do cartão AGORA (papel) */
  etapa: string;
  /** o cartão tem consulta de pé (`consultaDePe`) ou a rodada marcou uma */
  consultaMarcada: boolean;
  /** a Sofia consultou horários NESTA rodada E a ferramenta devolveu horários de verdade (o paciente quis ver dia e hora): sinal estrutural do passo da ferramenta, não texto */
  consultouHorarios: boolean;
  /** o cartão é do funil comercial (`ehDoFunilComercial`) */
  funilComercial: boolean;
  /** em quantos TURNOS o paciente falou (`turnosDoPaciente`): mensagens seguidas contam como uma */
  turnosDoPaciente: number;
  /** há sinal de DOR (`temSinalDeDor`) */
  temQueixa: boolean;
  /** o modelo chamou `registrar_qualificacao` ou moveu a conversa para Frio/Perdido NESTA rodada: o julgamento dele vale, o sistema não passa por cima */
  modeloDecidiuNoTurno: boolean;
}

/** Quantos turnos do paciente, JUNTO com a queixa, fazem uma conversa «Morno»: um só pode ser o texto pronto do anúncio (que já cita a dor e chega em 2 mensagens seguidas). */
export const TURNOS_PARA_MORNO = 2;

/** Quantas vezes o paciente FALOU na conversa: sequências de mensagens dele sem a clínica no meio contam uma vez só (o anúncio manda a frase pronta e um «oi» seguidos). */
export function turnosDoPaciente(falas: ReadonlyArray<{ role: 'user' | 'assistant' }>): number {
  let turnos = 0;
  let anterior: 'user' | 'assistant' | null = null;
  for (const f of falas) {
    if (f.role === 'user' && anterior !== 'user') turnos++;
    anterior = f.role;
  }
  return turnos;
}

/** A queixa diz alguma coisa? «Não informada», «Sem queixa», «—», «N/A»… não: os dois filtros que a casa já usa, o mesmo do cartão que a trava do valor lê (`dorNoCartao`). */
const queixaDeVerdade = (queixa: string): boolean => !valorNaoInformado(queixa) && dorNoCartao({ queixa });

/**
 * O SINAL DE DOR do «Morno». Precisa de uma queixa de verdade (a do cartão ou uma aceita nesta rodada; `queixaDeVerdade`) que não venha SÓ do texto pronto do anúncio. A régua do que é
 * «texto pronto» é a da trava do valor (`preco-depois-da-dor.ts`): tudo o que o paciente escreveu ANTES da 1ª resposta. Vale a queixa que não tem lastro nessa abertura (equipe, outra conversa),
 * a que o paciente voltou a citar depois, ou um relato de sintoma depois (`dorNaConversa`). Quem só contou a dor na 1ª mensagem, mesmo sem anúncio, também não conta (erra para o VAZIO).
 * Limite ao contrário: `falas` é a página lida. Em conversa longa, quando o texto do anúncio sai da página, a queixa que veio só dele perde o lastro na abertura, VOLTA a contar e vira Morno, como na main (erra para o MORNO).
 */
export function temSinalDeDor(queixas: ReadonlyArray<string | undefined>, falas: ReadonlyArray<{ role: 'user' | 'assistant'; content: string; digitado?: string }>): boolean {
  const validas = queixas.filter((q): q is string => !!q && queixaDeVerdade(q));
  if (!validas.length) return false;
  const digitadas = soODigitado(falas);
  const resposta = digitadas.findIndex((f) => f.role === 'assistant');
  const abertura = resposta < 0 ? digitadas : digitadas.slice(0, resposta);
  const depois = resposta < 0 ? [] : digitadas.slice(resposta + 1);
  if (validas.some((q) => !queixaTemLastroNasFalas(q, abertura) || queixaTemLastroNasFalas(q, depois))) return true;
  const emFalas = digitadas.map((f) => ({ papel: f.role === 'user' ? ('paciente' as const) : ('ia' as const), texto: f.content }));
  return dorNaConversa(emFalas, emFalas.length);
}

/**
 * A qualificação que o SISTEMA grava ao fim da rodada (null = não mexe). Critérios, em ordem:
 *  0. fora do funil comercial aberto (Sessão, Tratamento, Compareceu, Pós-consulta, Fechou, Frio, Perdido) → nada;
 *  1. o modelo decidiu nesta rodada → o sistema não mexe (o julgamento dele vale; sem briga entre dois escritores);
 *  2. consulta marcada (de pé, ou etapa Agendado/Confirmado) → «Quente» se a qualificação está VAZIA ou «Morno» (o Morno de antes de marcar não pode impedir o Quente); «Frio» e «Quente» ficam (nunca esfria);
 *  3. a Sofia consultou horários nesta rodada (e a ferramenta devolveu horários) → «Quente», só se está VAZIA (o «Morno» que a equipe ou o modelo pôs não sobe sozinho);
 *  4. há queixa (`temQueixa`), o paciente falou em `TURNOS_PARA_MORNO` turnos ou mais e a qualificação está vazia → «Morno». Sem dor, fica VAZIA.
 * «Frio» NÃO sai do sistema: é julgamento do modelo (`mover_etapa` Frio/Perdido ou `registrar_qualificacao`). Só PREENCHE VAZIO: nunca desce, nunca sobe o que alguém pôs e nunca regrava: o ciclo seguinte sem fato novo não grava nada.
 */
export function qualificacaoDoTurno(s: SinaisDaQualificacao): { valor: Temperatura; porque: string } | null {
  if (!s.funilComercial || !etapaQualifica(s.etapa)) return null;
  if (s.modeloDecidiuNoTurno) return null;
  // consulta marcada: «Quente» se vazia OU «Morno» (o Morno de dias antes, do sistema ou da equipe, não pode impedir o Quente de quem marcou); «Frio» e «Quente» ficam
  if (podeVirarQuenteComConsulta(s.atual) && (s.consultaMarcada || ETAPAS_DE_CONSULTA_MARCADA.has(s.etapa))) return { valor: 'Quente', porque: 'consulta marcada' };
  if (s.atual) return null; // já classificada (equipe, modelo ou sistema): as outras regras só preenchem vazio
  if (s.consultouHorarios) return { valor: 'Quente', porque: 'consultou horários' };
  if (s.temQueixa && s.turnosDoPaciente >= TURNOS_PARA_MORNO) return { valor: 'Morno', porque: 'tem dor e conversou' };
  return null;
}

/** Quem tem consulta marcada é «Quente» e NÃO esfria: a ferramenta recusa Morno/Frio nesse caso (o paciente marcou: o interesse está provado). */
export const contradizConsulta = (novo: string, consultaMarcada: boolean): boolean => consultaMarcada && novo !== 'Quente';

// ── retorno (Frio + «Retomar em») ──────────────────────────────────────────────────────────────────

/** O mais longe que a Sofia agenda um retorno (dias). «Daqui uns 90 dias» cabe com folga; data absurda do modelo, não. */
export const LIMITE_DO_RETORNO_DIAS = 400;

const dias = (iso: string): number => Date.UTC(Number(iso.slice(0, 4)), Number(iso.slice(5, 7)) - 1, Number(iso.slice(8, 10))) / 86_400_000;

/** `retomar_em` (AAAA-MM-DD) que a Sofia pode gravar: data de verdade, depois de hoje e dentro do limite. */
export function validarRetorno(retomar: string | undefined, hoje: string): { ok: true; iso: string } | { ok: false; erro: string } {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(retomar ?? '').trim());
  if (!m) return { ok: false, erro: `RECUSADO: retomar_em precisa ser uma data AAAA-MM-DD (hoje é ${hoje}).` };
  const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
  if (d.getUTCFullYear() !== Number(m[1]) || d.getUTCMonth() !== Number(m[2]) - 1 || d.getUTCDate() !== Number(m[3])) return { ok: false, erro: `RECUSADO: ${m[0]} não existe no calendário.` };
  if (m[0] <= hoje) return { ok: false, erro: `RECUSADO: retomar_em precisa ser DEPOIS de hoje (${hoje}). Calcule a data a partir de hoje.` };
  if (dias(m[0]) - dias(hoje) > LIMITE_DO_RETORNO_DIAS) return { ok: false, erro: `RECUSADO: ${m[0]} está a mais de ${LIMITE_DO_RETORNO_DIAS} dias; confira a conta a partir de hoje (${hoje}).` };
  return { ok: true, iso: m[0] };
}

/** O motivo que a Sofia deu bate com a lista da conta? (a lista viva do Chatwoot; comparação exata, como `Perdido`) */
export const motivoDaLista = (motivo: string | undefined, lista: readonly string[]): boolean => !!motivo && lista.includes(motivo);

// ── o que o preâmbulo diz à Sofia ──────────────────────────────────────────────────────────────────

/**
 * As linhas do preâmbulo do canal sobre o cartão (vazio com a chave desligada: o modelo não é mandado chamar o que recusaria). A parte do retorno só entra com `retornoDaSofiaLigado()`.
 * Termina SEM quebra de linha; quem cola decide o espaço.
 */
export function orientacaoDoCartao(env: NodeJS.ProcessEnv = process.env, o: { cidadeSabida?: boolean; cidadeDoCartao?: string } = {}): string {
  if (!camposDoCartaoLigado(env)) return '';
  const linhas = [
    '- CARTÃO (sem avisar o paciente e sem perguntar só para preencher): quando o paciente contar a cidade, a idade ou a queixa, chame registrar_dados_do_paciente NA MESMA VOLTA em que responde, assim que ele disser ONDE dói ou o diagnóstico (não deixe para a próxima mensagem; a queixa em até 12 palavras, como «dor lombar há 2 meses»; não registre queixa vaga, só «dor»: a queixa gravada não é trocada depois). Quando o paciente disser o nome (ou quem escreve disser o nome do paciente), chame registrar_nome_do_paciente; se quem escreve é outra pessoa (mãe, filho, esposa), o nome é o do PACIENTE, não o de quem escreve (quem_escreve = outra_pessoa; o sistema só deixa uma nota para a equipe, o contato não muda). Nunca invente nem complete um nome.',
    ...(perguntaDaCidadeLigada(env) ? [!o.cidadeSabida ? ORIENTACAO_DA_CIDADE : o.cidadeDoCartao ? CIDADE_JA_NO_CARTAO(o.cidadeDoCartao) : ''] : []).filter(Boolean),
    `- QUALIFICAÇÃO (pela vontade de marcar, só 3 valores): ${REGRA_DA_QUALIFICACAO} O sistema marca sozinho Quente (consultou horários ou marcou) e Morno (queixa registrada e conversou). Chame registrar_qualificacao quando o seu julgamento for diferente, e «Quente» na MESMA VOLTA em que ele pedir horário, aceitar agendar ou perguntar preço e dia (o sistema não sobe um Morno sozinho). Quem tem consulta marcada é Quente. Isto é o campo Qualificação de quem ainda não é paciente; a etapa «Frio» (mover_etapa, paciente que adiou) segue a regra dela, mesmo que ele tenha dor.`,
    retornoDaSofiaLigado(env)
      ? '- PACIENTE QUE ADIOU («só em janeiro», «daqui uns 90 dias», «depois das festas») e não tem consulta marcada: mover_etapa «Frio» com o motivo_nao_agendamento mais próximo da lista, retomar_em = a data de volta (AAAA-MM-DD, depois de hoje) e motivo_espera (da lista de esperas: um motivo específico SÓ se o paciente disse isso, porque a mensagem da régua afirma a ele «você me disse que…»; senão, ou na dúvida, «Outro», que não manda mensagem). Não prometa ao paciente data nem ligação. Quem tem consulta marcada não vai para Frio nem Perdido: se quer adiar, remarque ou cancele a consulta antes, com a confirmação dele.'
      : '- Quem tem consulta marcada não vai para Frio nem Perdido: se quer adiar, remarque ou cancele a consulta antes, com a confirmação dele.',
  ];
  return linhas.join('\n');
}

// ── as ferramentas novas (dados do paciente e nome) ────────────────────────────────────────────────

export interface ContextoDasFerramentasDoCartao {
  chat: PortaDoChatwoot;
  /** o modo seco anota e não grava */
  seco: boolean;
  conversa: number;
  /** o contato do Chatwoot (id) e o nome que ele tem AGORA (relido na hora de gravar) */
  contatoId: number | null;
  telefone: string | null;
  falas: ReadonlyArray<{ role: 'user' | 'assistant'; content: string; digitado?: string }>;
  /** o estado da chave `chatwoot-nome-no-contato` desta unidade/caixa (a mesma da rede de segurança do nome) */
  estadoDoNome: Estado;
  /** o nome de agora no contato, como a conversa foi lida no começo da rodada (só para a escolha do nome; a gravação relê) */
  nomeAtual: string;
  controleDoNome: ControleDoNome;
  /** anota a decisão do «só no papel» da chave do nome */
  anotarSimulacao: (valor: string) => void;
  /** a ferramenta de dados ACEITOU uma queixa (com lastro nas falas), mesmo no seco: é o sinal de dor da qualificação desta rodada */
  aoAceitarQueixa?: (queixa: string) => void;
  /** a cidade do paciente já é sabida (cartão, contato ou cadastro antigo): a descrição da ferramenta volta ao texto de sempre (sem a exceção da pergunta) */
  cidadeSabida?: boolean;
}

const LIMITE_DA_QUEIXA = 140;

/** A descrição da ferramenta: com a pergunta da cidade ligada, «não pergunte só para preencher» ganha a exceção (a mesma da linha CIDADE do preâmbulo); desligada, o texto é o de sempre. */
const descricaoDaFerramentaDeDados = (base: string, cidadeSabida: boolean): string =>
  perguntaDaCidadeLigada() && !cidadeSabida
    ? base.replace('não pergunte só para preencher.', 'a única pergunta que você faz para preencher o cartão é a da cidade (idade e queixa só se ele contar); registre só a cidade que ele escreveu.')
    : base;

/**
 * Cidade e idade moram no CONTATO (são da pessoa) e são COPIADAS para o cartão da conversa quando entram no contato. Motivo (21/12/2026): no CRM com o «modo WhatsApp» (contas 1 e 2) a
 * gaveta do contato esconde a seção «Atributos do contato» de todo mundo (`SECOES_EXTRA` em chatwoot-modo-whatsapp.ts), então o que só está no contato a atendente não vê; «Informação da conversa»
 * é o painel que ela lê (cartão enxuto). O valor copiado é o que o CONTATO tem (o que entrou agora ou o que já tinha, da equipe ou de conversa anterior: nunca o da fala, se o contato guarda outro). A conversa só recebe se o campo estiver vazio nela.
 */
export const ESPELHO_NO_CARTAO: readonly string[] = ['cidade', 'idade'];

/**
 * O contato já tem cidade/idade (equipe, conversa anterior: o paciente que VOLTA abre conversa nova com o cartão vazio) e o cartão da conversa não: copia, só campo vazio. Roda no começo da rodada
 * (não depende de a Sofia chamar a ferramenta) e só enquanto o cartão não tem cidade. Devolve se a cidade já é sabida, para a orientação da cidade não mandar perguntar o que já se tem (`kommo_cidade`, do cadastro antigo, também conta
 * como sabida, mas NÃO é copiada: valor de outro sistema não vira dado do cartão sem alguém conferir). Falha de leitura/gravação nunca derruba a rodada. `gravar: false` (modo seco) só lê.
 */
export async function espelharDoContatoNaConversa(c: { chat: PortaDoChatwoot; conversa: number; contatoId: number | null; attrs: Record<string, unknown>; gravar: boolean }): Promise<{ cidadeSabida: boolean; cidade?: string }> {
  const noCartao = texto(c.attrs.cidade) !== '';
  if (!camposDoCartaoLigado()) return { cidadeSabida: noCartao };
  // cartão com cidade: nada a descobrir (e nenhum GET por rodada para quem só não tem idade, que é a maioria)
  if (noCartao) return { cidadeSabida: true, cidade: texto(c.attrs.cidade) };
  const faltam = ESPELHO_NO_CARTAO.filter((k) => texto(c.attrs[k]) === '');
  if (!c.contatoId || !c.chat.atributosDoContato) return { cidadeSabida: noCartao };
  let cidadeSabida = false;
  let cidade: string | undefined;
  try {
    const contato = await c.chat.atributosDoContato(c.contatoId);
    // calculada logo depois da leitura: se só a CÓPIA falhar abaixo, o contato tem a cidade e a Sofia não pode ser mandada a perguntá-la de novo
    cidadeSabida = texto(contato.cidade) !== '' || texto(contato['kommo_cidade']) !== '';
    cidade = texto(contato.cidade) || undefined; // a do cadastro antigo (kommo_cidade) o bloco de contexto já mostra
    const escrever: Record<string, unknown> = {};
    for (const k of faltam) if (texto(contato[k]) !== '') escrever[k] = contato[k];
    if (c.gravar && Object.keys(escrever).length) await c.chat.gravarAtributos(c.conversa, escrever);
  } catch (err) {
    logger.warn({ err: String(err), conversa: c.conversa }, 'chatwoot-sofia: não consegui copiar cidade/idade do contato para o cartão da conversa');
  }
  return { cidadeSabida, ...(cidade ? { cidade } : {}) };
}

/** O que a Sofia pede à porta para cidade e idade, sem inventar formato: texto curto e número inteiro. */
const limpa = (t: string, max: number): string => t.replace(/\s+/g, ' ').trim().slice(0, max);

export function ferramentasDoCartao(c: ContextoDasFerramentasDoCartao): DynamicStructuredTool[] {
  const falasDigitadas = (): ContextoDasFerramentasDoCartao['falas'] => soODigitado(c.falas);

  const registrar_dados_do_paciente = new DynamicStructuredTool({
    name: 'registrar_dados_do_paciente',
    description: descricaoDaFerramentaDeDados(
      'Grava no cartão o que o PACIENTE (quem vai ser atendido) disse: cidade onde mora, idade e a queixa em poucas palavras. Silenciosa: não avise o paciente. Só registre o que foi dito na conversa; não pergunte só para preencher. Se quem escreve é outra pessoa (mãe, filho…), a cidade e a idade são as do PACIENTE, não as de quem escreve — na dúvida, não registre.', !!c.cidadeSabida),
    schema: z
      .object({
        cidade: z.string().min(2).max(60).optional().describe('Cidade do paciente, como ele disse.'),
        idade: z.number().int().min(0).max(120).optional().describe('Idade do paciente em anos, como ele disse.'),
        queixa: z.string().min(3).max(LIMITE_DA_QUEIXA).optional().describe('Queixa em até 12 palavras («dor lombar há 2 meses», «formigamento na perna direita»). Sem dado pessoal além disso.'),
      })
      .refine((v) => v.cidade !== undefined || v.idade !== undefined || v.queixa !== undefined, { message: 'informe ao menos um: cidade, idade ou queixa' }),
    func: async ({ cidade, idade, queixa }: { cidade?: string; idade?: number; queixa?: string }) => {
      if (!camposDoCartaoLigado()) return 'Este canal não registra dados do cartão agora. Siga a conversa.';
      const recusas: string[] = [];
      const gravar: string[] = [];
      const doContato: Record<string, unknown> = {};
      const daConversa: Record<string, unknown> = {};
      const falas = falasDigitadas();
      if (cidade !== undefined) {
        const v = limpa(cidade, 60);
        // a cidade tem de estar nas palavras do paciente (não reconhece fala: só impede o modelo de inventar uma cidade). «Daqui mesmo» NÃO vale: as falas da clínica chegam coladas (`juntarFalas`)
        // e uma cidade citada em qualquer delas (lembrete, cutucada) seria gravada para sempre (`soSeVazio`). Só a cidade que o PACIENTE escreveu.
        if (v && nomeTemLastroNasFalas(v, falas)) {
          doContato.cidade = v;
          gravar.push(`cidade ${v}`);
        } else recusas.push('cidade: o paciente não escreveu essa cidade');
      }
      if (idade !== undefined) {
        if (numeroTemLastroNasFalas(idade, falas)) {
          doContato.idade = idade;
          gravar.push(`idade ${idade}`);
        } else recusas.push('idade: o paciente não escreveu esse número');
      }
      if (queixa !== undefined) {
        const v = limpa(queixa, LIMITE_DA_QUEIXA);
        // a queixa é resumo (não se exige o texto), mas ao menos uma palavra significativa dela tem de estar nas falas do paciente: o modelo não inventa queixa
        if (v && queixaTemLastroNasFalas(v, falas)) {
          daConversa.queixa = v;
          gravar.push(`queixa «${v}»`);
          if (queixaDeVerdade(v)) c.aoAceitarQueixa?.(v);
        } else if (v) recusas.push('queixa: o paciente não escreveu isso');
      }
      if (!gravar.length) return `NADA REGISTRADO — ${recusas.join('; ')}.`;
      const resto = recusas.length ? ` Não registrei: ${recusas.join('; ')}.` : '';
      if (c.seco) return `[SECO] Registraria: ${gravar.join(', ')}.${resto}`;
      // cada gravação é independente: a falha do contato não perde a queixa (e vice-versa). Só PREENCHE VAZIO: o que a equipe digitou ou a Sofia já gravou não é trocado.
      const gravados: string[] = [];
      const mantidos: string[] = [];
      let falhou = false;
      if (Object.keys(doContato).length) {
        try {
          if (!c.contatoId || !c.chat.gravarAtributosDoContato) throw new Error('sem contato no Chatwoot');
          const { gravados: feitos, contato: doContatoAntes } = await c.chat.gravarAtributosDoContato(c.contatoId, doContato, { soSeVazio: true });
          for (const k of Object.keys(doContato)) (feitos.includes(k) ? gravados : mantidos).push(k === 'cidade' ? `cidade ${doContato.cidade}` : `idade ${doContato.idade}`);
          // o ESPELHO (ver `ESPELHO_NO_CARTAO`): o cartão da conversa recebe o que o CONTATO tem agora — o que acabou de entrar, ou o que ele já tinha (equipe, conversa anterior): o contato manda.
          // O valor que ele já tinha é o que a própria gravação leu (`doContatoAntes`): sem um segundo GET.
          for (const k of Object.keys(doContato)) {
            if (!ESPELHO_NO_CARTAO.includes(k)) continue;
            if (feitos.includes(k)) daConversa[k] = doContato[k];
            else if (texto(doContatoAntes[k])) daConversa[k] = doContatoAntes[k];
          }
        } catch (err) {
          falhou = true;
          logger.warn({ err: String(err), conversa: c.conversa }, 'chatwoot-sofia: não consegui gravar cidade/idade no contato');
        }
      }
      if (Object.keys(daConversa).length) {
        try {
          const lida = await c.chat.conversa(c.conversa).catch(() => null);
          // a leitura falhou: não dá para saber o que já há no cartão (da equipe), então NÃO grava
          if (!lida) throw new Error('não consegui ler a conversa');
          // só PREENCHE VAZIO, campo a campo: a queixa que já está lá fica (e é dita); o espelho de cidade/idade é silencioso (já é o que o contato recebeu)
          const escrever: Record<string, unknown> = {};
          for (const [k, v] of Object.entries(daConversa)) {
            if (texto(lida.attrs[k])) {
              if (k === 'queixa') mantidos.push('queixa');
            } else escrever[k] = v;
          }
          if (Object.keys(escrever).length) {
            await c.chat.gravarAtributos(c.conversa, escrever);
            if (escrever.queixa !== undefined) gravados.push(`queixa «${escrever.queixa}»`);
          }
        } catch (err) {
          // falha só do espelho (nada de queixa a gravar): o contato já ficou certo, a Sofia não precisa ouvir «parte não gravada»
          if (daConversa.queixa !== undefined) falhou = true;
          logger.warn({ err: String(err), conversa: c.conversa }, 'chatwoot-sofia: não consegui gravar queixa/cidade/idade no cartão da conversa');
        }
      }
      const partes = [gravados.length ? `Registrado no cartão: ${gravados.join(', ')}.` : '', mantidos.length ? `Já tinha (mantido): ${mantidos.join(', ')}.` : '', falhou ? 'Parte NÃO foi gravada agora; siga a conversa, não avise o paciente.' : ''].filter(Boolean);
      return `${partes.join(' ') || 'Nada a gravar.'}${resto}`;
    },
  });

  const registrar_nome_do_paciente = new DynamicStructuredTool({
    name: 'registrar_nome_do_paciente',
    description:
      'Grava no contato o nome de QUEM ESCREVE (quando é o próprio paciente) ou anota o do paciente (quando é outra pessoa), quando o paciente o DISSE na conversa e o contato está com nome provisório («Lead 01», sufixo de data, ponto, telefone). Silenciosa. Nunca invente nem complete um nome: só o que foi escrito. Se quem escreve é outra pessoa (mãe, filho, esposa), o nome é o do PACIENTE, não o de quem escreve, e quem_escreve = outra_pessoa: nesse caso o contato NÃO muda, só fica uma nota para a equipe. Nome já digitado pela equipe não é trocado.',
    schema: z.object({
      nome: z.string().min(2).max(80).describe('Nome do paciente exatamente como foi dito (primeiro nome ou completo).'),
      quem_escreve: z.enum(['o_proprio_paciente', 'outra_pessoa']).describe('Quem está digitando as mensagens: o próprio paciente ou outra pessoa por ele.'),
    }),
    func: async ({ nome, quem_escreve }: { nome: string; quem_escreve: 'o_proprio_paciente' | 'outra_pessoa' }) => {
      if (!camposDoCartaoLigado()) return 'Este canal não grava nome agora. Siga a conversa.';
      const dito = normalizarNome(nome);
      if (!dito) return 'RECUSADO: informe o nome do paciente.';
      if (!nomeTemLastroNasFalas(dito, falasDigitadas())) return 'RECUSADO: esse nome não foi escrito pelo paciente nesta conversa. Só registre o que foi dito; se precisar, pergunte o nome.';
      if (c.estadoDoNome === 'desligado') return 'Este canal não grava o nome no contato. Siga a conversa usando o nome.';
      if (!nomeProvisorio(c.nomeAtual, c.telefone)) return 'O contato já tem um nome (de perfil ou digitado pela equipe): fica como está. Siga a conversa.';
      // quem escreve é OUTRA pessoa (mãe, filho, esposa): o contato NÃO recebe o nome do paciente (a régua chamaria o filho pelo nome da mãe e vice-versa: «Oi, Ana»).
      // Só a nota privada registra o nome, para a equipe decidir (decisão do João pendente).
      if (quem_escreve === 'outra_pessoa') {
        if (c.seco || c.estadoDoNome === 'seco') {
          c.anotarSimulacao(dito);
          return `[SECO] Deixaria a nota «nome do paciente: ${dito}» (o contato não recebe o nome de outra pessoa).`;
        }
        if (anotarGravacaoDoNome(c.controleDoNome, c.conversa, dito)) {
          await c.chat.nota(c.conversa, NOTA_DO_NOME_DE_OUTRA_PESSOA(dito)).catch((err: unknown) => logger.warn({ err: String(err), conversa: c.conversa }, 'chatwoot-sofia: não consegui deixar a nota do nome do paciente'));
        }
        return `Anotado para a equipe: o paciente se chama ${dito}. O nome do contato fica como está (quem escreve é outra pessoa).`;
      }
      const gravar = nomeParaGravar(c.nomeAtual, dito);
      if (c.seco || c.estadoDoNome === 'seco') {
        c.anotarSimulacao(gravar);
        return `[SECO] Gravaria o nome «${gravar}» no contato.`;
      }
      if (!c.contatoId || !c.chat.salvarNomeDoContato) return 'NÃO gravei o nome: esta conversa não tem contato no Chatwoot. Siga a conversa.';
      // algo de fora (o Evolution com o nome do perfil, ou a equipe) já trocou o nome salvo 2 vezes: pára de brigar com ele
      if (!podeGravarONome(c.controleDoNome, c.conversa, gravar)) {
        logger.warn({ conversa: c.conversa, limite: LIMITE_DE_GRAVACOES }, 'chatwoot-sofia: o nome do contato já foi gravado e voltou a ser provisório; parei de regravar (algo de fora o está trocando)');
        return 'O nome não ficou gravado (algo de fora o troca). Siga a conversa.';
      }
      let r: 'gravado' | 'ja-tem-nome';
      try {
        r = await c.chat.salvarNomeDoContato(c.contatoId, gravar, (atual) => nomeProvisorio(atual, c.telefone));
      } catch (err) {
        logger.warn({ err: String(err), conversa: c.conversa }, 'chatwoot-sofia: não consegui salvar o nome no contato');
        return 'NÃO consegui gravar o nome agora. Siga a conversa.';
      }
      if (r !== 'gravado') return 'O contato já tem um nome (digitado pela equipe no meio da conversa): fica como está.';
      if (anotarGravacaoDoNome(c.controleDoNome, c.conversa, gravar)) {
        await c.chat.nota(c.conversa, NOTA_DO_NOME(gravar)).catch((err: unknown) => logger.warn({ err: String(err), conversa: c.conversa }, 'chatwoot-sofia: nome salvo, mas não consegui deixar a nota'));
      }
      return `Nome salvo no contato: ${gravar}.`;
    },
  });

  return [registrar_dados_do_paciente, registrar_nome_do_paciente];
}
