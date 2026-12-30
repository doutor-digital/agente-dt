/**
 * A Sofia DE VERDADE numa conversa do Chatwoot (pedido do João, 12/11/2026: «completa, mesmo que demore»).
 *
 * O que muda em relação ao modo de teste que a `chatwoot-ia` usava até aqui (`rodarTesteDaSofia` com ferramentas de mentira):
 *  - AGENDA, CADASTRO e SINAL PIX são as ferramentas REAIS do Kommo (`agent/agenda-tools.ts`, `agent/sinal-pix-tool.ts`), sem mudar uma
 *    linha da regra: franquia, trava de duplicado, conferência de telefone, Asaas. O que elas guardam "por lead" usa a chave sintética
 *    da conversa (`chatwoot-lead.ts`) e o telefone vem do Chatwoot. `kommo` não existe neste caminho: nada grava em cartão do Kommo.
 *  - O que no Kommo é campo/etapa/etiqueta/«pausar a IA» vira atributo/etiqueta/nota DA CONVERSA do Chatwoot (com mesclagem: o
 *    Chatwoot substitui o objeto inteiro de atributos). Valores de lista conferidos contra as definições VIVAS do Chatwoot.
 *
 * DOIS MODOS (o mesmo conjunto de ferramentas, o mesmo esquema para o modelo):
 *  - `seco`: as de LEITURA são reais (horários da franquia — só a grade, sem a sondagem que marca e desmarca —, busca de paciente sem
 *    gravar vínculo). As que ESCREVEM (cadastrar, agendar, remarcar, cancelar, sinal, tag, etapa, qualificação, passar à equipe) são
 *    simuladas: respondem ao modelo como se tivessem dado certo, depois de conferir as mesmas portas (dia confirmado, forma de
 *    pagamento, feriado, horário livre na grade). Nada é gravado.
 *  - `ligado`: tudo de verdade. Depois de `agendar_consulta` dar certo grava data, hora, situação «Agendado», qualificação «Quente»
 *    e a etapa «Agendado» (se a conversa ainda não passou dessa fase).
 *
 * Etapa não é campo: quem já está em Agendado/Confirmado/Compareceu/Pós-consulta/Fechou NÃO muda de etapa por ação da Sofia
 * (a régua lê a etapa; mover quem está em alta dispara mensagem de meses depois). Campo sim, etapa não.
 */
import { categoriaDoMotivo, type CodigoDoMotivo, type OrigemDaPassagem } from './motivo-da-passagem.js';
import { notaComMencao } from './crm-tarefas/regras.js';
import { ETIQUETA_PAUSA } from './chatwoot-pausa.js';
import { motivoDePaciente } from './chatwoot-paciente-em-tratamento.js';
import { MOTIVOS_MORTOS } from './motivos-mortos.js';
import { classificarFala, falasDoUltimoTurno } from './sofia-fecha-quente-morno.js';
import { z } from 'zod';
import { DynamicStructuredTool } from '@langchain/core/tools';
import type { Unit } from '@prisma/client';
import { logger } from './logger.js';
import { regrasEnsinadasParaATrava } from '../agent/sem-promessa-de-reembolso.js';
import { TraceRecorder } from '../agent/trace-recorder.js';
import {
  buildAgendarConsulta,
  buildBuscarPaciente,
  buildCadastrarPaciente,
  buildCancelarConsulta,
  buildConsultarHorarios,
  buildRemarcarConsulta,
  consultaAtual,
  gradeDoDia,
  interpretarHorarioEscolhido,
  linhaProntaDaData,
  orientacaoDePagamento,
  porQueNaoReservar,
} from '../agent/agenda-tools.js';
import { buildGerarSinalPix, pixDoSinalDoTurno, textoDoSinal } from '../agent/sinal-pix-tool.js';
import { fixarLeadDaConversa } from '../agent/graph.js';
import { agendamentoDeuCerto } from '../agent/remarcacao.js';
import { aplicarGuardrail } from '../agent/guardrail.js';
import { registrarDaSaudacao } from '../agent/saudacao-pela-hora.js';
import { registrarDoDia } from '../agent/dia-da-semana-pela-data.js';
import { lastroDoTurno } from '../agent/dia-da-semana-lastro.js';
import { agoraLocalISO } from '../agent/consulta-que-passou.js';
import { precosDaConsulta, sinalDaUnidade } from '../agent/prompt-composer.js';
import { AVISO_DA_LEITURA, soODigitado, temLeituraDeAnexo } from './chatwoot-leitura-de-anexo.js';
import { unidadeSemAntecipado } from '../agent/pagamento-da-unidade.js';
import { pixDepoisDeMarcar } from '../agent/pix-depois-de-marcar.js';
import { travaDaAgendaDaIa } from './crm-compartilhado.js';
import { dataLocalISO, dataPorExtenso, feriadoNacional } from './feriados.js';
import { consultaMarcadaNoTurno, legendaDoCartao } from './cartao-de-chegada.js';
import { marcarConfirmacaoAplicada, mensagemPadronizadaDoTurno } from '../agent/confirmacao-padrao.js';
import { extrairBotoes } from './botoes.js';
import { SpineService } from '../services/spine.service.js';
import { AgendaReconcileService } from '../services/agenda-reconcile.service.js';
import { avisosDaPassagem, publicaNaConversa, type AoPassar } from './chatwoot-aviso-passagem.js';
import { MARCA_DO_RESGATE, texto, type ConversaLida, type PortaDoChatwoot } from './chatwoot-porta.js';
import { leadDaConversaChatwoot } from './chatwoot-lead.js';
import { hojeDaUnidade, resumoDaPassagem } from './chatwoot-resumo-passagem.js';
import { aceitouEsteHorario, ID_SO_COM_SIM, recusaDeAceite } from './chatwoot-agenda-so-com-sim.js';
import { estadoDaAutomacao, type Estado } from './automacoes-estado.js';
import { registrarSimulacao } from './so-no-papel.js';
import { fusoDaUnidade } from './fuso.js';
import { ID_PRECO_UNICO, textoDosValores, valoresForaDaConfiguracao } from './chatwoot-preco-unico.js';
import { criarTravaDoHorario, estadoDaTravaDoHorario, type UltimaSaida } from './chatwoot-trava-horario.js';
import type { SandboxAction, rodarTesteDaSofia } from '../controllers/playground.controller.js';
import { iaBarataNoCrmEstado, type PassoDaFrente } from '../agent/ia-barata-na-frente.js';
import { RASTRO_NULO, type AbrirRastro, type RastroDoTurno } from './chatwoot-rastro-do-turno.js';
import type { ColetorDoContexto } from './registro-do-contexto.js';
import { ID_NOME_NO_CONTATO, LIMITE_DE_GRAVACOES, NOTA_DO_NOME, anotarGravacaoDoNome, decidirNomeDoContato, nomeProvisorio, novoControleDoNome, podeGravarONome } from './chatwoot-nome-do-paciente.js';
import { automacaoNaCaixa, contaDaCaixa } from './chatwoot-unidades.js';
import { camposDoCartaoLigado, consultaDePe, ehDoFunilComercial, espelharDoContatoNaConversa, orientacaoDoCartao, contradizConsulta, ferramentasDoCartao, motivoDaLista, qualificacaoDoTurno, REGRA_DA_QUALIFICACAO, retornoDaSofiaLigado, temSinalDeDor, turnosDoPaciente, validarRetorno, type ContextoDasFerramentasDoCartao } from './chatwoot-sofia-cartao.js';
import { contarRotulos, semRotulosDaEquipe, temConteudo } from './chatwoot-rotulos-da-equipe.js';
import { carregarRede, ehDoutorHernia, type UnidadeDaRede } from '../agent/rede-doutor-hernia.js';
import { deveGarantirDepoisDoGuardrail } from '../agent/preco-depois-da-dor.js';
import { criarTravaDoValor, ferramentaDoValor, FERRAMENTA_DO_VALOR } from './chatwoot-trava-preco.js';
import { comporTravas, comprovanteNaConversa, condutaLigada, criarTravaDaPromessa, ferramentaDaConferencia, FERRAMENTA_DA_CONFERENCIA, guardaDoNome, outrasUnidadesParaMapa, passagemObrigatoria, regrasDeCondutaNoPreambulo, type PassagemObrigatoria } from './chatwoot-sofia-conduta.js';
import { fraseDaUnidade } from '../agent/sem-promessa-de-retorno.js';
import { jeitoDaConversa, nomeSoDepoisPelaRegraDoPreco } from '../agent/conversa-direta.js';

export type { ConversaLida, PortaDoChatwoot };


export type Fala = {
  role: 'user' | 'assistant';
  content: string;
  /** só quando a fala traz leitura de foto/PDF: o que ela seria SEM a leitura (o texto, ou `[anexo]` quando só havia a foto). É o que os reconhecedores que mudam estado leem (`soODigitado`). */
  digitado?: string;
  /** só quando a fala tem trecho de ÁUDIO transcrito: o que o paciente ESCREVEU de fato (sem a transcrição). A grafia de um nome dito em áudio vem do reconhecedor de voz; a escrita é dele. */
  escrito?: string;
};
export type ModoDaSofia = 'seco' | 'ligado';

// ── regras da conversa (puras) ─────────────────────────────────────────────────────────────────────

/** Etapas de quem já tem consulta de pé ou já passou por ela: a Sofia não as muda. */
export const ETAPAS_PROTEGIDAS: ReadonlySet<string> = new Set(['Agendado', 'Confirmado', 'Compareceu', 'Pós-consulta', 'Fechou']);
/** Etapas em que o agendamento da Sofia leva a conversa para «Agendado». */
const ETAPAS_QUE_VIRAM_AGENDADO = new Set(['', 'Novo lead', 'Sofia qualifica', 'Frio', 'Resgate', 'Perdido']);
/** O que `mover_etapa` aceita da Sofia. As outras etapas são efeito de outra ação (agendar, passar à equipe) ou da equipe. */
export const ETAPAS_DA_SOFIA = ['Sofia qualifica', 'Frio', 'Perdido'] as const;
export const ETIQUETA_HUMANO = 'esperando-humano';
/** Etiquetas que DISPARAM a régua ou marcam outro processo: a Sofia não as põe. */
const ETIQUETAS_RESERVADAS = new Set(['confirmar-retorno', 'retomada', 'reativacao', 'boas-vindas', 'aderencia-meio', 'sem-follow-up', 'pagou-antecipado', 'respondeu-pelo-celular', ETIQUETA_HUMANO, 'interno', 'sem-resposta', 'pendente-de-revisao',
  // «anuncio» = veio de anúncio COMPROVADO pelo Kapso (chatwoot-origem.ts); palpite da Sofia ("vi o anúncio") misturaria a pasta
  'anuncio',
  // «Sofia atendendo» é um SINAL do servidor (chatwoot-sofia-atendendo.ts): se o modelo pudesse pôr, mentiria numa conversa já passada à equipe
  'sofia-atendendo']);

/**
 * A Sofia deve ficar calada? Contato interno, conversa já passada para a equipe, paciente em tratamento (o funil de tratamento é humano)
 * ou grupo. Devolve o motivo, ou null para seguir.
 *
 * `semAPassagem`: quem passou a conversa NESTA rodada foi a própria Sofia (`pausar_ia` põe a etiqueta e a etapa «Esperando humano»). Essa marca
 * não é a equipe assumindo: quem chama com isso quer saber se há OUTRO motivo para calar (grupo, interno, pausa posta por gente, tratamento).
 */
export function motivoDeNaoResponder(c: ConversaLida, o: { semAPassagem?: boolean } = {}): string | null {
  if (c.grupo) return 'grupo';
  // a equipe falando com o número da unidade («libera», «acabando»): etiqueta `interno` na conversa ou atributo `interno` no contato
  if (c.interno) return 'interno';
  if (!o.semAPassagem && (texto(c.attrs.etapa) === 'Esperando humano' || c.etiquetas.includes(ETIQUETA_HUMANO))) return 'esperando-humano';
  // pausa da IA nesta conversa (uma pessoa assumiu, ou respondeu pelo celular): fica calada até reativar ou resolver
  if (c.etiquetas.includes(ETIQUETA_PAUSA)) return 'ia-pausada';
  // quem JÁ É paciente (funil de tratamento, «Fechou»/«Compareceu», ou a FICHA do contato em tratamento): é da equipe — incidente da conversa 2842
  return motivoDePaciente(c.attrs, !!c.fichaEmTratamento);
}

/**
 * Motivos de «Perdido» em que a conversa que VOLTA a escrever não é resgate de venda. Duas fontes, nenhuma inventada aqui:
 *  1. a lista de motivos MORTOS que a casa já usa (`motivos-mortos.ts`: os 5 do João de 06/11 — outra cidade, clicou por engano, outra
 *     patologia, plano de saúde, sem interesse — mais bandeira vermelha, caso enviado à franquia, informação para terceiro…);
 *  2. os que são DA EQUIPE no CRM e não estão nela: cancelamento de tratamento, currículo, fornecedor/propaganda, «não perturbar» (o paciente
 *     pediu para não ser incomodado) e «lead morto».
 * Nesses a Sofia segue como sempre seguiu (responde, sem mexer na etapa).
 */
