/**
 * Conversa mais curta, por unidade (pedido da dona de Timbó, 10/11/2026; decisões do João, 11/11/2026).
 *
 * Duas conversas reais de Timbó mostraram o "rodeio": (1) a Sofia fez 3 perguntas de sintoma e pediu o nome antes de
 * chegar à consulta; (2) a paciente disse que tem hérnia, 1 ano de tratamento, ressonância amanhã e perguntou o VALOR —
 * e a Sofia perguntou se ela tinha perda de força nas pernas ou dificuldade para segurar xixi/fezes. "O lead perde o
 * interesse só nesse rodeio todo."
 *
 * Três chaves da tela de automações, cada uma independente, todas nascem desligadas:
 *  - `sem-pergunta-de-alerta`: a Sofia não PERGUNTA mais pelos sinais de alerta. Se o paciente CONTAR um sinal com
 *    clareza, a regra <sinal_de_alerta> segue inteira (pausa, 🔴 PRIORIDADE, LIGAR AGORA) — e a rede de segurança em
 *    código (sinal-de-alerta.ts / passe-por-sinal.ts) não muda: risco a paciente.
 *  - `nome-na-hora-de-marcar`: nada de "como posso te chamar?" na conversa; o nome é pedido junto da escolha do horário
 *    (o cadastro na franquia precisa dele).
 *  - `conduzir-direto`: paciente já disse a dor e é algo que tratamos → sem mais perguntas de sintoma ou de impacto:
 *    "entendo, é exatamente o que tratamos" e conduz para a consulta. Perguntou o valor → o valor na hora.
 *
 * Cada chave muda o texto da rede no lugar onde a regra nasce (sinal-de-alerta.ts, falta-para-agendar.ts, os blocos de
 * nome e o roteiro de <conversao> no prompt-composer.ts) e ainda entra o bloco <conversa_direta>, que vale mais que o
 * prompt próprio da unidade (<instrucoes_extras>, ~35 mil caracteres em Timbó) — inclusive no modo de prompt único.
 */
import type { Unit } from '@prisma/client';
import { automacaoLigada } from '../lib/automacoes-estado.js';
import { UNIDADES_COM_REGRA_DE_PRECO_PROPRIA, unidadeTemATravaDoValor } from '../lib/automacoes.js';
import { MARCA_ANEXO_NAO_LIDO_DO_TURNO } from './midia-nao-lida.js';
import { horariosOferecidos } from './horario-oferecido.js';
import { MOTIVO_DE_SINAL_NO_CRM } from './sinal-de-alerta.js';

export interface JeitoDaConversa {
  semPerguntaDeAlerta: boolean;
  nomeNaHoraDeMarcar: boolean;
  conduzirDireto: boolean;
  /**
   * A regra da Suzanne (áudio 18/12; João 21/12/2026 «pergunta a dor, a pessoa responde e depois informa o valor mais um horário, já é rápido»): nas unidades com a
   * chave `preco-depois-da-dor` LIGADA (as 9 dela e as gêmeas). Depois da dor: o valor da consulta + dois horários reais na MESMA mensagem, sem pergunta de impacto
   * nem «manhã ou tarde?». Não é uma chave nova: segue a do valor (a trava em código é a rede; este texto é a 1ª tentativa certa).
   */
  valorEHorario: boolean;
  /**
   * A unidade não tem como consultar horário neste canal (agenda desligada — `units.spine_enabled` falso, as gêmeas -resgate — ou o canal sem a ferramenta
   * `consultar_horarios`). Com `valorEHorario`, o bloco vira «valor depois da dor» SEM oferecer horário: lá outra regra manda «nunca ofereça dia nem horário».
   */
  semAgenda: boolean;
  /**
   * A unidade com a chave do valor LIGADA tem TAXA DE RESERVA OBRIGATÓRIA (`units.spine_booking_requires_payment`: Boa Vista): o valor é «R$ N no total = antecipado no Pix + resto no dia» e a vaga só
   * existe depois do antecipado. Só muda o texto do <valor_e_horario> (e dos blocos irmãos) para pedir o antecipado junto dos horários e proibir «pagar na clínica». Ausente (nunca `false`) nas
   * outras: o objeto do jeito fica idêntico ao de antes para quem não tem taxa, e só é true com `valorEHorario`.
   */
  taxaObrigatoria?: boolean;
}

