/**
 * O worker da RÉGUA no Chatwoot (`chatwoot-regua`): a cada 10 min lê as conversas da caixa de cada unidade que estiver
 * em «seco» ou «ligado» e aplica `decidirRegua` (chatwoot-regua.ts, onde estão as regras e as explicações).
 *
 *  - SECO: em vez de mandar ao paciente, deixa uma NOTA PRIVADA na conversa («🧪 [SECO] Régua … — enviaria agora: …») e registra no banco.
 *  - LIGADO: manda a mensagem pública. Implementado, mas ninguém liga agora. Regra INTERNA (quente parado, sem resposta 24 h,
 *    pendência de «Fechou») nunca vira mensagem: nota privada + a ação (prioridade, etiqueta, etapa).
 *  - Reaproveita o cliente do Chatwoot do conector (`mcp-remoto/chatwoot.ts`, env CHATWOOT_API_TOKEN / CHATWOOT_CONTA_ID / CHATWOOT_URL): sem env novo.
 *    Sem token, o worker nem sobe.
 *  - Nunca repete: a linha de `chatwoot_regua_disparo` é GRAVADA ANTES de agir (UNIQUE conversa+regra+chave); duas cópias do servidor
 *    não mandam em dobro. Seco que falha ao deixar a nota desfaz a linha (tenta no próximo ciclo). Ligado com resposta de erro do
 *    Chatwoot (4xx) também desfaz; erro sem resposta (tempo esgotado: pode ter ido) NÃO desfaz — melhor uma mensagem a menos que duas.
 *  - Tetos por ciclo (mensagens e etiquetas): se um defeito soltar tudo de uma vez, vaza só um pouco por ciclo.
 *  - Sinal interno (sempre ao vivo quando a régua não está desligada): etiqueta `respondeu-pelo-celular`.
 *  - Caixa de WhatsApp Cloud (CAIXAS_CLOUD): a Meta só aceita texto livre com a janela de 24 h aberta (a última mensagem RECEBIDA do
 *    paciente, com folga de 15 min). Janela fechada → manda o TEMPLATE de mesmo nome do modelo (`parau_*`, criado na Meta com os
 *    mesmos campos na ordem {{1}}, {{2}}…) se ele estiver aprovado na lista da caixa; não aprovado → nota privada, uma vez por chave
 *    (regra `<regra>!template`), e o envio continua possível nos ciclos seguintes. Caixa 2 (Evolution) não tem janela: só texto.
 *  - Sem dobrar com o Kommo (decisão do João, 12/11/2026, item 31): antes de falar com o PACIENTE, confere pelo telefone se ele tem
 *    cartão ATIVO (nem ganho nem perdido) no Kommo da unidade — lá os robôs do Kommo já mandam. Tem: não manda, só deixa nota
 *    (e registra, para não tentar de novo). Não deu para consultar o Kommo: ligado NÃO manda e tenta no próximo ciclo.
 */
import { logger } from './logger.js';
import { prisma } from './prisma.js';
import { estadoDaAutomacao, type Estado } from './automacoes-estado.js';
import { automacaoPorId } from './automacoes.js';
import { ajustesComCandidato, estadoDaReguaSemCandidato } from './chatwoot-regua-candidato.js';
import { ajustesDaUnidade, bancoDosRobos, SEM_AJUSTES, type AjustesDaUnidade } from './robos-estado.js';
import { precosDaConsulta } from '../agent/prompt-composer.js';
import { unidadeSemAntecipado, type FlagsDePagamento } from '../agent/pagamento-da-unidade.js';
import { chaveDoTelefone } from './chatwoot-lida.js';
import { passarPeloPortao, categoriaDaRegra, MAX_ADAPTACOES_POR_CICLO, ID_UM_CEREBRO, type PortaDoCerebro } from './chatwoot-um-cerebro.js';
import { portaDoCerebro } from './chatwoot-um-cerebro-real.js';
import { enviarPelaEvolution } from './alerta-whatsapp.js';
import { enviarTelegram } from './telegram.js';
import { fatosDoBanco } from './chatwoot-rotinas-dados.js';
import { aniversariantesDaFranquia, type DepsDoAniversario } from './chatwoot-aniversario.js';
import { fichaDoPaciente, searchClients } from '../services/spine.service.js';
import { createKommoClientSemFreio } from '../services/kommo.service.js';
import { mudarEtiquetas } from './chatwoot-porta.js';
import { ETIQUETA_SOFIA_ATENDENDO } from './chatwoot-sofia-atendendo.js';
import { anotarCicloSemLeitura, conferirEtiquetasDoContato, PREFIXO_DO_AVISO_SEM_LEITURA, validadeDoLivre, type MemoriaDoContato } from './chatwoot-regua-contato.js';
import { chamar, contaChatwootDoAmbiente, contextoDaCaixa, criarContextoChatwoot, type ContextoChatwoot } from '../mcp-remoto/chatwoot.js';
import { paginasDaCaixa } from './chatwoot-caixa-lista.js';
import { caixaSemEntrega, memoriaNoBanco, portasDaNota, type PortasDaNota } from './chatwoot-regua-caixa-parada.js';
import {
  atualizarVistos,
  CAIXAS_CLOUD,
  CAIXAS_REGUA,
  CAMPO_PARTIDA,
  GERENTE_DA_CAIXA,
  conversaDoChatwoot,
  decidirEtiquetaCelular,
  ehArquivo,
  decidirRegua,
  renderizar,
  ETIQUETA_CELULAR,
  IDIOMA_TEMPLATE,
  janelaDe24hAberta,
  precisaUltimaPublica,
  resumoDaMensagem,
  type AcaoInterna,
  type EventoDeCandidato,
  type MensagemResumo,
  type ViaDoEnvio,
  ID_REGUA,
  DESCRICAO_INTERNA,
  notaDoSeco,
  AUTOMACAO_DA_REGRA,
  AUTOMACOES_COM_TETO,
  motivoParaSegurarNoEnvio,
  REGRAS_DA_REATIVACAO,
  REGRAS_SO_COM_MODELO_APROVADO,
  diaEmBelem,
  tetoDaRotinaPorDia,
  type FatosDaConversa,
  SUFIXO_FALTA,
  type ConversaRegua,
  type DadosDaUnidade,
  type Disparo,
  type Mudanca,
  type Visto,
} from './chatwoot-regua.js';
import type { Unit } from '@prisma/client';
import { janelasDaUnidade } from './chatwoot-regua-janela.js';
import { fusoDaUnidade } from './fuso.js';
import { configDaUnidade, nomeDoModeloAprovado, prefixoCurtoDaCaixa, prefixoCurtoDaUnidade, prefixoDaCaixa } from './chatwoot-unidades.js';
import { ehConversaJunta, maisTarde, reguaPorPessoa, ultimaDaPessoa } from './chatwoot-regua-pessoa.js';
import { caixasDoCartaoUnicoNaLista } from './chatwoot-cartao-unico-caixas.js';
import { ultimoPedidoDeSaidaDoContato } from './disparo/chatwoot/mensagens.js';
import { classificarMensagem } from './crm-demora/regras.js';
import { USUARIO_ROBO, pausaDoContatoLigada } from './chatwoot-pausa.js';
import { atributosParaGravar, etapasDaCaixa, etapasDoContexto } from './chatwoot-etapas.js';
import { textosDoSlug } from './chatwoot-modelos.js';
import { modoDaDemora, numeroDaGerenteNoBanco } from './crm-demora/gerente.js';
import { confereCartaoNoKommo } from './kommo-cortado.js';

const SWEEP_MS = Number(process.env.CHATWOOT_REGUA_SWEEP_MS) || 10 * 60_000;
const PRIMEIRA_VARREDURA_MS = 150_000;
/** 25 conversas por página. */
const MAX_PAGINAS = 200;
export const MAX_MENSAGENS_POR_CICLO = 60;
/** Depois que a Sofia não deu texto para uma mensagem (o portão pediu), espera isto antes de pedir de novo. */
export const ESPERA_DO_TEXTO_DA_SOFIA_MS = 30 * 60_000;
/** Conversa calada pelo portão: só é relida depois disto. */
export const RELEITURA_DA_CALADA_MS = 20 * 60_000;
export const MAX_LEITURAS_DO_CEREBRO_POR_CICLO = 20;
const esperaDoCerebro = new Map<string, number>();
/** o que a régua sabe das etiquetas de cada contato (`chatwoot-regua-contato.ts`): vale entre ciclos, para 994 contatos marcados não virarem 994 leituras por ciclo */
const memoriaDosContatos: MemoriaDoContato = new Map();
/** ciclos seguidos, por caixa, com leitura de contato que não deu (aviso aos 3) */
const semLeituraSeguidos = new Map<number, number>();
export const _esquecerContatos = (): void => {
  memoriaDosContatos.clear();
  semLeituraSeguidos.clear();
};
export const _esquecerEsperaDoCerebro = (): void => esperaDoCerebro.clear();
/** A rua (1º trecho do endereço) que o lembrete adaptado pela Sofia tem de citar. */
function ruaDaUnidade(slug: string): string[] {
  const rua = configDaUnidade(slug)?.dadosModelos?.endereco?.split(',')[0]?.trim();
  return rua ? [rua] : [];
}
/** O template de reengajamento (o mesmo do `followup-48h`): o que o portão `chatwoot-um-cerebro` manda no lugar do de encerramento quando a conversa ainda está quente. */
export const MODELO_DO_REENGAJAMENTO = 'parau_lead_reengajamento_48h';

/** O reengajamento no lugar de outro modelo, SE está aprovado na Meta e a conversa tem todos os campos; null = não dá (a mensagem espera o próximo ciclo). */
export async function reengajamentoNoLugar(c: ConversaRegua, u: DadosDaUnidade, aprovados: () => Promise<ReadonlyMap<string, number | null>>): Promise<{ template: EnvioTemplate; texto: string } | null> {
  const r = renderizar(MODELO_DO_REENGAJAMENTO, c, u);
  if (r.texto === null || !r.variaveis || r.faltando.length) return null;
  const lista = await aprovados();
  const nome = nomeDoModeloAprovado(MODELO_DO_REENGAJAMENTO, u.prefixoModelos, u.prefixoMetaCurto, lista, r.variaveis.length);
  const n = lista.get(nome);
  if (n === undefined || (n !== null && n !== r.variaveis.length)) return null;
  return { template: { nome, idioma: IDIOMA_TEMPLATE, variaveis: r.variaveis }, texto: r.texto };
}
export const MAX_ETIQUETAS_POR_CICLO = 100;
/** Sufixo da regra quando o que se registra é «template ainda não aprovado» (a nota sai uma vez por chave; o envio continua possível). */
export const SUFIXO_SEM_TEMPLATE = '!template';
/** Quanto do histórico de disparos o ciclo carrega para conferir repetição (a UNIQUE do banco vale para sempre). */
const DIAS_DE_FEITOS = 130;
const PAUSA_ENTRE_ESCRITAS_MS = 120;

// ── portas (trocáveis no teste) ────────────────────────────────────────────────────────────────────

export interface LinhaVista {
  conversationId: number;
  campo: string;
  valor: string;
  desde: Date;
  inicial: boolean;
}

export interface Armazem {
  vistos(caixa: number): Promise<LinhaVista[]>;
  salvar(caixa: number, mudancas: Array<Mudanca & { conversationId: number }>): Promise<void>;
  feitos(caixa: number, desde: Date): Promise<Array<{ conversationId: number; regra: string; chave: string; modo?: string; criadoEm?: Date }>>;
  /** false = já existia (outra cópia do servidor ou ciclo anterior) */
  registrar(l: { caixa: number; conversationId: number; regra: string; chave: string; modo: string; texto: string }): Promise<boolean>;
  /** `caixa` (a última): o id da conversa é por conta; sem a caixa o delete pegaria a conversa de outra conta */
  desfazer(conversationId: number, regra: string, chave: string, caixa: number): Promise<void>;
  /** as reativações (`rotina-reativacao` e `sdr-reativacao`) que REALMENTE saíram (modo ligado; a nota «segurada no Kommo» não é mensagem): vale para «o mesmo modelo não sai duas vezes» */
  reativacoesMandadas?(caixas: number[], desde: Date): Promise<Array<{ conversationId: number; regra: string; chave: string }>>;
  /** quantas reativações da rotina (modo ligado) cada conversa já recebeu NA VIDA (o `feitos` só olha 130 dias) */
  reativacoesDasConversas?(caixas: number[], regras: string[]): Promise<Map<number, number>>;
  /** quantas mensagens a pacientes (modo ligado, sem as notas «segurada no Kommo») essas regras registraram nessas caixas desde `desde`; sem ela, o teto do dia só conta o ciclo */
  enviadasDesde?(caixas: number[], regras: string[], desde: Date): Promise<number>;
}

/** Template da Meta a mandar no lugar do texto livre (caixa de WhatsApp Cloud com a janela de 24 h fechada). */
export interface EnvioTemplate {
  nome: string;
  idioma: string;
  /** valores de {{1}}, {{2}}… na ordem */
  variaveis: string[];
}

