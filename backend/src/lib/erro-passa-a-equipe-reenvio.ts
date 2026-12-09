/**
 * REENVIO DO ALERTA «paciente aguardando a equipe» que a Evolution recusou (chave `erro-passa-a-equipe-avisa-grupo`, erro-passa-a-equipe-aviso.ts).
 *
 * O BURACO: o alerta nasce quando a IA não respondeu e a passagem foi calada. Se a Evolution recusa o envio (instância desconectada, grupo errado), a marca
 * fica `pendente` — mas a IA já está PAUSADA no cartão, então não há «próxima queda» para tentar de novo. Sem esta varredura o paciente fica sem resposta E o
 * grupo sem aviso, até alguém abrir o cartão por conta própria. Mesmo desenho do «marcou» (`reenviarMarcouPendentes`): o vigia de 15 min varre as marcas
 * `pendente` com o prefixo `aviso-falha-grupo:` e manda de novo.
 *
 * QUANDO REENVIA (todas as condições; qualquer uma falhando, não manda):
 *  - a chave está LIGADA para a unidade (seco/desligado: a marca fica e envelhece), a unidade está ativa e tem destino e instância;
 *  - a marca tem menos de `IDADE_MAXIMA_DO_REENVIO_MS` (alerta velho não ajuda: o texto diz «passou às HH:MM» e a equipe já teve tempo de ver o cartão);
 *  - ainda restam tentativas (`MAX_REENVIOS`, contadas em `payload.tentativas` por `pegar`: cada REABERTURA da marca, da varredura ou de uma queda nova no mesmo cartão e
 *    janela, soma uma; a desistência anterior zera): destino que nunca aceita não é martelado para sempre;
 *  - o grupo NÃO foi tocado por este cartão depois da passagem (dedupe): nem por outro alerta da falha na janela de 2 h (`houveRecente`, uma queda nova que saiu depois
 *    da recusa) nem pelo alerta de 15 min (`alerta-sem-resposta-grupo`, #710: marca `card_alert` com data ≥ a da passagem; ele ignora marca pendente e sai primeiro).
 *    Lido ANTES de pegar a marca (depois de pega ela mesma contaria) e de novo depois da leitura do Kommo, que é lenta;
 *  - NINGUÉM respondeu o paciente depois da passagem: na conversa oficial do Kommo (a mesma que o alerta de 15 min usa) NÃO há nenhuma mensagem de SAÍDA (equipe, Sofia ou
 *    robô) depois do nascimento da marca — mesmo que o paciente tenha escrito de novo depois dela, o alerta («ainda não teve resposta») seria falso — E há fala do paciente
 *    sem resposta que não é só um «ok/obrigado». Se a conversa não pôde ser lida, não manda agora e tenta na próxima varredura (não se afirma «sem resposta» no escuro;
 *    a idade máxima encerra a fila).
 *
 * O QUE SOBRA NÃO SAI E TERMINA `desistido` (a varredura olha as marcas das últimas 24 h; com o vigia parado por mais que isso o pendente sai da consulta e fica como
 * está), com o motivo em `payload.motivo`: `velho`, `tentativas`, `equipe_respondeu`,
 * `outro_aviso`, `sem_texto` (marca de antes do reenvio, que não guardava o texto), `sem_cartao`.
 *
 * RESIDUAL ASSUMIDO: o dedupe contra o alerta de 15 min é lido antes do `pegar`, não dentro dele. Se os dois vigias rodarem perto um do outro, o grupo pode receber os dois
 * alertas deste cartão (um «aguardando a equipe» e um «aguardando resposta»): o alerta de 15 min só grava a marca dele DEPOIS de enviar
 * (`sem-resposta-grupo.ts`), então a janela chega a uns 15 s; o custo é uma mensagem a mais e fechar de vez exigiria reler
 * depois do envio, quando já não dá para desfazer.
 *
 * UMA VEZ SÓ: quem ganha o `pegar` (UPDATE condicional pendente→enviando) manda; dois processos ou duas varreduras nunca mandam a mesma marca. Recusou de novo:
 * volta a `pendente` e a unidade para nesta varredura (Evolution fora do ar não leva uma rajada). Sem resposta (`incerto`): pode ter saído, não repete.
 * Nunca lança. O texto reenviado é EXATAMENTE o que foi montado na queda (o aprovado, `MODELO_DO_ALERTA`), com a hora da passagem de verdade.
 */