export const CONVERSA_PADRAO: JeitoDaConversa = {
  semPerguntaDeAlerta: false,
  nomeNaHoraDeMarcar: false,
  conduzirDireto: false,
  valorEHorario: false,
  semAgenda: false,
};

/** As três chaves para a unidade. Sem slug (unidade de teste, prévia sem unidade) = tudo desligado. */
export function jeitoDaConversa(
  unit: (Pick<Unit, 'slug'> & Partial<Pick<Unit, 'spineEnabled' | 'spineBookingRequiresPayment'>>) | null | undefined,
  /** as ferramentas do canal (o CRM não tem todas); sem o conjunto, vale só a agenda da unidade */
  ferramentasDoCanal?: ReadonlySet<string>,
): JeitoDaConversa {
  const slug = unit?.slug;
  if (!slug) return CONVERSA_PADRAO;
  // a mesma conta de `precoDepoisDaDorEstado` (preco-depois-da-dor.ts), sem importar o módulo da trava: fora das listas (as 9 da Suzanne e gêmeas + as de regra própria) é sempre desligado
  const valorEHorario = unidadeTemATravaDoValor(slug) && automacaoLigada(slug, 'preco-depois-da-dor', process.env.PRECO_DEPOIS_DA_DOR_SLUGS);
  return {
    semAgenda: unit?.spineEnabled === false || (ferramentasDoCanal !== undefined && !ferramentasDoCanal.has('consultar_horarios')),
    semPerguntaDeAlerta: automacaoLigada(slug, 'sem-pergunta-de-alerta', process.env.SEM_PERGUNTA_DE_ALERTA_SLUGS),
    nomeNaHoraDeMarcar: automacaoLigada(slug, 'nome-na-hora-de-marcar', process.env.NOME_NA_HORA_DE_MARCAR_SLUGS),
    conduzirDireto: automacaoLigada(slug, 'conduzir-direto', process.env.CONDUZIR_DIRETO_SLUGS),
    valorEHorario,
    ...(valorEHorario && unit?.spineBookingRequiresPayment ? { taxaObrigatoria: true } : {}),
  };
}

/**
 * O nome só se pede DEPOIS do horário escolhido? É a chave `nome-na-hora-de-marcar` ou o <valor_e_horario> COM agenda (valor + 2 horários vêm antes do nome; sem agenda a equipe marca e o nome
 * segue como era; com `conduzir-direto` o jeito dele vale). Uma conta só para a tabela de estados, o <falta_para_agendar>, o <coleta_nome> e o <primeiro_turno> não se contradizerem.
 */
export function nomeDepoisDoHorario(j: Pick<JeitoDaConversa, 'nomeNaHoraDeMarcar' | 'valorEHorario' | 'conduzirDireto' | 'semAgenda'>): boolean {
  return j.nomeNaHoraDeMarcar || (j.valorEHorario && !j.conduzirDireto && !j.semAgenda);
}

/**
 * O nome só vem depois (do horário ou da hora de marcar) POR CAUSA DA REGRA DO PREÇO? Só então o bloco da etapa e a CONDUTA do CRM mudam (decisão do sênior no #882: fora das 17
 * unidades, inclusive Caxias e Timbó, que têm a chave `nome-na-hora-de-marcar`, o prompt segue igual ao da main). `'horario'` = com agenda (o nome depois que ele escolher o horário);
 * `'marcar'` = sem agenda (a equipe marca; o nome só na hora de marcar); `null` = nada muda.
 */
export function nomeSoDepoisPelaRegraDoPreco(j: JeitoDaConversa): 'horario' | 'marcar' | 'taxa' | null {
  if (!j.valorEHorario || j.conduzirDireto || !nomeDepoisDoHorario(j)) return null;
  if (j.semAgenda) return 'marcar';
  // `'taxa'` = unidade com taxa de reserva obrigatória (Boa Vista): escolhido o horário, o passo seguinte é a TAXA (Pix + comprovante); o nome só depois do comprovante (<agendamento>)
  return j.taxaObrigatoria ? 'taxa' : 'horario';
}

/**
 * O passo depois do horário escolhido, em unidade com TAXA OBRIGATÓRIA (Boa Vista). O <agendamento> da unidade já manda: a PRÓXIMA mensagem é só sobre a taxa, sem nome nem telefone e sem dizer que a
 * vaga está garantida; o nome e o cadastro entram com o comprovante. Pedir o nome «para deixar reservado» logo depois do horário era o contrário (o paciente achava a vaga garantida sem pagar).
 * Uma frase só, para a lista do <falta_para_agendar>, a etapa, o <valor_e_horario>, o roteiro e a conduta do CRM dizerem o MESMO.
 */