const MOTIVOS_DA_EQUIPE = /cancelamento de tratamento|curriculo|fornecedor|propaganda|nao perturbar|lead morto/;
const semAcento = (t: string): string => t.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();
/** O motivo registrado deixa o caso com a equipe? (a grafia varia na conta: «Caso enviado à franquia», «Currículo / vaga», espaço duplo) */
export function motivoSemResgate(motivo: string): boolean {
  const sem = semAcento(motivo);
  const compacto = sem.replace(/[^a-z0-9]/g, '');
  return MOTIVOS_DA_EQUIPE.test(sem) || MOTIVOS_MORTOS.some((m) => compacto.includes(m)) || /caso enviado/.test(sem);
}

export const ETAPA_RESGATE = 'Resgate';
/** a chave por unidade (catálogo): desligada = a Sofia como sempre; «só no papel» (o padrão) = só anota o que faria; ligada = o resgate de verdade */
export const ID_RESGATE = 'chatwoot-sofia-resgate';
export { MARCA_DO_RESGATE };

/**
 * A conversa estava em «Perdido» e o paciente voltou a escrever (a caixa trava em conversa única: a mensagem reabre a conversa): a Sofia atende
 * como RESGATE — sabe que ele já foi dado como perdido, não recomeça do zero e a conversa sai de «Perdido». Devolve o motivo da perda, ou null
 * quando não é resgate (outra etapa, motivo que fica com a equipe, ou desligado por `CHATWOOT_SOFIA_RESGATE=0`).
 * Quem está em tratamento ou com a equipe nem chega aqui (`motivoDeNaoResponder` calou antes).
 *
 * «Resgate» é uma etapa de TRABALHO da equipe (chatwoot-guia-etapas.ts): o prompt só vale ali quando foi a Sofia quem pôs a conversa lá
 * (`MARCA_DO_RESGATE`); a que a equipe moveu à mão não ganha o «foi dada como Perdido».
 */
export function resgateDaConversa(attrs: Record<string, unknown>, env: NodeJS.ProcessEnv = process.env): { motivo: string; mover: boolean; devolver: boolean } | null {
  if (env.CHATWOOT_SOFIA_RESGATE === '0') return null;
  const etapa = texto(attrs.etapa);
  const daSofia = texto(attrs[MARCA_DO_RESGATE]) === 'sim';
  if (etapa !== 'Perdido' && !(etapa === ETAPA_RESGATE && daSofia)) return null;
  const motivo = texto(attrs.motivo_nao_agendamento);
  if (motivo && motivoSemResgate(motivo)) return null;
  return { motivo, mover: etapa === 'Perdido', devolver: etapa === ETAPA_RESGATE };
}

/**
 * Grava a etapa do resgate (e a marca «resgate da Sofia»). Quem recusou de vez volta para «Perdido» COM `sem-follow-up`: a etiqueta entra ANTES da etapa, para a
 * régua nunca ver «Perdido» sem ela e mandar os follow-ups de 48/96/120 h a quem pediu para parar.
 */
export async function gravarEtapaDoResgate(chat: PortaDoChatwoot, conversa: number, etapa: string, opcoes?: { semFollowUp?: boolean; pediuParaParar?: boolean }): Promise<void> {
  // pedido explícito: segura também o lembrete, e fica mesmo que a etapa não grave (não sai no `catch`)
  if (opcoes?.pediuParaParar) await chat.adicionarEtiquetas(conversa, ['nao-perturbar']);
  if (opcoes?.semFollowUp) await chat.adicionarEtiquetas(conversa, ['sem-follow-up']);
  try {
    await chat.gravarAtributos(conversa, { etapa, [MARCA_DO_RESGATE]: etapa === ETAPA_RESGATE ? 'sim' : 'nao' });
  } catch (err) {
    // a etapa não foi gravada: a etiqueta que acabou de entrar não pode ficar numa conversa que segue em «Resgate»
    if (opcoes?.semFollowUp) await chat.removerEtiquetas?.(conversa, ['sem-follow-up']).catch(() => undefined);
    throw err;
  }
}

const NAO_SECO = /^[\s\W]*(?:n[aã]o|nao)[\s,.!]*(?:obrigad[oa])?[\s.!]*$/i;

/**
 * O paciente recusou de vez («não quero mais», «pare de me mandar», «não tenho interesse») na última fala dele? Aí o resgate NÃO o tira de «Perdido».
 * Óbito («minha mãe faleceu») NÃO é recusa: é caso sensível para a equipe (a Sofia não mexe na etapa para nenhum lado — ver `falouDeLuto`).
 * `forte`: sem o «não» seco — para DEVOLVER a «Perdido» quem já está conversando em «Resgate», onde um «não» solto costuma ser a resposta a uma pergunta da
 * Sofia («já fez fisioterapia?»), não recusa. Para NÃO tirar de «Perdido» quem acabou de voltar, o «não» seco conta (lado seguro).
 */
export function recusouDeVez(falas: readonly Fala[], forte = false): boolean {
  // só o que o paciente DIGITOU: o texto lido de um print («não tenho interesse») não move a conversa de etapa
  const turno = falasDoUltimoTurno(soODigitado(falas));
  const classe = classificarFala(turno);
  if (classe === 'parar-contato') return true;
  if (classe !== 'recusa') return false;
  return !(forte && turno.length > 0 && turno.every((t) => NAO_SECO.test(t)));
}

/** pediu para parar de receber («pare de me mandar»), e não apenas recusou */
export const pediuParaParar = (falas: readonly Fala[]): boolean => classificarFala(falasDoUltimoTurno(soODigitado(falas))) === 'parar-contato';

/** o paciente falou de falecimento/luto: caso para a equipe, a etapa não anda (nem para «Resgate», nem de volta a «Perdido») */
export const falouDeLuto = (falas: readonly Fala[]): boolean => classificarFala(falasDoUltimoTurno(soODigitado(falas))) === 'obito';

/** O motivo da passagem vai numa nota privada: cabe isto. O que passar é cortado, não recusado. */
export const LIMITE_DO_MOTIVO = 300;

/**
 * Passa a conversa para a equipe: etiqueta `esperando-humano`, etapa «Esperando humano» e uma nota com o motivo. Etapa não é campo: quem
 * tem consulta de pé ou já passou por ela (`ETAPAS_PROTEGIDAS`) fica na etapa em que está — a etiqueta e a nota avisam a equipe, e a
 * etiqueta cala a Sofia. Devolve a etapa em que a conversa ficou. LANÇA se o Chatwoot falhar.
 */
export async function passarParaEquipeNoChatwoot(chat: PortaDoChatwoot, a: {
    conversa: number;
    etapa: string;
    motivo: string;
    /**
     * a linha «Resumo: …» (chatwoot-resumo-passagem.ts) que vai no fim da nota. Em função: recebe os atributos da conversa como estão AGORA (a leitura que esta
     * passagem já faz) — se a Sofia cancelou ou remarcou nesta rodada, os que a rodada leu no começo estão velhos e a nota mostraria consulta que não existe mais.
     */
    resumo?: string | null | ((atributosDeAgora: Record<string, unknown>) => string | null);
    /**
     * O gancho dos avisos da passagem (chatwoot-aviso-passagem.ts: frase ao paciente com a clínica fechada e aviso no grupo da unidade). Corre DEPOIS da nota,
     * fica de fora da passagem (a falha dele é log, nunca derruba a passagem) e não corre em conversa que já estava passada.
     */
    aoPassar?: AoPassar;
  },
): Promise<string> {
  let etapa = a.etapa;
  // já passada antes (etiqueta no lugar): a nota repete, mas a MENÇÃO não — a pessoa não é chamada duas vezes pela mesma passagem
  const deAgora = await chat.conversa(a.conversa).catch(() => null);
  const jaPassada = !!deAgora?.etiquetas.includes(ETIQUETA_HUMANO);
  // a etapa de AGORA vale mais que a que quem chama leu antes: a recepção pode ter posto «Agendado» enquanto a Sofia pensava, e «Esperando humano» não pode passar por cima
  const etapaDeAgora = texto(deAgora?.attrs.etapa);
  if (ETAPAS_PROTEGIDAS.has(etapaDeAgora)) etapa = etapaDeAgora;
  await chat.adicionarEtiquetas(a.conversa, [ETIQUETA_HUMANO]);
  if (!ETAPAS_PROTEGIDAS.has(etapa) && (await chat.valoresDoAtributo('etapa')).includes('Esperando humano')) {
    await chat.gravarAtributos(a.conversa, { etapa: 'Esperando humano' });
    etapa = 'Esperando humano';
  }
  const motivo = a.motivo.slice(0, LIMITE_DO_MOTIVO);
  // com a conversa já ABERTA desde a 1ª mensagem o Chatwoot não avisa ninguém na passagem: a menção na nota privada avisa quem está com a
  // conversa (rodízio) ou, sem dono, a gerente da caixa. Falhar em achar a pessoa cai na nota de sempre.
  const destino = jaPassada || !chat.destinoDaPassagem ? null : await chat.destinoDaPassagem(a.conversa).catch(() => null);
  // sem a leitura de agora (o Chatwoot falhou) a consulta e a qualificação ficam de fora: melhor calar que mostrar o que a rodada já mudou
  let linha: string | null | undefined;
  if (typeof a.resumo === 'function' && !deAgora) logger.warn({ conversa: a.conversa }, 'chatwoot-sofia: não consegui reler a conversa para o resumo da passagem — a nota sai sem consulta nem qualificação');
  try {
    linha = typeof a.resumo === 'function' ? a.resumo(deAgora?.attrs ?? {}) : a.resumo;
  } catch {
    linha = null; // o resumo é enfeite: nunca impede a passagem
  }
  const resumo = linha?.trim() ? `\n${linha.trim()}` : '';
  await chat.nota(a.conversa, destino ? notaComMencao(destino, `🙋 A Sofia passou esta conversa para você: ${motivo}${resumo}`) : `🙋 Sofia passou esta conversa para a equipe: ${motivo}${resumo}`);
  if (a.aoPassar) {
    try {
      await a.aoPassar({ conversa: a.conversa, lida: deAgora, jaPassada, motivo, link: chat.linkDaConversa?.(a.conversa) ?? null, publica: publicaNaConversa(chat, a.conversa) });
    } catch (err) {
      logger.warn({ err: String(err), conversa: a.conversa }, 'chatwoot-sofia: os avisos da passagem falharam — a passagem seguiu');
    }
  }
  return etapa;
}

export const etiquetaNormalizada = (t: string): string =>
  t
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40);

/** O que gravar nos atributos quando a Sofia marcou uma consulta. `etapa` só entra se a conversa ainda não passou dessa fase. */
export function atributosDoAgendamento(
  a: { data: string; hora: string },
  etapaAtual: string,
  qualificacoesValidas: readonly string[],
): Record<string, string> {
  const o: Record<string, string> = { data_consulta: a.data, hora_consulta: a.hora, situacao_consulta: 'Agendado' };
  if (qualificacoesValidas.includes('Quente')) o.qualificacao = 'Quente';
  if (ETAPAS_QUE_VIRAM_AGENDADO.has(etapaAtual)) o.etapa = 'Agendado';
  return o;
}

// ── o rastro em memória ────────────────────────────────────────────────────────────────────────────

/** As ferramentas reais contam o que fizeram a um `TraceRecorder`. Este fica em memória (o passo vai para o log): o que vai ao banco é o `RastroDoTurno` (`chatwoot-rastro-do-turno.ts`), que NÃO leva os passos das ferramentas (título e payload têm nome de paciente e id de cadastro). */
export class RastroEmMemoria extends TraceRecorder {
  readonly passos: Array<{ kind: string; title: string }> = [];
  /**
   * Quantos horários `consultar_horarios` OFERECEU nesta rodada, somando as consultas: lido do `payload.oferecer` do passo da ferramenta (uma lista, vazia quando não há vaga, a
   * agenda está fora ou a recepção pausou), não do texto que ela devolve ao modelo. É o sinal «o paciente viu dia e hora» da qualificação (chatwoot-sofia-cartao.ts).
   */
  horariosOferecidos = 0;
  override async step(args: { kind: string; title: string; payload?: unknown; latencyMs?: number }): Promise<void> {
    this.passos.push({ kind: args.kind, title: args.title });
    const oferecer = (args.payload as { oferecer?: unknown } | null | undefined)?.oferecer;
    if (args.kind === 'TOOL_RESULT' && Array.isArray(oferecer)) this.horariosOferecidos += oferecer.length;
    logger.debug({ traceId: this.traceId, kind: args.kind }, `chatwoot-sofia: ${args.title}`);
  }
  override async finalize(): Promise<void> {
    /* sem trace de banco */
  }
}

// ── as ferramentas ─────────────────────────────────────────────────────────────────────────────────