export interface Chat {
  /** uma página (25) da listagem da caixa; vazia = acabou */
  pagina(caixa: number, pagina: number): Promise<unknown[]>;
  /**
   * A caixa inteira de uma vez (as páginas não vazias até `max`), dividindo a leitura com o CAPI e a agenda (`chatwoot-caixa-lista`). Opcional: quem não
   * tem (o teste) lê página a página com `pagina`, que dá o mesmo resultado.
   */
  paginas?(caixa: number, max: number): Promise<{ paginas: unknown[][]; truncada: boolean }>;
  /** Com `template`, vai o template (o `texto` é o que aparece na conversa); sem ele, texto livre. */
  mensagem(conversationId: number, texto: string, privada: boolean, template?: EnvioTemplate): Promise<void>;
  /** Quando o PACIENTE escreveu por último nesta conversa (mensagem recebida); null = nunca. Conta a janela de 24 h. */
  ultimaDoPaciente(conversationId: number, atividade?: number): Promise<Date | null>;
  /**
   * Os templates APROVADOS (no idioma da régua) que o Chatwoot guarda na caixa: nome → quantos {{n}} o corpo tem (null = não deu para
   * contar). Lança se não deu para ler.
   */
  templatesAprovados(caixa: number): Promise<ReadonlyMap<string, number | null>>;
  etiquetas(conversationId: number, etiquetas: string[]): Promise<void>;
  /** As etiquetas da conversa relidas AGORA (o último portão antes de mandar ao paciente). Opcional: sem ela (testes) não se relê. */
  etiquetasDe?(conversationId: number): Promise<string[]>;
  /**
   * Soma e/ou tira etiquetas relendo a lista na fila de gravações da conversa (o mesmo caminho da Sofia, do anúncio e do formulário): não regrava uma lista
   * velha, então não desfaz o que outro acabou de pôr. Opcional: sem ela (testes) vale `etiquetas` com a lista inteira.
   */
  mudarEtiquetas?(conversationId: number, somar: readonly string[], tirar: readonly string[]): Promise<void>;
  /** grava os atributos da conversa (o Chatwoot SUBSTITUI o objeto inteiro: mandar todos) */
  atributos(conversationId: number, attrs: Record<string, unknown>): Promise<void>;
  prioridade(conversationId: number, prioridade: 'urgent' | 'high' | 'medium' | 'low'): Promise<void>;
  /** atribui a conversa a um agente (o app do Chatwoot avisa a pessoa) */
  atribuir(conversationId: number, agente: number): Promise<void>;
  /** Quando a EQUIPE HUMANA falou por último (mensagem pública de uma pessoa; nunca a da régua nem a de espera); null = nunca. Opcional: sem ele vale a última pública da listagem. */
  ultimaDaEquipe?(conversationId: number, atividade?: number): Promise<Date | null>;
  /**
   * a última mensagem pública (não nota) da conversa; null = nenhuma. `atividade` = o `last_activity_at` que a listagem trouxe: se for o mesmo da
   * última vez, nenhuma mensagem nasceu desde então e a resposta guardada vale (não pede de novo ao Chatwoot).
   */
  ultimaPublica(conversationId: number, atividade?: number): Promise<MensagemResumo | null>;
  /**
   * As conversas da MESMA PESSOA (contato), em qualquer caixa: só a régua por pessoa (`chatwoot-regua-por-pessoa`) usa. Lança se não deu para ler (quem chama não decide na dúvida).
   * Opcional: sem ela (testes, unidade sem cartão único) a régua é a de sempre.
   */
  conversasDaPessoa?(contato: number): Promise<Array<{ id: number; caixa: number; junta: boolean }>>;
  /**
   * O envio desta conversa FALHOU de forma EXPLÍCITA (a última mensagem pública nossa tem `status: failed`)? Só isto libera o registro da irmã: «enviado, sem id, há 1 min» CALA (11 de 12 envios saem sem id e o status
   * demora minutos). Erro na chamada de envio já desfaz o registro (o ciclo apaga a linha). Lança se não deu para ler.
   */
  envioFalhou?(conversationId: number): Promise<boolean>;
}

/** Cartão ativo no Kommo da unidade para este telefone (null = nenhum). Lança se não deu para consultar. */
export type CartaoNoKommo = (telefone: string) => Promise<{ leadId: number } | null>;

export interface DepsDoCiclo {
  armazem: Armazem;
  chat: Chat;
  pausa: (ms: number) => Promise<void>;
  /** sem ela, a régua não confere o Kommo (unidade sem Kommo) */
  kommo?: CartaoNoKommo;
  /** aviso no WhatsApp da gerente (lead quente parado); sem ela, só a atribuição no Chatwoot. Devolve false quando não saiu (sem número, demora não ligada). */
  avisarGerente?: (texto: string, chave: string) => Promise<unknown>;
  /**
   * O estado de uma automação NOVA (rotinas e alertas da Kommo trazidos para o CRM, `AUTOMACAO_DA_REGRA`): desligada = a regra não roda; no papel =
   * só o REGISTRO da medição em `chatwoot_regua_disparo` (nenhuma nota na conversa); ligada = faz (a régua também precisa estar ligada). Sem ela, valem como a régua (o comportamento de antes dos robôs novos).
   */
  estadoDaRotina?: (slug: string, automacao: string) => Estado;
  /** o que o banco sabe das conversas (falas da Sofia, o que ela fez): só consultado se um alerta que precisa disso não está desligado */
  fatos?: (slug: string, conversas: number[], agora: Date) => Promise<Map<number, FatosDaConversa>>;
  /** conversa → AAAA-MM-DD do aniversário (de hoje ou dos 3 dias anteriores) CONFIRMADO pela franquia; só consultado com a rotina de aniversário ligada/no papel */
  aniversariantes?: (slug: string, conversas: ConversaRegua[], agora: Date) => Promise<Map<number, string>>;
  /**
   * Quando o contato pediu SAIR (em qualquer conversa dele); null = nunca. LANÇA se não deu para ler: quem chama NÃO pode tratar falha como «não pediu».
   * Conferido antes de mandar as rotinas (esquecidos, ex-lead, aniversário): quem pediu SAIR nunca mais recebe.
   */
  pediuSair?: (c: ConversaRegua) => Promise<Date | null>;
  /**
   * As etiquetas do CONTATO (`GET contacts/:id/labels`); null = não deu para ler; pode lançar. Com ela, retomada, encerramento e as rotinas que falam com o paciente param
   * nas etiquetas `ia-pausada`/`sem-follow-up`/`nao-perturbar` do contato (`chatwoot-regua-contato.ts`). Sem ela (testes, chave de emergência) vale só a etiqueta da conversa, como antes.
   */
  etiquetasDoContato?: (contatoId: number) => Promise<string[] | null>;
  /** aviso da equipe no Telegram (os alertas «sem resposta», «prometeu» e «agendamento perdido»); sem ela, só a nota e a prioridade */
  avisarTelegram?: (texto: string, chave: string) => Promise<unknown>;
  /**
   * O que a Gestora configurou na tela «Robôs» para esta unidade: robôs desligados (sem envio, sem nota, sem registro), tempo e modelo.
   * Sem ela, tudo de fábrica. Se LANÇAR, o ciclo da caixa não roda (nunca mandar achando que está ligado o que foi desligado).
   */
  ajustes?: (slug: string) => Promise<AjustesDaUnidade>;
  /**
   * `chatwoot-um-cerebro`: o portão único por onde TODA mensagem a paciente passa antes de sair (decide mandar / adaptar / calar pelo estado REAL da conversa).
   * Sem ele (ou desligado), o envio é o de sempre. No seco só registra a decisão; no ligado aplica.
   */
  cerebro?: PortaDoCerebro;
  /** o estado EFETIVO da régua por pessoa na unidade (`chatwoot-regua-por-pessoa`); sem ela vale `reguaPorPessoa(slug)` (cartão único desligado = desligada) */
  estadoDaPessoa?: (slug: string) => Estado;
  /** as caixas do GRUPO do cartão único da unidade (sem ela vale `CHATWOOT_CARTAO_UNICO_CAIXAS`) */
  caixasDoGrupo?: (slug: string) => readonly number[];
  /**
   * Esta caixa NÃO entrega (`chatwoot-regua-caixa-parada.ts`): no ligado, nada que fale com o paciente sai nem é registrado como «mandado» POR ELA. O lembrete de consulta deixa uma
   * nota privada, uma vez (regra `<regra>!parada`), dizendo que NÃO saiu e por onde chamar (`chamarPor`: o texto do outro WhatsApp da unidade). Sem isto, a caixa é a de sempre.
   */
  caixaParada?: { motivo: 'configurada' | 'sem-id'; nota: PortasDaNota };
}

/**
 * WhatsApp da gerente por unidade: `CHATWOOT_GERENTE_WHATSAPP="slug=5594…,slug2=55…"`, mandado pela instância dos alertas
 * (EVOLUTION_ALERT_URL/HEADER/VALUE, a mesma do aviso ao João). Sem env: null (só a atribuição no Chatwoot).
 */
export function numeroDaGerente(slug: string, env: string | undefined = process.env.CHATWOOT_GERENTE_WHATSAPP): string | null {
  for (const par of String(env ?? '').split(',')) {
    const [s, n] = par.split('=').map((x) => x?.trim() ?? '');
    if (s === slug && /^\d{10,15}$/.test(n ?? '')) return n!;
  }
  return null;
}

export function avisoDaGerente(slug: string): DepsDoCiclo['avisarGerente'] {
  const numero = numeroDaGerente(slug);
  const { EVOLUTION_ALERT_URL: url, EVOLUTION_ALERT_HEADER: header, EVOLUTION_ALERT_VALUE: valor } = process.env;
  if (!numero || !url || !header || !valor) return undefined;
  return (texto) => enviarPelaEvolution({ url, header, valor, numero, texto });
}

/**
 * Sem `CHATWOOT_GERENTE_WHATSAPP` (nunca esteve no .env: o «lead quente parado» nunca chegou à gerente), o número dela vem de `crm_tarefa_zap` (tela
 * Tarefas) — SÓ onde a automação `chatwoot-demora` está LIGADA para a unidade (em seco, nada novo sai). O número é lido na hora do aviso, não no boot.
 */
export function avisoDaGerenteDoBanco(
  slug: string,
  caixa: number,
  conta: number | undefined,
  d: { modo?: (slug: string) => string; numero?: (conta: number, caixa: number) => Promise<string | null>; env?: NodeJS.ProcessEnv; enviar?: typeof enviarPelaEvolution } = {},
): DepsDoCiclo['avisarGerente'] {
  const env = d.env ?? process.env;
  const { EVOLUTION_ALERT_URL: url, EVOLUTION_ALERT_HEADER: header, EVOLUTION_ALERT_VALUE: valor } = env;
  if (!conta || !url || !header || !valor) return undefined;
  return async (texto) => {
    if ((d.modo ?? modoDaDemora)(slug) !== 'ligado') return false;
    const numero = await (d.numero ?? numeroDaGerenteNoBanco)(conta, caixa);
    if (!numero) {
      logger.warn({ slug, caixa }, `${ID_REGUA}: lead quente parado, mas a gerente da caixa não tem WhatsApp em crm_tarefa_zap — o aviso não saiu`);
      return false;
    }
    return (d.enviar ?? enviarPelaEvolution)({ url, header, valor, numero, texto });
  };
}

/** status do Kommo que fecham o cartão: 142 = ganho, 143 = perdido */
const FECHADOS_NO_KOMMO = new Set([142, 143]);

/** Os 8 últimos dígitos: casa com e sem o 9 e com e sem o +55. */
export function finalDoTelefone(telefone: string | undefined): string | null {
  const d = String(telefone ?? '').replace(/\D/g, '');
  return d.length >= 8 ? d.slice(-8) : null;
}

/**
 * O conferidor de «cartão ativo no Kommo» que a régua usa nesta unidade: nenhum para unidade sem Kommo ou que SAIU da Kommo
 * (kommo-cortado.ts). ATENÇÃO: na unidade cortada a régua fica sem essa trava; antes de ligá-la lá, a conversa importada precisa da
 * etiqueta `historico` (importador do Kommo) e o paciente em tratamento precisa estar no funil Tratamento. `fabricar` só o teste troca.
 */
export function kommoDaRegua(
  unit: Parameters<typeof createKommoClientSemFreio>[0] & { slug: string },
  fabricar: (u: Parameters<typeof createKommoClientSemFreio>[0]) => CartaoNoKommo = cartaoNoKommoDaUnidade,
): CartaoNoKommo | undefined {
  return confereCartaoNoKommo(unit) ? fabricar(unit) : undefined;
}

export function cartaoNoKommoDaUnidade(unit: Parameters<typeof createKommoClientSemFreio>[0]): CartaoNoKommo {
  const kommo = createKommoClientSemFreio(unit);
  return async (telefone) => {
    const fim = finalDoTelefone(telefone);
    if (!fim) return null;
    const contatos = await kommo.buscarContatosPorTelefone(fim, 10);
    const leads = contatos
      .filter((c) => c.telefones.some((t) => finalDoTelefone(t) === fim))
      .flatMap((c) => c.leadIds)
      .slice(0, 8);
    for (const id of leads) {
      const lead = await kommo.getLead(id);
      if (lead && !FECHADOS_NO_KOMMO.has(Number(lead.status_id))) return { leadId: id };
    }
    return null;
  };
}

export function armazemDoBanco(): Armazem {
  return {
    async vistos(caixa) {
      return prisma.chatwootReguaVisto.findMany({ where: { caixa }, select: { conversationId: true, campo: true, valor: true, desde: true, inicial: true } });
    },
    async salvar(caixa, mudancas) {
      const criar = mudancas.filter((m): m is Extract<Mudanca, { tipo: 'criar' }> & { conversationId: number } => m.tipo === 'criar');
      for (let i = 0; i < criar.length; i += 500) {
        await prisma.chatwootReguaVisto.createMany({
          data: criar.slice(i, i + 500).map((m) => ({ caixa, conversationId: m.conversationId, campo: m.campo, valor: m.valor, desde: m.desde, inicial: m.inicial })),
          skipDuplicates: true,
        });
      }
      const resto = mudancas.filter((m) => m.tipo !== 'criar');
      for (let i = 0; i < resto.length; i += 100) {
        await prisma.$transaction(
          resto.slice(i, i + 100).map((m) =>
            m.tipo === 'atualizar'
              ? prisma.chatwootReguaVisto.updateMany({ where: { caixa, conversationId: m.conversationId, campo: m.campo }, data: { valor: m.valor, desde: m.desde, inicial: m.inicial === true } })
              : prisma.chatwootReguaVisto.deleteMany({ where: { caixa, conversationId: m.conversationId, campo: m.campo } }),
          ),
        );
      }
    },
    async feitos(caixa, desde) {
      return prisma.chatwootReguaDisparo.findMany({ where: { caixa, criadoEm: { gte: desde } }, select: { conversationId: true, regra: true, chave: true, modo: true, criadoEm: true } });
    },
    async registrar(l) {
      try {
        await prisma.chatwootReguaDisparo.create({ data: l });
        return true;
      } catch (err) {
        if ((err as { code?: string })?.code !== 'P2002') throw err;
        // a rotina que estava em SECO (só o registro, sem nota) e agora vai ao ar: a linha do seco vira a do envio (senão a medição do seco bloquearia o envio)
        if (l.modo === 'ligado' && AUTOMACAO_DA_REGRA[l.regra]) {
          const r = await prisma.chatwootReguaDisparo.updateMany({
            where: { caixa: l.caixa, conversationId: l.conversationId, regra: l.regra, chave: l.chave, modo: 'seco' },
            data: { modo: 'ligado', texto: l.texto, criadoEm: new Date() },
          });
          return r.count > 0;
        }
        return false;
      }
    },
    async reativacoesDasConversas(caixas, regras) {
      // a nota «segurada no Kommo» (🛑) é registrada em modo ligado mas não foi mensagem: não conta na vida do contato
      const linhas = await prisma.chatwootReguaDisparo.groupBy({ by: ['conversationId'], where: { caixa: { in: caixas }, regra: { in: regras }, modo: 'ligado', NOT: { texto: { startsWith: '🛑' } } }, _count: { _all: true } });
      return new Map(linhas.map((x) => [x.conversationId, x._count._all]));
    },
    async reativacoesMandadas(caixas, desde) {
      return prisma.chatwootReguaDisparo.findMany({
        where: { caixa: { in: caixas }, regra: { in: ['rotina-reativacao', 'sdr-reativacao'] }, modo: 'ligado', criadoEm: { gte: desde }, NOT: { texto: { startsWith: '🛑' } } },
        select: { conversationId: true, regra: true, chave: true },
      });
    },
    async desfazer(conversationId, regra, chave, caixa) {
      await prisma.chatwootReguaDisparo.deleteMany({ where: { caixa, conversationId, regra, chave } });
    },
    async enviadasDesde(caixas, regras, desde) {
      return prisma.chatwootReguaDisparo.count({ where: { caixa: { in: caixas }, regra: { in: regras }, modo: 'ligado', criadoEm: { gte: desde }, NOT: { texto: { startsWith: '🛑' } } } });
    },
  };
}