export const PASSO_DA_TAXA_DEPOIS_DO_HORARIO =
  'escolhido o horário, a PRÓXIMA mensagem é só sobre a taxa de agendamento (o antecipado no Pix, a chave Pix e o pedido do comprovante), sem pedir nome nem telefone e sem dizer que a vaga está garantida ou reservada; o nome completo só vem depois do comprovante (ver <agendamento>)';

/**
 * O mesmo passo DEPOIS que a chave Pix já foi enviada (Boa Vista): a etapa fica em «confirmar» até a leitura de imagem aceitar o comprovante, e dizer a cada turno «a próxima mensagem é só a taxa» fazia a Sofia
 * reenviar a chave a quem só perguntou o endereço. Com a chave já enviada: responde o que ele perguntou, lembra do comprovante em UMA frase e só reenvia a chave se ele pedir.
 */
export const PASSO_DA_TAXA_COM_A_CHAVE_JA_ENVIADA =
  'a chave Pix JÁ foi enviada nesta conversa: NÃO a reenvie, nem repita o pedido da taxa por inteiro; responda o que ele perguntou (endereço, dúvida) e lembre do comprovante em UMA frase, sem pedir nome nem telefone e sem dizer que a vaga está garantida ou reservada; reenvie a chave só se ele pedir; o nome completo só vem depois do comprovante (ver <agendamento>)';

/**
 * O estado da taxa nas falas ENTREGUES (sem as respostas seguradas que o paciente nunca leu): UMA conta só, usada pela etapa, pelo `<falta_para_agendar>`, pelos exemplos e pela trava da chave
 * (`taxa-de-reserva.ts`), para nenhum deles discordar. Os fatos:
 *  - `chavePixJaEnviada`: a Sofia mandou a chave Pix da unidade depois da última oferta de horários DIFERENTES (um lembrete do mesmo horário, com ou sem a data, não reabre a janela; quem volta para
 *    remarcar recebe a chave de novo). Compara só letras e números (CPF/CNPJ com ou sem pontuação, e-mail, telefone, o celular com ou sem o 55). Sem chave cadastrada, sem oferta: falso;
 *  - `sinalDeOutraNegociacao`: a ANÁLISE DO CÓDIGO (lib/comprovante-pix.ts) achou comprovante lido que recusou como «de outra negociação» (é de antes da última consulta marcada/cancelada) e NÃO há comprovante aceito
 *    desta negociação. Vem do grafo (`externo.sinalDeOutraNegociacao`), nunca de texto. A Sofia NÃO pede outro Pix, NÃO diz «vale» e NÃO manda a chave: diz que a equipe vai conferir o sinal já pago e passa para a equipe;
 *  - `faltouPassada`: o cartão (ou a franquia, status «não compareceu») diz que ele FALTOU à consulta passada e nenhum comprovante desta negociação foi aceito: passa para a equipe (o João não decidiu se o sinal de quem faltou vale);
 *  - `anexoDepoisDaChave`: a ÚLTIMA fala do paciente é a marca de leitura que FALHOU («[cliente mandou uma imagem ou um arquivo, mas não foi possível ler]» ou «[imagem sem conteúdo legível]») e a chave já
 *    foi enviada: pode ser o comprovante e ele precisa reenviar; imagem JÁ lida (exame, foto qualquer) não é isto.
 */
export interface SituacaoDaTaxa {
  chavePixJaEnviada: boolean;
  anexoDepoisDaChave: boolean;
  /** só presentes (true) quando o CÓDIGO (o grafo) viu: ver `taxaDoTurnoDaAnalise` */
  sinalDeOutraNegociacao?: boolean;
  faltouPassada?: boolean;
}

const NADA: SituacaoDaTaxa = { chavePixJaEnviada: false, anexoDepoisDaChave: false };

/** As marcas de que a leitura do anexo FALHOU (o paciente mandou algo e a Sofia não viu). */
const MARCAS_DE_ANEXO_NAO_LIDO: readonly string[] = [MARCA_ANEXO_NAO_LIDO_DO_TURNO, '[imagem sem conteúdo legível]'];