export interface ContextoDaAgenda {
  unit: Unit;
  recorder: TraceRecorder;
  telefoneDaConversa?: string;
  semSondagem?: boolean;
  semGravar?: boolean;
  avisoSemKommo?: (motivo: string, detalhe: string) => Promise<boolean>;
}

export interface FerramentasDaAgenda {
  consultar_horarios: DynamicStructuredTool;
  buscar_paciente: DynamicStructuredTool;
  cadastrar_paciente: DynamicStructuredTool;
  agendar_consulta: DynamicStructuredTool;
  remarcar_consulta: DynamicStructuredTool;
  cancelar_consulta: DynamicStructuredTool;
  gerar_sinal_pix?: DynamicStructuredTool;
}

/** As ferramentas reais de agenda, SEM Kommo (o teste troca por falsas). */
export function construirAgendaReal(
  ctx: ContextoDaAgenda,
  sinal: { avisarEquipe: (motivo: 'sinal_pix_falhou' | 'sinal_pix_sem_registro', detalhe: string) => Promise<boolean> },
): FerramentasDaAgenda {
  return {
    consultar_horarios: buildConsultarHorarios(ctx),
    buscar_paciente: buildBuscarPaciente(ctx),
    cadastrar_paciente: buildCadastrarPaciente(ctx),
    agendar_consulta: buildAgendarConsulta(ctx),
    remarcar_consulta: buildRemarcarConsulta(ctx),
    cancelar_consulta: buildCancelarConsulta(ctx),
    ...(sinalDaUnidade(ctx.unit) ? { gerar_sinal_pix: buildGerarSinalPix({ unit: ctx.unit, recorder: ctx.recorder, conversaGarantida: true, avisarEquipe: sinal.avisarEquipe }) } : {}),
  };
}

export interface DepsDasFerramentas {
  construirAgenda: typeof construirAgendaReal;
  grade: (unit: Unit, dia: string) => Promise<{ erro: string | null; slots: ReadonlyArray<{ time: string; status: string; motivo?: string | null; turnoComAtendimento?: boolean }> }>;
  consulta: (unit: Unit, leadId: number) => Promise<{ quando: string } | null>;
  /** conta de Kommo dividida entre duas unidades: a agenda pela IA não separa (texto de recusa) */
  contaDividida: (unit: Unit) => Promise<string | null>;
}

export const depsReaisDasFerramentas = (): DepsDasFerramentas => ({
  construirAgenda: construirAgendaReal,
  contaDividida: (unit) => travaDaAgendaDaIa(unit),
  grade: gradeDoDia as DepsDasFerramentas['grade'],
  consulta: async (unit, leadId) => {
    const c = await consultaAtual(unit, leadId);
    return c?.quando ? { quando: c.quando } : null;
  },
});

/** O que muda durante a rodada e o fim da rodada precisa saber. */
export interface EstadoDaRodada {
  etapa: string;
  agendou: { data: string; hora: string } | null;
  passouParaEquipe: boolean;
  /** por que passou (categoria do painel Agente, `motivo-da-passagem.ts`); o 1º motivo da rodada vale */
  motivoDaPassagem?: CodigoDoMotivo | null;
  /** o modelo mexeu na etapa nesta rodada (`mover_etapa`): o resgate automático não passa por cima do que ele decidiu */
  etapaMexida?: boolean;
  /** o modelo decidiu a qualificação nesta rodada (`registrar_qualificacao`, ou `mover_etapa` para Frio/Perdido): a qualificação do sistema ao fim da rodada não passa por cima */
  qualificouNoTurno?: boolean;
  /** a Sofia consultou horários nesta rodada (o paciente quis ver dia e hora): sinal de «Quente» (chatwoot-sofia-cartao.ts) */
  consultouHorarios?: boolean;
  /** as queixas que `registrar_dados_do_paciente` aceitou nesta rodada: entram no sinal de dor do «Morno» (`temSinalDeDor`) */
  queixasAceitas?: string[];
}

export interface PedidoDasFerramentas {
  unit: Unit;
  modo: ModoDaSofia;
  conversa: number;
  telefone: string | null;
  chat: PortaDoChatwoot;
  recorder: TraceRecorder;
  estado: EstadoDaRodada;
  onCall: (a: SandboxAction) => void;
  deps?: DepsDasFerramentas;
  /** o que a Sofia leu da conversa (as falas): alimenta o «Resumo» da nota de passagem e a trava «só agenda com sim» (a última fala do paciente); os atributos o resumo lê de AGORA, na hora de passar */
  falas?: readonly Fala[];
  /** a chave `chatwoot-agenda-so-com-sim` desta unidade; ausente = pergunta ao catálogo (o teste fixa) */
  soComSim?: Estado;
  /** o relógio (só o teste fixa): a data de hoje na unidade — para «amanhã/hoje» da fala do paciente e para a consulta do «Resumo» */
  agora?: () => Date;
  /** o contato e a chave do nome para a ferramenta `registrar_nome_do_paciente`; ausente = ela responde que o canal não grava nome (o teste fixa) */
  cartao?: Pick<ContextoDasFerramentasDoCartao, 'contatoId' | 'nomeAtual' | 'estadoDoNome' | 'controleDoNome' | 'anotarSimulacao' | 'cidadeSabida'>;
}

const sem = (args: unknown): Record<string, unknown> => {
  const { leadId: _l, ...resto } = (args ?? {}) as Record<string, unknown>;
  return resto;
};

