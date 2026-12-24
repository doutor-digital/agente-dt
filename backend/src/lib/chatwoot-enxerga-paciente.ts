/**
 * «O ATENDE ENXERGA O PACIENTE» (Entrega A2, fatia 1, 10/12/2026). Chave `chatwoot-enxerga-paciente` (CHATWOOT_ENXERGA_PACIENTE_SLUGS), por unidade e por caixa, NASCE DESLIGADA.
 *
 * O PROBLEMA, medido nas reclamações das clínicas: no CRM Atende a Sofia responde sem saber quem é o paciente. O prompt não leva consulta nem tratamento (ela trata quem tem
 * consulta marcada como lead novo), e o histórico é UMA leitura das mensagens mais novas (a página de 20 do Chatwoot, com teto de 24 falas depois de juntar), em que a fala da
 * equipe e a da própria Sofia chegam com o mesmo papel (ela repete pergunta que a recepção já fez e contradiz o que a recepção combinou).
 *
 * O QUE ESTA CHAVE FAZ (só o que vai ao MODELO; nada do que as outras travas leem muda):
 *  1. HISTÓRICO COMPLETO, com orçamento: lê até `ORCAMENTO.paginasAntigas` páginas ANTES da primeira (sempre que a primeira veio cheia) e entrega até `ORCAMENTO.falas` falas /
 *     `ORCAMENTO.caracteres` caracteres. O piso é o que a base já entregava (as últimas 24 falas): o orçamento só ACRESCENTA, nunca tira. O que passa do orçamento é
 *     `cortada` no registro do contexto, com o total que existia.
 *  2. QUEM FALOU: a fala da equipe e a automática vão com a marca `[Equipe da clínica]` / `[Mensagem automática]` (a da Sofia, sem marca). Ver `chatwoot-rotulos-da-equipe.ts`:
 *     as marcas são tiradas de qualquer resposta ao paciente.
 *  3. PACIENTE NA FRANQUIA, PELO TELEFONE da conversa: consulta futura, última consulta atendida (a janela é a do serviço: 90 dias) e tratamento, lidos do CRM da franquia da
 *     PRÓPRIA unidade (o índice local de telefones + a ficha), com teto de `TIMEOUT_FRANQUIA_MS`. Só mostra data e tratamento quando o número COMPLETO da conversa (DDD e número) é o do cadastro (`numeroBateInteiro`); senão só diz que existe cadastro. Quando a
 *     franquia diverge do que a equipe ou o paciente disseram na conversa, o prompt manda NÃO afirmar data (confirmar ou passar para a equipe): uma regra só (`regraDaDivergencia`).
 *  4. FALHA NÃO É SILÊNCIO: franquia que falhou, estourou o tempo ou cujo índice de telefones não está pronto vira um AVISO ao modelo («não foi possível conferir a agenda: não
 *     afirme nem negue consulta; diga que vai confirmar»), nunca um prompt igual ao de quem não tem consulta.
 *
 * DIVISA com `chatwoot-contexto-paciente.ts` (chave `chatwoot-contexto-paciente`): aquela lê OUTRAS conversas do MESMO contato/telefone e o cadastro ANTIGO do Kommo (etapa, motivo de
 * não agendar) e resume o começo da conversa longa; NÃO lê a conversa de agora nem a franquia. Esta lê a conversa de AGORA (mais fundo, com autoria) e a franquia. Uma não
 * chama a outra e cada uma tem a sua chave; ligadas juntas, os blocos se somam no preâmbulo (primeiro o dela, depois o desta). O resumo do começo que a outra faz continua
 * existindo (e pode repetir um pouco do que esta entrega quando a conversa é longa: custo de texto, não de verdade).
 *
 * SÓ LÊ. Nenhuma escrita no Chatwoot nem na franquia; nenhuma mensagem. SÓ A PRÓPRIA unidade e caixa da conversa: nada entre clínicas. Nunca lança: qualquer falha volta ao que a base
 * faz (para o histórico) ou ao aviso (para a franquia). Sem texto de conversa no log nem no registro: só números.
 */
import type { Unit } from '@prisma/client';
import { chamar, type ContextoChatwoot } from '../mcp-remoto/chatwoot.js';
import { estadoDaAutomacao } from './automacoes-estado.js';
import { automacaoNaCaixa } from './chatwoot-unidades.js';
import { TAMANHO_DA_PAGINA } from './chatwoot-contexto-paciente.js';
import { comTimeout } from './com-timeout.js';
import { dataPorExtenso } from './feriados.js';
import { fusoDaUnidade } from './fuso.js';
import { consultaDosAtributos, diaEHoraNoFuso } from './chatwoot-horario-combinado.js';
import { agendarIndice, chaveDoTelefone } from './franquia-indice-telefones.js';
import { logger } from './logger.js';
import { TIMEOUT_FRANQUIA_MS } from './paciente-em-tratamento.js';
import { ROTULO_AUTOMATICA, ROTULO_EQUIPE, ROTULO_PROPRIO, rotuloDaSaida, temRotuloDaEquipe, tirarMarcasDigitadas } from './chatwoot-rotulos-da-equipe.js';
import {
  estourouNaBuscaPeloTelefone,
  falhouNaFranquiaPeloTelefone,
  falhouPorTempoPeloTelefone,
  leituraEmCachePeloTelefone,
  nadaADizer,
  pacienteNaFranquiaPeloTelefone,
  type AgendamentoNaFranquia,
  type PacienteNaFranquia,
} from '../services/paciente-na-franquia.js';
import type { MarcasDoHistorico } from './chatwoot-ia.js';
import type { ConversaLida } from './chatwoot-porta.js';
import type { Fala } from './chatwoot-sofia.js';
import type { DadosDaFonte, NomeDaFonte } from './registro-do-contexto.js';
import { fraseDaUnidade } from '../agent/sem-promessa-de-retorno.js';

export const ID_ENXERGA_PACIENTE = 'chatwoot-enxerga-paciente';
export const VARIAVEL_ENXERGA_PACIENTE = 'CHATWOOT_ENXERGA_PACIENTE_SLUGS';