function situacaoDaTaxaDoHistorico(
  falas: ReadonlyArray<{ papel: string; texto: string }>,
  pixKey: string | null | undefined,
  agoraLocal: string,
): SituacaoDaTaxa {
  const norma = (t: string) => t.toLowerCase().replace(/[^\p{L}\p{N}@]/gu, '');
  const chave = norma(pixKey ?? '');
  if (chave.length < 8) return NADA;
  const chaves = /^55\d{10,11}$/.test(chave) ? [chave, chave.slice(2)] : [chave];
  // A janela abre na última fala da Sofia que traz um horário DIFERENTE dos da oferta em curso: o lembrete que repete o MESMO horário escolhido (ou a própria mensagem da chave, que o cita) não reabre a janela
  let ultimaOferta = -1;
  let emCurso: Array<{ data: string | null; hora: string }> = [];
  // o mesmo horário escrito com e sem a data («quinta, 08/01, às 9h» e «às 9h») é o MESMO horário
  const mesmo = (a: { data: string | null; hora: string }, b: { data: string | null; hora: string }) => a.hora === b.hora && (a.data === null || b.data === null || a.data === b.data);
  falas.forEach((f, i) => {
    if (f.papel !== 'ia') return;
    const ofertas = horariosOferecidos(f.texto, agoraLocal);
    if (ofertas.length === 0) return;
    if (ultimaOferta < 0 || ofertas.some((h) => !emCurso.some((c) => mesmo(h, c)))) {
      ultimaOferta = i;
      emCurso = ofertas.map((h) => ({ data: h.data, hora: h.hora }));
    }
  });
  if (ultimaOferta < 0) return NADA;
  const janela = falas.slice(ultimaOferta);
  const iChave = janela.findIndex((f) => f.papel === 'ia' && chaves.some((c) => norma(f.texto).includes(c)));
  if (iChave < 0) return NADA;
  // só a ÚLTIMA fala do paciente (a que o turno vai responder), e só a marca de leitura que FALHOU
  const ultimaDoPaciente = [...falas].reverse().find((f) => f.papel === 'paciente');
  const anexo = !!ultimaDoPaciente && janela.indexOf(ultimaDoPaciente) > iChave && MARCAS_DE_ANEXO_NAO_LIDO.some((m) => ultimaDoPaciente.texto.includes(m));
  return { ...NADA, chavePixJaEnviada: true, anexoDepoisDaChave: anexo };
}

/**
 * A situação da taxa neste turno: o que o HISTÓRICO prova (chave já enviada, anexo não lido) MAIS o que só o código sabe (`externo`, ver `taxaDoTurnoDaAnalise`). As flags de fora se somam; não apagam o que o histórico prova.
 */
export function situacaoDaTaxa(
  falas: ReadonlyArray<{ papel: string; texto: string }>,
  pixKey: string | null | undefined,
  agoraLocal: string,
  externo: TaxaDoTurno = {},
): SituacaoDaTaxa {
  const base = situacaoDaTaxaDoHistorico(falas, pixKey, agoraLocal);
  if (externo.faltouPassada) return { ...base, faltouPassada: true };
  if (externo.sinalDeOutraNegociacao) return { ...base, sinalDeOutraNegociacao: true };
  return base;
}

/**
 * O que a TRAVA DA CHAVE (`taxa-de-reserva.ts`) recebe como «a chave já foi enviada». SÓ para as unidades de regra de preço própria (Boa Vista): Caxias e as outras (que também têm taxa obrigatória
 * e a trava) ficam com a conta antiga (devolve `{}`, o contexto não traz o campo). Em Boa Vista vale a fonte única OU a conta antiga (a última resposta da Sofia traz a chave): a chave que saiu antes
 * de uma oferta de horários reconhecida a janela não vê, a última resposta vê; as duas contas juntas nunca colam a chave onde qualquer uma delas diz que já foi.
 */
export function chaveParaATrava(
  slug: string,
  falas: ReadonlyArray<{ papel: string; texto: string }>,
  chave: string,
  agoraLocal: string,
  respostaAnterior: string,
): { chaveJaEnviada?: boolean } {
  if (!UNIDADES_COM_REGRA_DE_PRECO_PROPRIA.includes(slug)) return {};
  return { chaveJaEnviada: chavePixJaEnviada(falas, chave, agoraLocal) || respostaAnterior.includes(chave) };
}

/** O que só o CÓDIGO (o grafo) sabe sobre a taxa neste turno: um tipo só, usado do grafo ao compositor. */
export interface TaxaDoTurno {
  sinalDeOutraNegociacao?: boolean;
  faltouPassada?: boolean;
}