import type { Unit } from '@prisma/client';
import { prisma } from './prisma.js';
import { logger } from './logger.js';
import { enviarPelaEvolutionComResultado, type ResultadoDoEnvio } from './alerta-whatsapp.js';
import {
  configDaEvolution,
  destinoDoAvisoClinica,
  marcadorNoBanco,
  type MarcaPendente,
  type Marcador,
} from './aviso-clinica-agendamento.js';
import {
  JANELA_DO_ALERTA_MS,
  PREFIXO_DA_MARCA_DA_FALHA,
  estadoDoAvisoDaFalha,
  prefixoDaMarcaDoAviso,
} from './erro-passa-a-equipe-aviso.js';
import { MENSAGENS_LIDAS, esperaDoPaciente, soAgradecimento } from './sem-resposta-worker.js';
import { REGRA_SEM_RESPOSTA_GRUPO } from './sem-resposta-grupo.js';
import { marcadoEm } from './aviso-dedupe.js';
import { createKommoClient } from '../services/kommo.service.js';
import { mensagensOficiais, type MensagemOficial } from '../services/kommo-talks.service.js';
import type { Estado } from './automacoes-estado.js';

/**
 * Passada esta idade o alerta não é mais reenviado. É a janela do alerta (2 h): dali em diante uma queda nova do mesmo cartão já teria direito a alerta novo,
 * e «a Sofia passou esta conversa às HH:MM» deixou de ser notícia. Uma Evolution fora por mais que isso perde o alerta (registrado como `velho`).
 */
export const IDADE_MAXIMA_DO_REENVIO_MS = JANELA_DO_ALERTA_MS;
/** Quantas vezes a varredura tenta de novo uma marca (cada uma custa uma chamada à Evolution). No ritmo de 15 min são ~1h30. */
export const MAX_REENVIOS = 6;
/** No máximo isto de envios por varredura (cada um pode levar 15 s e a varredura do vigia espera por esta função). */
const MAX_ENVIOS_POR_VARREDURA = 10;
/** Uma mensagem de saída só vale como «respondeu depois da passagem» se vier mais de isto depois do nascimento da marca (relógios do Kommo e do banco não são o mesmo). */
const FOLGA_DE_RELOGIO_MS = 5_000;
/** No máximo isto de conversas do Kommo lidas por varredura: com o Kommo lento a varredura não segura o resto do vigia (a lista inteira são até 50 marcas). */
const MAX_LEITURAS_POR_VARREDURA = 15;
/** Quanto do passado a consulta enxerga: além da idade máxima, para poder ENCERRAR (desistido) o que envelheceu em vez de deixá-lo `pendente` para sempre. */
const OLHAR_PARA_TRAS_MS = 24 * 60 * 60_000;

/** Com as credenciais do Kommo: sem elas `createKommoClient` lança e o reenvio nunca leria a conversa (o conserto inteiro ficaria parado em silêncio). */
type UnidadeDoReenvio = Pick<
  Unit,
  'id' | 'slug' | 'kommoSubdomain' | 'kommoAccessToken' | 'kommoSalesbotId' | 'kommoReplyFieldId' | 'kommoBypassSalesbot' | 'kommoSalesbotExecuteEnabled'
> & { isActive?: boolean };

/** A unidade INTEIRA (é o que `createKommoClient` precisa para ler a conversa oficial; o «marcou» podia carregar menos porque não fala com o Kommo). */
export const carregarUnidadeDoReenvio = (id: string): Promise<UnidadeDoReenvio | null> => prisma.unit.findUnique({ where: { id } });

