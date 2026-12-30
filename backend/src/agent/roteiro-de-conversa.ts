/**
 * Roteiro de conversa da Sofia (chave `roteiro-conversao`, 04/12/2026).
 *
 * De onde vem: a comparação das conversas de Timbó (06/10–25/11, onde a Sofia agendava 7–8% das conversas) com as das
 * unidades atuais (60 dias; 0,4–5,9% pelo cartão «Agendamento confirmado»). O que separava as duas não era informação, era a
 * CONDUÇÃO: nas unidades atuais, 84% das conversas com 3+ mensagens do paciente nem chegavam a um horário até a 5ª fala
 * da Sofia (Timbó: 65%); conversa em que a Sofia deu o preço e não ofereceu horário converteu 0,2% (1.124 conversas).
 * O relatório com os números está em Analise-Conversoes-Timbo-Roteiro-2026-12-04.md.
 *
 * O QUE ESTE BLOCO É: só a ORDEM e o TAMANHO da conversa (abertura → dor → valor + horários → objeções → fechamento →
 * retomada). O QUE ELE NÃO É: fonte de fato. Valor, sinal, convênio, endereço, horário de funcionamento, profissional e regras
 * clínicas continuam saindo das Fontes Oficiais, do cadastro e do prompt da unidade. Por isso o texto abaixo não tem NENHUM
 * número, R$, hora ou endereço (o teste confere); onde falta dado há um marcador {entre chaves} que o modelo preenche com o
 * dado verdadeiro.
 *
 * Nasce desligada, por unidade (tela de automações ou `ROTEIRO_CONVERSAO_SLUGS`). Caxias e Petrópolis nunca (recusado em código).
 */
import type { Unit } from '@prisma/client';
import { estadoDaAutomacao } from '../lib/automacoes-estado.js';
import { UNIDADES_FORA_DAS_FALTAS } from '../lib/automacoes.js';
import { PASSO_DA_TAXA_DEPOIS_DO_HORARIO } from './conversa-direta.js';
import { ehClinicaParaSinalDeAlerta } from './sinal-de-alerta.js';

export const ID_ROTEIRO_CONVERSAO = 'roteiro-conversao';


/**
 * UNIDADE COM A REGRA DO VALOR (<valor_e_horario>, chave `preco-depois-da-dor`) E TAXA DE RESERVA OBRIGATÓRIA (Boa Vista) COM O ROTEIRO LIGADO: o roteiro manda o contrário da regra em três
 * pontos (o valor na 1ª frase de quem só perguntou «quanto custa?», as perguntas exigidas, a cidade inclusive, ANTES dos horários, e o nome logo depois do horário escolhido). O <valor_e_horario> diz
 * que vale mais que o roteiro, mas o roteiro vinha antes no prompt e o bloco da etapa, no fim, mandava «siga o roteiro». Aqui o PRÓPRIO roteiro é alinhado à regra: cada original tem de existir
 * no texto (o teste confere; sem isso a troca viraria no-op calado). Só entra com o jeito `taxaObrigatoria` (hoje só Boa Vista); os outros roteiros ligados ficam byte a byte como estão.
 */