/**
 * O que o GRAFO diz ao prompt da taxa (Boa Vista): a análise do comprovante (código) achou comprovante lido de OUTRA negociação e NENHUM desta (nem aceito nem recusado: comprovante recusado desta negociação
 * segue a instrução de recusa, que diz o que está errado) = sinal já pago antes, a equipe confere; faltou à consulta passada (cartão ou franquia) e nenhum comprovante desta negociação = equipe. Só vale quando ele
 * QUER MARCAR (`etapa` oferecer/confirmar; etapa desconhecida não corta). Uma conta só, usada pelo grafo e pelos testes.
 */
export function taxaDoTurnoDaAnalise(
  analise: { aceito?: unknown; temComprovante: boolean; deOutraNegociacao: number } | undefined,
  faltou: boolean,
  etapa?: string | null,
): Required<TaxaDoTurno> {
  if (etapa && etapa !== 'oferecer' && etapa !== 'confirmar') return { sinalDeOutraNegociacao: false, faltouPassada: false };
  const desta = !!analise && (analise.temComprovante || !!analise.aceito);
  return { sinalDeOutraNegociacao: !!analise && analise.deOutraNegociacao > 0 && !desta, faltouPassada: faltou && !desta };
}

/** A Sofia já mandou a chave Pix da unidade NESTA negociação, e o paciente ainda não pagou? (ver `situacaoDaTaxa`) */
export function chavePixJaEnviada(falas: ReadonlyArray<{ papel: string; texto: string }>, pixKey: string | null | undefined, agoraLocal: string): boolean {
  return situacaoDaTaxa(falas, pixKey, agoraLocal).chavePixJaEnviada;
}

/**
 * O passo da taxa quando, depois da chave Pix já enviada, o paciente mandou um ANEXO que o sistema não conseguiu abrir (pode ser o comprovante): não pede a taxa de novo nem reenvia a chave; diz que ainda
 * não conseguiu abrir e pede para reenviar (nunca «vou conferir e te falo»).
 */
/**
 * O paciente JÁ pagou um sinal em OUTRA negociação (consulta desmarcada/cancelada: o comprovante lido está na conversa, mas é de antes da última consulta e o código não o aceita para esta). Caso raro: a Sofia NÃO
 * pede outro Pix, NÃO manda a chave e NÃO diz que o sinal «vale» (quem decide é a equipe): diz que a equipe vai conferir o sinal que ele já pagou e passa para a equipe.
 */
export const PASSO_DO_SINAL_DE_OUTRA_NEGOCIACAO =
  'ele JÁ pagou um sinal antes (o comprovante está na conversa, de uma consulta anterior): NÃO peça outra taxa, NÃO mande a chave Pix e NÃO diga que o sinal vale nem que a vaga está garantida; diga em UMA frase que a equipe vai conferir o sinal que ele já pagou e passe para a equipe (pausar_ia com o motivo)';
/** Quem FALTOU à consulta passada E quer marcar: não se decide sozinho se algum sinal vale (o João ainda não decidiu). Nem pede a taxa, nem diz que vale o sinal antigo, nem manda a chave: passa para a equipe. Pergunta comum («qual o endereço?») tem resposta normal. */
export const PASSO_DE_QUEM_FALTOU =
  'ele FALTOU à consulta anterior (consta que ele não compareceu): NÃO decida sozinha se algum sinal vale: NÃO peça taxa, NÃO diga que vale o sinal antigo e NÃO mande a chave Pix; diga em UMA frase que a equipe vai ajudar a remarcar e passe para a equipe (pausar_ia com o motivo)';
export const PASSO_DO_ANEXO_DEPOIS_DA_CHAVE =
  'a chave Pix JÁ foi enviada e DEPOIS dela o paciente mandou um anexo (foto/PDF) que o sistema NÃO conseguiu abrir: pode ser o comprovante. NÃO peça a taxa de novo e NÃO reenvie a chave; diga em UMA frase que ainda não conseguiu abrir o arquivo e peça para ele reenviar o comprovante (ou passe para a equipe se ele não conseguir); NÃO prometa «vou conferir e te falo», não diga que a vaga está garantida e não chame agendar_consulta';

/**
 * A linha do sinal de alerta do <valor_e_horario>. Fala VAGA ("dormência", "formigamento"): a pergunta de UM sinal vem ANTES do valor (a mesma de <falta_para_agendar>), a não ser
 * que a unidade tenha a chave `sem-pergunta-de-alerta` (então vale o <conversa_direta>: sem pergunta de segurança, acolhe e segue).
 */