/** Quantas páginas (20 mensagens) de histórico a busca da última mensagem do paciente percorre antes de dizer «nunca escreveu». */
const PAGINAS_PARA_ACHAR_O_PACIENTE = 5;

/**
 * O `template_params` que o Chatwoot 4.19.1 aceita em POST conversations/:id/messages (Whatsapp::TemplateProcessorService):
 * `name` + `language` + `processed_params: { body: { "1": "…", "2": "…" } }`. `content_mode: 'rendered'` impede o Chatwoot de passar os
 * valores pelo Liquid. O modelo só sai se estiver `approved` e no mesmo idioma na lista de templates da caixa.
 */
export function paramsDoTemplate(t: EnvioTemplate): Record<string, unknown> {
  const body = Object.fromEntries(t.variaveis.map((v, i) => [String(i + 1), v]));
  return { name: t.nome, language: t.idioma, content_mode: 'rendered', ...(t.variaveis.length ? { processed_params: { body } } : {}) };
}

/**
 * `baixa` = quem pede é a varredura da régua (ela passa o `last_activity_at` da listagem). Sem ele quem pede é a TELA (o painel de tarefas, o worker de tarefas): não pode
 * esperar na fila do freio atrás da varredura.
 */
/** O PACIENTE escreveu por último quando? (as 20 mais novas; `before=<id>` traz as 20 anteriores, até `PAGINAS_PARA_ACHAR_O_PACIENTE`). */
async function lerUltimaDoPaciente(ctx: ContextoChatwoot, conversationId: number, baixa: boolean): Promise<Date | null> {
  let antes: number | undefined;
  for (let i = 0; i < PAGINAS_PARA_ACHAR_O_PACIENTE; i++) {
    const r = (await chamar(ctx, 'GET', `conversations/${conversationId}/messages`, { query: antes ? { before: String(antes) } : {}, baixa, origem: baixa ? 'regua-mensagens' : 'tarefas-mensagens' })) as { payload?: unknown[] } | null;
    const lista = Array.isArray(r?.payload) ? (r.payload as Array<{ id?: number; message_type?: number; created_at?: number }>) : [];
    if (lista.length === 0) return null;
    for (let j = lista.length - 1; j >= 0; j--) {
      const m = lista[j]!;
      if (Number(m.message_type) === 0 && Number(m.created_at) > 0) return new Date(Number(m.created_at) * 1000);
    }
    const primeiro = Number(lista[0]?.id);
    if (!Number.isInteger(primeiro) || primeiro <= 0) return null;
    antes = primeiro;
  }
  return null;
}

/**
 * Os usuários que são ROBÔ nesta conta: o 2 de sempre (`classificarMensagem` já o trata como robô) e o conector que o Chatwoot disser (uma clínica de conta própria tem
 * outro id) — o mesmo padrão de `crm-demora/ciclo.ts` (`robosDaConta`). A leitura do `/api/v1/profile` (fora do caminho da conta, 5 s no máximo) é guardada UMA vez por
 * conta: o sucesso por 1 h; a FALHA por 5 min (um ciclo), seguindo com o conjunto padrão — nunca uma chamada por conversa. A chave leva a conta e o token (conta própria por clínica).
 */
const conectoresPorConta = new Map<string, { id: number | null; ate: number }>();
const DURACAO_DO_CONECTOR_MS = 3600_000;
const DURACAO_DA_FALHA_DO_CONECTOR_MS = 5 * 60_000;
export const _esquecerConectores = (): void => conectoresPorConta.clear();
export async function robosDaContaDaRegua(ctx: ContextoChatwoot, agora: number = Date.now()): Promise<ReadonlySet<number>> {
  const robos = new Set<number>([USUARIO_ROBO]);
  const conta = ctx.conta;
  if (!conta) return robos;
  const k = `${conta.url}|${conta.conta}|${conta.token}`;
  let g = conectoresPorConta.get(k);
  if (!g || g.ate < agora) {
    let id: number | null = null;
    try {
      const r = await ctx.fetch(`${conta.url}/api/v1/profile`, { headers: { api_access_token: conta.token, Accept: 'application/json' }, signal: AbortSignal.timeout(5_000) });
      const n = r.ok ? Number(((await r.json().catch(() => null)) as { id?: unknown } | null)?.id) : NaN;
      id = Number.isInteger(n) && n > 0 ? n : null;
    } catch {
      id = null;
    }
    g = { id, ate: agora + (id === null ? DURACAO_DA_FALHA_DO_CONECTOR_MS : DURACAO_DO_CONECTOR_MS) };
    conectoresPorConta.set(k, g);
  }
  if (g.id !== null) robos.add(g.id);
  return robos;
}

/**
 * Esta mensagem é fala HUMANA da equipe? A MESMA classificação do CRM-demora (`classificarMensagem`): usuário do CRM e o eco do celular da unidade (sem remetente,
 * `external_echo`) são gente; os robôs do usuário conector (`dd_sofia`, modelo de tarefa/disparo/régua, a mensagem de espera) e o robô da Sofia NÃO são. A marca
 * `content_attributes.regua` (a régua do próprio #342) também é robô, mesmo que o conector não esteja na lista.
 */
export function ehFalaHumanaDaEquipe(m: unknown, robos: ReadonlySet<number>): boolean {
  const cru = m as { content_attributes?: { regua?: unknown } } | null;
  if (cru?.content_attributes?.regua === true) return false;
  return classificarMensagem(m, robos)?.papel === 'humano';
}

/** A EQUIPE HUMANA falou por último quando? Ver `ehFalaHumanaDaEquipe`; as mesmas páginas do paciente. Lança se não deu para ler. */
async function lerUltimaDaEquipe(ctx: ContextoChatwoot, conversationId: number, baixa: boolean): Promise<Date | null> {
  const robos = await robosDaContaDaRegua(ctx);
  let antes: number | undefined;
  for (let i = 0; i < PAGINAS_PARA_ACHAR_O_PACIENTE; i++) {
    const r = (await chamar(ctx, 'GET', `conversations/${conversationId}/messages`, { query: antes ? { before: String(antes) } : {}, baixa, origem: baixa ? 'regua-mensagens' : 'tarefas-mensagens' })) as { payload?: unknown[] } | null;
    const lista = Array.isArray(r?.payload) ? (r.payload as Array<{ id?: number }>) : [];
    if (lista.length === 0) return null;
    for (let j = lista.length - 1; j >= 0; j--) {
      if (ehFalaHumanaDaEquipe(lista[j], robos)) return new Date(Number((lista[j] as { created_at?: number }).created_at) * 1000);
    }
    const primeiro = Number(lista[0]?.id);
    if (!Number.isInteger(primeiro) || primeiro <= 0) return null;
    antes = primeiro;
  }
  return null;
}

async function lerUltimaPublica(ctx: ContextoChatwoot, conversationId: number, baixa: boolean): Promise<MensagemResumo | null> {
  const r = (await chamar(ctx, 'GET', `conversations/${conversationId}/messages`, { baixa, origem: baixa ? 'regua-mensagens' : 'tarefas-mensagens' })) as { payload?: unknown[] } | null;
  const lista = Array.isArray(r?.payload) ? r.payload : [];
  for (let i = lista.length - 1; i >= 0; i--) {
    const m = resumoDaMensagem(lista[i]);
    if (m && !m.privada) return m;
  }
  return null;
}

/** O que o histórico de mensagens de uma conversa já respondeu, por `last_activity_at` (só nasce mensagem nova se ele andar). */
const respostasPorAtividade = new Map<string, { atividade: number; valor: unknown }>();
const LIMITE_DAS_RESPOSTAS = 20_000;
const ESPERA_PARA_GUARDAR_MS = 3_000;
async function porAtividade<T>(ctx: ContextoChatwoot, tipo: string, id: number, atividade: number | undefined, ler: () => Promise<T>): Promise<T> {
  // `last_activity_at` tem resolução de segundo: se a última atividade é de agora, outra mensagem pode chegar no MESMO segundo depois da leitura e o guardado ficaria errado
  if (!(Number(atividade) > 0) || Number(atividade) * 1000 > Date.now() - ESPERA_PARA_GUARDAR_MS) return ler();
  const k = `${ctx.conta?.url ?? ''}|${ctx.conta?.conta ?? ''}|${tipo}|${id}`;
  const g = respostasPorAtividade.get(k);
  if (g && g.atividade === atividade) return g.valor as T;
  const valor = await ler();
  if (respostasPorAtividade.size >= LIMITE_DAS_RESPOSTAS) {
    // despeja só as mais antigas (a ordem do Map é a de inserção): zerar tudo refaria milhares de pedidos de uma vez no ciclo seguinte
    let sobra = Math.ceil(LIMITE_DAS_RESPOSTAS / 10);
    for (const chave of respostasPorAtividade.keys()) {
      if (sobra-- <= 0) break;
      respostasPorAtividade.delete(chave);
    }
  }
  respostasPorAtividade.set(k, { atividade: Number(atividade), valor });
  return valor;
}
/** Só para teste. */
export const _esquecerRespostasPorAtividade = (): void => respostasPorAtividade.clear();

/**
 * A régua é quem mais ESCREVE nas conversas (grava a lista de atributos inteira) a partir desta leitura: ela só aceita a listagem que ELA mesma lê agora (validade 0, só
 * junta com leitura que está começando neste instante). Quem aproveita a leitura dela são o CAPI (4 min) e a agenda (7 min, que confere a conversa viva antes de gravar).
 */
export const VALIDADE_DA_LISTA_DA_REGUA_MS = 0;

export function chatDoChatwoot(ctx: ContextoChatwoot): Chat {
  return {
    async pagina(caixa, pagina) {
      const r = (await chamar(ctx, 'GET', 'conversations', {
        query: { inbox_id: String(caixa), status: 'all', assignee_type: 'all', page: String(pagina) },
        baixa: true,
        origem: 'regua',
      })) as { data?: { payload?: unknown[] }; payload?: unknown[] } | null;
      const lista = r?.data?.payload ?? r?.payload ?? [];
      return Array.isArray(lista) ? lista : [];
    },
    async paginas(caixa, max) {
      const r = await paginasDaCaixa(ctx, caixa, { maxPaginas: max, validadeMs: VALIDADE_DA_LISTA_DA_REGUA_MS, origem: 'regua' });
      return { paginas: r.paginas, truncada: r.truncada };
    },
    async mensagem(conversationId, texto, privada, template) {
      await chamar(ctx, 'POST', `conversations/${conversationId}/messages`, {
        corpo: { content: texto, message_type: 'outgoing', private: privada, ...(privada ? {} : { content_attributes: { regua: true } }), ...(template ? { template_params: paramsDoTemplate(template) } : {}) },
      });
    },
    ultimaDoPaciente: (conversationId, atividade) => porAtividade(ctx, 'paciente', conversationId, atividade, () => lerUltimaDoPaciente(ctx, conversationId, atividade !== undefined)),
    ultimaDaEquipe: (conversationId, atividade) => porAtividade(ctx, 'equipe', conversationId, atividade, () => lerUltimaDaEquipe(ctx, conversationId, atividade !== undefined)),
    ultimaPublica: (conversationId, atividade) => porAtividade(ctx, 'publica', conversationId, atividade, () => lerUltimaPublica(ctx, conversationId, atividade !== undefined)),
    async conversasDaPessoa(contato) {
      const r = (await chamar(ctx, 'GET', `contacts/${contato}/conversations`, { baixa: true, origem: 'regua-pessoa' })) as { payload?: any[] } | null;
      if (!r || !Array.isArray(r.payload)) throw new Error(`não consegui ler as conversas do contato ${contato}`);
      return r.payload
        .map((x) => ({ id: Number(x?.id), caixa: Number(x?.inbox_id), junta: typeof x?.custom_attributes?.cartao_unico_ref === 'string' && x.custom_attributes.cartao_unico_ref !== '' }))
        .filter((x) => Number.isInteger(x.id) && x.id > 0 && Number.isInteger(x.caixa) && x.caixa > 0);
    },
    async envioFalhou(conversationId) {
      const r = (await chamar(ctx, 'GET', `conversations/${conversationId}/messages`, { baixa: true, origem: 'regua-pessoa' })) as { payload?: any[] } | null;
      if (!r || !Array.isArray(r.payload)) throw new Error(`não consegui ler as mensagens da conversa ${conversationId}`);
      const ultima = r.payload.filter((m) => m?.message_type === 1 && m?.private !== true && !m?.content_attributes?.external_echo).sort((a, b) => Number(b?.created_at) - Number(a?.created_at))[0];
      return String(ultima?.status ?? '') === 'failed';
    },
    async templatesAprovados(caixa) {
      const r = (await chamar(ctx, 'GET', `inboxes/${caixa}/message_templates`)) as { payload?: unknown[] } | null;
      const lista = Array.isArray(r?.payload) ? (r.payload as Array<{ name?: string; language?: string; status?: string; components?: Array<{ type?: string; text?: string }> }>) : [];
      const aprovados = new Map<string, number | null>();
      for (const t of lista) {
        if (String(t?.status ?? '').toUpperCase() !== 'APPROVED' || String(t?.language ?? '').toLowerCase() !== IDIOMA_TEMPLATE.toLowerCase()) continue;
        const corpo = (Array.isArray(t.components) ? t.components : []).find((x) => String(x?.type).toUpperCase() === 'BODY')?.text;
        aprovados.set(String(t.name), typeof corpo === 'string' ? new Set(Array.from(corpo.matchAll(/\{\{\s*(\w+)\s*\}\}/g), (m) => m[1])).size : null);
      }
      return aprovados;
    },
    async etiquetas(conversationId, etiquetas) {
      // o Chatwoot SUBSTITUI a lista inteira: quem chama manda a lista completa
      await chamar(ctx, 'POST', `conversations/${conversationId}/labels`, { corpo: { labels: etiquetas } });
    },
    mudarEtiquetas: (conversationId, somar, tirar) => mudarEtiquetas(ctx, conversationId, somar, tirar),
    async etiquetasDe(conversationId) {
      const r = (await chamar(ctx, 'GET', `conversations/${conversationId}/labels`)) as { payload?: unknown[] } | null;
      return Array.isArray(r?.payload) ? r.payload.map(String) : [];
    },
    async atributos(conversationId, attrs) {
      // `attrs` é a conversa INTEIRA com `etapa` em papel (conversaDoChatwoot): volta para o nome da conta, e o que a conta não conhece fica como veio
      await chamar(ctx, 'POST', `conversations/${conversationId}/custom_attributes`, { corpo: { custom_attributes: atributosParaGravar(etapasDoContexto(ctx), attrs, true) } });
    },
    async atribuir(conversationId, agente) {
      await chamar(ctx, 'POST', `conversations/${conversationId}/assignments`, { corpo: { assignee_id: agente } });
    },
    async prioridade(conversationId, prioridade) {
      await chamar(ctx, 'POST', `conversations/${conversationId}/toggle_priority`, { corpo: { priority: prioridade } });
    },
  };
}