export interface DepsDoReenvioDaFalha {
  env?: Partial<NodeJS.ProcessEnv>;
  marcador?: Marcador;
  enviar?: (a: { url: string; header: string; valor: string; numero: string; texto: string }) => Promise<ResultadoDoEnvio>;
  agora?: () => Date;
  /** Estado da chave na unidade (teste). */
  estado?: (slug: string) => Estado;
  unidade?: (unitId: string) => Promise<UnidadeDoReenvio | null>;
  /** A conversa oficial do Kommo do cartão. null (ou lançar) = não consegui ler. */
  oficiais?: (unit: UnidadeDoReenvio, leadId: number) => Promise<MensagemOficial[] | null>;
  /** Quando o alerta de 15 min (`alerta-sem-resposta-grupo`, #710) tocou o grupo por este cartão (marca `card_alert`), ou null. Erro na leitura = null. */
  alertaSemRespostaEm?: (unit: UnidadeDoReenvio, leadId: number) => Promise<Date | null>;
}

export interface ResumoDoReenvio {
  /** quantas marcas pendentes a consulta devolveu */
  lidas: number;
  enviados: number;
  recusados: number;
  desistidos: number;
}

const tentativasDe = (p: MarcaPendente): number => (typeof p.payload.tentativas === 'number' ? p.payload.tentativas : Number(p.payload.tentativas) || 0);

/** Diz no log no máximo a cada 6 h por unidade e motivo: a varredura volta a cada 15 min, mas um problema que reaparece dias depois não pode ficar mudo. */
const REPETIR_AVISO_NO_LOG_MS = 6 * 60 * 60_000;
const jaDisseNoLog = new Map<string, number>();
function dizerUmaVez(unit: string, motivo: string, msg: string, agora: number): void {
  const k = `${unit}|${motivo}`;
  const antes = jaDisseNoLog.get(k);
  if (antes !== undefined && agora - antes < REPETIR_AVISO_NO_LOG_MS) return;
  jaDisseNoLog.set(k, agora);
  logger.warn({ unit }, msg);
}

/** Só teste. */
export function esquecerReenviosDaFalha(): void {
  jaDisseNoLog.clear();
}

/**
 * Reenvia os alertas da passagem calada que a Evolution recusou. Chamado a cada varredura do vigia de agendamento perdido (15 min), logo depois do
 * «marcou» pendente. Nunca lança.
 */