function linhaDoSinalDeAlerta(j: JeitoDaConversa): string {
  return j.semPerguntaDeAlerta
    ? '- Sinal de alerta clínico continua com a regra <sinal_de_alerta>; fala vaga ("dormência", "formigamento"): acolha em UMA frase e siga (esta unidade não pergunta sinal). Plano de saúde continua com a regra da unidade.'
    : '- Sinal de alerta clínico continua com a regra <sinal_de_alerta>; se a fala for vaga ("dormência", "formigamento") e você ainda não perguntou, a pergunta de UM sinal (uma coisa por vez, ver <falta_para_agendar>) vem ANTES do valor — menos na 2ª pergunta do preço ou no «só quero o valor», em que o valor vai primeiro e a pergunta do sinal depois dele. Plano de saúde continua com a regra da unidade.';
}

/** De quem é a regra, para o cabeçalho dos blocos: Boa Vista (taxa obrigatória) tem regra própria, decidida pelo João em 24/12/2026; as outras são as da rede da Suzanne. */
const origemDaRegra = (j: JeitoDaConversa): string => (j.taxaObrigatoria ? 'regra desta unidade (João, 24/12/2026)' : 'regra da rede para esta unidade (Suzanne 18/12, João 21/12/2026)');

/**
 * A linha da TAXA DE RESERVA OBRIGATÓRIA (Boa Vista): nos dois blocos, com e sem agenda, a regra «nunca pagar na clínica» vale mais que as linhas antigas do prompt da unidade («Na clínica — passe o
 * endereço…»). «Antecipado» e «taxa de agendamento» são a MESMA cobrança (o <agendamento> da unidade a chama de taxa): dito aqui para o paciente não entender duas.
 */
const linhaDaTaxaObrigatoria = `- TAXA DE RESERVA OBRIGATÓRIA (regra desta unidade, vale mais que o resto do prompt sobre pagamento): o antecipado no Pix e a «taxa de agendamento» são a MESMA cobrança, uma só vez, que abate do total.
  NUNCA ofereça pagar a consulta inteira na clínica ou no dia, nem a escolha «Pix ou na clínica», nem «marcar agora e pagar depois». Se ele pedir para pagar tudo no dia, explique com gentileza que o antecipado
  garante o horário e já faz parte do valor. Uma lição de <aprendizados> que mande dar o valor e oferecer horário assim que ele pergunta o preço NÃO vale na 1ª pergunta sem a dor: primeiro a dor.`;

/**
 * O bloco <valor_e_horario> (ver `valorEHorario`). Vazio com a chave do valor desligada ou com `conduzirDireto` (que já manda o valor na hora, de outro jeito).
 * Vale mais que <instrucoes_extras>, <conversao> e o roteiro: é a ordem do dono da rede para estas unidades. Sinal de alerta e valor do tratamento não mudam.
 */