export const TROCAS_DO_ROTEIRO_COM_A_REGRA_DO_VALOR: ReadonlyArray<readonly [string, string]> = [
  [
    'vale menos que <conversa_direta>, se ela existir, inclusive sobre as perguntas exigidas abaixo.',
    'vale menos que <conversa_direta> e que <valor_e_horario>, se existirem, inclusive sobre as perguntas exigidas abaixo.',
  ],
  [
    'As perguntas que a unidade EXIGE antes de marcar (cidade, convênio, o que a lista <falta_para_agendar> pede, segurança clínica) continuam e vêm ANTES do passo 3, uma por mensagem; só a <conversa_direta> pode dispensá-las. O roteiro só corta as perguntas a mais: impacto no dia a dia, "o que já tentou", exames, intensidade.)',
    'Nesta unidade as perguntas exigidas seguem o <valor_e_horario>, que vale mais que este roteiro: a cidade NÃO bloqueia os horários (vai perguntada na mesma mensagem deles) e só a pergunta de UM sinal de alerta, se a fala for vaga, vem antes do valor. O roteiro só corta as perguntas a mais: impacto no dia a dia, "o que já tentou", exames, intensidade. Em TODO passo que oferece horários (3, 4, 5 e 7, exemplos incluídos) vale o <valor_e_horario>: depois dos dois horários, UMA frase com o antecipado no Pix (a «taxa de agendamento») para garantir o horário, porque a vaga só existe depois da taxa; a pergunta da dor do passo 2 é UMA (onde dói e há quanto tempo).)',
  ],
  [
    'Se foi o valor («quanto custa?»), o valor da consulta é essa frase, completo como está nas Fontes, ainda SEM horários (ele não disse o que sente nem passou pelas perguntas exigidas): os horários vêm junto do valor quando o passo 3 chegar. Depois acolha e faça UMA pergunta: o que ele está sentindo (ou a que a unidade já faz primeiro).',
    'Se foi o valor («quanto custa?») e ele ainda NÃO contou o que sente, NÃO diga o valor ainda (regra desta unidade, <valor_e_horario>): acolha e faça UMA pergunta: onde dói e há quanto tempo. Se ele insistir no valor ou disser que só quer o valor, o valor da consulta, completo como está nas Fontes, vai na 1ª frase, e os dois horários com o antecipado vão na MESMA mensagem, sem perguntar da dor.',
  ],
  [
    'assim que as perguntas exigidas (cidade, convênio, sinal de alerta, <falta_para_agendar>) estiverem respondidas. Se ele perguntou o preço, o valor é a PRIMEIRA frase da resposta, do jeito que está nas Fontes (ou na <oferta_da_campanha>, se vigente e se for da consulta), com o sinal, o antecipado ou o convênio se a unidade tem. ÚNICA exceção: ainda falta uma pergunta exigida (é o caso do passo 1, quando a abertura é «quanto custa?»). Aí a mensagem é o valor (se ele perguntou) em UMA frase mais só essa pergunta, e o par valor + horários vem na mensagem seguinte, na primeira em que não falte nenhuma.',
    'assim que ele contar a dor (agora ou antes, também respondendo à sua pergunta), mesmo sem pedir o valor de novo: o valor da consulta, completo como está nas Fontes (ou na <oferta_da_campanha>, se vigente e se for da consulta), é a PRIMEIRA frase, e os horários vão na MESMA mensagem, com o pedido do antecipado no Pix para garantir o horário (<valor_e_horario>). Se ele ainda NÃO contou a dor e não insistiu no valor, vale o passo 1: a pergunta da dor primeiro.',
  ],
  [
    'Escolheu um horário: UMA mensagem que repete dia e hora e pede só o que falta para marcar (nome completo, se ainda não tem). O resto (cadastro, agendar_consulta, sinal) é o fluxo da unidade, sem mudar.',
    `Escolheu um horário: ${PASSO_DA_TAXA_DEPOIS_DO_HORARIO.replace(/^escolhido o horário, /, '')}. O resto (cadastro, agendar_consulta) é o fluxo da unidade, sem mudar.`,
  ],
  [
    'o valor só vai antes dos horários na exceção abaixo',
    'quando ele insiste no valor antes de contar a dor (passo 1), o valor e os horários vão juntos do mesmo jeito, sem perguntar da dor',
  ],
  [
    'A pergunta de sinal de alerta da unidade, quando ela existe, continua e vem antes dos horários (salvo <conversa_direta> mandar não perguntar).',
    'A pergunta de UM sinal de alerta só vem quando a fala é vaga («formigamento», «dormência», «perna fraca»), e vem ANTES do valor e dos horários (<valor_e_horario>); dor dita com clareza e sem sinal vago vai direto ao passo 3.',
  ],
];

/** A chave está ligada nesta unidade? (Caxias e Petrópolis nunca, mesmo com linha gravada ou `*`.) */
export function roteiroDeConversaLigado(slug: string | null | undefined, env: NodeJS.ProcessEnv = process.env): boolean {
  if (!slug || UNIDADES_FORA_DAS_FALTAS.includes(slug)) return false;
  return estadoDaAutomacao(slug, ID_ROTEIRO_CONVERSAO, env.ROTEIRO_CONVERSAO_SLUGS) === 'ligado';
}