// ── o ciclo ────────────────────────────────────────────────────────────────────────────────────────

export interface ResumoDoCiclo {
  /** `chatwoot-um-cerebro` (ligado): mensagens que o portão calou / trocou */
  cerebroCalou: number;
  cerebroAdaptou: number;
  conversas: number;
  truncada: boolean;
  disparos: number;
  faltando: number;
  perdidas: Record<string, number>;
  etiquetas: number;
  falhas: number;
  primeiraVez: boolean;
  /** mensagens ao paciente seguradas porque ele tem cartão ativo no Kommo (vira nota) */
  noKommo: number;
  /** das `disparos`, quantas foram pelo template (janela de 24 h fechada) */
  comTemplate: number;
  /** seguradas porque o template ainda não está aprovado na Meta (vira nota) */
  semTemplate: number;
  /** disparos pulados porque o robô está desligado na tela «Robôs» (sem envio e sem nota) */
  desligados: number;
  /** mensagens a pacientes que ficaram para amanhã porque a rotina já chegou no teto do dia (`tetoDaRotinaPorDia`) */
  noTeto: number;
  /** retomadas de lead que ficaram sem sair porque a conversa é de candidato a vaga (`chatwoot-regua-sem-candidato` ligada) */
  candidatoCalado: number;
  /** retomadas de lead que a chave CALARIA (modo «só no papel»: saíram como sempre) */
  candidatoCalaria: number;
  /** mensagens ao paciente que NÃO saíram (nem foram registradas como mandadas) porque a caixa não entrega */
  semEntrega: number;
  /** mensagens (retomada, encerramento, rotinas) seguradas por etiqueta do CONTATO */
  noContato: number;
  /** mensagens (idem) que esperaram o ciclo seguinte porque não deu para ler as etiquetas do contato (erro do Chatwoot ou teto de leituras do ciclo) */
  contatoSemLeitura: number;
  /** quantas leituras de etiqueta de contato este ciclo fez de fato (o resto veio da memória) */
  leiturasContato: number;
}

/**
 * Um telefone, uma conversa que FALA com o paciente (a de atividade MAIS RECENTE, a mesma regra da agenda, com a mesma chave de
 * telefone). As outras do mesmo número continuam no ciclo SÓ para a memória (`atualizarVistos`): não escrevem nada (nem mensagem, nem nota,
 * nem etiqueta), porque qualquer escrita é atividade e faria a irmã velha virar a mais recente. `irmas` = as outras conversas do mesmo telefone: o que elas já mandaram conta como
 * feito para quem fala (senão a conversa nova repetiria véspera/dia/preparo). Empate de atividade: a de id maior. Sem telefone: fala.
 */
export function quemFalaPorTelefone(lista: ReadonlyArray<{ c: ConversaRegua; atividade: number }>): Map<number, { fala: boolean; irmas: number[] }> {
  const grupos = new Map<string, Array<{ c: ConversaRegua; atividade: number }>>();
  const saida = new Map<number, { fala: boolean; irmas: number[] }>();
  for (const x of lista) {
    const k = chaveDoTelefone(x.c.telefone);
    if (!k) {
      saida.set(x.c.id, { fala: true, irmas: [] });
      continue;
    }
    grupos.set(k, [...(grupos.get(k) ?? []), x]);
  }
  for (const g of grupos.values()) {
    const melhor = g.reduce((a, b) => (b.atividade > a.atividade || (b.atividade === a.atividade && b.c.id > a.c.id) ? b : a));
    for (const x of g) saida.set(x.c.id, { fala: x === melhor, irmas: g.filter((y) => y !== x).map((y) => y.c.id) });
  }
  return saida;
}

async function lerPaginasUmaAUma(chat: Pick<Chat, 'pagina'>, caixa: number): Promise<{ paginas: unknown[][]; truncada: boolean }> {
  const paginas: unknown[][] = [];
  for (let p = 1; p <= MAX_PAGINAS; p++) {
    const pagina = await chat.pagina(caixa, p);
    if (pagina.length === 0) return { paginas, truncada: false };
    paginas.push(pagina);
  }
  return { paginas, truncada: true };
}

export async function lerConversas(chat: Pick<Chat, 'pagina' | 'paginas'>, caixa: number, agora: Date): Promise<{ conversas: ConversaRegua[]; atividades: Map<number, number>; truncada: boolean }> {
  const vistas = new Set<number>();
  const conversas: ConversaRegua[] = [];
  const atividades = new Map<number, number>();
  const mapa = etapasDaCaixa(caixa);
  // a caixa inteira: dividida com o CAPI e a agenda quando o `Chat` sabe (produção); senão página a página, parando na vazia (o mesmo resultado)
  const { paginas, truncada } = chat.paginas ? await chat.paginas(caixa, MAX_PAGINAS) : await lerPaginasUmaAUma(chat, caixa);
  for (const pagina of paginas) {
    for (const raw of pagina) {
      const c = conversaDoChatwoot(raw, mapa);
      // conversa de arquivo (histórico unificado, ninguém mexeu depois, sem consulta marcada): a régua não toca
      if (!c || vistas.has(c.id) || ehArquivo(raw, agora)) continue;
      vistas.add(c.id);
      conversas.push(c);
      atividades.set(c.id, Number((raw as { last_activity_at?: unknown })?.last_activity_at) || 0);
    }
  }
  return { conversas, atividades, truncada };
}

/**
 * Ligado: a ação da regra interna (o robô do Kommo fazia o mesmo). Mexe na cópia local da conversa para a etiqueta do celular,
 * mais adiante no mesmo ciclo, não desfazer o que foi posto aqui.
 */
export async function executarInterna(
  chat: Chat,
  c: ConversaRegua,
  acao: AcaoInterna,
  extra: { gerente?: number; avisarGerente?: DepsDoCiclo['avisarGerente']; unidade?: string; avisarTelegram?: DepsDoCiclo['avisarTelegram']; texto?: string; chave?: string } = {},
): Promise<void> {
  // alertas para a equipe (nada vai ao paciente): a nota privada já foi deixada pelo ciclo; aqui a prioridade e o aviso no Telegram
  if (acao === 'alerta-sem-resposta' || acao === 'prometeu-sem-marcar' || acao === 'agendamento-perdido') {
    // nunca rebaixa a urgente do lead quente parado
    if (acao === 'alerta-sem-resposta' && c.prioridade !== 'urgent') {
      try {
        await chat.prioridade(c.id, 'high');
        c.prioridade = 'high';
      } catch (err) {
        // a falha na prioridade não pode engolir o aviso à equipe (a chave já foi registrada: não haveria nova tentativa)
        logger.warn({ err: String(err), conversa: c.id }, `${ID_REGUA}: não consegui pôr a prioridade alta — o aviso à equipe segue`);
      }
    }
    if (extra.avisarTelegram) {
      const quem = c.nome || c.telefone || `conversa ${c.id}`;
      await extra.avisarTelegram(`${extra.unidade ? `${extra.unidade} · ` : ''}${quem} (conversa ${c.id})\n${extra.texto ?? DESCRICAO_INTERNA[acao]}`, `${acao}-${c.id}-${extra.chave ?? ''}`);
    }
    return;
  }
  if (acao === 'quente-parado') {
    await chat.prioridade(c.id, 'urgent');
    c.prioridade = 'urgent';
    // decisão 26: vai para a gerente (o app avisa) e, se configurado, aviso no WhatsApp dela
    if (extra.gerente) await chat.atribuir(c.id, extra.gerente);
    if (extra.avisarGerente) {
      const quem = c.nome || c.telefone || `conversa ${c.id}`;
      await extra.avisarGerente(`🔥 Lead QUENTE parado há 3 h${extra.unidade ? ` (${extra.unidade})` : ''}: ${quem}. Abra a conversa ${c.id} no Chatwoot.`, `quente-${c.id}`);
    }
    return;
  }
  const etiqueta = acao === 'sem-resposta' ? 'sem-resposta' : 'pendente-de-revisao';
  // «Perdido» por falta de resposta ENCERRA o atendimento da Sofia: a etiqueta `sofia-atendendo` (o sinal da faixa «Sofia atendendo») sai no mesmo passo
  // que `sem-resposta` entra. Só ela: as outras etiquetas ficam, e a Sofia não é pausada nem reativada (se o paciente voltar, a própria Sofia etiqueta de novo).
  const tirar = acao === 'sem-resposta' ? [ETIQUETA_SOFIA_ATENDENDO] : [];
  if (chat.mudarEtiquetas && tirar.length) {
    // uma só gravação, relendo a lista dentro da fila da conversa
    await chat.mudarEtiquetas(c.id, [etiqueta], tirar);
    c.etiquetas = [...c.etiquetas.filter((e) => !tirar.includes(e)), ...(c.etiquetas.includes(etiqueta) ? [] : [etiqueta])];
  } else {
    const lista = c.etiquetas.filter((e) => !tirar.includes(e));
    if (!lista.includes(etiqueta)) lista.push(etiqueta);
    if (lista.length !== c.etiquetas.length || lista.some((e, i) => e !== c.etiquetas[i])) {
      c.etiquetas = lista;
      await chat.etiquetas(c.id, c.etiquetas);
    }
  }
  if (acao === 'sem-resposta') {
    c.attrs = { ...c.attrs, motivo_nao_agendamento: 'Não interagiu', etapa: 'Perdido' };
    await chat.atributos(c.id, c.attrs);
  }
}

const statusDoErro = (e: unknown): number | undefined => (e as { status?: number })?.status;

/**
 * O que a chave `chatwoot-regua-sem-candidato` já anotou (log e contador), por `slug|caixa|conversa|regra|chave do evento`. A decisão se repete a cada ciclo de 10 min
 * (a chave ligada não registra nada em `feitos`; no «só no papel» outra trava pode segurar o envio), então sem esta memória cada ciclo anotaria de novo.
 * Mora no NÍVEL DO MÓDULO: `varrer()` monta portas novas a cada varredura, uma memória presa a elas nasceria vazia a cada ciclo. É memória do PROCESSO: um reinício do servidor
 * anota de novo (uma linha por evento). A chave do evento faz um 2º «Perdido» da mesma conversa contar como outro evento. Passou do teto: esvazia e registra uma linha.
 */
const candidatosNotados = new Set<string>();
export const TETO_DOS_CANDIDATOS_NOTADOS = 5_000;
function notarCandidato(chave: string): boolean {
  if (candidatosNotados.has(chave)) return false;
  if (candidatosNotados.size >= TETO_DOS_CANDIDATOS_NOTADOS) {
    candidatosNotados.clear();
    logger.warn({ teto: TETO_DOS_CANDIDATOS_NOTADOS }, `${ID_REGUA}: memória de candidatos anotados passou do teto — esvaziada (o que já foi anotado pode aparecer de novo no log)`);
  }
  candidatosNotados.add(chave);
  return true;
}
/** Só para teste: esquece o que já foi anotado (como um reinício do servidor). */
export function _esquecerCandidatosNotados(): void {
  candidatosNotados.clear();
}

/**
 * Um ciclo de uma caixa. `modo` nunca é «desligado» aqui. Não lança por causa de UMA conversa: a falha dela vira log e conta em `falhas`.
 * Falha ao LISTAR as conversas aborta o ciclo (a memória não é tocada).
 */