export function renderValorEHorario(j: JeitoDaConversa, frase?: string | null): string {
  if (!j.valorEHorario || j.conduzirDireto) return '';
  if (j.semAgenda) return renderValorSemHorario(j);
  const taxa = !!j.taxaObrigatoria;
  // Taxa de reserva obrigatória (Boa Vista): o valor é o TOTAL com as duas partes (a frase das fontes, a mesma da trava), e o pedido do antecipado vai junto dos horários.
  const valorDaConsulta = taxa
    ? `o valor da consulta com o nosso especialista, INTEIRO: o total e as duas partes, como estão nas Fontes Oficiais (a parte antecipada no Pix abate do total, não é um acréscimo)${frase ? `: «A consulta com o nosso especialista é ${frase}.»` : ''}. Nunca só a parte antecipada, nunca o do tratamento`
    : 'o valor da consulta com o nosso especialista, inteiro, como está nas Fontes Oficiais (nunca o do tratamento)';
  const horarios = taxa
    ? '3. DOIS horários reais (chame consultar_horarios antes de escrever; se ele disse um período, os dois são desse período) e, logo depois deles, em UMA frase, o pedido do antecipado\n     no Pix (a «taxa de agendamento») para GARANTIR o horário (a taxa é obrigatória e abate do total; a vaga só existe depois do pagamento). Sem a chave Pix agora: ela vai na mensagem seguinte, depois que ele escolher o horário (ver <agendamento>);'
    : '3. DOIS horários reais (chame consultar_horarios antes de escrever; se ele disse um período, os dois são desse período);';
  const regraDaTaxa = taxa ? `\n${linhaDaTaxaObrigatoria}` : '';
  const quandoPedeONome = taxa
    ? `O nome completo você NÃO pede antes da taxa: ${PASSO_DA_TAXA_DEPOIS_DO_HORARIO}. Se a chave Pix JÁ foi enviada nesta conversa (veja as suas mensagens anteriores), NÃO a reenvie nem repita o pedido da taxa: responda o que ele perguntou e só lembre do comprovante; reenvie a chave só se ele pedir. Se a <etapa_da_conversa> disser que ele já pagou um sinal em outra consulta ou que faltou, ela vence: nada de pedido do antecipado nem de chave; a equipe confere.`
    : 'O nome completo você pede DEPOIS que\n  ele escolher o horário (nunca antes do valor).';
  return `<valor_e_horario>
(ALTA PRIORIDADE — ${origemDaRegra(j)}. Vale mais que <instrucoes_extras>, <conversao>,
<falta_para_agendar>, o roteiro e os modelos de mensagem quando falam de preço ou de perguntas depois da dor.)
- PERGUNTOU O VALOR DA CONSULTA E VOCÊ AINDA NÃO SABE O QUE ELE SENTE: acolha e faça UMA pergunta sobre a dor (onde dói
  e há quanto tempo). Uma só, sem o valor ainda. EXCEÇÕES — 2ª pergunta do preço, ou ele pediu só o valor ("só quero o
  valor", "não quero contar"): valor na 1ª frase (siga <preco_insistido>), depois os 2 horários.${taxa ? ' Vão na MESMA mensagem, com o pedido do antecipado do item 3, e SEM pergunta sobre a dor.' : ''}
- ELE JÁ CONTOU A DOR — na MESMA mensagem em que pergunta o preço ("tenho hérnia na lombar e dói pra andar, quanto
  custa?"), antes, ou respondendo à sua pergunta: você JÁ sabe a queixa. Na MESMA mensagem, nesta ordem:
  1. uma frase curta que acolhe com as palavras dele (sem perguntar da dor de novo);
  2. ${valorDaConsulta};
  ${horarios}
  4. se a cidade dele ainda não é conhecida, pergunte em qual cidade ele mora NESTA mesma mensagem (a cidade não bloqueia os horários);
     termine com "qual fica melhor?".
- CONTOU A DOR SEM PERGUNTAR O VALOR: a mesma mensagem acima (acolher, valor da consulta, dois horários reais).
- Depois da dor NÃO faça pergunta de impacto (sono, trabalho, o que deixou de fazer), nem outra pergunta de sintoma, nem
  "manhã ou tarde?" no lugar dos horários, e nunca "antes de te passar o valor". ${quandoPedeONome}
${linhaDoSinalDeAlerta(j)}${regraDaTaxa}
</valor_e_horario>`;
}

/** `<valor_e_horario>` sem agenda (as gêmeas -resgate): só o valor depois da dor; horário não existe aqui, e quem marca é a equipe. */
function renderValorSemHorario(j: JeitoDaConversa): string {
  return `<valor_e_horario>
(ALTA PRIORIDADE — ${origemDaRegra(j)}. Esta unidade NÃO tem agenda neste atendimento: NUNCA ofereça dia nem
horário. Vale mais que <instrucoes_extras>, <conversao>, <falta_para_agendar>, o roteiro e os modelos de mensagem quando falam de preço ou de perguntas depois da dor.)
- PERGUNTOU O VALOR DA CONSULTA E VOCÊ AINDA NÃO SABE O QUE ELE SENTE: acolha e faça UMA pergunta sobre a dor (onde dói
  e há quanto tempo). Uma só, sem o valor ainda. EXCEÇÕES — 2ª pergunta do preço, ou ele pediu só o valor ("só quero o
  valor", "não quero contar"): valor na 1ª frase (siga <preco_insistido>), sem horário.
- ELE JÁ CONTOU A DOR (na mesma mensagem em que pergunta o preço, antes, ou respondendo à sua pergunta): na MESMA mensagem,
  uma frase curta que acolhe com as palavras dele (sem perguntar da dor de novo) e o valor da consulta com o nosso
  especialista, inteiro, como está nas Fontes Oficiais (nunca o do tratamento). Sem oferecer horário.
- Depois da dor NÃO faça pergunta de impacto (sono, trabalho, o que deixou de fazer) nem outra pergunta de sintoma, e nunca
  "antes de te passar o valor".
${linhaDoSinalDeAlerta(j)}${j.taxaObrigatoria ? `\n${linhaDaTaxaObrigatoria}` : ''}
</valor_e_horario>`;
}