export function montarFerramentas(p: PedidoDasFerramentas): DynamicStructuredTool[] {
  const { unit, modo, conversa, chat, recorder, estado, onCall } = p;
  const deps = p.deps ?? depsReaisDasFerramentas();
  const seco = modo === 'seco';
  const lead = leadDaConversaChatwoot(conversa);

  // ── passar à equipe (pausar_ia, os avisos da agenda e do Pix) ──
  const passarParaEquipe = async (motivo: string, origem: OrigemDaPassagem = 'modelo'): Promise<boolean> => {
    // a categoria só vale quando a equipe foi mesmo avisada (o 1º motivo da rodada fica)
    const passou = () => {
      estado.passouParaEquipe = true;
      estado.motivoDaPassagem ??= categoriaDoMotivo(motivo, origem);
    };
    if (seco) {
      passou();
      return true;
    }
    try {
      estado.etapa = await passarParaEquipeNoChatwoot(chat, { conversa, etapa: estado.etapa, motivo, resumo: (atributosDeAgora) => resumoDaPassagem({ attrs: atributosDeAgora, falas: p.falas, hoje: hojeDaUnidade(unit, p.agora?.()) }), aoPassar: avisosDaPassagem(unit) });
      passou();
      return true;
    } catch (err) {
      logger.warn({ err: String(err), conversa }, 'chatwoot-sofia: não consegui passar a conversa para a equipe');
      return false;
    }
  };

  // ── o conjunto da agenda ──
  const agenda = deps.construirAgenda(
    {
      unit,
      recorder,
      telefoneDaConversa: p.telefone ?? undefined,
      semSondagem: seco,
      semGravar: seco,
      // cadastro duplicado, agenda sem conferir, cadastro recusado, vaga presa: sem tarefa no Kommo, a equipe fica sabendo pela conversa
      avisoSemKommo: (motivo, detalhe) => passarParaEquipe(`${motivo.replace(/_/g, ' ')} — ${detalhe}`, 'agenda'),
    },
    { avisarEquipe: (motivo, detalhe) => passarParaEquipe(motivo === 'sinal_pix_falhou' ? `o Pix do sinal não saiu. ${detalhe}` : `Pix do sinal gerado mas sem registro. ${detalhe}`, motivo === 'sinal_pix_falhou' ? 'pix' : 'pix-sem-registro') },
  );

  if (seco) {
    const semAntecipado = unidadeSemAntecipado(unit);
    const taxaObrigatoria = !semAntecipado && !!unit.spineBookingRequiresPayment;
    const sinal = sinalDaUnidade(unit);
    const pixDepois = pixDepoisDeMarcar(unit, { semAntecipado, taxaObrigatoria });
    /** o horário existe na grade e está livre? devolve o texto de recusa, ou null */
    const conferirHorario = async (data: string, hora: string): Promise<string | null> => {
      const feriado = feriadoNacional(data);
      if (feriado) return `${dataPorExtenso(data)} é feriado nacional (${feriado}) — a clínica não abre. NÃO marque nesse dia; consulte horários em outro dia útil.`;
      if (!unit.spineEnabled || !unit.spineToken) return `Agenda não conectada. NÃO confirme nada — ${fraseDaUnidade(unit.slug, 'agenda-nao-conectada-agendar')}`;
      if (unit.spineAiPaused) return `AGENDAMENTO PAUSADO pela recepção. A consulta NÃO foi marcada. Explique que ${fraseDaUnidade(unit.slug, 'agendar-agenda-pausada')}NÃO diga que está agendado.`;
      const dividida = await deps.contaDividida(unit);
      if (dividida) return dividida;
      const { erro, slots } = await deps.grade(unit, data);
      if (erro) return `Não consegui confirmar a agenda (${erro}). NÃO diga que está marcado.`;
      const slot = slots.find((s) => s.time === hora);
      if (!slot) return `${hora} não é um horário de atendimento em ${data}. Consulte os horários de novo e ofereça um da lista.`;
      const marcavel = slot.status === 'livre' || (slot.status === 'incerto' && !!slot.turnoComAtendimento);
      return marcavel ? null : `${hora} não está mais disponível (${slot.motivo ?? slot.status}). A consulta NÃO foi marcada. Peça desculpas, consulte os horários de novo e ofereça outro.`;
    };

    agenda.cadastrar_paciente.func = async (a: { nome: string; telefone: string; horarioEscolhido: string }) => {
      if (a.nome.trim().split(/\s+/).filter((x) => x.length >= 2).length < 2) return 'RECUSADO: falta o sobrenome. Pergunte o nome completo antes de cadastrar.';
      const quando = interpretarHorarioEscolhido(a.horarioEscolhido);
      if (!quando.ok) return `RECUSADO: ${quando.motivo} Só cadastre quem já escolheu o horário — ofereça os horários primeiro.`;
      const fone = SpineService.normalizarWhatsapp(a.telefone);
      if (!fone || fone.replace(/\D/g, '').length < 12) return 'RECUSADO: telefone incompleto. Peça o número com DDD.';
      return 'Cadastrado. idClient 999001 — use este número em agendar_consulta.';
    };

    agenda.agendar_consulta.func = async (a: { idClient: number; data: string; hora: string; diaConfirmado?: boolean; formaPagamento?: string }) => {
      let forma = a.formaPagamento;
      if (semAntecipado) forma = 'na_clinica';
      if (taxaObrigatoria) forma = 'pix_antecipado';
      if (sinal && forma === 'pix_antecipado') forma = 'sinal_pix';
      // Chave `pix-depois-de-marcar`: mesma regra da agenda do Kommo (agent/pix-depois-de-marcar.ts).
      const formaNaoDita = pixDepois && !forma;
      // (com chave Pix fixa e os dois preços há OFERTA do antecipado depois de marcar, então a forma fica sem dizer; sem isso, vale na clínica)
      if (formaNaoDita && !sinal && !(unit.pixKey?.trim() && precosDaConsulta(unit))) forma = 'na_clinica';
      const pendencia = porQueNaoReservar({ ...a, formaPagamento: forma, semAntecipado, taxaObrigatoria, sinal, pixDepois });
      if (pendencia) return pendencia;
      const recusa = await conferirHorario(a.data, a.hora);
      if (recusa) return recusa;
      estado.agendou = { data: a.data, hora: a.hora };
      const quemEQuando = semAntecipado ? linhaProntaDaData(a.data, semAntecipado) : ' Confirme ao paciente com EXATAMENTE este dia da semana e data.';
      return `Consulta marcada para ${dataPorExtenso(a.data)} às ${a.hora}.${quemEQuando}${orientacaoDePagamento(formaNaoDita ? undefined : forma, unit, semAntecipado, sinal, formaNaoDita)}`;
    };

    agenda.remarcar_consulta.func = async (a: { data: string; hora: string }) => {
      const atual = await deps.consulta(unit, lead);
      if (!atual) return 'RECUSADO: este paciente não tem consulta marcada para remarcar. Se ele quer marcar, use agendar_consulta.';
      const recusa = await conferirHorario(a.data, a.hora);
      if (recusa) return recusa;
      return `Consulta remarcada de ${AgendaReconcileService.porExtenso(atual.quando)} para ${dataPorExtenso(a.data)} às ${a.hora}. Confirme ao paciente com EXATAMENTE este dia da semana e data.`;
    };

    agenda.cancelar_consulta.func = async (a: { confirmado?: boolean }) => {
      const atual = await deps.consulta(unit, lead);
      if (!atual) return 'Este paciente não tem consulta marcada para cancelar.';
      return a.confirmado
        ? `Consulta de ${AgendaReconcileService.porExtenso(atual.quando)} cancelada.`
        : `Pergunte ao paciente, em UMA mensagem, se confirma o cancelamento da consulta de ${AgendaReconcileService.porExtenso(atual.quando)}. Só chame de novo com confirmado=true depois de ele dizer que sim.`;
    };

    if (agenda.gerar_sinal_pix) {
      agenda.gerar_sinal_pix.func = async () => {
        if (!sinal) return 'Esta unidade não usa sinal por Pix. NÃO ofereça sinal; siga a forma de pagamento de sempre.';
        if (!estado.agendou) return 'Ainda não há consulta marcada neste cartão. Marque primeiro com agendar_consulta; só depois gere o sinal.';
        return textoDoSinal({ tipo: 'link', url: '(Pix copia e cola de exemplo — seco)', novo: true, valor: sinal.sinal, venceEm: estado.agendou.data, copiaECola: true }, sinal, false);
      };
    }
  }

  // ── o que muda no Chatwoot depois de agendar (só o que a Sofia sabe: data, hora, situação, qualificação, etapa) ──
  const depoisDeAgendar = async (a: { data: string; hora: string }): Promise<void> => {
    estado.agendou = { data: a.data, hora: a.hora };
    try {
      const qualificacoes = await chat.valoresDoAtributo('qualificacao');
      const attrs = atributosDoAgendamento(a, estado.etapa, qualificacoes);
      if (attrs.etapa && !(await chat.valoresDoAtributo('etapa')).includes(attrs.etapa)) delete attrs.etapa;
      if (seco) {
        if (attrs.etapa) estado.etapa = attrs.etapa; // o que o ligado faria: o resto da rodada enxerga a conversa já em «Agendado»
        onCall({ tool: 'gravar_no_chatwoot', args: attrs, result: '[SECO] gravaria estes atributos na conversa — simulado.' });
        return;
      }
      await chat.gravarAtributos(conversa, attrs);
      if (attrs.etapa) estado.etapa = attrs.etapa;
      onCall({ tool: 'gravar_no_chatwoot', args: attrs, result: 'atributos gravados na conversa.' });
    } catch (err) {
      // a consulta já está na franquia; a varredura da agenda (chatwoot-agenda) completa os campos
      logger.warn({ err: String(err), conversa }, 'chatwoot-sofia: consulta marcada, mas não consegui gravar os campos na conversa');
    }
  };

  /** grava atributos da consulta na conversa; falhar não desfaz a franquia (a varredura da agenda completa) */
  const gravarSituacao = async (attrs: Record<string, string>): Promise<void> => {
    try {
      if (!seco) await chat.gravarAtributos(conversa, attrs);
      onCall({ tool: 'gravar_no_chatwoot', args: attrs, result: seco ? '[SECO] gravaria estes atributos na conversa — simulado.' : 'atributos gravados na conversa.' });
    } catch (err) {
      logger.warn({ err: String(err), conversa }, 'chatwoot-sofia: a franquia mudou, mas não consegui gravar os campos na conversa');
    }
  };
  /** remarcou: a conversa passa a mostrar o dia novo (sem isto a véspera sairia para o dia velho). Confere na franquia, não no texto da ferramenta. */
  const depoisDeRemarcar = async (a: { data: string; hora: string }, resposta: string): Promise<void> => {
    if (seco) {
      if (/^Consulta remarcada de /.test(resposta)) await gravarSituacao({ data_consulta: a.data, hora_consulta: a.hora, situacao_consulta: 'Agendado' });
      return;
    }
    const atual = await deps.consulta(unit, lead).catch(() => null);
    if (atual && atual.quando.slice(0, 16) === `${a.data}T${a.hora}`) await gravarSituacao({ data_consulta: a.data, hora_consulta: a.hora, situacao_consulta: 'Agendado' });
  };

  // ── as que são só do Chatwoot (no lugar das do Kommo) ──
  const aplicar_tag = new DynamicStructuredTool({
    name: 'aplicar_tag',
    description:
      'Põe uma ou mais etiquetas na conversa. Só vale etiqueta que já existe na conta; as que disparam mensagens ou passam a conversa à equipe (confirmar-retorno, retomada, reativacao, boas-vindas, sem-follow-up, esperando-humano…) NÃO são suas. Para passar à equipe use pausar_ia.',
    schema: z.object({ tag: z.string().min(1).max(50).optional(), tags: z.array(z.string().min(1).max(50)).min(1).max(10).optional() }),
    func: async ({ tag, tags }: { tag?: string; tags?: string[] }) => {
      const pedidas = [...new Set([...(tag ? [tag] : []), ...(tags ?? [])].map(etiquetaNormalizada).filter(Boolean))];
      if (!pedidas.length) return 'Nenhuma etiqueta informada.';
      const reservadas = pedidas.filter((t) => ETIQUETAS_RESERVADAS.has(t));
      const daConta = await chat.etiquetasDaConta();
      const existentes = new Set(daConta.map(etiquetaNormalizada));
      const nomes = new Map(daConta.map((e) => [etiquetaNormalizada(e), e]));
      const validas = pedidas.filter((t) => existentes.has(t) && !ETIQUETAS_RESERVADAS.has(t));
      const inexistentes = pedidas.filter((t) => !existentes.has(t) && !ETIQUETAS_RESERVADAS.has(t));
      if (validas.length && !seco) await chat.adicionarEtiquetas(conversa, validas.map((t) => nomes.get(t) ?? t));
      return (
        (validas.length ? `${seco ? '[SECO] ' : ''}Etiqueta(s) aplicada(s): ${validas.join(', ')}. ` : '') +
        (reservadas.length ? `RECUSADO (não é sua): ${reservadas.join(', ')}. ` : '') +
        (inexistentes.length ? `Não existe na conta: ${inexistentes.join(', ')}. ` : '')
      ).trim();
    },
  });

  /** o cartão AGORA (relido): o que a rodada já gravou conta, a leitura do começo da rodada pode estar velha */
  const cartaoDeAgora = async (): Promise<Record<string, unknown>> => (await chat.conversa(conversa).catch(() => null))?.attrs ?? {};
  const hoje = (): string => hojeDaUnidade(unit, p.agora?.());
  /** a conversa tem consulta de pé? (marcada nesta rodada, no cartão ou viva na franquia): quem tem consulta não vai para Frio nem Perdido e não esfria */
  const temConsultaDePe = async (attrs: Record<string, unknown>): Promise<boolean> => {
    if (estado.agendou || consultaDePe(attrs, hoje())) return true;
    // a franquia devolve também a consulta JÁ ATENDIDA (de ex-paciente): só conta a de hoje em diante (senão o ex-paciente nunca poderia ser Frio/Perdido e a recusa mandaria cancelar consulta passada)
    const viva = await deps.consulta(unit, lead).catch(() => null);
    return !!viva && String(viva.quando ?? '').slice(0, 10) >= hoje();
  };

  const mover_etapa = new DynamicStructuredTool({
    name: 'mover_etapa',
    description:
      'Muda a etapa do funil desta conversa no Chatwoot. Aceita só: «Sofia qualifica», «Frio» ou «Perdido». «Frio» e «Perdido» exigem motivo_nao_agendamento (exatamente um dos motivos da lista da conta). Quando o paciente ADIOU («só em janeiro», «daqui uns 90 dias», «depois das festas») use «Frio» com retomar_em = a data de volta (AAAA-MM-DD, depois de hoje) e motivo_espera (da lista da conta): a régua volta a falar com ele nessa data. Quem tem consulta marcada NÃO vai para Frio nem Perdido. «Agendado» é automático quando agendar_consulta dá certo; para passar à equipe use pausar_ia. Quem já está Agendado/Confirmado/Compareceu/Pós-consulta/Fechou não muda.',
    schema: z.object({
      etapa: z.enum(ETAPAS_DA_SOFIA),
      motivo_nao_agendamento: z.string().max(80).optional().describe('Obrigatório para «Frio» e «Perdido»: exatamente um dos motivos da lista da conta.'),
      retomar_em: z.string().max(10).optional().describe('Só com «Frio», quando o paciente adiou: a data de volta, AAAA-MM-DD, calculada a partir de hoje. Sem dia exato («em janeiro»), o 1º dia útil do período.'),
      motivo_espera: z.string().max(80).optional().describe('Obrigatório com retomar_em: exatamente um dos motivos de espera da lista da conta. Escolha um motivo específico SÓ se o paciente disse isso (a mensagem da régua afirma ao paciente «você me disse que…»); se não disse, ou na dúvida, «Outro» (que não manda mensagem nenhuma).'),
    }),
    func: async ({ etapa, motivo_nao_agendamento, retomar_em, motivo_espera }: { etapa: (typeof ETAPAS_DA_SOFIA)[number]; motivo_nao_agendamento?: string; retomar_em?: string; motivo_espera?: string }) => {
      // comprovante de pagamento nunca leva a «Perdido» nem a «Frio» (conversa 3086, 16/12/2026): quem confere o pagamento é a equipe. Vem ANTES de tudo (da checagem de etapa protegida
      // e de qualquer motivo exigido para «Frio»/«Perdido»): nenhuma outra regra de etapa pode liberar a saída.
      if ((etapa === 'Perdido' || etapa === 'Frio') && condutaLigada() && !unit.spineBookingRequiresPayment && comprovanteNaConversa(p.falas ?? [])) return `RECUSADO: o paciente mandou comprovante de pagamento — «${etapa}» não é para ele. Chame pausar_ia: a equipe (financeiro) confere o pagamento.`;
      if (ETAPAS_PROTEGIDAS.has(estado.etapa)) return `RECUSADO: esta conversa está em «${estado.etapa}» e a etapa dela não é sua. Se algo mudou, use pausar_ia e a equipe decide.`;
      const etapas = await chat.valoresDoAtributo('etapa');
      if (!etapas.includes(etapa)) return `RECUSADO: a etapa «${etapa}» não existe neste Chatwoot.`;
      const attrs: Record<string, unknown> = { etapa };
      const desiste = etapa === 'Frio' || etapa === 'Perdido';
      // a chave `CHATWOOT_SOFIA_CAMPOS_DO_CARTAO=0` volta o `mover_etapa` ao que era antes do PR: «Perdido» exige motivo, «Frio» não, e nada de retomar_em nem de recusa por consulta
      const novo = camposDoCartaoLigado();
      if (retomar_em !== undefined || motivo_espera !== undefined) {
        if (etapa !== 'Frio') return 'RECUSADO: retomar_em e motivo_espera só valem com «Frio» (paciente que adiou).';
        if (!retornoDaSofiaLigado()) return 'RECUSADO: a data de retorno não é registrada por aqui agora. Use «Frio» só com o motivo; a equipe combina a volta.';
      }
      if (desiste && novo) {
        // o caso da conversa 3084: Frio com consulta marcada para o dia seguinte
        if (await temConsultaDePe(await cartaoDeAgora())) return `RECUSADO: esta conversa tem consulta marcada — ela não vai para «${etapa}». Se o paciente quer desistir ou adiar, confirme com ele e use cancelar_consulta ou remarcar_consulta primeiro; na dúvida, use pausar_ia.`;
      }
      if (etapa === 'Perdido' || (etapa === 'Frio' && novo)) {
        const motivos = await chat.valoresDoAtributo('motivo_nao_agendamento');
        if (!motivoDaLista(motivo_nao_agendamento, motivos)) return `RECUSADO: «${etapa}» exige motivo_nao_agendamento, um destes: ${motivos.join(' | ') || '(lista não disponível — use pausar_ia)'}.`;
        attrs.motivo_nao_agendamento = motivo_nao_agendamento;
      }
      // quem esfria ou se perde sai do funil como «Frio» na qualificação (a decisão do modelo vale: o sistema não passa por cima na mesma rodada)
      if (desiste && novo && (await chat.valoresDoAtributo('qualificacao')).includes('Frio')) attrs.qualificacao = 'Frio';
      if (retomar_em !== undefined) {
        const v = validarRetorno(retomar_em, hoje());
        if (!v.ok) return v.erro;
        // sem o motivo da espera a régua não tem 1ª retomada (e, sem 1ª, nenhuma): a data sozinha não faz ninguém voltar a ser chamado
        const esperas = await chat.valoresDoAtributo('motivo_espera');
        if (!motivoDaLista(motivo_espera, esperas)) return `RECUSADO: retomar_em exige motivo_espera, um destes: ${esperas.join(' | ') || '(lista não disponível — use Frio só com o motivo)'}.`;
        attrs.retomar_em = v.iso;
        attrs.motivo_espera = motivo_espera;
      }
      if (!seco) await chat.gravarAtributos(conversa, attrs);
      estado.etapa = etapa;
      estado.etapaMexida = true;
      if (attrs.qualificacao !== undefined) estado.qualificouNoTurno = true;
      return `${seco ? '[SECO] ' : ''}Etapa → ${etapa}${attrs.retomar_em ? `, retomar em ${String(attrs.retomar_em).split('-').reverse().join('/')} (${String(attrs.motivo_espera)})` : ''}.`;
    },
  });

  const registrar_qualificacao = new DynamicStructuredTool({
    name: 'registrar_qualificacao',
    description:
      `Registra o quanto o paciente está pronto para marcar: ${REGRA_DA_QUALIFICACAO} O sistema já registra sozinho a cada resposta pelo que aconteceu na conversa (marcou consulta, pediu horários, contou a dor e conversou); chame esta quando o SEU julgamento for diferente. Quem tem consulta marcada é Quente e não esfria.`,
    schema: z.object({ qualificacao: z.enum(['Quente', 'Morno', 'Frio']) }),
    func: async ({ qualificacao }: { qualificacao: string }) => {
      if (!(await chat.valoresDoAtributo('qualificacao')).includes(qualificacao)) return `RECUSADO: a qualificação «${qualificacao}» não existe neste Chatwoot.`;
      if (camposDoCartaoLigado() && contradizConsulta(qualificacao, await temConsultaDePe(await cartaoDeAgora()))) return 'RECUSADO: este paciente tem consulta marcada — ele fica Quente. Se ele quer desistir, confirme e use cancelar_consulta antes.';
      if (!seco) await chat.gravarAtributos(conversa, { qualificacao });
      estado.qualificouNoTurno = true;
      return `${seco ? '[SECO] ' : ''}Qualificação → ${qualificacao}.`;
    },
  });

  const pausar_ia = new DynamicStructuredTool({
    name: 'pausar_ia',
    description:
      'Passa a conversa para a equipe humana (etiqueta esperando-humano, etapa «Esperando humano» e uma nota com o motivo) e a Sofia para de responder nela até a equipe tirar a etiqueta e mudar a etapa. Use quando o paciente pede um atendente, quando você não sabe ou não pode resolver, ou quando uma ferramenta pedir. Termine a sua mensagem avisando o paciente que a equipe continua.',
    // Sem teto no schema: motivo longo RECUSADO faz a passagem não acontecer se o modelo não tentar de novo, e no CRM não há outra rede (medido em 30 dias:
    // motivos de 104 a 283 caracteres, e o pedido de sinal de alerta ainda acrescenta o prefixo). O corte é aqui, antes de tudo que lê o motivo.
    schema: z.object({ motivo: z.string().min(1) }),
    func: async ({ motivo }: { motivo: string }) => {
      const ok = await passarParaEquipe(motivo.slice(0, LIMITE_DO_MOTIVO));
      return ok
        ? `${seco ? '[SECO] ' : ''}Conversa passada para a equipe. Diga ao paciente, em uma frase, que a equipe continua o atendimento por aqui.`
        : fraseDaUnidade(unit.slug, 'pausar-falhou');
    },
  });

  const reais = (Object.values(agenda) as Array<DynamicStructuredTool | undefined>).filter((t): t is DynamicStructuredTool => !!t);
  // o lead da conversa vale em toda ferramenta, escreva o que escrever o modelo (e some do schema que ele vê)
  fixarLeadDaConversa(reais, lead, recorder, unit);
  // «SÓ AGENDA COM SIM» (chatwoot-agenda-so-com-sim.ts): a ferramenta que grava dia e hora só roda se a última fala do paciente aceitou ESTE dia
  // e ESTE horário. Chave por unidade, nasce desligada; em «só no papel» não bloqueia, só anota o que bloquearia. Desligada = byte a byte como antes.
  const soComSim: Estado = p.soComSim ?? estadoDaAutomacao(unit.slug, ID_SO_COM_SIM, process.env.CHATWOOT_AGENDA_SO_COM_SIM_SLUGS);
  const travaDoSim = (ferramenta: string, args: unknown): string | null => {
    if (soComSim === 'desligado' || (ferramenta !== 'agendar_consulta' && ferramenta !== 'remarcar_consulta')) return null;
    const a = args as { data?: string; hora?: string };
    if (!a?.data || !a?.hora) {
      // pedido torto: quem recusa é a validação (zod) da própria ferramenta; fica no log porque aqui a trava não consegue conferir
      logger.warn({ conversa, ferramenta }, 'chatwoot-sofia: só agenda com sim — pedido sem data ou hora, a trava não conferiu');
      return null;
    }
    const agora = p.agora?.() ?? new Date();
    const r = aceitouEsteHorario(soODigitado(p.falas ?? []), { data: a.data, hora: a.hora }, dataLocalISO(agora, fusoDaUnidade(unit)));
    if (r.ok) return null;
    const texto = recusaDeAceite(ferramenta, r, { data: a.data, hora: a.hora });
    logger.info({ conversa, ferramenta, modo: soComSim, motivo: r.motivo }, 'chatwoot-sofia: só agenda com sim — o paciente não aceitou este horário');
    if (soComSim === 'seco') {
      registrarSimulacao(unit, ID_SO_COM_SIM, { leadId: lead, acao: 'pularia', alvo: ferramenta, valor: `${a.data} ${a.hora}`, motivo: r.motivo });
      return null;
    }
    return texto;
  };
  for (const t of reais) {
    const interno = t.func.bind(t);
    t.func = async (args: unknown, ...resto: unknown[]) => {
      const recusada = travaDoSim(t.name, args);
      if (recusada) {
        onCall({ tool: t.name, args: sem(args), result: recusada });
        return recusada;
      }
      const res = String(await interno(args as never, ...(resto as never[])));
      // só esquenta quando a ferramenta OFERECEU horários de verdade (o passo dela traz a lista `oferecer`): sem vaga, agenda fora do ar ou recepção pausada não esquentam
      if (t.name === 'consultar_horarios' && recorder instanceof RastroEmMemoria && recorder.horariosOferecidos > 0) estado.consultouHorarios = true;
      // no seco a leitura é só a grade, sem a sondagem que o ligado faz na franquia: quem avalia o seco precisa saber
      onCall({ tool: t.name, args: seco && t.name === 'consultar_horarios' ? { ...sem(args), observacao: 'seco: só a grade, sem a sondagem — o ligado pode oferecer menos horários' } : sem(args), result: res });
      if (t.name === 'agendar_consulta' && agendamentoDeuCerto(res)) {
        const a = args as { data: string; hora: string };
        await depoisDeAgendar(a);
      }
      if (t.name === 'remarcar_consulta') await depoisDeRemarcar(args as { data: string; hora: string }, res);
      if (t.name === 'cancelar_consulta' && /^Consulta de .+ cancelada\./.test(res)) await gravarSituacao({ situacao_consulta: 'Desmarcado' });
      return res;
    };
  }
  const cartao = p.cartao ?? { contatoId: null, nomeAtual: '', estadoDoNome: 'desligado' as Estado, controleDoNome: novoControleDoNome(), anotarSimulacao: () => undefined };
  const doCartao = ferramentasDoCartao({
    chat, seco, conversa, telefone: p.telefone, falas: p.falas ?? [], ...cartao,
    aoAceitarQueixa: (queixa) => {
      (estado.queixasAceitas ??= []).push(queixa);
    },
  });
  const nativas = [aplicar_tag, mover_etapa, registrar_qualificacao, ...doCartao, pausar_ia];
  for (const t of nativas) {
    const interno = t.func.bind(t);
    t.func = async (args: unknown, ...resto: unknown[]) => {
      const res = String(await interno(args as never, ...(resto as never[])));
      onCall({ tool: t.name, args: sem(args), result: res });
      return res;
    };
  }
  return [...reais, ...nativas];
}