/** Quantas falas a BASE já entregava ao modelo (o piso do orçamento: esta chave só acrescenta). Mesmo número de `MAX_MENSAGENS_LIDAS`. */
export const FALAS_DA_BASE = 24;

/**
 * O ORÇAMENTO do histórico (decisão da implementação, a conferir com o dono): quantidade E caracteres. 4 páginas antigas = até 100 mensagens lidas (5 leituras, a 1ª já existe);
 * 60 falas e 16 000 caracteres (~4 mil tokens) é o teto do que vai ao modelo; 3 s é o que se espera pelas páginas antigas (passou, segue com o que leu).
 */
export const ORCAMENTO = { paginasAntigas: 4, falas: 60, caracteres: 16_000, tempoMs: 3_000 } as const;
export type OrcamentoDoHistorico = { -readonly [K in keyof typeof ORCAMENTO]: number };

/** As fontes novas que esta chave anota (o registro as marca `desligada` quando a chave está desligada). */
export const FONTES_DO_ENXERGA: readonly NomeDaFonte[] = ['chatwoot_historico_paginas', 'chatwoot_autoria_das_falas', 'franquia_pelo_telefone'];

/**
 * A chave está ligada para esta unidade E esta caixa? Não tem «só no papel»: seco gravado na tela vale desligado (o catálogo diz `temSeco: false`).
 *
 * REGRA DO DONO (15/12/2026, «Memória no CRM todo»): vale em TODA caixa do CRM em que a Sofia atende paciente, como toda outra chave: `automacaoNaCaixa` — caixa SEM lista de
 * automações recebe (é o 5883 e a oficial de Parauapebas, as caixas 2 e 3, e a do Trauma, a 11); caixa COM lista só recebe se a lista CITAR `chatwoot-enxerga-paciente` (o 0153 cita).
 * Isto troca a REGRA DE 11/12 («só na caixa que cita a chave; sem lista, não recebe»), que era a escolha «só no 0153». Pôr lista nas caixas antigas continua proibido: caixa com lista sai
 * da régua, rotinas, vigia, avisos, disparos e agenda. Caixa de histórico e caixa de ninguém: nunca (`automacaoNaCaixa` as recusa). Sem caixa (`null`): DESLIGADO — na dúvida a Sofia segue como na
 * base (nenhum chamador real passa `null`). A unidade desligada na chave não recebe em caixa nenhuma.
 */
export function enxergaPacienteLigado(slug: string, caixa: number | null, env: NodeJS.ProcessEnv = process.env): boolean {
  if (caixa === null || !automacaoNaCaixa(caixa, ID_ENXERGA_PACIENTE)) return false;
  return estadoDaAutomacao(slug, ID_ENXERGA_PACIENTE, env[VARIAVEL_ENXERGA_PACIENTE]) === 'ligado';
}

// ── a franquia, pelo telefone ───────────────────────────────────────────────────────────────────

export type LeituraDaFranquia =
  /** a unidade não usa a franquia (sem integração): não há o que conferir */
  | { tipo: 'sem_franquia' }
  /** o telefone é de um cadastro de paciente: o resumo do que a franquia sabe */
  | { tipo: 'achou'; paciente: PacienteNaFranquia; idadeS: number; /** o número COMPLETO da conversa (DDD e número) é o do cadastro? O índice casa só pelos 8 últimos dígitos. */ numeroConfere: boolean }
  /** leitura boa com o índice fresco: o telefone não é de paciente */
  | { tipo: 'sem_cadastro'; idadeS: number }
  /** a conversa não tem telefone que sirva (Instagram, chat do site, número curto): não há o que conferir, e isso NÃO é falha da franquia (sem aviso ao modelo) */
  | { tipo: 'sem_telefone' }
  /** não deu para saber: tempo esgotado, erro da franquia ou do banco, ou índice de telefones ainda não pronto */
  | { tipo: 'falhou'; porque: 'tempo' | 'erro' | 'indice_desatualizado' };

export interface DepsDaLeituraDaFranquia {
  /** repassado ao serviço (o teste troca o índice, a ficha, o relógio e os tetos) */
  busca?: NonNullable<Parameters<typeof pacienteNaFranquiaPeloTelefone>[3]>;
  /** pede a carga do índice de telefones da unidade, em segundo plano (padrão: o real) */
  agendarIndice?: (unit: Unit) => void;
}

/**
 * O número COMPLETO da conversa é o do cadastro? O índice de telefones casa só pelos 8 últimos dígitos (cobre o 9 a mais ou a menos), então outro DDD com o mesmo final
 * acha o cadastro de OUTRA pessoa. Compara DDD + 8 últimos dígitos dos dois lados (tira o 55), tolerando o 9 só no celular (fixo nunca vira celular) e sem aceitar número de outro país como se fosse DDD. Sem DDD de um dos lados, ou ficha sem número: NÃO confere (não se supõe).
 */
export function numeroBateInteiro(daConversa: string | null | undefined, daFicha: string | null | undefined): boolean {
  const forma = (bruto: string | null | undefined): string | null => {
    const texto = String(bruto ?? '').trim();
    let d = texto.replace(/\D+/g, '');
    // «+1 …», «+44 …»: número de outro país não tem DDD brasileiro (só o 55 é tratado como o do Brasil)
    if (texto.startsWith('+') && !d.startsWith('55')) return null;
    if (d.length >= 12 && d.startsWith('55')) d = d.slice(2);
    const ddd = d.slice(0, 2);
    // celular com o 9 (11 dígitos) e celular de 8 dígitos (10, o formato antigo, que começa em 6 a 9) são o MESMO número; fixo (começa em 2 a 5) é outro tipo e nunca vira celular
    if (d.length === 11 && d[2] === '9') return `C${ddd}${d.slice(3)}`;
    if (d.length === 10 && /[6-9]/.test(d[2]!)) return `C${ddd}${d.slice(2)}`;
    if (d.length === 10 && /[2-5]/.test(d[2]!)) return `F${ddd}${d.slice(2)}`;
    return null;
  };
  const a = forma(daConversa);
  const b = forma(daFicha);
  return !!a && a === b;
}