export async function cicloDaCaixa(deps: DepsDoCiclo, caixa: number, slug: string, modoDaCaixa: 'seco' | 'ligado', unidade: DadosDaUnidade, agora: Date): Promise<ResumoDoCiclo> {
  const { armazem, chat } = deps;
  // a configuração da tela «Robôs» (lida ANTES de qualquer escrita: se falhar, o ciclo não roda)
  const ajustes = deps.ajustes ? await deps.ajustes(slug) : SEM_AJUSTES;
  // a chave `chatwoot-regua-sem-candidato`: desligada (ou fora do piloto) o objeto é o MESMO de antes, sem o campo novo
  const estadoDoCandidato = estadoDaReguaSemCandidato(slug, deps.estadoDaRotina);
  // as janelas de envio da unidade entram nos ajustes da régua (só quando a unidade as trouxe; sem elas, o objeto é o MESMO de antes)
  const ajustesDaCandidata = ajustesComCandidato(ajustes.regua, estadoDoCandidato);
  const ajustesDoCiclo = unidade.janelas ? { ...ajustesDaCandidata, janelas: unidade.janelas } : ajustesDaCandidata;
  const { conversas, atividades, truncada } = await lerConversas(chat, caixa, agora);
  const quemFala = quemFalaPorTelefone(conversas.map((c) => ({ c, atividade: atividades.get(c.id) ?? 0 })));

  // memória: o que já foi visto e o que já foi decidido
  const linhas = await armazem.vistos(caixa);
  const partidaLinha = linhas.find((l) => l.conversationId === 0 && l.campo === CAMPO_PARTIDA);
  const primeiraVez = !partidaLinha;
  const partida = { primeiraVez, desde: partidaLinha?.desde ?? agora };
  const porConversa = new Map<number, Map<string, Visto>>();
  for (const l of linhas) {
    if (l.conversationId === 0) continue;
    const m = porConversa.get(l.conversationId) ?? new Map<string, Visto>();
    m.set(l.campo, { valor: l.valor, desde: l.desde, inicial: l.inicial });
    porConversa.set(l.conversationId, m);
  }
  // o estado de cada rotina/alerta novo (sem a função das deps, valem como a caixa)
  const estadoDaRotina = (id: string): Estado => (deps.estadoDaRotina ? deps.estadoDaRotina(slug, id) : modoDaCaixa);
  const precisa = (...ids: string[]) => ids.some((id) => estadoDaRotina(id) !== 'desligado');
  const caixasDaUnidade = Object.entries(CAIXAS_REGUA).filter(([, s]) => s === slug).map(([c]) => Number(c));
  // RÉGUA POR PESSOA (`chatwoot-regua-por-pessoa`): desligada (ou com o cartão único desligado) a régua é EXATAMENTE a de sempre — nenhuma leitura a mais, nenhuma marca lida
  const estadoPessoa: Estado = deps.estadoDaPessoa ? deps.estadoDaPessoa(slug) : reguaPorPessoa(slug);
  const pessoaLigada = estadoPessoa === 'ligado';
  // as caixas do GRUPO do cartão único: lista explícita por unidade (a caixa 3, o 5883 antigo, fica de fora); a régua por pessoa só age entre elas
  const caixasDaPessoa = new Set<number>(deps.caixasDoGrupo ? deps.caixasDoGrupo(slug) : caixasDoCartaoUnicoNaLista(slug));
  const feitosLinhas = await armazem.feitos(caixa, new Date(agora.getTime() - DIAS_DE_FEITOS * 86_400_000));
  const feitosPorConversa = new Map<number, Set<string>>();
  const mandadosPorConversa = new Map<number, Set<string>>(); // só o que saiu de verdade (modo ligado)
  const feitosEmPorConversa = new Map<number, Map<string, Date>>();
  const desdeDosFeitos = new Date(agora.getTime() - DIAS_DE_FEITOS * 86_400_000);
  // as reativações que realmente saíram (sem as linhas de seco e sem a nota «segurada no Kommo»); sem a leitura do banco, vale o que o `feitos` traz em modo ligado
  const mandadas = armazem.reativacoesMandadas ? await armazem.reativacoesMandadas(caixasDaUnidade.length ? caixasDaUnidade : [caixa], desdeDosFeitos).catch(() => null) : null;
  for (const f of mandadas ?? []) {
    const m = mandadosPorConversa.get(f.conversationId) ?? new Set<string>();
    m.add(`${f.regra}|${f.chave}`);
    mandadosPorConversa.set(f.conversationId, m);
  }
  for (const f of feitosLinhas) {
    if (f.criadoEm) {
      const t = feitosEmPorConversa.get(f.conversationId) ?? new Map<string, Date>();
      t.set(`${f.regra}|${f.chave}`, f.criadoEm);
      feitosEmPorConversa.set(f.conversationId, t);
    }
    if (!mandadas && f.modo !== 'seco') {
      const m = mandadosPorConversa.get(f.conversationId) ?? new Set<string>();
      m.add(`${f.regra}|${f.chave}`);
      mandadosPorConversa.set(f.conversationId, m);
    }
    // a linha de SECO (só o registro da medição) de uma rotina que já está LIGADA não segura o envio
    const auto = AUTOMACAO_DA_REGRA[f.regra];
    if (f.modo === 'seco' && auto && estadoDaRotina(auto) === 'ligado') continue;
    const s = feitosPorConversa.get(f.conversationId) ?? new Set<string>();
    s.add(`${f.regra}|${f.chave}`);
    feitosPorConversa.set(f.conversationId, s);
  }

  // o que as OUTRAS caixas da régua da unidade já registraram (só se a régua por pessoa está ligada e a conversa tem irmã): uma leitura por ciclo, lazy
  type FeitosDasOutras = { feitos: Map<number, Set<string>>; em: Map<number, Map<string, Date>>; mandados: Map<number, Set<string>> };
  let feitosDasOutras: Promise<FeitosDasOutras | null> | null = null;
  const lerFeitosDasOutras = (): Promise<FeitosDasOutras | null> =>
    (feitosDasOutras ??= (async () => {
      const o: FeitosDasOutras = { feitos: new Map(), em: new Map(), mandados: new Map() };
      for (const outra of [...caixasDaPessoa].filter((x) => x !== caixa)) {
        for (const f of await armazem.feitos(outra, desdeDosFeitos)) {
          const k = `${f.regra}|${f.chave}`;
          (o.feitos.get(f.conversationId) ?? o.feitos.set(f.conversationId, new Set()).get(f.conversationId)!).add(k);
          if (f.modo !== 'seco') (o.mandados.get(f.conversationId) ?? o.mandados.set(f.conversationId, new Set()).get(f.conversationId)!).add(k);
          if (f.criadoEm) (o.em.get(f.conversationId) ?? o.em.set(f.conversationId, new Map()).get(f.conversationId)!).set(k, f.criadoEm);
        }
      }
      return o;
    })().catch((err) => {
      logger.warn({ err: String(err), caixa }, `${ID_REGUA}: não consegui ler o que as outras caixas da régua já mandaram — as conversas com irmã esperam o próximo ciclo`);
      return null;
    }));
  // quantas reativações do ex-lead cada conversa já recebeu na vida (null = não deu para ler: a reativação espera o próximo ciclo)
  let reativacoesDaVida: Map<number, number> | null = new Map();
  if (armazem.reativacoesDasConversas && precisa('chatwoot-rotina-exlead')) {
    reativacoesDaVida = await armazem.reativacoesDasConversas(caixasDaUnidade.length ? caixasDaUnidade : [caixa], [...REGRAS_DA_REATIVACAO]).catch((err) => {
      logger.warn({ err: String(err), caixa }, `${ID_REGUA}: não consegui contar as reativações do contato — as reativações esperam o próximo ciclo`);
      return null;
    });
  }
  const leiturasDeContato = { feitas: 0 };
  const resumo: ResumoDoCiclo = { conversas: conversas.length, truncada, disparos: 0, faltando: 0, perdidas: {}, etiquetas: 0, falhas: 0, primeiraVez, noKommo: 0, comTemplate: 0, semTemplate: 0, desligados: 0, noTeto: 0, candidatoCalado: 0, candidatoCalaria: 0, cerebroCalou: 0, cerebroAdaptou: 0, semEntrega: 0, noContato: 0, contatoSemLeitura: 0, leiturasContato: 0 };
  const mudancas: Array<Mudanca & { conversationId: number }> = [];
  if (primeiraVez) mudancas.push({ conversationId: 0, tipo: 'criar', campo: CAMPO_PARTIDA, valor: '1', desde: agora, inicial: true });
  const pendentes: Array<{ c: ConversaRegua; vistos: ReadonlyMap<string, Visto> }> = [];
  for (const c of conversas) {
    // régua por pessoa LIGADA: o que a conversa mostra por CÓPIA do cartão único entra na memória como «inicial» (nunca dispara); só mudança de origem dispara
    const r = atualizarVistos(c, porConversa.get(c.id) ?? new Map(), agora, partida, { camposDeCopia: pessoaLigada ? (c.camposDeCopiaDoCartaoUnico ?? []) : [] });
    for (const m of r.mudancas) mudancas.push({ ...m, conversationId: c.id });
    pendentes.push({ c, vistos: r.vistos });
  }
  // a memória primeiro: se o ciclo falhar depois, o "desde" já está guardado
  await armazem.salvar(caixa, mudancas);

  let mensagens = 0;
  let etiquetas = 0;
  let leiturasDoCerebro = 0;
  let adaptacoesDoCiclo = 0; // o portão pede texto à Sofia (um modelo de linguagem por pedido): teto por ciclo
  // uma consulta ao Kommo por conversa por ciclo (só das que vão falar com o paciente)
  const noKommo = new Map<number, Promise<{ leadId: number } | null>>();
  const cartaoAtivo = (c: ConversaRegua) => {
    if (!deps.kommo || !c.telefone) return Promise.resolve(null);
    let p = noKommo.get(c.id);
    if (!p) {
      p = deps.kommo(c.telefone);
      noKommo.set(c.id, p);
    }
    return p;
  };
  // caixa de WhatsApp Cloud: janela de 24 h e templates (uma leitura da lista de templates por ciclo, só se precisar)
  const cloud = CAIXAS_CLOUD.has(caixa);
  let aprovadosDoCiclo: Promise<ReadonlyMap<string, number | null>> | null = null;
  const aprovados = () => (aprovadosDoCiclo ??= deps.chat.templatesAprovados(caixa));
  /** Quando o paciente escreveu por último: a própria última mensagem da listagem, se for dele; senão o histórico (uma busca por conversa por ciclo). */
  const historicoDoPaciente = new Map<number, Promise<Date | null>>();
  /** A última mensagem pública DESTA conversa (antes de a régua por pessoa trocar `c.ultima` pela mais recente da PESSOA): é ela que diz se a janela de 24 h DESTE número está aberta. */
  const ultimaPropria = new Map<number, MensagemResumo | null>();
  const ultimaDoPaciente = async (c: ConversaRegua): Promise<Date | null> => {
    const propria = ultimaPropria.has(c.id) ? ultimaPropria.get(c.id)! : c.ultima;
    if (propria && !propria.saida && !propria.privada) return propria.criadaEm;
    let p = historicoDoPaciente.get(c.id);
    if (!p) {
      p = deps.chat.ultimaDoPaciente(c.id, atividades.get(c.id));
      historicoDoPaciente.set(c.id, p);
    }
    return p;
  };
  /** O envio dessa conversa falhou de forma explícita? (uma leitura por conversa por ciclo) */
  const envioFalhouCache = new Map<number, Promise<boolean>>();
  const envioFalhouDe = (id: number): Promise<boolean> => {
    let p = envioFalhouCache.get(id);
    if (!p) {
      p = deps.chat.envioFalhou!(id);
      envioFalhouCache.set(id, p);
    }
    return p;
  };
  // as rotinas e alertas novos: estado próprio de cada uma e os fatos que só o banco tem (lidos uma vez por ciclo, só se alguma está ligada ou no papel)
  // ATENÇÃO: ligar uma rotina (seco → ligado) ENCERRA as escadas em andamento — o degrau cujo alvo passou há mais de `LIMITE_DA_ROTINA_MS` (3 dias) é perdido e os
  // seguintes (`requer`) não saem; só vale o que ainda está dentro do prazo. É de propósito: ligar não solta o estoque atrasado de uma vez.
  // teto de mensagens a pacientes por dia, por automação e por unidade: o que o banco já registrou hoje (lido uma vez por automação) + o que este ciclo manda
  const tetoDaRotina = tetoDaRotinaPorDia();
  const inicioDoDia = new Date(`${diaEmBelem(agora)}T03:00:00.000Z`); // Belém = UTC−3, sem horário de verão
  const enviadasHoje = new Map<string, number>();
  const avisouTeto = new Set<string>();
  const pedidosDeSair = new Map<number, Promise<Date | null>>();
  const jaEnviadasHoje = async (automacao: string): Promise<number> => {
    if (!enviadasHoje.has(automacao)) {
      const regras = Object.entries(AUTOMACAO_DA_REGRA).filter(([, id]) => id === automacao).map(([r]) => r);
      enviadasHoje.set(automacao, (await armazem.enviadasDesde?.(caixasDaUnidade.length ? caixasDaUnidade : [caixa], regras, inicioDoDia)) ?? 0);
    }
    return enviadasHoje.get(automacao)!;
  };
  if (deps.fatos && precisa('chatwoot-prometeu-sem-marcar', 'chatwoot-agendamento-perdido')) {
    const fatos = await deps.fatos(slug, pendentes.map((p) => p.c.id), agora).catch((err) => {
      logger.warn({ err: String(err), caixa }, `${ID_REGUA}: não li os fatos da Sofia — os alertas dela esperam o próximo ciclo`);
      return new Map<number, FatosDaConversa>();
    });
    for (const { c } of pendentes) c.fatos = fatos.get(c.id);
  }
  if (deps.aniversariantes && precisa('chatwoot-rotina-aniversario')) {
    const aniv = await deps.aniversariantes(slug, pendentes.map((p) => p.c), agora).catch((err) => {
      logger.warn({ err: String(err), caixa }, `${ID_REGUA}: não consegui conferir os aniversariantes na franquia — espero o próximo ciclo`);
      return new Map<number, string>();
    });
    for (const { c } of pendentes) c.aniversarioEm = aniv.get(c.id) ?? null;
  }
  for (const { c, vistos } of pendentes) {
    try {
      const { fala, irmas } = quemFala.get(c.id) ?? { fala: true, irmas: [] };
      // as outras conversas do mesmo telefone SÓ têm a memória atualizada (acima): nada de mensagem, nota, etiqueta, prioridade nem
      // atribuição — qualquer escrita conta como atividade no Chatwoot e faria a irmã velha virar «a que fala»
      if (!fala) continue;
      if (precisaUltimaPublica(c)) c.ultima = await chat.ultimaPublica(c.id, atividades.get(c.id));
      ultimaPropria.set(c.id, c.ultima); // «a última DESTA conversa»: a janela de 24 h é do número por onde a mensagem sai, nunca da pessoa
      // quando o PACIENTE escreveu por último (âncora do ex-lead; «ele respondeu» encerra as escadas): só para quem pode cair numa rotina que fala com ele.
      // Se a leitura falhar, as rotinas desta conversa esperam o próximo ciclo (nunca contar a partir de um chute).
      let sabeOPaciente = true;
      // o histórico só é lido de quem pode cair numa escada: ex-lead (Perdido/«Retomar em») precisa do paciente; esquecidos (Pós-consulta/Não compareceu) do paciente e da equipe
      const etapaDela = String(c.attrs.etapa ?? '');
      const paraEsquecidos = precisa('chatwoot-rotina-esquecidos') && (etapaDela === 'Pós-consulta' || c.attrs.situacao_consulta === 'Não compareceu');
      const paraExLead = precisa('chatwoot-rotina-exlead') && (etapaDela === 'Perdido' || !!c.attrs.retomar_em);
      if (paraEsquecidos || paraExLead) {
        try {
          c.pacienteEscreveuEm = await ultimaDoPaciente(c);
          if (paraEsquecidos && chat.ultimaDaEquipe) c.equipeFalouEm = await chat.ultimaDaEquipe(c.id, atividades.get(c.id));
        } catch (err) {
          sabeOPaciente = false;
          logger.warn({ err: String(err), caixa, conversa: c.id }, `${ID_REGUA}: não consegui ler quando o paciente escreveu por último — as rotinas desta conversa esperam o próximo ciclo`);
        }
      }
      // a que fala junta o que TODAS as conversas do mesmo telefone já mandaram (mesma regra|chave): conversa nova não repete a véspera
      const feitosDaConversa = new Set<string>(feitosPorConversa.get(c.id) ?? []);
      for (const id of irmas) for (const f of feitosPorConversa.get(id) ?? []) feitosDaConversa.add(f);
      const feitosEm = new Map<string, Date>(feitosEmPorConversa.get(c.id) ?? []);
      for (const id of irmas) for (const [k, t] of feitosEmPorConversa.get(id) ?? []) feitosEm.set(k, t);
      const mandados = new Set<string>(mandadosPorConversa.get(c.id) ?? []);
      for (const id of irmas) for (const f of mandadosPorConversa.get(id) ?? []) mandados.add(f);
      const vida = [c.id, ...irmas].reduce((n, id) => n + (reativacoesDaVida?.get(id) ?? 0), 0);
      const memoriaDaConversa = { vistos, feitos: feitosDaConversa, reativacoes: vida, mandados, feitosEm };
      let decisao = decidirRegua(c, memoriaDaConversa, agora, unidade, ajustesDoCiclo);
      // ── RÉGUA POR PESSOA (só quando algo vai SAIR: a decisão de sempre não gasta nenhuma leitura a mais) ──
      // Em TODA conversa cuja pessoa tenha alguma junta pelo cartão único, não só nas juntas (a conversa da caixa antiga não tem o carimbo e manda em dobro). As irmãs valem em três coisas:
      // (1) a ÚLTIMA mensagem da pessoa (resposta do paciente por qualquer número zera a espera; a janela de 24 h NÃO muda: é DESTE número); (2) cada mensagem sai UMA vez por pessoa;
      // (3) o registro de envio de uma irmã cala esta conversa para a mesma mensagem e chave, com ou sem id do WhatsApp; só falha EXPLÍCITA (status failed) libera.
      if (estadoPessoa !== 'desligado' && caixasDaPessoa.has(caixa) && decisao.disparos.length && c.contatoId && chat.conversasDaPessoa) {
        let irmasDaPessoa: Array<{ id: number; caixa: number; junta: boolean }>;
        try {
          irmasDaPessoa = (await chat.conversasDaPessoa(c.contatoId)).filter((x) => x.id !== c.id && caixasDaPessoa.has(x.caixa));
        } catch (err) {
          logger.warn({ err: String(err), caixa, conversa: c.id }, `${ID_REGUA}: não consegui ler as conversas da pessoa — esta conversa espera o próximo ciclo`);
          continue;
        }
        if (irmasDaPessoa.length && (ehConversaJunta(c.attrs) || irmasDaPessoa.some((x) => x.junta))) {
          if (estadoPessoa === 'seco') {
            // só no papel: diz o que tratar como a mesma pessoa mudaria (ids e contagens, nunca nome nem telefone); a régua segue como sempre
            if (notarCandidato(`${slug}|pessoa|${c.id}|${irmasDaPessoa.map((x) => x.id).join(',')}`)) logger.info({ caixa, slug, conversa: c.id, irmas: irmasDaPessoa.map((x) => x.id), deCopia: (c.camposDeCopiaDoCartaoUnico ?? []).length > 0 }, `${ID_REGUA}: [SECO] trataria estas conversas como a mesma pessoa`);
          } else {
            const ids = irmasDaPessoa.map((x) => x.id);
            try {
              for (const id of ids) c.ultima = ultimaDaPessoa(c.ultima, await chat.ultimaPublica(id));
              if (c.pacienteEscreveuEm !== undefined || c.equipeFalouEm !== undefined) {
                for (const id of ids) {
                  if (c.pacienteEscreveuEm !== undefined) c.pacienteEscreveuEm = maisTarde(c.pacienteEscreveuEm, await chat.ultimaDoPaciente(id, atividades.get(id))) ?? null;
                  if (c.equipeFalouEm !== undefined && chat.ultimaDaEquipe) c.equipeFalouEm = maisTarde(c.equipeFalouEm, await chat.ultimaDaEquipe(id, atividades.get(id))) ?? null;
                }
              }
            } catch (err) {
              logger.warn({ err: String(err), caixa, conversa: c.id }, `${ID_REGUA}: não consegui ler as mensagens da outra conversa da pessoa — esta conversa espera o próximo ciclo`);
              continue;
            }
            const outras = await lerFeitosDasOutras();
            if (!outras) continue; // sem saber o que a outra caixa já mandou, não manda (tenta no próximo ciclo)
            for (const id of ids) {
              // o registro da irmã CALA esta conversa; só uma falha EXPLÍCITA do envio dela (status failed) o libera
              if (chat.envioFalhou && (await envioFalhouDe(id))) continue;
              for (const f of feitosPorConversa.get(id) ?? []) feitosDaConversa.add(f);
              for (const f of outras.feitos.get(id) ?? []) feitosDaConversa.add(f);
              for (const [k, t] of feitosEmPorConversa.get(id) ?? []) feitosEm.set(k, t);
              for (const [k, t] of outras.em.get(id) ?? []) feitosEm.set(k, t);
              for (const f of mandadosPorConversa.get(id) ?? []) mandados.add(f);
              for (const f of outras.mandados.get(id) ?? []) mandados.add(f);
            }
            decisao = decidirRegua(c, memoriaDaConversa, agora, unidade, ajustesDoCiclo);
          }
        }
      }
      const { disparos, perdidas, seguradas, candidato } = decisao;
      for (const r of perdidas) resumo.perdidas[r] = (resumo.perdidas[r] ?? 0) + 1;
      // retomada de lead que não saiu porque a conversa tem consulta de pé ou avaliou há pouco: fica no log (quem pôs a etiqueta pergunta por que não saiu)
      if (seguradas) logger.debug({ caixa, conversa: c.id, regras: seguradas }, `${ID_REGUA}: retomada de lead segurada — a conversa tem consulta de pé ou avaliou há pouco`);
      // cada evento (conversa × regra × chave) é anotado UMA vez por processo (`candidatosNotados`): a decisão se repete a cada ciclo; um reinício do servidor anota de novo
      const novasDoCandidato = (eventos: readonly EventoDeCandidato[]) => eventos.filter((e) => notarCandidato(`${slug}|${caixa}|${c.id}|${e.regra}|${e.chave}`)).map((e) => e.regra);
      const caladas = candidato ? novasDoCandidato(candidato.calou) : [];
      const calariam = candidato ? novasDoCandidato(candidato.calaria) : [];
      if (caladas.length) {
        resumo.candidatoCalado += caladas.length;
        logger.info({ caixa, slug, conversa: c.id, regras: caladas }, `${ID_REGUA}: retomada de lead calada — a conversa é de candidato a vaga (etiqueta curriculo)`);
      }
      if (calariam.length) {
        resumo.candidatoCalaria += calariam.length;
        logger.info({ caixa, slug, conversa: c.id, regras: calariam }, `${ID_REGUA}: «só no papel» — calaria a retomada de lead: a conversa é de candidato a vaga (etiqueta curriculo); a régua segue como sempre (se nenhuma outra trava segurar, sai)`);
      }
      for (const d of disparos) {
        // robô desligado na tela «Robôs»: nem envia, nem deixa nota, nem registra (se religarem, ainda dentro do prazo, sai)
        if (ajustes.desligados.has(d.regra)) {
          resumo.desligados++;
          continue;
        }
        // regra de uma automação nova: ela tem o estado dela (nasce «só no papel»); desligada não faz nada, no papel só deixa a nota
        const idAutomacao = AUTOMACAO_DA_REGRA[d.regra];
        const estadoDaRegra = idAutomacao ? estadoDaRotina(idAutomacao) : modoDaCaixa;
        if (estadoDaRegra === 'desligado') continue;
        const modo: 'seco' | 'ligado' = estadoDaRegra === 'seco' ? 'seco' : modoDaCaixa;
        // rotina que FALA com o paciente (esquecidos, ex-lead, aniversário), no ligado: só sai se souber o que precisa saber
        const falaComOPaciente = !!idAutomacao && AUTOMACOES_COM_TETO.has(idAutomacao) && !d.interna && d.texto !== null;
        if (falaComOPaciente && modo === 'ligado') {
          if (!sabeOPaciente) continue;
          if (REGRAS_DA_REATIVACAO.has(d.regra) && armazem.reativacoesDasConversas && reativacoesDaVida === null) continue;
        }
        // teto por dia: só a rotina que fala com o paciente, só no ligado (a nota do seco não incomoda ninguém); passou do teto, fica para amanhã (não registra)
        const comTeto = modo === 'ligado' && !!idAutomacao && AUTOMACOES_COM_TETO.has(idAutomacao) && !d.interna && d.texto !== null;
        if (comTeto && (await jaEnviadasHoje(idAutomacao!)) >= tetoDaRotina) {
          resumo.noTeto++;
          if (!avisouTeto.has(idAutomacao!)) {
            avisouTeto.add(idAutomacao!);
            logger.warn({ caixa, slug, automacao: idAutomacao, teto: tetoDaRotina }, `${ID_REGUA}: «${idAutomacao}» chegou no teto de ${tetoDaRotina} mensagens a pacientes por dia — o resto fica para amanhã`);
          }
          continue;
        }
        // e nunca para quem pediu SAIR (em qualquer conversa do contato, de qualquer data). Conferido DEPOIS do teto: o que o teto segura não gasta leitura do Chatwoot.
        // Fase 2a (14/12): vale para TODA mensagem ao paciente que não é lembrete de consulta (retomada de Perdido 48/96/120 h, falta 48 h, decisão 4/7 d, cobrança),
        // não só para as rotinas — inclusive o «SAIR» respondido a uma onda de disparo. O lembrete da consulta marcada segue (é serviço, não cobrança).
        // (só retomada/encerramento: Pix do sinal, pós-atendimento, alta e retorno são serviço do que o paciente marcou — revisão do sênior, #801)
        const retomadaAoPaciente = !d.interna && d.texto !== null && ['retomada', 'encerramento'].includes(categoriaDaRegra(d.regra, d.texto));
        if ((falaComOPaciente || retomadaAoPaciente) && modo === 'ligado' && deps.pediuSair) {
          let sair = pedidosDeSair.get(c.id);
          if (!sair) {
            sair = deps.pediuSair(c);
            pedidosDeSair.set(c.id, sair);
          }
          let quando: Date | null;
          try {
            quando = await sair;
          } catch (err) {
            logger.warn({ err: String(err), caixa, conversa: c.id, regra: d.regra }, `${ID_REGUA}: não consegui conferir o pedido de SAIR do contato — não mando agora`);
            continue;
          }
          if (quando) {
            if (notarCandidato(`sair|${slug}|${caixa}|${c.id}|${d.regra}|${d.chave}`)) {
              logger.info({ caixa, slug, conversa: c.id, regra: d.regra, sairEm: quando }, `${ID_REGUA}: degrau barrado — o paciente pediu SAIR`);
            }
            continue;
          }
        }
        if (mensagens >= MAX_MENSAGENS_POR_CICLO) break;
        const faltou = d.texto === null;
        let regra = faltou ? `${d.regra}${SUFIXO_FALTA}` : d.regra;
        // faltou campo: só o seco avisa (uma vez por chave); ligado não manda nem anota
        if (faltou && modo === 'ligado') continue;
        // CAIXA QUE NÃO ENTREGA: nada que fale com o paciente sai nem fica registrado como «mandado» por ela. O lembrete de consulta deixa UMA nota privada para a equipe ver.
        if (deps.caixaParada && modo === 'ligado' && !d.interna) {
          resumo.semEntrega++;
          if (categoriaDaRegra(d.regra, d.texto) === 'lembrete') {
            const regraNota = `${d.regra}!parada`;
            // a nota só vale (e só é verdade) se a pessoa NÃO tem conversa ativa em outra caixa da unidade: lá ela recebe o mesmo lembrete. Não deu para conferir = sem nota.
            let semOutraCaixa = false;
            if (!feitosDaConversa.has(`${regraNota}|${d.chave}`)) {
              try {
                semOutraCaixa = !(await deps.caixaParada.nota.outraCaixaAtiva(c, agora.getTime()));
              } catch (err) {
                logger.warn({ err: String(err).slice(0, 200), caixa, conversa: c.id }, `${ID_REGUA}: não consegui conferir as outras caixas do paciente — sem nota de «caixa parada» agora`);
              }
            }
            const numero = semOutraCaixa ? await deps.caixaParada.nota.nomeDoNumero() : null;
            const nota = `🛑 Lembrete «${d.regra}» NÃO saiu: este número (WhatsApp oficial antigo) não entrega mensagens. O paciente não recebeu e não tem outra conversa ativa. ${numero ? `Chame pelo «${numero}».` : 'Chame pelo outro WhatsApp da unidade.'}`;
            if (semOutraCaixa && (await armazem.registrar({ caixa, conversationId: c.id, regra: regraNota, chave: d.chave, modo: 'ligado', texto: nota }))) {
              try {
                await deps.chat.mensagem(c.id, nota, true);
              } catch (err) {
                await armazem.desfazer(c.id, regraNota, d.chave, caixa).catch(() => undefined);
                resumo.falhas++;
                logger.warn({ err: String(err).slice(0, 200), caixa, conversa: c.id, regra: d.regra }, `${ID_REGUA}: não consegui deixar a nota «caixa parada» — tento no próximo ciclo`);
              }
            }
          }
          continue;
        }
        let nota = notaDoSeco(d);
        let avisos = '';
        // regra interna nunca fala com o paciente: no ligado também é nota privada (mais a ação)
        let privada = modo === 'seco' || !!d.interna;
        let texto = modo === 'seco' ? nota : d.interna ? `🤖 Régua «${d.regra}»: ${d.texto}` : (d.texto as string);
        let seguradaNoKommo = false;
        let semTemplate = false;
        let template: EnvioTemplate | undefined;
        // falaria com o paciente: cartão ativo no Kommo da unidade → não manda (os robôs de lá já falam), só nota
        if (!faltou && !d.interna) {
          let cartao: { leadId: number } | null;
          try {
            cartao = await cartaoAtivo(c);
          } catch (err) {
            logger.warn({ err: String(err), caixa, conversa: c.id, regra: d.regra }, `${ID_REGUA}: não consegui conferir o Kommo — não mando agora`);
            if (modo === 'ligado') continue;
            cartao = null;
            avisos += '\n\n⚠️ Não consegui conferir o Kommo agora (no ligado, esperaria o próximo ciclo).';
            nota += avisos;
            texto = nota;
          }
          if (cartao) {
            nota = `${modo === 'seco' ? '🧪 [SECO] ' : '🛑 '}Régua «${d.regra}» — NÃO ${modo === 'seco' ? 'enviaria' : 'enviei'}: o paciente tem cartão ativo no Kommo da unidade (lead ${cartao.leadId}); os robôs de lá cuidam.`;
            texto = nota;
            privada = true;
            seguradaNoKommo = true;
          }
        }
        // o aniversário só sai com o modelo APROVADO na Meta (a regra diz «só nota» até lá): nunca como texto livre, nem com a janela de 24 h aberta, nem em caixa sem Cloud
        const exigeAprovado = REGRAS_SO_COM_MODELO_APROVADO.has(d.regra) && modo === 'ligado';
        if (exigeAprovado && !cloud && !faltou && !seguradaNoKommo) {
          regra = `${d.regra}${SUFIXO_SEM_TEMPLATE}`;
          if (feitosDaConversa.has(`${regra}|${d.chave}`)) continue;
          semTemplate = true;
          privada = true;
          texto = `🤖 Régua «${d.regra}»: esta caixa não é WhatsApp Cloud e o modelo ${d.modelo} só sai aprovado na Meta — não enviei`;
        }
        // caixa de WhatsApp Cloud: janela de 24 h aberta → texto; fechada → template aprovado (a Meta recusa texto livre)
        if (cloud && !faltou && !d.interna && !seguradaNoKommo && d.variaveis) {
          let via: ViaDoEnvio | undefined;
          let usouReserva = false;
          try {
            if (!exigeAprovado && janelaDe24hAberta(await ultimaDoPaciente(c), agora)) {
              via = { tipo: 'texto' };
            } else {
              const listaAprovada = await aprovados();
              const nomeNaMeta = nomeDoModeloAprovado(d.modelo, unidade.prefixoModelos, unidade.prefixoMetaCurto, listaAprovada, d.variaveis.length);
              const naMeta = listaAprovada.get(nomeNaMeta);
              // o corpo aprovado na Meta tem de pedir exatamente as variáveis que a régua tem (senão a Meta recusa ou troca um valor por outro)
              const problema =
                naMeta !== undefined && naMeta !== null && naMeta !== d.variaveis.length
                  ? `na Meta pede ${naMeta} variável(is) e a régua tem ${d.variaveis.length}`
                  : undefined;
              via = { tipo: 'template', nome: nomeNaMeta, variaveis: d.variaveis, aprovado: naMeta !== undefined && !problema, problema };
              // o lembrete «sem pedido» (quem já confirmou) ainda não está aprovado na Meta: vai o ORIGINAL (com a pergunta, mas com data, endereço e mapa) — melhor que nenhum
              if (!via.aprovado && d.reserva) {
                const nomeReserva = nomeDoModeloAprovado(d.reserva.modelo, unidade.prefixoModelos, unidade.prefixoMetaCurto, listaAprovada, d.reserva.variaveis.length);
                const naMetaReserva = listaAprovada.get(nomeReserva);
                if (naMetaReserva !== undefined && (naMetaReserva === null || naMetaReserva === d.reserva.variaveis.length)) {
                  via = { tipo: 'template', nome: nomeReserva, variaveis: d.reserva.variaveis, aprovado: true, motivo: `o «sem pedido» (${nomeNaMeta}) ainda não está aprovado: vai o lembrete original` };
                  usouReserva = true;
                }
              }
            }
          } catch (err) {
            logger.warn({ err: String(err), caixa, conversa: c.id, regra: d.regra }, `${ID_REGUA}: não consegui conferir a janela de 24 h/os templates — não mando agora`);
            if (modo === 'ligado') continue;
            avisos += '\n\n⚠️ Não consegui conferir a janela de 24 h/os templates agora (no ligado, esperaria o próximo ciclo).';
            nota = notaDoSeco(d) + avisos;
            texto = nota;
          }
          const dEnvio: Disparo = usouReserva && d.reserva ? { ...d, modelo: d.reserva.modelo, texto: d.reserva.texto, variaveis: d.reserva.variaveis } : d;
          if (via && modo === 'seco') {
            nota = notaDoSeco(dEnvio, via) + avisos;
            texto = nota;
          } else if (via?.tipo === 'template') {
            if (via.aprovado) {
              if (usouReserva) texto = dEnvio.texto as string;
              template = { nome: via.nome, idioma: IDIOMA_TEMPLATE, variaveis: via.variaveis };
            } else {
              // sem template aprovado não há o que mandar: uma nota por chave (o envio segue possível nos próximos ciclos, quando aprovar)
              regra = `${d.regra}${SUFIXO_SEM_TEMPLATE}`;
              if (feitosDaConversa.has(`${regra}|${d.chave}`)) continue;
              semTemplate = true;
              privada = true;
              texto = `🤖 Régua «${d.regra}»: template ${via.nome} ${via.problema ?? 'ainda não aprovado na Meta'} — não enviei`;
            }
          }
        }
        // UM CÉREBRO SÓ: antes de falar com o paciente, o portão confere o estado REAL (conversa, agenda, o que o sistema já mandou). Só o envio real passa por ele
        // (régua ligada, mensagem ao paciente). SECO: registra o que faria e o envio segue igual. LIGADO: aplica (calar / texto da Sofia / template coerente).
        let textoDoCerebro = false;
        let coberturaDoReengajamento = false;
        const chaveDoCerebro = `${caixa}|${c.id}|${d.regra}|${d.chave}`;
        // a Sofia não deu texto (passou para a equipe, falhou): não pede de novo a cada ciclo (um modelo de linguagem por pedido) — espera `ESPERA_DO_TEXTO_DA_SOFIA_MS`
        if (deps.cerebro && deps.cerebro.estado === 'ligado' && modo === 'ligado' && (esperaDoCerebro.get(chaveDoCerebro) ?? 0) > agora.getTime()) continue;
        const porta = deps.cerebro;
        const vaiAoPortao = !!porta && porta.estado !== 'desligado' && modo === 'ligado' && !faltou && !d.interna && !seguradaNoKommo && !semTemplate;
        // teto de leituras da conversa por ciclo (2 chamadas ao Chatwoot cada): o excedente fica para o próximo ciclo (a regra expira só horas depois)
        // (lembrete de consulta fica FORA do teto: nunca espera por causa de outras conversas — o prazo dele é curto; ele nem conta nas leituras)
        const ehLembrete = categoriaDaRegra(d.regra, d.texto) === 'lembrete';
        if (vaiAoPortao && !ehLembrete && porta!.estado === 'ligado' && leiturasDoCerebro >= MAX_LEITURAS_DO_CEREBRO_POR_CICLO) continue;
        // A ETIQUETA DO CONTATO (`ia-pausada`, `sem-follow-up`, `nao-perturbar`, posta na importação ou à mão no contato): a régua só lia a da conversa. Vale para o que a etiqueta da
        // conversa já segura (retomada, encerramento, rotinas); o lembrete de consulta, o Pix do sinal, a alta e o pós-atendimento seguem (são serviço do que o paciente marcou).
        // Conferida DEPOIS de todos os portões que seguram sem registrar (teto do dia, SAIR, teto de mensagens, caixa parada, espera e teto de leituras do cérebro): o que eles seguram a cada ciclo
        // (o cérebro relê por 12 h quem calou) não pode gastar o teto de leituras de contato e deixar o resto da caixa sem leitura. Vale no seco também (o seco não deve «enviar» o que o ligado seguraria). Não deu para ler / teto de leituras = não manda neste ciclo (lado seguro: a regra vive horas).
        if ((falaComOPaciente || retomadaAoPaciente) && deps.etiquetasDoContato && c.contatoId) {
          const v = await conferirEtiquetasDoContato({ chave: `${caixa}|${c.contatoId}`, contatoId: c.contatoId, ler: deps.etiquetasDoContato, memoria: memoriaDosContatos, leituras: leiturasDeContato, agora: agora.getTime(), validadeDoLivreMs: validadeDoLivre(SWEEP_MS) });
          if (v.tipo === 'segura') {
            resumo.noContato++;
            if (notarCandidato(`contato|${slug}|${caixa}|${c.id}|${d.regra}|${d.chave}`)) logger.info({ caixa, slug, conversa: c.id, contato: c.contatoId, regra: d.regra, modo }, `${ID_REGUA}: degrau barrado — o contato tem a etiqueta «${v.etiqueta}»`);
            continue;
          }
          if (v.tipo === 'sem-leitura') {
            // uma linha por ciclo (numa queda do Chatwoot seriam centenas): o resto fica só na contagem
            if (resumo.contatoSemLeitura++ === 0) logger.warn({ caixa, slug, conversa: c.id, contato: c.contatoId, regra: d.regra, modo }, `${ID_REGUA}: retomada/rotina espera o próximo ciclo — ${v.motivo}`);
            continue;
          }
        }
        if (vaiAoPortao && porta) {
          if (!ehLembrete) leiturasDoCerebro++;
          const r = await passarPeloPortao(porta, { caixa, conversa: c.id, regra: d.regra, chave: d.chave, texto: d.texto, foraDaJanela: !!template, obrigatorios: ruaDaUnidade(slug), prazoAte: d.limite ?? null, gastarAdaptacao: () => adaptacoesDoCiclo++ < MAX_ADAPTACOES_POR_CICLO });
          if (r && r.modo === 'ligado') {
            const v = r.veredito;
            if (v.tipo === 'calar') {
              resumo.cerebroCalou++;
              // calada: só relê depois de `RELEITURA_DA_CALADA_MS` (não relê 2× a conversa a cada ciclo por 12 h)
              if (esperaDoCerebro.size > 5_000) esperaDoCerebro.clear();
              esperaDoCerebro.set(chaveDoCerebro, agora.getTime() + RELEITURA_DA_CALADA_MS);
              continue;
            }
            if (v.tipo === 'adaptar' && v.via === 'sofia') {
              // sem texto da Sofia (desligada, falhou, quis passar para a equipe, teto do ciclo) o texto pronto NÃO sai: espera o próximo ciclo
              // lembrete de consulta NUNCA deixa de sair: sem o texto da Sofia (ou sem os dados dele) vai o pronto
              if (!r.textoNovo && v.semTexto === 'pronto') {
                // segue com o texto pronto
              } else if (!r.textoNovo) {
                resumo.cerebroCalou++;
                if (esperaDoCerebro.size > 5_000) esperaDoCerebro.clear();
                esperaDoCerebro.set(chaveDoCerebro, agora.getTime() + ESPERA_DO_TEXTO_DA_SOFIA_MS);
                continue;
              } else {
                texto = r.textoNovo!;
                template = undefined;
                textoDoCerebro = true;
                resumo.cerebroAdaptou++;
              }
            } else if (v.tipo === 'adaptar' && v.via === 'template') {
              // o reengajamento no lugar do encerramento respeita o que a clínica desligou («Robôs») e a etiqueta que segura a régua
              const novo = ajustes.desligados.has('followup-48h') || c.etiquetas.includes('sem-follow-up') ? null : await reengajamentoNoLugar(c, unidade, aprovados).catch(() => null);
              if (!novo) {
                resumo.cerebroCalou++;
                if (esperaDoCerebro.size > 5_000) esperaDoCerebro.clear();
                esperaDoCerebro.set(chaveDoCerebro, agora.getTime() + RELEITURA_DA_CALADA_MS);
                continue;
              }
              template = novo.template;
              texto = novo.texto;
              resumo.cerebroAdaptou++;
              coberturaDoReengajamento = true; // gravada DEPOIS que o envio der certo
            }
          }
        }
        // ÚLTIMO PORTÃO (fase 2a, 14/12): a decisão é da listagem do início do ciclo e o portão da Sofia pode ter levado segundos escrevendo. Antes de mandar ao
        // paciente (não lembrete de consulta), relê AGORA: o paciente escreveu? pediu SAIR? a equipe pausou / pôs «não perturbar»? a automação foi desligada?
        // Não deu para reler = não manda neste ciclo (a regra expira só horas depois).
        if (modo === 'ligado' && !privada && !ehLembrete) {
          let segurar: string | null;
          try {
            const [pacienteAgora, sairEm, etiquetasAgora] = await Promise.all([
              deps.chat.ultimaDoPaciente(c.id),
              // o SAIR do histórico já foi lido neste ciclo (acima): reaproveita; um SAIR que chegou agora cai em «o paciente escreveu depois da decisão»
              pedidosDeSair.get(c.id) ?? (deps.pediuSair ? deps.pediuSair(c) : Promise.resolve(null)),
              deps.chat.etiquetasDe ? deps.chat.etiquetasDe(c.id) : Promise.resolve(c.etiquetas),
            ]);
            const ligada = (idAutomacao ? estadoDaRotina(idAutomacao) : modoDaCaixa) === 'ligado';
            // etiqueta (ia-pausada entra sozinha quando a equipe fala) só segura retomada/encerramento: o Pix do sinal da consulta que a atendente marcou tem de sair
            const etiquetasQueContam = retomadaAoPaciente ? etiquetasAgora : [];
            segurar = motivoParaSegurarNoEnvio({ limite: c.ultima?.criadaEm ?? agora, pacienteAgora, sairEm: retomadaAoPaciente ? sairEm : null, etiquetas: etiquetasQueContam, ligada });
          } catch (err) {
            segurar = `não consegui reler a conversa (${String(err).slice(0, 120)})`;
          }
          if (segurar) {
            logger.info({ caixa, slug, conversa: c.id, regra: d.regra, motivo: segurar }, `${ID_REGUA}: degrau segurado na hora do envio — ${segurar}`);
            continue;
          }
        }
        const novo = await armazem.registrar({ caixa, conversationId: c.id, regra, chave: d.chave, modo, texto: template ? `[template ${template.nome}] ${texto}` : textoDoCerebro ? `[${ID_UM_CEREBRO}] ${texto}` : texto });
        if (!novo) continue;
        if (comTeto && !seguradaNoKommo && !semTemplate) enviadasHoje.set(idAutomacao!, (enviadasHoje.get(idAutomacao!) ?? 0) + 1);
        // a mensagem cita os outros horários do mesmo dia: o lembrete deles seria a MESMA mensagem outra vez, então a regra também é dada como feita para eles
        // (e só quando o texto é o PRONTO: o que a Sofia escreve no lugar dele não cita os outros horários, então eles ainda podem ter o seu lembrete)
        // (só quando a mensagem é a de verdade: a nota de «falta campo»/«sem template»/«no Kommo» não avisou ninguém de nada)
        const cobertas: string[] = []; // só as que ESTA chamada registrou (as que já existiam são de outra mensagem e ficam)
        if (d.cobre && !faltou && !semTemplate && !seguradaNoKommo && !d.interna && !textoDoCerebro) {
          for (const ch of d.cobre) {
            try {
              if (await armazem.registrar({ caixa, conversationId: c.id, regra, chave: ch, modo: 'coberto', texto: `coberto pela mensagem de ${d.chave}` })) cobertas.push(ch);
            } catch (err) {
              logger.warn({ err: String(err), caixa, conversa: c.id, regra: d.regra, chave: ch }, `${ID_REGUA}: não consegui registrar o horário coberto — o lembrete dele pode sair também`);
            }
          }
        }
        // as rotinas e alertas novos em SECO só REGISTRAM (a medição fica em `chatwoot_regua_disparo`): nenhuma nota privada em conversa real,
        // e por isso também não gastam o teto de escritas do ciclo (os lembretes de consulta, de prazo curto, não esperam por elas)
        const soRegistro = modo === 'seco' && !!idAutomacao;
        if (!soRegistro) mensagens++;
        try {
          if (!soRegistro) await deps.chat.mensagem(c.id, texto, privada, template);
          // o reengajamento saiu no lugar do encerramento: a regra dele não manda o mesmo recado de novo (só depois de o envio dar certo)
          if (coberturaDoReengajamento) await armazem.registrar({ caixa, conversationId: c.id, regra: 'followup-48h', chave: d.chave, modo: 'coberto', texto: `coberto pelo reengajamento mandado no lugar de ${d.regra}` }).catch(() => false);
          if (faltou) resumo.faltando++;
          else if (seguradaNoKommo) resumo.noKommo++;
          else if (semTemplate) resumo.semTemplate++;
          else {
            resumo.disparos++;
            if (template) resumo.comTemplate++;
          }
          if (!soRegistro) await deps.pausa(PAUSA_ENTRE_ESCRITAS_MS);
        } catch (err) {
          resumo.falhas++;
          const status = statusDoErro(err);
          // seco e nota: tenta de novo no próximo ciclo. Ligado: só desfaz se o Chatwoot RECUSOU (4xx); sem resposta pode ter ido.
          if (modo === 'seco' || semTemplate || (status !== undefined && status >= 400 && status < 500)) {
            await armazem.desfazer(c.id, regra, d.chave, caixa).catch(() => undefined);
            for (const ch of cobertas) await armazem.desfazer(c.id, regra, ch, caixa).catch(() => undefined);
          }
          // reengajamento mandado no lugar do encerramento e o envio ficou SEM RESPOSTA (5xx/timeout: pode ter ido): a cobertura vale mesmo assim, senão o paciente recebe os dois
          if (coberturaDoReengajamento && modo === 'ligado' && !semTemplate && !(status !== undefined && status >= 400 && status < 500)) {
            await armazem.registrar({ caixa, conversationId: c.id, regra: 'followup-48h', chave: d.chave, modo: 'coberto', texto: `coberto pelo reengajamento mandado no lugar de ${d.regra} (envio sem resposta)` }).catch(() => false);
          }
          logger.warn({ err: String(err), caixa, conversa: c.id, regra: d.regra, modo, template: template?.nome }, `${ID_REGUA}: não consegui ${privada ? 'deixar a nota' : 'mandar a mensagem'}`);
          continue;
        }
        if (modo === 'ligado' && d.interna) {
          try {
            await executarInterna(deps.chat, c, d.interna, { gerente: GERENTE_DA_CAIXA[caixa], avisarGerente: deps.avisarGerente, unidade: unidade.nome, avisarTelegram: deps.avisarTelegram, texto: d.texto ?? undefined, chave: d.chave });
          } catch (err) {
            resumo.falhas++;
            logger.warn({ err: String(err), caixa, conversa: c.id, regra: d.regra }, `${ID_REGUA}: nota deixada, mas a ação interna falhou`);
          }
        }
      }
      // sinal interno: não é mensagem ao paciente
      const et = etiquetas < MAX_ETIQUETAS_POR_CICLO ? decidirEtiquetaCelular(c, slug) : null;
      if (et) {
        const lista = et === 'por' ? [...c.etiquetas, ETIQUETA_CELULAR] : c.etiquetas.filter((x) => x !== ETIQUETA_CELULAR);
        etiquetas++;
        try {
          await deps.chat.etiquetas(c.id, lista);
          resumo.etiquetas++;
          await deps.pausa(PAUSA_ENTRE_ESCRITAS_MS);
        } catch (err) {
          resumo.falhas++;
          logger.warn({ err: String(err), caixa, conversa: c.id }, `${ID_REGUA}: não consegui mexer na etiqueta ${ETIQUETA_CELULAR}`);
        }
      }
    } catch (err) {
      resumo.falhas++;
      logger.warn({ err: String(err), caixa, conversa: c.id }, `${ID_REGUA}: falhou numa conversa — sigo com as outras`);
    }
  }
  resumo.leiturasContato = leiturasDeContato.feitas;
  const seguidos = anotarCicloSemLeitura(semLeituraSeguidos, caixa, resumo.contatoSemLeitura);
  if (seguidos !== null) logger.warn({ slug, caixa, ciclosSeguidos: seguidos, contatoSemLeitura: resumo.contatoSemLeitura }, `${PREFIXO_DO_AVISO_SEM_LEITURA}: ${seguidos} ciclos seguidos sem conseguir ler as etiquetas do contato — retomada e rotinas desta caixa estão paradas`);
  logger.info({ slug, caixa, modo: modoDaCaixa, ...resumo }, `${ID_REGUA}: ciclo`);
  return resumo;
}