// ── a rodada ───────────────────────────────────────────────────────────────────────────────────────

/**
 * As ferramentas que este canal TEM, todas as que `montarFerramentas` pode montar (`gerar_sinal_pix` só nas unidades com sinal, mas o preâmbulo a nomeia). O compositor do prompt
 * recebe esta lista (`ferramentasDoCanal`) para não mandar chamar o que não existe aqui — as de campo, título, tarefa, resumo ao SDR e afins são do cartão do Kommo.
 * É escrita à mão: o teste `prompt-canal-crm-ferramentas.test.ts` a confere contra `montarFerramentas` (agenda real, com e sem sinal) e contra a linha «Ferramentas deste canal» do preâmbulo.
 */
export const FERRAMENTAS_DO_CHATWOOT: ReadonlySet<string> = new Set([
  'consultar_horarios', 'buscar_paciente', 'cadastrar_paciente', 'agendar_consulta', 'remarcar_consulta', 'cancelar_consulta', 'gerar_sinal_pix',
  'aplicar_tag', 'mover_etapa', 'registrar_qualificacao', 'registrar_dados_do_paciente', 'registrar_nome_do_paciente', 'pausar_ia',
]);

export function preambuloDoChatwoot(a: { modo: ModoDaSofia; unitNome: string; telefone: string | null; resgate?: { motivo: string } | null; continuacao?: string | null; /** o bloco «o que o sistema já sabe deste paciente» (chatwoot-contexto-paciente.ts) */ contexto?: string | null; /** o bloco `<ja_respondido>` (chatwoot-ja-respondido.ts): o que o paciente já respondeu, para a Sofia não perguntar de novo; vai logo depois do contexto */ jaRespondido?: string | null; /** a conversa traz leitura de foto/PDF do paciente (chatwoot-leitura-de-anexo.ts) */ leituraDeAnexo?: boolean; /** a cidade do paciente já é sabida (cartão, contato ou cadastro antigo): a linha que manda perguntá-la sai do preâmbulo */ cidadeSabida?: boolean; /** a cidade que o cartão/contato já tem, dita ao modelo para ele não perguntar de novo */ cidadeDoCartao?: string }): string {
  return `# CONTEXTO DESTE ATENDIMENTO
Você está respondendo uma conversa REAL de WhatsApp da ${a.unitNome}, que chegou pelo Chatwoot. Aqui NÃO existe Kommo, cartão nem leadId: não cite nada disso ao paciente.
${a.telefone ? `O telefone do paciente (o WhatsApp desta conversa) é ${a.telefone}: use este em buscar_paciente e cadastrar_paciente, a menos que ele diga outro.` : ''}
Ferramentas deste canal: consultar_horarios, buscar_paciente, cadastrar_paciente, agendar_consulta, remarcar_consulta, cancelar_consulta, gerar_sinal_pix (se a unidade usa sinal), aplicar_tag, mover_etapa, ${camposDoCartaoLigado() ? 'registrar_qualificacao, registrar_dados_do_paciente, registrar_nome_do_paciente e pausar_ia' : 'registrar_qualificacao e pausar_ia'}. Não existe ferramenta de título do lead nem de outros campos do cartão.
${orientacaoDoCartao(process.env, { cidadeSabida: a.cidadeSabida, cidadeDoCartao: a.cidadeDoCartao }) ? `${orientacaoDoCartao(process.env, { cidadeSabida: a.cidadeSabida, cidadeDoCartao: a.cidadeDoCartao })}\n` : ''}- Não escreva a linha [[botoes: …]]: aqui não há botões. Ofereça as opções no próprio texto, em frase curta.
- ETAPA: o sistema leva a conversa de «Novo lead» para «Sofia qualifica» na sua 1ª resposta e para «Agendado» SÓ quando agendar_consulta dá certo (data e hora confirmadas pelo paciente), gravando a data da consulta. «Compareceu» e «Fechou» são da agenda da clínica e da equipe. Para passar o paciente à equipe use pausar_ia.
${a.leituraDeAnexo ? `${AVISO_DA_LEITURA}\n` : ''}${a.resgate ? `- RESGATE: esta conversa foi dada como «Perdido»${a.resgate.motivo ? ` (motivo registrado: ${a.resgate.motivo})` : ''} e o paciente VOLTOU a escrever. Não recomece do zero nem repita a abertura: leia a conversa, reconheça que ele voltou e retome de onde parou, sem cobrar nem lembrar que ele sumiu. Se ele disser que não quer, respeite e encerre sem insistir. Se ele quer marcar, conduza normalmente.\n` : ''}${a.continuacao ? '- Esta é uma mensagem que o SISTEMA vai enviar ao paciente depois de você escrever: devolva só o texto dela, sem ferramentas que gravam.' : a.modo === 'seco' ? '- MODO DE OBSERVAÇÃO: as ferramentas que gravam estão simuladas; a sua mensagem NÃO chega ao paciente. Aja exatamente como agiria de verdade.' : '- Sua mensagem vai direto ao paciente, e as ferramentas gravam de verdade.'}${a.continuacao ? `
- CONTINUAÇÃO (pedido do sistema, não do paciente): ${a.continuacao}` : ''}${a.contexto ? `\n\n${a.contexto}` : ''}${a.jaRespondido ? `\n\n${a.jaRespondido}` : ''}`;
}