/**
 * PONTO ÚNICO DA DECISÃO DO DONO (B2 da revisão; decidido em 10/12/2026: «Pode, confirmando o nome»): quando o número da conversa BATE INTEIRO com o do cadastro, mostramos data e tratamento («agenda»,
 * com a instrução `CONFIRMAR_O_NOME`) ou só dizemos que EXISTE cadastro («so_existe», como a regra do Kommo de `pacienteNaFranquiaPeloTelefone`)? Hoje: `agenda`. Para trocar, mude
 * `MOSTRAR_AGENDA_QUANDO_O_NUMERO_BATE` para `false`. Número que NÃO bate inteiro é sempre `so_existe` (não depende da decisão).
 */
export const MOSTRAR_AGENDA_QUANDO_O_NUMERO_BATE = true;
export function oQueMostrarDoCadastro(numeroBate: boolean, mostrarAgenda: boolean = MOSTRAR_AGENDA_QUANDO_O_NUMERO_BATE): 'agenda' | 'so_existe' {
  return numeroBate && mostrarAgenda ? 'agenda' : 'so_existe';
}

/**
 * A chave do cache da busca pelo telefone é `unidade:cartão:tel`. O Atende não tem cartão: usa o NEGATIVO (mais um) da chave de 8 dígitos do telefone, que nunca colide com um id de
 * cartão do Kommo (positivo) e deixa o mesmo telefone dividir uma busca só entre conversas e contatos.
 */
const cartaoDoTelefone = (chave: string): number => -(Number(chave) + 1); // +1: a chave «00000000» não vira o zero (que não é negativo)

/**
 * Lê a franquia pelo telefone e DISTINGUE os desfechos que o serviço devolve todos como `null`: «não achei» (provado, com o índice fresco) de «não deu» (tempo, erro, índice
 * não pronto). Nunca lança.
 */
export async function lerFranquiaDoPaciente(unit: Unit, telefone: string | null | undefined, deps: DepsDaLeituraDaFranquia = {}): Promise<LeituraDaFranquia> {
  try {
    if (!unit.spineEnabled || !unit.spineToken) return { tipo: 'sem_franquia' };
    const chave = chaveDoTelefone(telefone);
    if (!chave) return { tipo: 'sem_telefone' };
    const cartao = cartaoDoTelefone(chave);
    try {
      (deps.agendarIndice ?? agendarIndice)(unit); // o índice só carrega nas unidades que pedem; esta chave também o pede
    } catch {
      /* pedir a carga nunca derruba a leitura */
    }
    const inicio = Date.now();
    const achado = await pacienteNaFranquiaPeloTelefone(unit, cartao, telefone, { timeoutMs: TIMEOUT_FRANQUIA_MS, ...deps.busca }).catch(() => null);
    const guardado = leituraEmCachePeloTelefone(unit.id, cartao);
    // o paciente achado vale para a chave de 8 dígitos; o NÚMERO COMPLETO desta conversa é conferido aqui, a cada conversa (o cache é compartilhado entre DDDs que terminam igual)
    const paciente = achado ?? guardado?.paciente ?? null;
    if (paciente) return { tipo: 'achou', paciente, idadeS: guardado?.idadeS ?? 0, numeroConfere: numeroBateInteiro(telefone, guardado?.whatsapp) };
    // um «não achei» PROVADO fica guardado (índice fresco); sem nada guardado e sem falha anotada, o índice não estava pronto: não é «sem cadastro»
    if (guardado) return { tipo: 'sem_cadastro', idadeS: guardado.idadeS };
    if (estourouNaBuscaPeloTelefone(unit.id, cartao, inicio) || falhouPorTempoPeloTelefone(unit.id, cartao)) return { tipo: 'falhou', porque: 'tempo' };
    if (falhouNaFranquiaPeloTelefone(unit.id, cartao)) return { tipo: 'falhou', porque: 'erro' };
    return { tipo: 'falhou', porque: 'indice_desatualizado' };
  } catch (err) {
    logger.warn({ err: String(err), unit: unit?.slug }, `${ID_ENXERGA_PACIENTE}: não consegui ler a franquia — a Sofia recebe o aviso de que a agenda não foi conferida`);
    return { tipo: 'falhou', porque: 'erro' };
  }
}

/** «terça-feira, 05/10/2026 às 19:30» a partir de «2026-10-05T19:30» (dia da semana calculado aqui, nunca pelo modelo). */
function quandoPorExtenso(quando: string): string {
  const [dia, hora] = quando.split('T');
  return `${dataPorExtenso(dia ?? '')}${hora ? ` às ${hora}` : ''}`;
}
const tipoDoAgendamento = (a: AgendamentoNaFranquia): string => (a.consulta ? 'consulta (avaliação ou retorno)' : 'sessão de tratamento');

const CABECALHO_DA_FRANQUIA = '# O QUE A FRANQUIA SABE DESTE TELEFONE';
const CABECALHO_DO_AVISO = '# AGENDA DA FRANQUIA: NÃO FOI POSSÍVEL CONFERIR';

/** O aviso quando a franquia não pôde ser lida. Texto fixo (nada de dado do paciente). */
export const AVISO_DA_FRANQUIA_NAO_CONFERIDA = `${CABECALHO_DO_AVISO}
Agora não foi possível conferir a agenda nem o tratamento deste paciente no sistema da clínica. Isto NÃO quer dizer que ele não tenha consulta ou tratamento. Não afirme nem negue consulta, horário ou tratamento, e não o trate como paciente novo por causa disso: diga que vai confirmar. O que ele disser vale como informação dele, não como confirmação.`;

/** O mesmo aviso, por unidade: dentro da regra do «não prometer retorno» o fim é o pedido à equipe; fora dela é `AVISO_DA_FRANQUIA_NAO_CONFERIDA`, palavra por palavra. */
export function avisoDaFranquiaNaoConferida(slug?: string | null): string {
  return AVISO_DA_FRANQUIA_NAO_CONFERIDA.split(fraseDaUnidade(null, 'leitura-falhou')).join(fraseDaUnidade(slug, 'leitura-falhou'));
}