// ── liga/desliga ───────────────────────────────────────────────────────────────────────────────────

/** As portas da franquia (Spine) da unidade para a rotina de aniversário. */
function depsDaFranquia(unit: Parameters<typeof searchClients>[0]): DepsDoAniversario {
  return {
    async buscar(nome) {
      const r = await searchClients(unit, nome, 20);
      return r.ok && r.data ? r.data.clients : null;
    },
    async ficha(id) {
      const r = await fichaDoPaciente(unit, id);
      return r.ok && r.data ? { birthdate: r.data.ficha.birthdate, status: r.data.ficha.status } : null;
    },
    dormir: (ms) => new Promise((ok) => setTimeout(ok, ms)),
  };
}

/** O leitor das etiquetas do contato da régua: leitura de FUNDO (`baixa: true`, passa pelo freio do Chatwoot) e conta própria no log (`regua-contato`, não `pausa-do-contato`). Lança se não deu para ler. */
export const etiquetasDoContatoDaRegua = (ctx: ContextoChatwoot) => async (contatoId: number): Promise<string[]> => {
  const r = (await chamar(ctx, 'GET', `contacts/${contatoId}/labels`, { baixa: true, origem: 'regua-contato' })) as { payload?: unknown } | null;
  if (!r || !Array.isArray(r.payload)) throw new Error(`não consegui ler as etiquetas do contato ${contatoId}`);
  return r.payload.map(String);
};
export const estadoDaRegua = (slug: string): Estado => estadoDaAutomacao(slug, ID_REGUA, process.env.CHATWOOT_REGUA_SLUGS);