export interface PedidoDaSofia {
  /** a caixa do Chatwoot da conversa: a chave `chatwoot-nome-no-contato` respeita a lista de automações da caixa */
  caixa: number;
  unit: Unit;
  falas: Fala[];
  conversa: number;
  modo: ModoDaSofia;
  lida: ConversaLida;
  chat: PortaDoChatwoot;
  /** `chatwoot-um-cerebro`: a conversa NÃO tem fala nova do paciente; o sistema pede à Sofia uma mensagem que continue de onde parou (vai no preâmbulo) */
  continuacao?: string;
  /** o relógio (só o teste fixa): a data de hoje na unidade decide se a consulta ainda vale no «Resumo» da passagem */
  agora?: () => Date;
  /** o que o sistema já sabe DESTE paciente (cadastro antigo, outras conversas): vai no preâmbulo. Só com a chave `chatwoot-contexto-paciente` LIGADA. */
  contexto?: string | null;
  /** chave `chatwoot-ja-respondido` (só ligada): o bloco `<ja_respondido>` do preâmbulo; ausente = tudo como sempre */
  jaRespondido?: string | null;
  /** a última mensagem pública que saiu da clínica (`ultimaSaidaDaConversa`): só a trava do horário a usa, para não trocar a confirmação do horário escolhido por uma reoferta */
  ultimaSaida?: UltimaSaida | null;
  /** registro do contexto (chave `registro-do-contexto`): só anota o que entrou no prompt e liga as chamadas ao modelo ao registro; ausente = tudo como sempre */
  coletor?: ColetorDoContexto | null;
  /**
   * Chave `chatwoot-enxerga-paciente` (só ligada): as falas como o MODELO as lê — histórico fundo, com a marca de quem falou na saída da clínica. Só o modelo recebe isto; as travas e os
   * reconhecedores seguem lendo `falas`. Presente = as marcas existem no que o modelo viu, então a resposta passa por `semRotulosDaEquipe`. Ausente = tudo como sempre.
   */
  falasDoModelo?: Fala[];
  /**
   * A clínica (equipe, Sofia ou mensagem automática, como o modelo de boas-vindas) já mandou mensagem pública nesta conversa, contada na PÁGINA de 20 mensagens que a rodada leu (template/tipo 3 incluso; não a conversa inteira): `falas` começa sempre numa fala do paciente
   * (`falasDaConversa` descarta o que a clínica mandou antes dela), então só ele sabe da saudação que veio antes. Ausente = vale o que `falas` mostra. Só a 1ª resposta sem cumprimento depende disto (`primeiraResposta`).
   */
  clinicaJaFalou?: boolean;
}

export interface ResultadoDaSofia {
  resposta: string;
  acoes: Array<{ tool: string; args: Record<string, unknown> }>;
  /** o Pix copia-e-cola do sinal, que vai SOZINHO numa mensagem depois da resposta (só no ligado) */
  pix: string | null;
  /** endereço e mapa, depois de marcar (só no ligado) */
  cartao: string | null;
  passouParaEquipe: boolean;
  /** por que passou para a equipe, em categoria (só o código; o texto fica na nota do Chatwoot) */
  motivoDaPassagem?: CodigoDoMotivo | null;
  /** a consulta que ela marcou nesta rodada (no ligado, depois de a franquia aceitar); null/ausente = não marcou */
  agendou?: { data: string; hora: string } | null;
  /** o modelo falhou ou não escreveu resposta, mas as ferramentas já tinham agido: nada a enviar, equipe avisada */
  semResposta?: boolean;
  /** chave `chatwoot-enxerga-paciente`: a resposta do modelo era SÓ uma marca interna do histórico (sobrou nada para dizer ao paciente): vazia, e quem chama deixa a nota para a equipe */
  soMarca?: true;
  /** a etapa em que a conversa ficou no FIM da rodada (a Sofia pode ter marcado: «Agendado»); quem passa para a equipe depois usa esta, não a lida antes */
  etapa?: string;
  /** «preço único» LIGADO: a fala do modelo trazia R$ que não é da unidade — NÃO sai; `texto` é o que ela ia dizer (vai na nota para a equipe) */
  precoSegurado?: { valores: number[]; texto: string } | null;
  /** só no LIGADO: o paciente voltou de «Perdido» e a conversa deve ir para «Resgate» DEPOIS de a resposta sair (quem envia grava) */
  resgatar?: boolean;
  /** só no LIGADO: a conversa que a Sofia pôs em «Resgate» e o paciente recusou de vez volta para «Perdido» DEPOIS de a resposta sair (quem envia grava) */
  devolverAPerdido?: boolean;
  /** a última fala pede para parar de receber mensagem (não é só recusa): a volta a «Perdido» leva `nao-perturbar` */
  pediuParaParar?: boolean;
  /** só no LIGADO: o paciente mandou comprovante de pagamento e a Sofia não passou a conversa — quem envia a resposta a passa para a equipe (o mesmo `passarParaEquipe` do alerta) */
  passagemObrigatoria?: PassagemObrigatoria;
}

export interface DepsDaRodada {
  rodarTeste: typeof rodarTesteDaSofia;
  ferramentas?: DepsDasFerramentas;
  /** só o teste: a chave «só agenda com sim», o relógio, a chave «preço único» e a do resgate da unidade */
  soComSim?: Estado;
  agora?: () => Date;
  precoUnico?: Estado;
  resgate?: Estado;
  /** só o teste: onde o «só no papel» anota */
  simular?: typeof registrarSimulacao;
  /** só o teste: a lista das unidades da rede (padrão: `carregarRede`, o cache de 10 min do banco) */
  rede?: () => Promise<UnidadeDaRede[]>;
  /** só o teste: a chave `chatwoot-trava-horario` desta unidade (ausente = pergunta ao catálogo) */
  travaHorario?: Estado;
  /** só o teste: a chave `preco-depois-da-dor` desta unidade (ausente = pergunta ao catálogo) */
  precoDepoisDaDor?: Estado;
  /** só o teste: a lista de automações da caixa (padrão: `automacaoNaCaixa`, que lê a configuração carregada) */
  nomeNaCaixa?: (caixa: number, id: string) => boolean;
  /** só o teste: a chave `chatwoot-nome-no-contato` desta unidade */
  nomeNoContato?: Estado;
  /**
   * O rastro do turno NO BANCO (`chatwoot-rastro-do-turno.ts`): `execution_traces` + passos + `llm_calls.trace_id`, como o Kommo grava. Só registra: ausente (os testes) ou
   * falhando, o turno é o de sempre.
   */
  abrirRastro?: AbrirRastro;
}

const controleDoNome = novoControleDoNome();

/** A chave `chatwoot-nome-no-contato` desta unidade E desta caixa (caixa com lista de automações que não a tem: desligado, como as outras chaves do CRM). Vale para a rede de segurança e para `registrar_nome_do_paciente`. */
function estadoDoNomeNaCaixa(p: Pick<PedidoDaSofia, 'unit' | 'caixa'>, deps: DepsDaRodada): Estado {
  const chave: Estado = deps.nomeNoContato ?? estadoDaAutomacao(p.unit.slug, ID_NOME_NO_CONTATO, process.env.CHATWOOT_NOME_NO_CONTATO_SLUGS);
  if (chave === 'desligado') return 'desligado';
  return (deps.nomeNaCaixa ?? automacaoNaCaixa)(p.caixa, ID_NOME_NO_CONTATO) ? chave : 'desligado';
}

/** A rede de segurança do nome (ver o cabeçalho de `chatwoot-nome-do-paciente.ts`). Nunca lança: o nome é complemento, a resposta ao paciente não pode depender dele. */
async function salvarNomeDoContato(p: PedidoDaSofia, deps: DepsDaRodada, respostaAtual: string | null): Promise<void> {
  if (p.continuacao) return; // a continuação pedida pelo sistema não é fala nova do paciente
  try {
    const chave = estadoDoNomeNaCaixa(p, deps);
    if (chave === 'desligado') return;
    const d = decidirNomeDoContato({ nomeAtual: p.lida.nome, telefone: p.lida.telefone, contatoId: p.lida.contatoId, falas: p.falas, respostaAtual });
    if (!d.grava) return;
    if (chave === 'seco' || p.modo !== 'ligado' || !p.chat.salvarNomeDoContato) {
      (deps.simular ?? registrarSimulacao)(p.unit, ID_NOME_NO_CONTATO, { leadId: leadDaConversaChatwoot(p.conversa), acao: 'gravaria', alvo: 'contato.nome', valor: d.nome, noCartao: p.lida.nome, motivo: 'o paciente disse o nome e o contato está com nome provisório' });
      return;
    }
    // algo de fora (o Evolution com o nome do perfil, ou a equipe) já trocou o nome salvo 2 vezes: pára de brigar com ele
    if (!podeGravarONome(controleDoNome, p.conversa, d.nome)) {
      logger.warn({ conversa: p.conversa, unit: p.unit.slug, limite: LIMITE_DE_GRAVACOES }, 'chatwoot-sofia: o nome do contato já foi gravado e voltou a ser provisório; parei de regravar (algo de fora o está trocando)');
      return;
    }
    const r = await p.chat.salvarNomeDoContato(p.lida.contatoId!, d.nome, (atual) => nomeProvisorio(atual, p.lida.telefone));
    if (r !== 'gravado') return;
    // a nota sai só na PRIMEIRA gravação deste nome nesta conversa
    if (!anotarGravacaoDoNome(controleDoNome, p.conversa, d.nome)) return;
    await p.chat.nota(p.conversa, NOTA_DO_NOME(d.nome)).catch((err: unknown) => logger.warn({ err: String(err), conversa: p.conversa }, 'chatwoot-sofia: nome salvo, mas não consegui deixar a nota'));
  } catch (err) {
    logger.warn({ err: String(err), conversa: p.conversa }, 'chatwoot-sofia: não consegui salvar o nome no contato');
  }
}

/**
 * Ao fim de cada rodada do ligado grava a qualificação pelos critérios de `qualificacaoDoTurno` (consulta marcada, horários consultados, conversa) — só sobe e só preenche vazio, ver lá.
 * No seco só anota a ação («automatico»), como o resgate. Nunca lança: é complemento, a resposta ao paciente não depende dele.
 */
async function qualificarNoFimDaRodada(p: PedidoDaSofia, estado: EstadoDaRodada, acoes: Array<{ tool: string; args: Record<string, unknown> }>): Promise<void> {
  // quem a Sofia acabou de agendar já saiu «Quente» da própria gravação do agendamento (`atributosDoAgendamento`)
  if (p.continuacao || !camposDoCartaoLigado() || estado.agendou) return;
  try {
    const valores = await p.chat.valoresDoAtributo('qualificacao');
    if (!valores.length) return; // a conta não tem o campo
    // o cartão de AGORA (a rodada pode ter marcado, cancelado ou qualificado); se a leitura falhar, vale o do começo da rodada
    const agoraAttrs = (await p.chat.conversa(p.conversa).catch(() => null))?.attrs ?? p.lida.attrs;
    const hoje = hojeDaUnidade(p.unit, (p.agora ?? undefined)?.());
    const etapa = estado.etapa || texto(agoraAttrs.etapa);
    const d = qualificacaoDoTurno({
      atual: texto(agoraAttrs.qualificacao),
      etapa,
      consultaMarcada: consultaDePe(agoraAttrs, hoje),
      consultouHorarios: !!estado.consultouHorarios,
      funilComercial: ehDoFunilComercial(agoraAttrs),
      turnosDoPaciente: turnosDoPaciente(p.falas),
      temQueixa: temSinalDeDor([...(estado.queixasAceitas ?? []), texto(agoraAttrs.queixa)], p.falas),
      modeloDecidiuNoTurno: !!estado.qualificouNoTurno,
    });
    if (!d || !valores.includes(d.valor)) return;
    if (p.modo === 'ligado') await p.chat.gravarAtributos(p.conversa, { qualificacao: d.valor });
    acoes.push({ tool: 'registrar_qualificacao', args: { qualificacao: d.valor, porque: d.porque, automatico: true } });
  } catch (err) {
    logger.warn({ err: String(err), conversa: p.conversa }, 'chatwoot-sofia: não consegui gravar a qualificação do sistema');
  }
}

export async function rodarSofiaDoChatwoot(p: PedidoDaSofia, deps: DepsDaRodada): Promise<ResultadoDaSofia | null> {
  const traceId = `cw-${contaDaCaixa(p.caixa) ?? 'amb'}-${p.conversa}-${Date.now()}`;
  // o rastro no banco só registra: abrir nunca lança e, se não der, `RASTRO_NULO` deixa o turno exatamente como era
  let rastro: RastroDoTurno = RASTRO_NULO;
  // a continuação pedida pelo portão (`chatwoot-um-cerebro`, modo seco) é só rascunho: não é turno respondido e não entra na medida
  if (deps.abrirRastro && !p.continuacao) {
    try {
      rastro = await deps.abrirRastro({ traceId, unit: p.unit, conversa: p.conversa, caixa: p.caixa, modo: p.modo, continuacao: !!p.continuacao });
    } catch (err) {
      logger.warn({ err: String(err), conversa: p.conversa }, 'chatwoot-sofia: não consegui abrir o rastro do turno no banco; o turno segue sem ele');
    }
  }
  let resultado: ResultadoDaSofia | null;
  try {
    resultado = await rodarSofiaDoChatwootNoTurno(p, deps, traceId, rastro);
  } catch (err) {
    // quem envia a resposta NÃO espera pelo banco: o rastro fecha por baixo (e nunca lança)
    void rastro.fechar({ erro: err }).catch(() => undefined);
    throw err;
  }
  // `__crm_respondeu__` = a rodada PRODUZIU resposta, não que foi entregue: quem envia (`chatwoot-ia.ts`) ainda pode descartar depois daqui, e o modo seco também fecha assim (o modo vai em `input`)
  void rastro.fechar({ resultado }).catch(() => undefined);
  return resultado;
}