/**
 * A condição para a Sofia falar de data ou tratamento (decisão do dono em 10/12/2026: «Pode, confirmando o nome»): família divide WhatsApp, então ANTES de citar data, horário ou tratamento
 * ela pergunta e confirma em nome de quem está a consulta; nome que não bate, ou paciente que não confirma: não cita e segue como «existe cadastro». Esta regra é DIFERENTE da do Kommo
 * (`consulta-pelo-telefone`), que só diz que existe cadastro. Uma instrução só, sempre presente quando o bloco leva data ou tratamento.
 */
export const CONFIRMAR_O_NOME =
  'ATENÇÃO: o mesmo telefone pode ser de uma família (um WhatsApp, mais de um cadastro), e estes dados são do cadastro ligado a este número, que pode ser de OUTRA pessoa. ANTES de citar data, horário ou tratamento, pergunte e confirme em nome de quem está a consulta (buscar_paciente confere pelo nome). Se o nome não bater ou o paciente não confirmar, NÃO cite nada disto e siga como se só existisse cadastro (sem data nem tratamento). Nunca cite o nome de outra pessoa.';

/** UMA regra só para quando a franquia e a conversa não dizem a mesma coisa (nada de «vale a franquia»): na dúvida, não se afirma data. */
const regraDaDivergencia = (slug?: string | null): string => fraseDaUnidade(slug, 'divergencia-da-franquia');

const CABECALHO_DO_CADASTRO = '# EXISTE CADASTRO NA FRANQUIA LIGADO A ESTE TELEFONE';
/** O que a Sofia recebe quando só se sabe que EXISTE cadastro (número que não bate inteiro, ou decisão de não mostrar a agenda): nada de data, tratamento, nome nem especialista. */
export const BLOCO_SO_EXISTE_CADASTRO = `${CABECALHO_DO_CADASTRO}
Existe um cadastro de paciente na clínica com um telefone parecido com o desta conversa. Pode ser de OUTRA pessoa (família que divide o WhatsApp, ou outro número com o mesmo final), então você NÃO tem data, horário, tratamento nem nome: não os cite nem invente. Nunca diga que "não encontrou cadastro" nem que "não há consulta". Se o paciente perguntar de consulta, horário ou tratamento, pergunte em nome de quem está e diga que a equipe da clínica confirma; se ele quer uma consulta NOVA para si, siga o atendimento normal.`;

/**
 * O bloco do que a franquia sabe, ou null quando não há nada a dizer (sem consulta, sem tratamento e sem atendimento recente) ou quando o telefone não é de paciente.
 * Cita de leve: só as linhas que existem, sem nome, sem especialista, sem valor. O telefone pode ser de uma família (o mesmo WhatsApp para mais de um cadastro), então o bloco
 * manda CONFIRMAR em nome de quem está antes de dar data ou horário a quem escreve.
 */
export function blocoDaFranquia(l: LeituraDaFranquia, slug?: string | null): string | null {
  if (l.tipo === 'falhou') return avisoDaFranquiaNaoConferida(slug);
  if (l.tipo !== 'achou' || nadaADizer(l.paciente)) return null;
  // número que não bate inteiro (outro DDD com o mesmo final) ou decisão do dono de não mostrar a agenda: só se diz que EXISTE cadastro, sem data nem tratamento
  if (oQueMostrarDoCadastro(l.numeroConfere) === 'so_existe') return BLOCO_SO_EXISTE_CADASTRO;
  const p = l.paciente;
  const linhas: string[] = [];
  if (p.proximo) linhas.push(`- Agendamento de pé: ${tipoDoAgendamento(p.proximo)} em ${quandoPorExtenso(p.proximo.quando)}.`);
  if (p.proximaConsulta && p.proximaConsulta.quando !== p.proximo?.quando) linhas.push(`- Próxima consulta (avaliação ou retorno): ${quandoPorExtenso(p.proximaConsulta.quando)}.`);
  if (p.ultimaConsultaAtendida) linhas.push(`- Última consulta já atendida (nos últimos 90 dias): ${dataPorExtenso(p.ultimaConsultaAtendida.quando.slice(0, 10))}.`);
  if (p.emTratamento) linhas.push('- Tratamento em andamento na clínica.');
  return [
    CABECALHO_DA_FRANQUIA,
    'Lido do sistema da clínica, pelo telefone desta conversa (a leitura pode ter até 10 minutos). Use de leve, só o que ajuda a conversa; não despeje a ficha. É por isso que quem tem consulta ou tratamento não é lead novo: não recomece do zero nem ofereça avaliação a quem já tem. Mas se quem escreve quer uma consulta NOVA, para si ou para outra pessoa, siga o atendimento normal.',
    ...linhas,
    regraDaDivergencia(slug),
    CONFIRMAR_O_NOME,
  ].join('\n');
}

/** Os números e a situação do registro para a franquia. */
export function fonteDaFranquia(l: LeituraDaFranquia, bloco: string | null, ms: number): DadosDaFonte {
  switch (l.tipo) {
    case 'sem_franquia':
      return { situacao: 'desligada', detalhe: 'unidade_sem_franquia' };
    case 'sem_telefone':
      return { situacao: 'inexistente_no_canal', detalhe: 'sem_telefone' };
    case 'falhou':
      return { situacao: 'falhou', ms, detalhe: l.porque === 'tempo' ? 'tempo_esgotado' : l.porque === 'indice_desatualizado' ? 'indice_desatualizado' : null };
    case 'sem_cadastro':
      return { situacao: 'vazia', quantidade: 0, ms, idadeS: l.idadeS, detalhe: 'sem_cadastro' };
    case 'achou': {
      if (!bloco) return { situacao: 'vazia', quantidade: 0, total: 1, ms, idadeS: l.idadeS, detalhe: 'nada_a_dizer' };
      if (bloco === BLOCO_SO_EXISTE_CADASTRO) return { situacao: 'usada', quantidade: 1, total: 1, ms, idadeS: l.idadeS, detalhe: l.numeroConfere ? 'so_existe_cadastro' : 'numero_nao_confere' };
      const itens = bloco.split('\n').filter((x) => x.startsWith('- ')).length;
      return { situacao: 'usada', quantidade: itens, total: itens, ms, idadeS: l.idadeS };
    }
  }
}

// ── a consulta que os campos da conversa dizem ─────────────────────────────────────────