export async function reenviarAvisosDaFalhaPendentes(deps: DepsDoReenvioDaFalha = {}): Promise<ResumoDoReenvio> {
  const resumo: ResumoDoReenvio = { lidas: 0, enviados: 0, recusados: 0, desistidos: 0 };
  try {
    const env = deps.env ?? process.env;
    const marcador = deps.marcador ?? marcadorNoBanco;
    const carregar = deps.unidade ?? carregarUnidadeDoReenvio;
    const estadoDa = deps.estado ?? ((slug: string) => estadoDoAvisoDaFalha(slug, env.ERRO_PASSA_A_EQUIPE_AVISA_GRUPO_SLUGS));
    // Quem lança (credencial faltando, Kommo fora) cai no `catch` de quem chama e vale «não consegui ler».
    const oficiais = deps.oficiais ?? ((unit: UnidadeDoReenvio, leadId: number) => mensagensOficiais(createKommoClient(unit), leadId, MENSAGENS_LIDAS));
    const enviar = deps.enviar ?? enviarPelaEvolutionComResultado;
    const alertaSemRespostaEm = deps.alertaSemRespostaEm ?? ((unit: UnidadeDoReenvio, leadId: number) => marcadoEm(unit.id, leadId, REGRA_SEM_RESPOSTA_GRUPO));

    const lista = await marcador.pendentes(PREFIXO_DA_MARCA_DA_FALHA, OLHAR_PARA_TRAS_MS);
    resumo.lidas = lista.length;
    const recusouNaUnidade = new Set<string>();
    let envios = 0;
    let leituras = 0;

    for (const p of lista) {
      if (envios >= MAX_ENVIOS_POR_VARREDURA) break;
      let pegou = false;
      // O banco sempre devolve o nascimento da marca; sem ele não há como saber se o paciente foi atendido depois da passagem nem se outro alerta a cobre: não decide.
      if (!p.criadoEm) continue;
      const criadoEm = p.criadoEm;
      try {
        const unit = await carregar(p.unitId);
        const agora = (deps.agora ?? (() => new Date()))();
        const velho = agora.getTime() - criadoEm.getTime() > IDADE_MAXIMA_DO_REENVIO_MS;
        if (!unit) {
          // Unidade que sumiu: nada a mandar; o que envelheceu sai da fila (a consulta olha só as 50 mais antigas e não pode ficar presa a elas).
          if (velho) await marcador.concluir(p.id, 'desistido', 'velho');
          continue;
        }
        const ligada = unit.isActive !== false && estadoDa(unit.slug) === 'ligado'; // desligado ou só no papel: não manda
        const desistir = async (motivo: string, aviso: string, perdaDeVerdade: boolean): Promise<void> => {
          // `false` = a marca já não estava pendente (uma queda nova a reabriu no meio-tempo): nada foi desistido, nada se conta nem se registra.
          if ((await marcador.concluir(p.id, 'desistido', motivo)) === false) return;
          resumo.desistidos++;
          const campos = { unit: unit.slug, leadId: p.leadId, motivo, tentativas: tentativasDe(p) };
          const msg = `${PREFIXO_DA_MARCA_DA_FALHA}reenvio: ${aviso}`;
          // Só vira erro o que era devido e não saiu (a Evolution não aceitou por tempo demais: sinal de infraestrutura, mesmo que a equipe tenha atendido por conta própria); o resto é decisão certa.
          if (perdaDeVerdade) logger.error(campos, msg);
          else logger.info(campos, msg);
        };

        // 1. Envelheceu: sai da fila MESMO com a chave desligada (senão marcas de unidade desligada ocupariam as 50 vagas da consulta e esconderiam as das outras).
        if (velho) {
          await desistir('velho', 'o alerta ficou velho demais para reenviar — o grupo não recebeu este alerta', ligada);
          continue;
        }
        if (!ligada) continue; // a marca envelhece
        if (recusouNaUnidade.has(unit.id)) continue; // a Evolution da unidade acabou de recusar: espera a próxima varredura

        // 2. As outras condições que ENCERRAM a marca (não sai mais, e fica registrado por quê).
        if (tentativasDe(p) >= MAX_REENVIOS) {
          await desistir('tentativas', 'tentativas esgotadas — a Evolution não aceitou o alerta; o grupo não recebeu este alerta', true);
          continue;
        }
        const texto = typeof p.payload.texto === 'string' ? p.payload.texto : '';
        if (!texto) {
          await desistir('sem_texto', 'marca antiga, sem o texto guardado — não dá para reenviar', false);
          continue;
        }

        // 2. As condições que ADIAM (configuração; tenta de novo na próxima varredura).
        const destino = destinoDoAvisoClinica(unit.slug, env.AVISO_CLINICA_AGENDAMENTO_DESTINOS);
        const cfg = configDaEvolution(env);
        if (!destino || !cfg) {
          dizerUmaVez(unit.slug, 'config', `${PREFIXO_DA_MARCA_DA_FALHA}reenvio: a unidade ficou sem destino ou sem instância — não reenvio`, agora.getTime());
          continue;
        }
        const leadId = Number(p.leadId);
        if (!Number.isFinite(leadId) || leadId <= 0) {
          await desistir('sem_cartao', 'marca sem cartão válido — não dá para reenviar', false);
          continue;
        }

        // 3. Dedupe: o grupo já foi tocado por este cartão DEPOIS desta passagem? Dois alertas: o da falha (marca `aviso-falha-grupo:` de uma queda nova, que saiu depois da
        //    recusa) e o de 15 min (`alerta-sem-resposta-grupo`, #710, que ignora marca pendente e sai primeiro). Lido ANTES do `pegar`, senão a própria marca contaria; e
        //    de novo depois da leitura lenta do Kommo (ver 5).
        const jaTocouOGrupo = async (): Promise<boolean> => {
          if (await marcador.houveRecente(unit.id, p.leadId, prefixoDaMarcaDoAviso(unit.id, leadId), JANELA_DO_ALERTA_MS).catch(() => false)) return true;
          const quando = await alertaSemRespostaEm(unit, leadId).catch(() => null);
          return Boolean(quando && quando.getTime() >= criadoEm.getTime());
        };
        if (await jaTocouOGrupo()) {
          await desistir('outro_aviso', 'outro alerta deste cartão já tocou o grupo — o pendente está coberto', false);
          continue;
        }

        // 4. O cartão AINDA está sem resposta? Não se avisa a recepção de quem a equipe já atendeu.
        if (leituras >= MAX_LEITURAS_POR_VARREDURA) break; // o resto fica para a próxima varredura
        leituras++;
        let msgs: MensagemOficial[] | null = null;
        try {
          msgs = await oficiais(unit, leadId);
        } catch {
          msgs = null;
        }
        if (!msgs) {
          dizerUmaVez(unit.slug, 'leitura', `${PREFIXO_DA_MARCA_DA_FALHA}reenvio: não consegui ler a conversa oficial do cartão — não reenvio agora (tento na próxima varredura)`, agora.getTime());
          continue;
        }
        // A equipe (ou a Sofia, ou o robô) falou DEPOIS da passagem: o paciente foi atendido, mesmo que ele tenha escrito de novo depois (`esperaDoPaciente` só olha a
        // espera de agora, e o alerta diz «ainda não teve resposta»). Qualquer saída depois do nascimento da marca encerra.
        // Folga de relógio: o `em` vem do Kommo (segundos) e o nascimento da marca do banco; uma saída colada na passagem não é resposta a ela.
        const respondeuDepois = msgs.some((m) => m.direcao === 'saida' && m.em.getTime() > criadoEm.getTime() + FOLGA_DE_RELOGIO_MS);
        const espera = esperaDoPaciente(msgs);
        if (respondeuDepois || !espera || soAgradecimento(espera.textos)) {
          await desistir('equipe_respondeu', 'o paciente já foi respondido depois da passagem (ou só agradeceu) — não reenvio', false);
          continue;
        }

        // 5. Só UM chamador ganha a marca e manda. A leitura do Kommo foi lenta: confere o dedupe de novo, ainda com a marca pendente (pega, ela mesma contaria).
        if (await jaTocouOGrupo()) {
          await desistir('outro_aviso', 'outro alerta deste cartão tocou o grupo enquanto eu lia a conversa — o pendente está coberto', false);
          continue;
        }
        if (!(await marcador.pegar(p.id))) continue;
        pegou = true;
        envios++;
        const r = await enviar({ ...cfg, numero: destino, texto });
        if (r === 'ok') {
          await marcador.concluir(p.id, 'enviado');
          pegou = false;
          resumo.enviados++;
          logger.info({ unit: unit.slug, leadId }, `${PREFIXO_DA_MARCA_DA_FALHA}reenvio: alerta reenviado ao grupo da recepção`);
        } else if (r === 'recusado') {
          await marcador.concluir(p.id, 'pendente');
          pegou = false;
          resumo.recusados++;
          recusouNaUnidade.add(unit.id);
          logger.warn({ unit: unit.slug, leadId, tentativas: tentativasDe(p) + 1 }, `${PREFIXO_DA_MARCA_DA_FALHA}reenvio: a Evolution recusou de novo — a marca segue pendente`);
        } else {
          await marcador.concluir(p.id, 'incerto');
          pegou = false;
          logger.warn({ unit: unit.slug, leadId }, `${PREFIXO_DA_MARCA_DA_FALHA}reenvio: envio sem resposta — pode ter saído, não repito`);
        }
      } catch (err) {
        // Um pendente com problema não trava os outros; a marca que já tinha sido pega volta a pendente (nada provado enviado).
        logger.warn({ err: String(err), id: p.id }, `${PREFIXO_DA_MARCA_DA_FALHA}reenvio: falha ao reenviar um alerta pendente`);
        if (pegou) await marcador.concluir(p.id, 'pendente').catch(() => undefined);
      }
    }
    return resumo;
  } catch (err) {
    logger.warn({ err: String(err) }, `${PREFIXO_DA_MARCA_DA_FALHA}reenvio: falha ao varrer os alertas pendentes`);
    return resumo;
  }
}