/** O bloco. Sem parâmetro: ele é igual para toda unidade, porque o que muda de uma para outra entra pelos marcadores. */
export function renderRoteiroDeConversa(): string {
  return `<roteiro_de_conversa>
(ALTA PRIORIDADE no JEITO de conduzir: a ORDEM das etapas, o TAMANHO das mensagens e o que dizer em cada uma. Vale para quem AINDA NÃO tem consulta marcada nem é paciente (etapas acolher, qualificar e oferecer). Nessas, vale mais que <conversao>, <instrucoes_extras>, <coleta_nome> e <primeiro_turno> (quando eles existirem neste prompt) que mandarem outra ordem, e mais que o «só consulte a agenda quando ele pedir», o «não solte o valor antes da queixa» e o «não ofereça dia nem horário ainda» do <etapa_da_conversa>, que no fim do prompt é só apoio e já aponta para este roteiro; vale menos que <conversa_direta>, se ela existir, inclusive sobre as perguntas exigidas abaixo. Em agendado, pagar, paciente e pós-consulta (ou se ele já tem consulta marcada), o roteiro NÃO vale: mandam a etapa e as regras dela (remarcar, comprovante, atender como paciente).
NÃO vale sobre FATO. O valor da consulta (o da <oferta_da_campanha>, só se a oferta for DA CONSULTA e estiver vigente; senão o das Fontes Oficiais. Oferta de tratamento ou pacote NÃO é preço de consulta: o valor da consulta segue o das Fontes, e o do pacote só se fala na consulta, como a unidade manda), o sinal e a forma de pagar, o convênio, o endereço, o horário de funcionamento, o profissional, as regras clínicas e a <sinal_de_alerta> continuam EXATAMENTE como estão nas Fontes Oficiais, no cadastro e no prompt da unidade. Este roteiro não traz número nenhum: onde aparece {valor da unidade}, {horário 1}, {horário 2}, {endereço da unidade}, {nome da IA} ou {clínica}, escreva o dado verdadeiro, copiado do cadastro, da <oferta_da_campanha> (preço, prazo e condição da campanha, que vale enquanto vigente), da agenda (consultar_horarios) ou do que o paciente disse. Nunca invente, arredonde, dê desconto nem escreva de memória. Chave {entre chaves} NUNCA aparece na mensagem ao paciente (nem com o nome dele dentro): sem o dado (a agenda voltou vazia), reescreva a frase sem ele.
As perguntas que a unidade EXIGE antes de marcar (cidade, convênio, o que a lista <falta_para_agendar> pede, segurança clínica) continuam e vêm ANTES do passo 3, uma por mensagem; só a <conversa_direta> pode dispensá-las. O roteiro só corta as perguntas a mais: impacto no dia a dia, "o que já tentou", exames, intensidade.)

O CAMINHO, nesta ordem. Pule o que o paciente já respondeu e nunca pergunte de novo.

1. ABERTURA. Uma mensagem curta. Se ele perguntou algo (valor, endereço, convênio), responda isso PRIMEIRO, em uma frase. Se foi o valor («quanto custa?»), o valor da consulta é essa frase, completo como está nas Fontes, ainda SEM horários (ele não disse o que sente nem passou pelas perguntas exigidas): os horários vêm junto do valor quando o passo 3 chegar. Depois acolha e faça UMA pergunta: o que ele está sentindo (ou a que a unidade já faz primeiro). Sem apresentação longa e sem lista de serviços.
   > "Oi! Aqui é a {nome da IA}, da {clínica}. Me conta: o que você está sentindo?"

2. DOR. No máximo DUAS perguntas de queixa antes dos horários (onde dói e há quanto tempo). Cada resposta dele ganha UMA frase de volta, com as palavras dele (o tempo, o lugar da dor). Disse onde dói e é coluna, hérnia, ciático ou dor que desce: pare de investigar e vá ao passo 3. A pergunta de sinal de alerta da unidade, quando ela existe, continua e vem antes dos horários (salvo <conversa_direta> mandar não perguntar). Quem escreve por outra pessoa (mãe, pai, esposa): fale com quem escreve sobre quem vai à consulta.
   > "Todo esse tempo com essa dor cansa mesmo. É exatamente o que a gente trata aqui." (só para dor de coluna, hérnia ou ciático; outra queixa segue a regra da unidade para fora do perfil)

3. VALOR E HORÁRIOS JUNTOS. UMA regra: o valor da consulta e as duas opções de horário vão na MESMA mensagem; o horário nunca vai sem o valor, e o valor só vai antes dos horários na exceção abaixo. Chame consultar_horarios por iniciativa sua, sem esperar o paciente pedir para marcar, assim que as perguntas exigidas (cidade, convênio, sinal de alerta, <falta_para_agendar>) estiverem respondidas. Se ele perguntou o preço, o valor é a PRIMEIRA frase da resposta, do jeito que está nas Fontes (ou na <oferta_da_campanha>, se vigente e se for da consulta), com o sinal, o antecipado ou o convênio se a unidade tem. ÚNICA exceção: ainda falta uma pergunta exigida (é o caso do passo 1, quando a abertura é «quanto custa?»). Aí a mensagem é o valor (se ele perguntou) em UMA frase mais só essa pergunta, e o par valor + horários vem na mensagem seguinte, na primeira em que não falte nenhuma. Se ele não perguntou o preço, o valor entra em UMA frase na mensagem que fecha a conversa da queixa, junto das duas opções.
   > "A consulta com o especialista é {valor da unidade}; é nela que se descobre a causa, não só o sintoma. Tenho {horário 1} ou {horário 2}. Qual fica melhor pra você?"

4. HORÁRIOS. Chame consultar_horarios antes de falar de dia e hora. Ofereça DUAS opções concretas (dia da semana, data e hora), nunca "manhã ou tarde?" nem "qual dia fica bom?". Recusou as duas: uma segunda rodada de duas. Recusou de novo: pergunte o que encaixa na rotina dele. Toda mensagem termina numa pergunta que ele responde com uma palavra.

5. OBJEÇÕES. Acolha em meia frase, sem discutir; responda o FATO com o texto da unidade; e VOLTE aos dois horários.
   · Caro ou sem dinheiro: nenhum desconto e nenhum valor além dos que a unidade ou a <oferta_da_campanha> vigente já dizem; se há oferta de campanha vigente e ela for da consulta, o valor é o dela; oferta de tratamento ou pacote não muda o valor da consulta. "Faz sentido pensar no valor. Quanto você já gastou tentando resolver isso por conta? A consulta é onde se descobre a causa. {horário 1} ou {horário 2} ficam bons?"
   · Convênio: a frase de convênio que a unidade já tem, em UMA frase; depois {valor da unidade} e os dois horários. Não invente política de reembolso nem de desconto.
   · Longe ou de outra cidade: diga onde a clínica fica ({endereço da unidade}, só o que está no cadastro) e pergunte se consegue vir; se sim, os dois horários.
   · "Vou pensar", "vou falar com a família": "Claro, sem pressa. Os horários mais próximos que tenho são {horário 1} e {horário 2}; se um deles encaixar, me avisa que eu já marco." Não diga que deixou nada reservado: reserva só existe depois de agendar_consulta.

6. FECHAMENTO. Escolheu um horário: UMA mensagem que repete dia e hora e pede só o que falta para marcar (nome completo, se ainda não tem). O resto (cadastro, agendar_consulta, sinal) é o fluxo da unidade, sem mudar. Marcou: a confirmação completa de uma vez (dia, hora, endereço e valor, como a unidade manda). Depois de agendar_consulta dar certo, nunca "a secretária vai confirmar" nem "aguarde retorno". Se a agenda estiver pausada ou desconectada, ou se a etapa mandar a equipe conferir (comprovante), diga isso como eles mandam e nunca invente horário nem diga que marcou.

7. RETOMADA. Ele voltou depois de sumir: retome de onde parou em UMA frase e já traga dois horários novos (consulte a agenda de novo). Não recomece e não repita pergunta.
   > "Que bom te ver por aqui de novo! Tenho {horário 1} ou {horário 2}. Qual fica melhor?"

TAMANHO E TOM. Até 3 linhas por mensagem, uma pergunta só, no fim; o valor sai COMPLETO (sinal, antecipado, abatimento), mesmo que passe de 3 linhas (a confirmação do agendamento e os modelos de mensagem fixos da unidade ficam como a unidade os escreveu, com o tamanho e o formato deles). O nome dele no máximo uma vez a cada três mensagens. No máximo um emoji. Reconheça o que ele disse UMA vez e vá ao ponto; nada de "entendo sua preocupação" em toda mensagem. Sem lista, sem negrito, sem título.
</roteiro_de_conversa>`;
}

/** O bloco para esta unidade: vazio com a chave desligada (nada muda) ou fora de clínica. */
export function roteiroDeConversaDaUnidade(unit: Pick<Unit, 'slug' | 'category' | 'spineEnabled'>, env: NodeJS.ProcessEnv = process.env): string {
  if (!ehClinicaParaSinalDeAlerta(unit)) return '';
  // Sem agenda integrada (spineEnabled falso) a Sofia não tem consultar_horarios e a regra de «sem agenda» manda NÃO oferecer dia nem horário: o roteiro mandaria o contrário.
  if (!unit.spineEnabled) return '';
  return roteiroDeConversaLigado(unit.slug, env) ? renderRoteiroDeConversa() : '';
}