/** A consulta de pé que os CAMPOS da conversa dizem (`data_consulta`, `hora_consulta`, `situacao_consulta`, `categoria_consulta`): dia e hora no relógio da clínica, e o que se sabe de situação e categoria. */
export interface ConsultaDaAgendaDaConversa {
  /** AAAA-MM-DD */
  dia: string;
  /** HH:MM */
  hora: string;
  situacao: string | null;
  categoria: string | null;
}

/** O «agora» no relógio da clínica: o dia (AAAA-MM-DD) e a hora (HH:MM). */
export interface AgoraNaClinica {
  dia: string;
  hora: string;
}

/** Situação e categoria vão ao prompt: só texto curto de lista (letras, números, espaço e hífen). Qualquer outra coisa é omitida (nada digitado livremente chega ao modelo). */
const rotuloDeLista = (v: unknown): string | null => {
  const t = String(v ?? '').trim();
  return /^[\p{L}\p{N} -]{1,40}$/u.test(t) ? t : null;
};

/**
 * A consulta de pé que os campos da conversa dizem, ou null. Só vale com `data_consulta` (AAAA-MM-DD) E `hora_consulta`, e só se AINDA NÃO PASSOU no relógio da clínica (`agora`): dia futuro, ou hoje com
 * hora igual ou depois da de agora (como o bloco da franquia, que só mostra `quando >= agora`). Data passada, hoje com hora que já passou e `agora` inválido nunca entram. A situação tem de deixar a
 * consulta de pé (vazia, Agendado ou Confirmado: Atendido, Não compareceu, Desmarcado e Remarcado NÃO são «consulta marcada»). Data e hora são lidas por `consultaDosAtributos` (a mesma leitura que a Sofia usa para conferir o horário combinado).
 *
 * DE QUEM SÃO ESTES CAMPOS NÃO SE SABE: o robô da agenda os grava, mas também a Sofia, o «Cadastrar e agendar», a importação do Kommo (inclusive com situação vazia) e a equipe, na barra lateral. Por isso o
 * bloco não promete origem nem idade do dado.
 *
 * `Remarcado` fica de fora DE PROPÓSITO: o robô só grava Remarcado com dia de hoje ou passado (é o horário antigo); um Remarcado de data futura vem do Kommo ou da equipe e não diz qual é o horário que vale. Ficar sem bloco é o lado seguro.
 */
export function consultaDaAgendaDaConversa(attrs: Record<string, unknown> | null | undefined, agora: AgoraNaClinica | null | undefined): ConsultaDaAgendaDaConversa | null {
  if (!attrs || !agora || !/^\d{4}-\d{2}-\d{2}$/.test(agora.dia) || !/^\d{2}:\d{2}$/.test(agora.hora)) return null;
  const c = consultaDosAtributos(attrs, agora.dia);
  if (!c) return null;
  if (c.dia === agora.dia && c.hora < agora.hora) return null; // hoje, mas a hora já passou
  const situacao = rotuloDeLista(attrs.situacao_consulta);
  if (situacao === 'Remarcado') return null;
  return { dia: c.dia, hora: c.hora, situacao, categoria: rotuloDeLista(attrs.categoria_consulta) };
}

const CABECALHO_DA_AGENDA_DA_CONVERSA = '# CONSULTA REGISTRADA NOS CAMPOS DESTA CONVERSA';

/**
 * A mesma condição do `CONFIRMAR_O_NOME`, dita para o que este bloco é: campos da conversa (nenhum cadastro foi lido), que podem ser de outra pessoa da família.
 */
export const CONFIRMAR_O_NOME_DA_CONVERSA =
  'ATENÇÃO: o mesmo telefone pode ser de uma família (um WhatsApp, mais de uma pessoa), e estes campos da conversa podem ser de OUTRA pessoa. ANTES de citar data ou horário, pergunte e confirme em nome de quem está a consulta (buscar_paciente confere pelo nome). Se o nome não bater ou o paciente não confirmar, NÃO cite nada disto e siga o atendimento normal. Nunca cite o nome de outra pessoa.';

/**
 * O bloco quando a franquia NÃO achou o paciente (o índice de telefones é recarregado de tempos em tempos: quem virou paciente depois da última carga não está nele) mas os campos da conversa dizem que há
 * consulta marcada. Só a consulta, e dita como o que é: um campo da conversa que NÃO foi conferido agora e pode estar desatualizado (nada de «agenda da clínica» nem de «rotina»: a origem é desconhecida).
 * Nada de nome, tratamento nem outras consultas, porque nada disso foi lido. A divergência vale, e a data leva o dia da semana calculado aqui, nunca pelo modelo.
 */
export function blocoDaAgendaDaConversa(c: ConsultaDaAgendaDaConversa, o: { franquiaNaoConferida?: boolean; slug?: string | null } = {}): string {
  const detalhes = [c.situacao ? `situação: ${c.situacao}` : null, c.categoria ? `categoria: ${c.categoria}` : null].filter((x): x is string => !!x);
  return [
    CABECALHO_DA_AGENDA_DA_CONVERSA,
    `Os campos desta conversa dizem que há consulta marcada para ${quandoPorExtenso(`${c.dia}T${c.hora}`)}${detalhes.length ? ` (${detalhes.join('; ')})` : ''}. Isto NÃO foi conferido agora no sistema da clínica e pode estar desatualizado; o resto do cadastro (nome, tratamento, outras consultas) não foi lido, então não afirme nada além disso. É por isso que quem tem consulta marcada não é lead novo: não recomece do zero nem ofereça avaliação a quem já tem. Mas se quem escreve quer uma consulta NOVA, para si ou para outra pessoa, siga o atendimento normal.`,
    // a leitura da franquia FALHOU agora: o aviso de «não conferi» não vai junto (se contradiria), então a dúvida entra aqui
    ...(o.franquiaNaoConferida ? ['A leitura do sistema da clínica falhou agora, então nada foi conferido: confirme com o paciente antes de afirmar dia ou horário.'] : []),
    regraDaDivergencia(o.slug),
    CONFIRMAR_O_NOME_DA_CONVERSA,
  ].join('\n');
}

/**
 * O registro quando o bloco dos campos da conversa entrou no lugar da franquia: distinguível de «a franquia achou» pelo detalhe. O que a franquia respondeu de verdade vai em `porque` (tempo, erro,
 * índice desatualizado) ou `sem_cadastro`, e também na `medida` do log.
 */