let timer: NodeJS.Timeout | null = null;
let primeira: NodeJS.Timeout | null = null;
let rodando = false;

/**
 * O Chatwoot da CAIXA: cada clínica tem a sua conta, e a caixa sabe de que conta é. Caixa sem conta própria (Parauapebas, e toda caixa que mora
 * na conta de sempre) usa o contexto que veio — o mesmo objeto, as mesmas chamadas, na mesma ordem.
 */
export function chatDaCaixa(ctx: ContextoChatwoot, caixa: number): Chat | null {
  const c = contextoDaCaixa(ctx, caixa);
  return c ? chatDoChatwoot(c) : null; // null = caixa de nenhuma unidade configurada ou unidade sem conta válida: RECUSA, não chama o Chatwoot
}

/**
 * O que a régua precisa saber da unidade (nome, Pix, valor antecipado, textos e prefixo dos modelos DESTA unidade). Uma função só: o ciclo da régua e o
 * preenchimento do modelo mandado à mão pela atendente usam a MESMA montagem, para nunca divergirem.
 */
export function dadosDaUnidadeDaRegua(unit: Parameters<typeof precosDaConsulta>[0] & { name: string; pixKey: string | null } & FlagsDePagamento & Partial<Pick<Unit, 'businessHoursTimezone' | 'spineTimezone'>>, slug: string, caixa: number | null): DadosDaUnidade {
  const curto = caixa ? prefixoCurtoDaCaixa(caixa) : prefixoCurtoDaUnidade(slug);
  return {
    nome: unit.name,
    pixKey: unit.pixKey,
    valorAntecipado: precosDaConsulta(unit)?.antecipado ?? null,
    valorNoDia: precosDaConsulta(unit)?.noDia ?? null,
    // textos e prefixo dos modelos DESTA unidade (configuração por unidade); Parauapebas: idênticos aos de sempre
    textos: textosDoSlug(slug),
    // com a caixa, o prefixo é o DELA (os modelos moram na WABA da caixa: o 0153 não é a WABA do 5883); sem ela ou sem prefixo próprio, o da unidade, como sempre
    prefixoModelos: (caixa ? prefixoDaCaixa(caixa) : undefined) ?? configDaUnidade(slug)?.prefixoModelos,
    // os modelos criados pela Kapso (`imp_<chave>_<sufixo>`): só se a unidade tem o curto escrito na configuração; caixa com prefixo próprio não herda o curto da unidade
    ...(curto ? { prefixoMetaCurto: curto } : {}),
    // unidade que só recebe no dia: a régua não cobra Pix (nenhuma outra unidade muda: o campo só aparece quando é verdade)
    ...(unidadeSemAntecipado(unit) ? { semAntecipado: true } : {}),
    // a janela de envio: o fuso da unidade (Boa Vista é UTC−4) e, se ela escreveu `unit_chatwoot.regua_janela`, a de follow-up/resgate dela (rede da Suzanne: seg–sex 07–21 h, sem feriado)
    janelas: janelasDaUnidade(fusoDaUnidade(unit), configDaUnidade(slug)?.reguaJanela),
  };
}