async function rodarSofiaDoChatwootNoTurno(p: PedidoDaSofia, deps: DepsDaRodada, traceId: string, rastro: RastroDoTurno): Promise<ResultadoDaSofia | null> {
  const recorder = new RastroEmMemoria(traceId, p.unit.id);
  const estado: EstadoDaRodada = { etapa: texto(p.lida.attrs.etapa), agendou: null, passouParaEquipe: false, motivoDaPassagem: null };
  const feitas: SandboxAction[] = [];
  // a chave da unidade: desligada = nada (como antes do resgate); «só no papel» = só anota o que faria (sem prompt novo, sem mexer em etapa); ligada = resgate de verdade
  const chave: Estado = deps.resgate ?? estadoDaAutomacao(p.unit.slug, ID_RESGATE, process.env.CHATWOOT_SOFIA_RESGATE_SLUGS);
  // a continuação pedida pelo portão (`chatwoot-um-cerebro`) NÃO é o paciente voltando: sem o prompt de resgate e sem anotar «moveria»
  const resgate = chave === 'desligado' || p.continuacao ? null : resgateDaConversa(p.lida.attrs);
  const valendo = chave === 'ligado';
  // a marca «resgate da Sofia» de uma conversa que já saiu de «Resgate» (a equipe moveu, a Sofia marcou consulta…) não pode ficar «sim»
  if (valendo && p.modo === 'ligado' && texto(p.lida.attrs[MARCA_DO_RESGATE]) === 'sim' && texto(p.lida.attrs.etapa) !== ETAPA_RESGATE) {
    await p.chat.gravarAtributos(p.conversa, { [MARCA_DO_RESGATE]: 'nao' }).catch((err: unknown) => logger.warn({ err: String(err), conversa: p.conversa }, 'chatwoot-sofia: não consegui limpar a marca velha do resgate'));
  }
  // TRAVA DO HORÁRIO (chatwoot-trava-horario.ts): a mesma `travaDoHorario` do Kommo sobre a resposta pronta. Desligada (o padrão) = null: o laço nem recebe o gancho.
  // A continuação pedida pelo portão do «um cérebro» não é fala do paciente e já passa pela conferência de texto dele: fora daqui.
  const trava = criarTravaDoHorario({
    unit: p.unit,
    conversa: p.conversa,
    falas: p.falas,
    ultimaSaida: p.ultimaSaida,
    estado: p.continuacao ? 'desligado' : (deps.travaHorario ?? estadoDaTravaDoHorario(p.unit.slug)),
    agora: deps.agora ?? p.agora,
    simular: deps.simular,
  });
  // CONDUTA (chatwoot-sofia-conduta.ts): a resposta que cita a equipe sem passar a conversa volta UMA vez ao modelo; o prompt completo do turno fica guardado para a trava do nome
  const conduta = condutaLigada();
  // a continuação pedida pelo sistema não é fala do paciente: não promete, não passa (o horário também não confere nela)
  const travaDaPromessa = criarTravaDaPromessa({ conversa: p.conversa, slug: p.unit.slug, ligada: conduta && !p.continuacao });
  // VALOR DA CONSULTA DEPOIS DA DOR (chatwoot-trava-preco.ts, a regra da Suzanne): resposta sem «R$» para quem já contou a dor / perguntou de novo volta UMA vez ao modelo. Desligada (o padrão) = null.
  const travaDoValor = criarTravaDoValor({
    unit: p.unit,
    conversa: p.conversa,
    falas: p.falas,
    attrs: p.lida.attrs,
    estado: deps.precoDepoisDaDor,
    continuacao: !!p.continuacao,
    agora: deps.agora ?? p.agora,
    foraDoCartao: consultaDePe(p.lida.attrs, hojeDaUnidade(p.unit, (deps.agora ?? p.agora)?.())) || !ehDoFunilComercial(p.lida.attrs),
    simular: deps.simular,
    registrarPasso: (passo) => {
      rastro.passo(passo);
      void recorder.step(passo);
    },
  });
  const travaFinal = comporTravas(trava, travaDaPromessa, travaDoValor);
  // O CARTÃO ANTES DA RODADA: o que o contato já tem (cidade, idade: o paciente que volta abre conversa nova com o cartão vazio) é copiado ao cartão da conversa (só campo vazio) e diz se a
  // pergunta da cidade ainda cabe no prompt (a continuação pedida pelo sistema não pergunta: roda em seco, só devolve texto e não tem como gravar a resposta). Nunca derruba o turno. Modo seco só lê.
  const { cidadeSabida, cidade: cidadeDoCartao } = await espelharDoContatoNaConversa({ chat: p.chat, conversa: p.conversa, contatoId: p.lida.contatoId ?? null, attrs: p.lida.attrs, gravar: p.modo === 'ligado' });
  let promptDoTurno = '';
  const r = await deps.rodarTeste(p.unit, p.falasDoModelo ?? p.falas, {
    ...(travaFinal ? { travaDaResposta: travaFinal } : {}),
    ...(conduta
      ? {
          aoMontarPrompt: (completo: string) => {
            promptDoTurno = completo;
          },
        }
      : {}),
    ferramentasDoCanal: FERRAMENTAS_DO_CHATWOOT,
    ferramentas: ({ onCall }) => [
      ...montarFerramentas({
        unit: p.unit,
        modo: p.modo,
        conversa: p.conversa,
        telefone: p.lida.telefone,
        chat: p.chat,
        recorder,
        estado,
        falas: p.falas,
        cartao: {
          contatoId: p.lida.contatoId ?? null,
          nomeAtual: p.lida.nome,
          estadoDoNome: estadoDoNomeNaCaixa(p, deps),
          controleDoNome,
          cidadeSabida: cidadeSabida || !!p.continuacao,
          anotarSimulacao: (valor) => (deps.simular ?? registrarSimulacao)(p.unit, ID_NOME_NO_CONTATO, { leadId: leadDaConversaChatwoot(p.conversa), acao: 'gravaria', alvo: 'contato.nome', valor, noCartao: p.lida.nome, motivo: 'o paciente disse o nome e o contato está com nome provisório' }),
        },
        soComSim: deps.soComSim,
        agora: deps.agora ?? p.agora,
        onCall: (a) => {
          feitas.push(a);
          onCall(a);
        },
        deps: deps.ferramentas,
      }),
      ...(travaDaPromessa ? [ferramentaDaConferencia()] : []),
      ...(travaDoValor ? [ferramentaDoValor(p.unit)] : []),
    ],
    // o «VOLTOU a escrever… reconheça» é só da 1ª rodada (a conversa ainda em «Perdido»); em «Resgate» a Sofia já o acolheu e não repete
    preambulo: preambuloDoChatwoot({ modo: p.modo, unitNome: p.unit.name, telefone: p.lida.telefone, resgate: valendo && resgate?.mover ? resgate : null, continuacao: p.continuacao, contexto: p.contexto, jaRespondido: p.jaRespondido, leituraDeAnexo: temLeituraDeAnexo(p.falas), cidadeSabida: cidadeSabida || !!p.continuacao, cidadeDoCartao }) + (conduta ? regrasDeCondutaNoPreambulo(process.env, { nomeSoDepois: nomeSoDepoisPelaRegraDoPreco(jeitoDaConversa(p.unit, FERRAMENTAS_DO_CHATWOOT)) }) : ''),
    maxVoltas: 8,
    ...(p.coletor ? { coletor: p.coletor } : {}),
    // o trace do banco (só quando o rastro abriu): as chamadas ao modelo ficam em llm_calls ligadas ao turno; ausente = `trace_id` nulo, como sempre
    ...(rastro.traceId ? { traceIdDoRastro: rastro.traceId } : {}),
    // chave `ia-barata-na-frente` no CRM (agent/ia-barata-na-frente.ts): com a chave da unidade LIGADA a Sofia que responde o paciente pede a frente (o laço ainda confere unidade, Anthropic e
    // modelo). Desligada (o padrão) a opção nem existe e o laço é o de sempre. Em modo de observação (`seco`: a mensagem não chega ao paciente e as ferramentas são simuladas) a frente NÃO roda: pagaria a Haiku por resposta que ninguém lê e sujaria a contagem por modelo de `llm_calls`. A continuação pedida pelo sistema (`chatwoot-um-cerebro`) fica de fora: não é fala do paciente e não foi medida
    // com a frente. O passo vai ao rastro do turno no banco (`rastro.passo`: execution_steps, o que a conta da IA barata lê), ao rastro em memória e, em nível info, ao log (só o que é preciso para contar: unidade, conversa, quem respondeu, por que
    // subiu e quanto demorou); as chamadas de cada modelo ficam em llm_calls, ligadas ao trace.
    ...(!p.continuacao && p.modo === 'ligado' && iaBarataNoCrmEstado(p.unit.slug) === 'ligado'
      ? {
          registrarDaFrente: async (passo: PassoDaFrente) => {
            rastro.passo(passo);
            await recorder.step(passo);
            logger.info({ unit: p.unit.slug, conversa: p.conversa, modo: p.modo, respondeu: passo.payload.respondeu, ferramentas: passo.payload.ferramentas, ferramenta: passo.payload.ferramenta, categoria: passo.payload.categoria ?? passo.payload.motivo, ms: passo.latencyMs }, `chatwoot-sofia: ${passo.title}`);
          },
        }
      : {}),
  });
  if (!r.ok) {
    logger.warn({ conversa: p.conversa, erro: r.error, mensagem: 'message' in r ? r.message : undefined }, 'chatwoot-sofia: a rodada falhou');
    // as ferramentas podem já ter gravado (consulta marcada, Pix gerado) antes de o modelo falhar: quem chama precisa saber, para avisar a equipe
    if (!feitas.length) return null;
    return {
      resposta: '',
      acoes: feitas.map((a) => ({ tool: a.tool, args: a.args })),
      pix: null,
      cartao: null,
      passouParaEquipe: estado.passouParaEquipe,
      motivoDaPassagem: estado.motivoDaPassagem ?? null,
      agendou: p.modo === 'ligado' ? estado.agendou : null,
      etapa: estado.etapa,
      semResposta: true,
    };
  }
  rastro.meta({ model: r.meta.model, iterations: r.meta.iterations, costUsd: r.meta.costUsd, totalLatencyMs: r.meta.totalLatencyMs });
  const acoes = r.actions.filter((a) => a.tool !== FERRAMENTA_DA_CONFERENCIA && a.tool !== FERRAMENTA_DO_VALOR).map((a) => ({ tool: a.tool, args: a.args }));

  // a mesma limpeza da saída que o Kommo faz: sem botões (não há aqui) e com o guardrail de preço, tom e pronto-socorro
  // as marcas `[Equipe da clínica]`/`[Mensagem automática]` só existem para o modelo ler (chave `chatwoot-enxerga-paciente`): este é o ÚNICO ponto por onde o texto dele vira a mensagem ao
  // paciente (a segurada pelo preço único, a do guardrail e a enviada saem de `semBotoes`), e aqui elas são tiradas. Sem a chave (sem `falasDoModelo`) o texto passa como sempre.
  const comBotoesFora = extrairBotoes(r.reply).texto;
  const semBotoes = p.falasDoModelo ? semRotulosDaEquipe(comBotoesFora) : comBotoesFora;
  // só a contagem vai ao log (nunca o texto): quantas marcas o modelo copiou para a resposta. Se a resposta ficou SEM NADA além da marca («[Equipe da clínica]», «**[Equipe da clínica]**»), não se manda o que sobrou
  // (nem a frase de reserva do guardrail): é falha, e quem chama deixa a nota para a equipe
  const tiradas = p.falasDoModelo && semBotoes !== comBotoesFora ? contarRotulos(comBotoesFora) : 0;
  const soMarca = tiradas > 0 && !temConteudo(semBotoes);
  if (tiradas > 0) logger.warn({ conversa: p.conversa, unit: p.unit.slug, tiradas, soMarca }, 'chatwoot-sofia: o modelo copiou a marca interna do histórico na resposta; a marca foi tirada');
  // CONDUTA (chatwoot-sofia-conduta.ts): o paciente só é chamado pelo nome que ele disse ou que o cadastro tem (Yara → Iara); o vocativo com nome que ninguém disse sai. Só a contagem vai ao log.
  let textoLimpo = semBotoes;
  if (conduta && !soMarca) {
    const nome = guardaDoNome({ resposta: semBotoes, prompt: promptDoTurno, falas: p.falasDoModelo ?? p.falas, resultadosDasFerramentas: r.actions.map((a) => String(a.result ?? '')), nomeDoContato: p.lida.nome, nomeDaIa: p.unit.personaAgentName });
    if (nome.removidos || nome.respelhados) logger.warn({ conversa: p.conversa, unit: p.unit.slug, semLastro: nome.removidos, grafiaDoCadastro: nome.respelhados }, 'chatwoot-sofia: o nome na resposta foi corrigido (nome que o paciente não disse, ou grafia do áudio diferente da do cadastro)');
    textoLimpo = nome.texto;
  }
  // as outras unidades da rede (endereço e mapa cadastrados): o link de mapa que a Sofia copiou do cadastro de OUTRA unidade não vira o desta (link-de-mapa.ts)
  const redeDaUnidade: UnidadeDaRede[] = conduta ? await (deps.rede ?? (() => carregarRede()))().catch(() => [] as UnidadeDaRede[]) : [];
  // PREÇO ÚNICO (chatwoot-preco-unico.ts): R$ na fala do MODELO que não é da unidade. Ligado: a mensagem é segurada (quem chama avisa a equipe);
  // «só no papel»: anota o que seguraria e a mensagem sai como sempre; desligado (o padrão): nada.
  let precoSegurado: ResultadoDaSofia['precoSegurado'] = null;
  const estadoDoPreco: Estado = deps.precoUnico ?? estadoDaAutomacao(p.unit.slug, ID_PRECO_UNICO, process.env.CHATWOOT_PRECO_UNICO_SLUGS);
  if (estadoDoPreco !== 'desligado') {
    const fora = valoresForaDaConfiguracao(textoLimpo, p.unit);
    if (fora.length) {
      logger.warn({ conversa: p.conversa, unit: p.unit.slug, valores: fora, modo: estadoDoPreco }, 'chatwoot-sofia: preço único — a Sofia citou valor que não é da unidade');
      if (estadoDoPreco === 'ligado') precoSegurado = { valores: fora, texto: textoLimpo };
      else registrarSimulacao(p.unit, ID_PRECO_UNICO, { leadId: leadDaConversaChatwoot(p.conversa), acao: 'pularia', alvo: 'mensagem', valor: textoDosValores(fora), motivo: 'valor fora da configuração de preços da unidade' });
    }
  }
  // Unidade com modelo fixo de confirmação: a ferramenta real (no ligado) montou a mensagem neste turno → a resposta é SÓ ela. Passagem para a equipe feita no mesmo
  // turno (`passouParaEquipe`) manda: a resposta é o recado da passagem, e o cartão de chegada sai como sempre.
  const mensagemPadrao = estado.passouParaEquipe ? null : mensagemPadronizadaDoTurno(recorder.traceId);
  if (mensagemPadrao) marcarConfirmacaoAplicada(recorder.traceId);
  let resposta: string;
  if (mensagemPadrao) resposta = mensagemPadrao;
  else if (soMarca) resposta = '';
  else {
    const g = aplicarGuardrail(textoLimpo, p.unit, {
      // só a unidade da rede Doutor Hérnia tem «outras unidades» (o Trauma e as demais não leem a lista da rede)
      ...(conduta && ehDoutorHernia(p.unit, redeDaUnidade) ? { outrasUnidades: outrasUnidadesParaMapa(redeDaUnidade, p.unit) } : {}),
      mensagensDoPaciente: p.falas.filter((f) => f.role === 'user').map((f) => f.content),
      consultaMarcada: !!estado.agendou,
      regrasEnsinadas: await regrasEnsinadasParaATrava(p.unit),
      agora: (deps.agora ?? p.agora)?.(),
      // 1ª resposta da conversa: nenhuma fala da clínica (Sofia, equipe ou mensagem automática, nem o modelo de boas-vindas que a janela lida já não mostra: `clinicaJaFalou`) antes dela. A chave `saudacao-pela-hora` acrescenta «Bom dia/Boa tarde/Boa noite» (hora local da unidade) se a abertura não trouxe.
      // Continuação pedida pelo sistema (régua/cutucada) não é resposta da conversa: nada muda. `falasDoModelo` é o histórico mais fundo (quando a chave `chatwoot-enxerga-paciente` o traz).
      primeiraResposta: !p.continuacao && !p.clinicaJaFalou && !(p.falasDoModelo ?? p.falas).some((f) => f.role === 'assistant'),
      // lastro do dia da semana (dia-da-semana-lastro.ts): horários consultados e consulta marcada NESTA rodada (o resultado das ferramentas) e a `data_consulta` já gravada no cartão (se a rodada remarcou ou cancelou, a de antes sai)
      datasComLastro: lastroDoTurno({ resultados: r.actions.map((a) => a.result), agoraLocal: agoraLocalISO(fusoDaUnidade(p.unit), (deps.agora ?? p.agora)?.() ?? new Date()), attrs: p.lida.attrs }),
    });
    // saudação pela hora: anota o par «de → para», a hora local e o código do motivo (nunca o texto), no seco e no ligado (aqui não há rastro por turno); no ligado a troca já está em `g.text`.
    // Não anota quando a mensagem foi SEGURADA pelo preço único (não sai, quem chama avisa a equipe) e, com o CRM em modo de observação (`seco`, a mensagem não chega ao paciente),
    // anota como «trocaria» mesmo com a chave ligada: nunca «trocou» para uma mensagem que ninguém recebeu.
    if (g.saudacao && !precoSegurado) registrarDaSaudacao(p.unit, leadDaConversaChatwoot(p.conversa), { ...g.saudacao, trocou: g.saudacao.trocou && p.modo === 'ligado' }, deps.simular);
    // dia da semana pela data: anota o par «de → para», a data e o código do motivo (nunca o texto), no seco e no ligado (aqui não há rastro por turno); no ligado a troca já está em `g.text`.
    // Mesmas regras da saudação: nada quando o preço único SEGUROU a mensagem, e «trocaria» (nunca «trocou») com o CRM em modo de observação.
    if (!precoSegurado) for (const d of g.diaDaSemana?.decisoes ?? []) registrarDoDia(p.unit, leadDaConversaChatwoot(p.conversa), { ...d, trocou: d.trocou && p.modo === 'ligado' }, deps.simular);
    resposta = g.text.trim();
    // Se o guardrail reescreveu (tom, preço corrigido…) e levou o valor que a trava do valor garantiu, ele volta — menos quando a reescrita é de segurança (pronto-socorro, alerta, regra clínica…)
    if (travaDoValor && deveGarantirDepoisDoGuardrail({ rewritten: g.rewritten, triggered: g.triggered, text: resposta })) resposta = travaDoValor.garantirOValor(resposta);
  }

  // PASSAGEM QUE NÃO SE PERGUNTA (chatwoot-sofia-conduta.ts): o paciente mandou comprovante de pagamento — a conversa vai para a equipe (financeiro) com ou sem o `pausar_ia` do modelo, e
  // nunca para «Perdido». No LIGADO quem passa é quem envia a resposta (`chatwoot-ia.ts`, o mesmo `passarParaEquipe` do alerta); no SECO a rodada só anota o que faria.
  const passagem: PassagemObrigatoria | null = !p.continuacao && !estado.passouParaEquipe ? passagemObrigatoria({ falas: p.falas, unit: p.unit }) : null;
  if (passagem) {
    logger.info({ conversa: p.conversa, unit: p.unit.slug, modo: p.modo, codigo: passagem.codigo }, 'chatwoot-sofia: comprovante de pagamento — a conversa vai para a equipe');
    if (p.modo !== 'ligado') {
      estado.passouParaEquipe = true;
      estado.motivoDaPassagem ??= passagem.codigo;
      acoes.push({ tool: 'pausar_ia', args: { motivo: passagem.motivo, automatico: true } });
    }
  }

  // primeira resposta: a conversa deixa de ser «Novo lead» (etapa só vira o que a Sofia sabe; quem já passou disso fica onde está)
  if (!estado.passouParaEquipe && !passagem && !estado.agendou && (estado.etapa === '' || estado.etapa === 'Novo lead')) {
    try {
      if ((await p.chat.valoresDoAtributo('etapa')).includes('Sofia qualifica')) {
        if (p.modo === 'ligado') {
          await p.chat.gravarAtributos(p.conversa, { etapa: 'Sofia qualifica' });
          estado.etapa = 'Sofia qualifica'; // a etapa do fim da rodada (`ResultadoDaSofia.etapa`)
        }
        acoes.push({ tool: 'mover_etapa', args: { etapa: 'Sofia qualifica', automatico: true } });
      }
    } catch (err) {
      logger.warn({ err: String(err), conversa: p.conversa }, 'chatwoot-sofia: não consegui pôr a conversa em «Sofia qualifica»');
    }
  }

  // RESGATE: o paciente que estava em «Perdido» voltou e a Sofia respondeu — a conversa deixa de ser «Perdido» (o funil e a régua não podem seguir tratando
  // como perdido quem está conversando). Só se a rodada não a levou para outro lugar (equipe, consulta marcada, outra etapa que o modelo escolheu).
  // No LIGADO quem grava é quem envia a resposta, DEPOIS de ela sair (`resgatar`): resposta descartada ou que não saiu não tira ninguém de «Perdido».
  // RECUSA («não quero mais», «pare de me mandar»): NÃO é resgate — fica em «Perdido» (e quem a Sofia já tinha posto em «Resgate» volta para lá).
  let resgatar = false;
  let devolverAPerdido = false;
  if (resgate && !estado.passouParaEquipe && !passagem && !estado.agendou && !estado.etapaMexida) {
    const recusou = recusouDeVez(p.falas);
    const luto = falouDeLuto(p.falas);
    /** «só no papel» da chave: anota o que faria e não muda nada */
    const anota = (de: string, para: string) => {
      try {
        (deps.simular ?? registrarSimulacao)(p.unit, ID_RESGATE, { leadId: leadDaConversaChatwoot(p.conversa), acao: 'moveria', alvo: `etapa → ${para}`, valor: para, deEtapa: de, motivo: de === 'Perdido' ? 'o paciente voltou de «Perdido»: a Sofia o atenderia como resgate' : 'o paciente que estava em «Resgate» recusou de vez: voltaria para «Perdido» (sem follow-up)' });
      } catch (err) {
        logger.warn({ err: String(err), conversa: p.conversa }, 'chatwoot-sofia: não consegui anotar o «só no papel» do resgate');
      }
    };
    try {
      if (resgate.mover && estado.etapa === 'Perdido' && !recusou && !luto) {
        if ((await p.chat.valoresDoAtributo('etapa')).includes(ETAPA_RESGATE)) {
          if (!valendo) anota('Perdido', ETAPA_RESGATE);
          else if (p.modo === 'ligado') resgatar = true;
          else acoes.push({ tool: 'mover_etapa', args: { etapa: ETAPA_RESGATE, de: 'Perdido', automatico: true } });
        }
      } else if (resgate.devolver && estado.etapa === ETAPA_RESGATE && recusouDeVez(p.falas, true)) {
        if (!valendo) anota(ETAPA_RESGATE, 'Perdido');
        else if (p.modo === 'ligado') devolverAPerdido = true;
        else acoes.push({ tool: 'mover_etapa', args: { etapa: 'Perdido', de: ETAPA_RESGATE, automatico: true } });
      }
    } catch (err) {
      logger.warn({ err: String(err), conversa: p.conversa }, 'chatwoot-sofia: não consegui conferir a etapa «Resgate» na conta');
    }
  }

  // NOME NO CONTATO (chatwoot-nome-do-paciente.ts): o paciente disse o nome e o contato segue «.»/emoji/telefone. Desligada (o padrão): nada; «só no papel»: anota o que gravaria.
  // Roda em TODA rodada (também quando a conversa foi passada à equipe): se o Evolution trocar o nome salvo pelo do perfil, a rodada seguinte o grava de novo.
  await salvarNomeDoContato(p, deps, precoSegurado || soMarca || mensagemPadrao ? null : resposta);

  // QUALIFICAÇÃO DO SISTEMA (chatwoot-sofia-cartao.ts): a decisão que não depende de o modelo lembrar de chamar a ferramenta
  await qualificarNoFimDaRodada(p, estado, acoes);

  const ligado = p.modo === 'ligado';
  return {
    resposta,
    acoes,
    pix: ligado ? (pixDoSinalDoTurno(recorder.traceId) ?? null) : null,
    cartao: ligado && consultaMarcadaNoTurno(recorder.traceId) ? legendaDoCartao(p.unit, recorder.traceId) : null,
    passouParaEquipe: estado.passouParaEquipe,
    motivoDaPassagem: estado.motivoDaPassagem ?? null,
    agendou: ligado ? estado.agendou : null,
    etapa: estado.etapa,
    precoSegurado,
    resgatar,
    devolverAPerdido,
    pediuParaParar: devolverAPerdido && pediuParaParar(p.falas),
    // só no LIGADO: o comprovante que a rodada viu e o modelo não passou — quem envia a resposta passa a conversa
    ...(passagem && p.modo === 'ligado' ? { passagemObrigatoria: passagem } : {}),
    ...(soMarca && !mensagemPadrao ? { soMarca: true as const } : {}),
  };
}