export const fonteDaAgendaDaConversa = (ms: number, franquiaFalhou = false): DadosDaFonte => ({ situacao: 'usada', quantidade: 1, total: 1, ms, detalhe: franquiaFalhou ? 'pela_agenda_da_conversa_apos_falha' : 'pela_agenda_da_conversa' });

// ── o histórico ─────────────────────────────────────────────────────────────────────────────────

const COMO_LER_O_HISTORICO = `# COMO LER O HISTÓRICO DESTA CONVERSA
Nas falas da clínica, a marca ${ROTULO_EQUIPE} indica uma pessoa da recepção ou da equipe e ${ROTULO_AUTOMATICA} um aviso ou modelo automático. As falas da clínica SEM marca são suas; quando uma mesma fala junta a equipe e você, o que é seu leva ${ROTULO_PROPRIO}. O que a equipe combinou com o paciente: não o contradiga nem refaça pergunta que ele já respondeu. As marcas são só para você ler: NUNCA as escreva nas suas respostas.`;

const idDe = (m: any): number => {
  const n = Number(m?.id);
  return Number.isInteger(n) && n > 0 ? n : 0;
};

/** As mensagens que a leitura de páginas antigas devolve, sem repetir id e em ordem crescente de leitura (a mais antiga primeiro). */
function semRepetir(mensagens: any[]): any[] {
  const vistos = new Set<number>();
  return mensagens.filter((m) => {
    const id = idDe(m);
    if (!id) return true;
    if (vistos.has(id)) return false;
    vistos.add(id);
    return true;
  });
}

/** Uma página de mensagens ANTES do id dado, como o Chatwoot a entrega (cruas, em ordem crescente). LANÇA se a leitura falhar. */
export async function lerPaginaAntes(ctx: ContextoChatwoot, conversa: number, antesDoId: number): Promise<any[]> {
  const r = (await chamar(ctx, 'GET', `conversations/${conversa}/messages`, { query: { before: String(antesDoId) }, origem: 'sofia-historico' })) as { payload?: unknown[] } | null;
  return Array.isArray(r?.payload) ? r.payload : [];
}

export interface DepsDoEnxerga {
  /** uma página de mensagens ANTES do id (cruas, ordem crescente); LANÇA se falhar */
  paginaAntes(antesDoId: number): Promise<any[]>;
  /** `juntarFalas` de `chatwoot-ia.ts` (injetada para este módulo não importar o laço do Atende) */
  juntarFalas(mensagens: any[], marcas?: MarcasDoHistorico): Fala[];
  /** a franquia pelo telefone (padrão: o real) */
  franquia?(unit: Unit, telefone: string | null): Promise<LeituraDaFranquia>;
  /** só o teste */
  orcamento?: Partial<OrcamentoDoHistorico>;
  /** o relógio (só o teste; padrão: agora) */
  agora?: () => Date;
}

export interface EntradaDoEnxerga {
  unit: Unit;
  conversa: number;
  telefone: string | null;
  /** a página mais nova que a rodada já leu (a mesma que a base usa) */
  mensagens: any[];
  /** quanto a leitura dessa 1ª página levou (o registro soma as páginas antigas a isto) */
  msDaLeitura?: number;
  /** os atributos da conversa que a rodada já leu (`lida.attrs`): nenhuma chamada nova. Deles sai a consulta que os campos dela dizem, quando a franquia não acha o paciente. */
  atributos?: Record<string, unknown>;
}

export interface ResultadoDoEnxerga {
  /** o que vai ao MODELO no lugar das falas da base (com as marcas e o histórico longo); null = nada a trocar */
  falasDoModelo: Fala[] | null;
  /** o texto que se soma ao preâmbulo (como ler o histórico + a franquia ou o aviso); null = nada a acrescentar */
  bloco: string | null;
  /** o que o registro do contexto anota, já em ordem de «primeira anotação vale» */
  fontes: Array<{ nome: NomeDaFonte; dados: DadosDaFonte }>;
  /** todas as mensagens que a leitura trouxe (a página nova e as antigas, sem repetir): as notas da equipe (chatwoot-notas-da-equipe.ts) as procuram aqui; ausente = só vale a 1ª página */
  mensagens?: any[];
  /** só números, para o log */
  medida: { lidas: number; paginasAntigas: number; juntas: number; enviadas: number; caracteres: number; rotuladas: number; franquia: LeituraDaFranquia['tipo']; /** o bloco da consulta gravada na conversa entrou no lugar do da franquia */ pelaAgenda?: boolean; /** só quando a franquia falhou: o motivo real (o registro, quando o bloco da conversa entra, só diz que ela falhou) */ franquiaPorque?: 'tempo' | 'erro' | 'indice_desatualizado'; ms: number };
}

interface DoHistorico {
  falas: Fala[] | null;
  /** as mensagens lidas (página nova + antigas); ausente quando o histórico falhou */
  todas?: any[];
  fontes: ResultadoDoEnxerga['fontes'];
  lidas: number;
  paginasAntigas: number;
  juntas: number;
  caracteres: number;
  rotuladas: number;
}

/** Quantas marcas de EQUIPE ou AUTOMÁTICA o texto de uma fala carrega (a da Sofia não conta). */
const contarMarcasDeAutor = (texto: string): number => texto.split(ROTULO_EQUIPE).length - 1 + (texto.split(ROTULO_AUTOMATICA).length - 1);

const marcasDoModelo: MarcasDoHistorico = { saida: (m) => rotuloDaSaida(m), entrada: tirarMarcasDigitadas, propria: ROTULO_PROPRIO };