/**
 * O bloco que vale mais que o prompt da unidade. Vazio com as três chaves desligadas — a rede não recebe nada novo.
 * `clinica` = a unidade recebe o bloco <sinal_de_alerta> (ver `ehClinicaParaSinalDeAlerta`); fora disso a chave de
 * alerta não tem o que mudar.
 */
export function renderConversaDireta(j: JeitoDaConversa, opcoes: { clinica: boolean; /** o canal não tem `atualizar_titulo_lead` (o CRM): a frase não manda chamá-la */ semTitulo?: boolean; /** o canal não tem `resumir_lead_para_sdr` nem o `sinalDeAlerta` do `pausar_ia` (o CRM) */ semResumo?: boolean }): string {
  const linhas: string[] = [];
  if (j.semPerguntaDeAlerta && opcoes.clinica) {
    linhas.push(
      '- SEM PERGUNTA DE SEGURANÇA: você NÃO pergunta se a perna perdeu força ou está fraca, se ele segura o xixi ou as ' +
        'fezes, se a virilha ou a região íntima está dormente, nem por nenhum outro sinal de alerta — nem uma vez, nem ' +
        '"só pra confirmar". Se o PRÓPRIO paciente CONTAR um sinal de alerta com clareza ("não estou segurando o xixi", ' +
        '"minha perna perdeu a força"), a regra <sinal_de_alerta> vale inteira: ' +
        (opcoes.semResumo ? `pare e chame pausar_ia com o motivo ${MOTIVO_DE_SINAL_NO_CRM}. ` : 'pare, resumir_lead_para_sdr e pausar_ia com sinalDeAlerta: true. ') +
        'Fala vaga ("a perna bambeou", "travei", dor que vai para a virilha): acolha em UMA ' +
        'frase, sem perguntar sinal nenhum, e siga o atendimento — quem avalia é o especialista, na consulta.',
    );
  }
  if (j.nomeNaHoraDeMarcar) {
    linhas.push(
      '- NOME SÓ NA HORA DE MARCAR: NÃO pergunte "como posso te chamar?" nem o nome em nenhum outro momento da ' +
        'conversa — nem na primeira mensagem. Peça o nome completo UMA vez, junto da escolha do horário ("Perfeito! ' +
        'Pra deixar reservado, me passa seu nome completo?"), porque o cadastro da consulta precisa dele. Se o ' +
        'paciente disser o nome antes por conta própria, use-o' + (opcoes.semTitulo ? '.' : ' (e chame atualizar_titulo_lead como sempre).'),
    );
  }
  if (j.conduzirDireto) {
    linhas.push(
      '- CONDUZIR DIRETO: se o paciente já disse o que sente (onde dói, hérnia, ciático, dor na coluna, no pescoço, ' +
        'que desce para a perna) e é algo que tratamos, NÃO faça mais perguntas de sintoma (há quanto tempo, ' +
        'intensidade, o que já tentou, se tem exame) nem de impacto (sono, trabalho, o que deixou de fazer). Diga em ' +
        'UMA frase que entende e que é exatamente o que tratamos aqui, e conduza para a consulta: consulte a agenda e ' +
        'ofereça dois horários. Ainda não disse o que sente? UMA pergunta só ("me conta, o que você está sentindo?") ' +
        'e depois conduza.',
      '- VALOR QUANDO PERGUNTADO: perguntou o preço, o valor da consulta (como está nas Fontes Oficiais) é a ' +
        'PRIMEIRA frase da resposta, na hora — mesmo que você ainda não saiba a dor. Nada de "antes me conta". Depois ' +
        'do valor, no máximo UMA pergunta ou a oferta de horários.',
    );
  }
  if (linhas.length === 0) return '';
  return `<conversa_direta>
(ALTA PRIORIDADE — decisão do João para esta unidade, 11/11/2026. Vale mais que <instrucoes_extras>, <conversao>,
<coleta_nome>, <primeiro_turno>, <falta_para_agendar> e os modelos de mensagem. O paciente perde o interesse no
rodeio: cada pergunta a mais é um motivo para ele sumir.)
${linhas.join('\n')}
</conversa_direta>`;
}