async function varrer(ctx: ContextoChatwoot): Promise<void> {
  if (rodando) return;
  rodando = true;
  try {
    const banco = bancoDosRobos();
    const deps: Omit<DepsDoCiclo, 'chat'> = {
      armazem: armazemDoBanco(),
      pausa: (ms) => new Promise((r) => setTimeout(r, ms)),
      ajustes: (slug) => ajustesDaUnidade(banco, slug),
      estadoDaRotina: (slug, id) => estadoDaAutomacao(slug, id, process.env[automacaoPorId(id)?.chave ?? '']),
      fatos: (slug, ids, agora) => fatosDoBanco(slug, ids, agora),
      avisarTelegram: (texto) => enviarTelegram(texto),
    };
    for (const [caixaTxt, slug] of Object.entries(CAIXAS_REGUA)) {
      const modo = estadoDaRegua(slug);
      if (modo === 'desligado') continue;
      try {
        const unit = await prisma.unit.findUnique({ where: { slug } });
        if (!unit) {
          logger.warn({ slug }, `${ID_REGUA}: unidade não encontrada`);
          continue;
        }
        const unidade = dadosDaUnidadeDaRegua(unit, slug, Number(caixaTxt));
        const kommo = kommoDaRegua(unit);
        const chat = chatDaCaixa(ctx, Number(caixaTxt));
        if (!chat) {
          logger.warn({ slug, caixa: caixaTxt }, `${ID_REGUA}: a caixa ${caixaTxt} não tem conta do Chatwoot válida (unidade desconhecida ou token ausente) — pulo, sem chamar o Chatwoot`);
          continue;
        }
        const conta = contextoDaCaixa(ctx, Number(caixaTxt))?.conta?.conta;
        const aniversariantes = unit.spineEnabled && unit.spineToken ? (s: string, conversas: ConversaRegua[], agora: Date) => aniversariantesDaFranquia(depsDaFranquia(unit), s, conversas, agora) : undefined;
        const ctxDaCaixa = contextoDaCaixa(ctx, Number(caixaTxt));
        const pediuSair = ctxDaCaixa ? (cv: ConversaRegua) => ultimoPedidoDeSaidaDoContato(ctxDaCaixa, cv.id, cv.contatoId ?? null, 3) : undefined;
        // a caixa NÃO entrega (CRM_CAIXAS_SEM_ENVIO, ou o detector «N saídas seguidas sem id do WhatsApp»)? Só no ligado: no papel a régua só deixa nota.
        const semEntrega = modo === 'ligado' && ctxDaCaixa ? await caixaSemEntrega(ctxDaCaixa, Number(caixaTxt), CAIXAS_CLOUD.has(Number(caixaTxt)), { memoria: memoriaNoBanco(), detector: estadoDaAutomacao(slug, 'chatwoot-regua-detecta-caixa-parada', process.env.CHATWOOT_REGUA_DETECTA_CAIXA_PARADA_SLUGS) !== 'desligado' }) : null;
        const caixaParada: DepsDoCiclo['caixaParada'] = semEntrega?.parada
          ? { motivo: semEntrega.motivo ?? 'sem-id', nota: portasDaNota(ctx, slug, Number(caixaTxt)) }
          : undefined;
        if (semEntrega?.parada) {
          logger.warn({ slug, caixa: Number(caixaTxt), motivo: semEntrega.motivo, saidasSemId: semEntrega.n, desde: semEntrega.desde ? new Date(semEntrega.desde).toISOString() : null }, `${ID_REGUA}: a caixa ${caixaTxt} NÃO entrega mensagem — a régua não fala por ela`);
        }
        // leitura das etiquetas do CONTATO própria da régua (trabalho de FUNDO, pelo freio, com origem `regua-contato`); `CHATWOOT_PAUSA_DO_CONTATO=0` desliga aqui também
        const etiquetasDoContato = ctxDaCaixa && pausaDoContatoLigada() ? etiquetasDoContatoDaRegua(ctxDaCaixa) : undefined;
        await cicloDaCaixa({ ...deps, caixaParada, chat, kommo, aniversariantes, pediuSair, etiquetasDoContato, cerebro: ctxDaCaixa ? portaDoCerebro({ slug, caixa: Number(caixaTxt), ctx: ctxDaCaixa, robos: () => robosDaContaDaRegua(ctxDaCaixa), valores: [unidade.valorAntecipado, unidade.valorNoDia].filter((v): v is number => typeof v === 'number') }) : undefined, avisarGerente: avisoDaGerente(slug) ?? avisoDaGerenteDoBanco(slug, Number(caixaTxt), conta) }, Number(caixaTxt), slug, modo, unidade, new Date());
      } catch (err) {
        logger.warn({ err: String(err), slug }, `${ID_REGUA}: ciclo falhou — tento no próximo`);
      }
    }
  } finally {
    rodando = false;
  }
}

export function startChatwootReguaWorker(): void {
  if (timer) return;
  const conta = contaChatwootDoAmbiente();
  if (!conta) {
    logger.info(`${ID_REGUA}: sem CHATWOOT_API_TOKEN/CHATWOOT_CONTA_ID — worker não sobe`);
    return;
  }
  const ctx = criarContextoChatwoot(conta);
  primeira = setTimeout(() => void varrer(ctx), PRIMEIRA_VARREDURA_MS);
  timer = setInterval(() => void varrer(ctx), SWEEP_MS);
  logger.info(`${ID_REGUA}: worker iniciado`);
}

export function stopChatwootReguaWorker(): void {
  if (primeira) clearTimeout(primeira);
  if (timer) clearInterval(timer);
  primeira = null;
  timer = null;
}