async function lerHistorico(deps: DepsDoEnxerga, e: EntradaDoEnxerga, orc: OrcamentoDoHistorico): Promise<DoHistorico> {
  const t0 = Date.now();
  const pagina1 = e.mensagens;
  const fontes: ResultadoDoEnxerga['fontes'] = [];
  let antigas: any[] = [];
  let paginas = 0;
  let falhou: 'tempo' | 'erro' | null = null;
  let ultimaCheia = false;

  // 1) as páginas antigas: só se a primeira veio CHEIA (com menos de uma página, a conversa toda já está aqui)
  const precisa = pagina1.length >= TAMANHO_DA_PAGINA;
  if (precisa) {
    const limite = t0 + orc.tempoMs;
    let antes = pagina1.map(idDe).filter((n) => n > 0).reduce((a, n) => Math.min(a, n), Infinity);
    for (let i = 0; i < orc.paginasAntigas && Number.isFinite(antes); i++) {
      const restante = limite - Date.now();
      if (restante <= 0) {
        falhou = 'tempo';
        break;
      }
      try {
        const pagina = await comTimeout(deps.paginaAntes(antes), restante);
        if (!pagina.length) {
          ultimaCheia = false;
          break;
        }
        antigas = [...pagina, ...antigas];
        paginas++;
        ultimaCheia = pagina.length >= TAMANHO_DA_PAGINA;
        if (!ultimaCheia) break;
        antes = pagina.map(idDe).filter((n) => n > 0).reduce((a, n) => Math.min(a, n), Infinity);
      } catch (err) {
        falhou = /timeout de \d+ ms/.test(String(err)) ? 'tempo' : 'erro';
        break;
      }
    }
    if (!Number.isFinite(antes) && paginas === 0) falhou = 'erro'; // a página cheia não traz id algum: não dá para pedir a anterior
  }
  const ms = Date.now() - t0;
  const todas = semRepetir([...antigas, ...pagina1]);

  // 2) as falas para o MODELO: as mesmas da base, com a marca de quem falou
  const juntas = deps.juntarFalas(todas, marcasDoModelo);
  const rotuladasLidas = todas.filter((m) => rotuloDaSaida(m) !== null).length;

  // 3) o orçamento: o PISO é o que a base entregava (as últimas 24 falas); acima dele entra o que couber em falas E caracteres, sempre contíguo até a última fala
  let inicio = Math.max(0, juntas.length - FALAS_DA_BASE);
  let chars = juntas.slice(inicio).reduce((n, f) => n + f.content.length, 0);
  while (inicio > 0 && juntas.length - inicio < orc.falas && chars + juntas[inicio - 1]!.content.length <= orc.caracteres) {
    inicio--;
    chars += juntas[inicio]!.content.length;
  }
  const dentroDoOrcamento = inicio;
  // a Sofia começa sempre por uma fala do paciente (como na base)
  while (inicio < juntas.length && juntas[inicio]!.role !== 'user') {
    chars -= juntas[inicio]!.content.length;
    inicio++;
  }
  const enviadas = juntas.slice(inicio);
  const ok = enviadas.length > 0 && enviadas[enviadas.length - 1]!.role === 'user';
  const falas = ok ? enviadas : null;
  // quantas marcas CHEGAM ao modelo (não as de toda a leitura): é o que o registro mede
  const rotuladas = ok ? enviadas.reduce((n, f) => n + contarMarcasDeAutor(f.content), 0) : 0;
  const estouroDoOrcamento = dentroDoOrcamento > 0; // havia falas lidas que o orçamento deixou de fora

  // 4) o registro (as duas fontes que a base já anota, agora com os números DO QUE O MODELO RECEBE, e as novas)
  const lidas = todas.length;
  const msTotal = (e.msDaLeitura ?? 0) + ms; // a 1ª página (a da base) e as páginas antigas
  const maisAntes = precisa && !falhou && paginas >= orc.paginasAntigas && ultimaCheia;
  fontes.push({ nome: 'chatwoot_mensagens_lidas', dados: { situacao: lidas === 0 ? 'vazia' : 'usada', quantidade: lidas, ms: msTotal, detalhe: maisAntes || (precisa && falhou) ? 'pode_haver_mais' : null } });
  const cortouNaAbertura = enviadas.length < juntas.length - dentroDoOrcamento;
  fontes.push({
    nome: 'chatwoot_falas',
    dados: {
      situacao: !ok ? 'vazia' : enviadas.length < juntas.length ? 'cortada' : 'usada',
      quantidade: ok ? enviadas.length : 0,
      total: juntas.length,
      detalhe: estouroDoOrcamento ? 'orcamento_do_historico' : cortouNaAbertura ? 'comeca_na_equipe' : null,
    },
  });
  if (!precisa) fontes.push({ nome: 'chatwoot_historico_paginas', dados: { situacao: 'vazia', quantidade: 0, detalhe: 'nao_consultada', ms } });
  else if (falhou && paginas === 0) fontes.push({ nome: 'chatwoot_historico_paginas', dados: { situacao: 'falhou', quantidade: 0, ms, detalhe: falhou === 'tempo' ? 'tempo_esgotado' : null } });
  else if (falhou) fontes.push({ nome: 'chatwoot_historico_paginas', dados: { situacao: 'cortada', quantidade: antigas.length, ms, detalhe: falhou === 'tempo' ? 'tempo_esgotado' : null } });
  else fontes.push({ nome: 'chatwoot_historico_paginas', dados: { situacao: antigas.length ? 'usada' : 'vazia', quantidade: antigas.length, ms, detalhe: maisAntes ? 'pode_haver_mais' : null } });
  fontes.push({ nome: 'chatwoot_autoria_das_falas', dados: { situacao: rotuladas > 0 ? 'usada' : 'vazia', quantidade: rotuladas, total: rotuladasLidas } });

  return { falas, todas, fontes, lidas, paginasAntigas: paginas, juntas: juntas.length, caracteres: ok ? chars : 0, rotuladas };
}

/**
 * Monta o que a chave entrega: o histórico fundo e com autoria, e a franquia (ou o aviso). As duas leituras rodam JUNTAS (a espera é a maior das duas, não a soma).
 * NUNCA lança: o que falhar volta ao que a base faz (histórico) ou ao aviso (franquia).
 */
export async function enxergarOPaciente(deps: DepsDoEnxerga, e: EntradaDoEnxerga): Promise<ResultadoDoEnxerga> {
  const orc: OrcamentoDoHistorico = { ...ORCAMENTO, ...deps.orcamento };
  const inicio = Date.now();
  const [h, f] = await Promise.all([
    lerHistorico(deps, e, orc).catch((err: unknown): DoHistorico => {
      logger.warn({ err: String(err), conversa: e.conversa }, `${ID_ENXERGA_PACIENTE}: não consegui montar o histórico — a Sofia segue com o da base`);
      return { falas: null, fontes: [{ nome: 'chatwoot_historico_paginas', dados: { situacao: 'falhou', quantidade: 0 } }, { nome: 'chatwoot_autoria_das_falas', dados: { situacao: 'falhou' } }], lidas: e.mensagens?.length ?? 0, paginasAntigas: 0, juntas: 0, caracteres: 0, rotuladas: 0 };
    }),
    (async () => {
      const t0 = Date.now();
      const leitura = await (deps.franquia ?? ((u: Unit, t: string | null) => lerFranquiaDoPaciente(u, t)))(e.unit, e.telefone).catch((): LeituraDaFranquia => ({ tipo: 'falhou', porque: 'erro' }));
      return { leitura, ms: Date.now() - t0 };
    })(),
  ]);
  // a franquia não achou o paciente (ou não deu para ler) mas a conversa traz a consulta nos campos dela (origem desconhecida): ela vale no lugar do «não achei» e do aviso. Franquia que ACHOU o paciente manda sozinha.
  const daAgenda = f.leitura.tipo === 'sem_cadastro' || f.leitura.tipo === 'falhou' ? consultaDaAgendaDaConversa(e.atributos, diaEHoraNoFuso((deps.agora ?? (() => new Date()))().toISOString(), fusoDaUnidade(e.unit))) : null;
  const blocoFranquia = daAgenda ? blocoDaAgendaDaConversa(daAgenda, { franquiaNaoConferida: f.leitura.tipo === 'falhou', slug: e.unit.slug }) : blocoDaFranquia(f.leitura, e.unit.slug);
  const temMarca = !!h.falas?.some((x) => temRotuloDaEquipe(x.content));
  const bloco = [temMarca ? COMO_LER_O_HISTORICO : null, blocoFranquia].filter((x): x is string => !!x).join('\n\n') || null;
  return {
    falasDoModelo: h.falas,
    bloco,
    ...(h.todas ? { mensagens: h.todas } : {}),
    fontes: [...h.fontes, { nome: 'franquia_pelo_telefone', dados: daAgenda ? fonteDaAgendaDaConversa(f.ms, f.leitura.tipo === 'falhou') : fonteDaFranquia(f.leitura, blocoFranquia, f.ms) }],
    medida: { lidas: h.lidas, paginasAntigas: h.paginasAntigas, juntas: h.juntas, enviadas: h.falas?.length ?? 0, caracteres: h.caracteres, rotuladas: h.rotuladas, franquia: f.leitura.tipo, pelaAgenda: !!daAgenda, ...(f.leitura.tipo === 'falhou' ? { franquiaPorque: f.leitura.porque } : {}), ms: Date.now() - inicio },
  };
}

// ── a porta real ────────────────────────────────────────────────────────────────────────────────

/**
 * O que a porta do Atende (`PortasDaIa.enxergarPaciente`) entrega à leitura, a partir do que a rodada já tem: o telefone e os atributos da conversa lida (`lida.attrs`, sem chamada nova ao Chatwoot).
 * Função própria para o teste provar, sem rede nem banco, que os atributos da conversa chegam até o bloco.
 */
export function argumentosDoEnxerga<T extends { lida: Pick<ConversaLida, 'telefone' | 'attrs'> }>(a: T): Omit<T, 'lida'> & { telefone: string | null; atributos: Record<string, unknown> } {
  const { lida, ...resto } = a;
  return { ...resto, telefone: lida.telefone, atributos: lida.attrs };
}

/**
 * A porta do Atende (`PortasDaIa.enxergarPaciente`): chave desligada na unidade/caixa = null, SEM ler nada (a rodada segue exatamente como na base). Ligada, lê e devolve.
 * Só números no log.
 */
export async function enxergarOPacienteNoChatwoot(
  ctx: ContextoChatwoot,
  a: { unit: Unit; slug: string; caixa: number; conversa: number; telefone: string | null; mensagens: any[]; msDaLeitura?: number; atributos?: Record<string, unknown> },
  juntarFalas: DepsDoEnxerga['juntarFalas'],
  /** só o teste (a leitura da franquia e o relógio); o real não passa nada */
  teste: Pick<DepsDoEnxerga, 'franquia' | 'agora'> = {},
): Promise<ResultadoDoEnxerga | null> {
  if (!enxergaPacienteLigado(a.slug, a.caixa)) return null;
  try {
    const r = await enxergarOPaciente({ paginaAntes: (antes) => lerPaginaAntes(ctx, a.conversa, antes), juntarFalas, ...teste }, { unit: a.unit, conversa: a.conversa, telefone: a.telefone, mensagens: a.mensagens, ...(a.msDaLeitura !== undefined ? { msDaLeitura: a.msDaLeitura } : {}), ...(a.atributos ? { atributos: a.atributos } : {}) });
    logger.info({ conversa: a.conversa, unit: a.slug, ...r.medida }, `${ID_ENXERGA_PACIENTE}: entregue à Sofia`);
    return r;
  } catch (err) {
    // defeito inesperado DEPOIS de a chave estar ligada: a falha não vira silêncio — a Sofia recebe o aviso de que a agenda não foi conferida (e o histórico segue como na base)
    logger.error({ err: String(err), conversa: a.conversa, unit: a.slug }, `${ID_ENXERGA_PACIENTE}: defeito inesperado — a Sofia recebe o aviso de agenda não conferida`);
    return {
      falasDoModelo: null,
      bloco: avisoDaFranquiaNaoConferida(a.slug),
      fontes: [
        { nome: 'chatwoot_historico_paginas', dados: { situacao: 'falhou' } },
        { nome: 'chatwoot_autoria_das_falas', dados: { situacao: 'falhou' } },
        { nome: 'franquia_pelo_telefone', dados: { situacao: 'falhou' } },
      ],
      medida: { lidas: a.mensagens?.length ?? 0, paginasAntigas: 0, juntas: 0, enviadas: 0, caracteres: 0, rotuladas: 0, franquia: 'falhou', pelaAgenda: false, ms: 0 },
    };
  }
}
