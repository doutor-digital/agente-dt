/**
 * ALERTA NO GRUPO DA RECEPÇÃO quando a IA não respondeu e a passagem à equipe foi CALADA (Salto, decisão do João de 09/12/2026).
 *
 * O buraco que fecha: com `erro-passa-a-equipe` LIGADA e `handoff-calado` LIGADA (Salto), a IA é pausada, a frase de passagem NÃO vai ao paciente
 * e o cartão ganha só uma NOTA (`NOTA_DA_FALHA_CALADA`, pausa-equipe.ts). O paciente fica sem resposta e ninguém é avisado de abrir o cartão: nota
 * em cartão não toca o celular de ninguém. Este alerta é o toque — uma mensagem curta no MESMO grupo de WhatsApp da recepção que já recebe o
 * `aviso-clinica-agendamento` (destino `AVISO_CLINICA_AGENDAMENTO_DESTINOS`, instância `AVISO_CLINICA_AGENDAMENTO_EVOLUTION_*`; é a mesma ligação do
 * alerta «Sofia parou» do CRM, chatwoot-sofia-parou.ts). Nada de envio novo: usa `enviarPelaEvolutionComResultado` e a marca do aviso à recepção.
 *
 * CHAVE `erro-passa-a-equipe-avisa-grupo` (por unidade; env `ERRO_PASSA_A_EQUIPE_AVISA_GRUPO_SLUGS`, padrão DESLIGADA, com «só no papel»):
 *  - `ligado`   → manda o alerta ao grupo, 1 vez por cartão a cada `JANELA_DO_ALERTA_MS`;
 *  - `seco`     → registra «mandaria» na tela «Só no papel» e NÃO manda; também registra quando `erro-passa-a-equipe` está só no papel (ver
 *                 `simularAlertaDaPassagem`), para o João ver o volume e o texto ANTES de ligar a passagem de verdade;
 *  - `desligado`→ nada.
 *
 * ONDE ENTRA: `travaAntesDeEnviar` (pausa-equipe.ts), logo DEPOIS de gravar a nota no cartão e só na passagem calada por falha da IA — a mesma
 * condição da nota. Não espera o envio (o turno não atrasa) e falha no alerta nunca derruba o turno nem desfaz a nota.
 *
 * QUANDO NÃO MANDA: chave desligada; em «só no papel»; unidade sem destino ou sem a instância configurada (diz no log, uma vez); no simulador da
 * clínica; e na repetição: o MESMO cartão não recebe um segundo alerta dentro de `JANELA_DO_ALERTA_MS`.
 *
 * JANELA DE 2 h POR CARTÃO. Depois da passagem a IA fica pausada, então as mensagens seguidas do paciente NÃO geram nova falha (nada de enxurrada).
 * O que pode repetir é a reativação automática (30 min depois do handoff, se a equipe não falou): se o modelo segue fora, o paciente que escreve de novo
 * cai na mesma passagem — sem janela seriam 2 alertas por hora para o mesmo paciente. 2 h é a mesma janela do alerta «Sofia parou» (ENTRE_AVISOS_MS):
 * a equipe é lembrada uma vez de duas em duas horas enquanto o paciente continua sem resposta, não a cada tentativa.
 *
 * COMO A JANELA É GUARDADA: (1) na memória do processo, com reserva síncrona (duas quedas ao mesmo tempo no mesmo processo mandam um só); (2) no banco, pela
 * LEITURA das marcas (`houveRecente`), que vale entre reinícios; (3) pelo ID da marca, que é `<prefixo><número da janela fixa de 2 h>`: dois processos que
 * decidam mandar na MESMA janela fixa colidem no id e o banco recusa o segundo. O que NÃO está garantido: na virada de uma janela fixa para a outra os dois
 * processos só se cruzam pela leitura (2), então dois processos que passem da leitura ao mesmo tempo, em cima da virada, podem mandar dois alertas — raro e
 * inofensivo (o grupo lê duas vezes o mesmo aviso). Antes do reenvio o id levava o milissegundo e o banco NUNCA recusava o segundo: a janela entre processos
 * dependia só da leitura (e este cabeçalho dizia o contrário).
 *
 * ENVIO RECUSADO PELA EVOLUTION (não saiu): a marca fica `pendente` e NÃO gasta a janela. Quem tenta de novo é a varredura `reenviarAvisosDaFalhaPendentes`
 * (erro-passa-a-equipe-reenvio.ts, no vigia de 15 min), porque a IA já está pausada no cartão: não há «próxima queda» para repetir o alerta. Uma queda NOVA do
 * mesmo cartão na mesma janela fixa também reabre a marca pendente (é a mesma marca) e manda.
 *
 * O QUE CADA MARCA SIGNIFICA (para contar): `enviado` = saiu; `incerto` = a Evolution conectou e não respondeu (pode ter saído; não repete); `pendente` = não saiu e
 * ainda vai ser tentado; `desistido` = não saiu e não vai mais sair (velho, tentativas esgotadas, a equipe já respondeu ou outro alerta cobriu; o motivo está em
 * `payload.motivo`); `enviando` = alguém está mandando agora. Quantos alertas SAÍRAM = marcas com id `aviso-falha-grupo:` e `estado = 'enviado'` (`incerto` é «talvez»).
 * A marca grava `origem` = esta chave (antes gravava a do aviso à recepção, e uma contagem por origem misturava as duas automações).
 *
 * CONTEÚDO: só o nome do cartão (primeiro nome, como no aviso à recepção), a hora da passagem NO FUSO DA UNIDADE e o link do cartão. Sem telefone, sem
 * fala do paciente, sem dado clínico — e sem admitir falha técnica (nada de «IA caiu», «erro», «falha»…): o teste trava isso na constante do texto.
 */
import type { Unit } from '@prisma/client';
import { logger } from './logger.js';
import { estadoDaAutomacao, type Estado } from './automacoes-estado.js';
import { enviarPelaEvolutionComResultado, type ResultadoDoEnvio } from './alerta-whatsapp.js';
import { registrarSimulacao } from './so-no-papel.js';
import {
  configDaEvolution,
  destinoDoAvisoClinica,
  linkDoCartao,
  marcadorNoBanco,
  PREFIXO_DA_MARCA_DA_FALHA,
  nomeDoContatoDaConversa,
  primeiraFonteComNome,
  primeiroNome,
  soDeGente,
  type Marcador,
} from './aviso-clinica-agendamento.js';
import { fusoDaUnidade, partesNoFuso } from './fuso.js';
import { emSimulacao } from '../simulacao/contexto.js';
import { createKommoClient } from '../services/kommo.service.js';

export const ID_AVISO_DA_FALHA_NO_GRUPO = 'erro-passa-a-equipe-avisa-grupo';

/** O prefixo `aviso-falha-grupo:` mora em aviso-clinica-agendamento.ts (o marcador compartilhado o usa); quem importa daqui continua achando. */
export { PREFIXO_DA_MARCA_DA_FALHA };

/**
 * O prefixo do id da marca que este alerta grava (`<prefixo><número da janela>`). É CONTRATO: o `alerta-sem-resposta-grupo` (sem-resposta-grupo.ts) lê a marca
 * por ele para não tocar o grupo duas vezes pelo mesmo paciente. Os dois lados usam esta função (e um teste liga os dois), então mudar o formato aqui
 * muda lá junto.
 */
export const prefixoDaMarcaDoAviso = (unitId: string, leadId: number | string): string => `${PREFIXO_DA_MARCA_DA_FALHA}${unitId}:${leadId}:`;

/** O id da marca: o prefixo do cartão + o NÚMERO DA JANELA FIXA de 2 h em que o alerta nasce (determinístico: dois processos na mesma janela colidem no banco). */
export const idDaMarcaDoAviso = (unitId: string, leadId: number | string, agora: Date): string =>
  `${prefixoDaMarcaDoAviso(unitId, leadId)}${Math.floor(agora.getTime() / JANELA_DO_ALERTA_MS)}`;

/** O mesmo cartão não recebe outro alerta dentro desta janela (justificativa no cabeçalho). */
export const JANELA_DO_ALERTA_MS = 2 * 60 * 60_000;

/** Quanto esperar o nome do cartão no Kommo antes de seguir sem ele: o alerta não pode ficar preso a um Kommo lento. */
const PRAZO_DO_NOME_MS = 5_000;

/**
 * O TEXTO DO ALERTA — o único lugar para trocar (o João aprova a redação). `{nome}`, `{hora}` e `{link}` são preenchidos por `textoDoAlerta`; a linha do
 * `{link}` some quando a unidade não tem cartão no Kommo. NÃO pode admitir falha técnica (o teste confere).
 */
export const MODELO_DO_ALERTA =
  '🔔 *Paciente aguardando a equipe*\n{nome}\nA Sofia passou esta conversa para vocês às {hora}. O paciente ainda não teve resposta.\nCartão: {link}';

export const SEM_NOME_NO_ALERTA = 'paciente (sem nome)';

export function textoDoAlerta(d: { nome: string | null | undefined; hora: string; link: string | null }): string {
  const nome = primeiroNome(d.nome) ?? SEM_NOME_NO_ALERTA;
  return MODELO_DO_ALERTA.split('\n')
    .filter((linha) => d.link || !linha.includes('{link}'))
    .join('\n')
    .replace('{nome}', () => nome)
    .replace('{hora}', () => d.hora)
    .replace('{link}', () => d.link ?? '');
}

/** «HH:MM» no fuso da unidade (o mesmo da agenda dela). */
export function horaNaUnidade(unit: Pick<Unit, 'businessHoursTimezone' | 'spineTimezone'>, agora: Date): string {
  const p = partesNoFuso(agora, fusoDaUnidade(unit));
  return `${String(p.hora).padStart(2, '0')}:${String(p.min).padStart(2, '0')}`;
}

export function estadoDoAvisoDaFalha(slug: string, raw: string | undefined = process.env.ERRO_PASSA_A_EQUIPE_AVISA_GRUPO_SLUGS): Estado {
  return estadoDaAutomacao(slug, ID_AVISO_DA_FALHA_NO_GRUPO, raw);
}

type UnidadeDoAlerta = Pick<Unit, 'id' | 'slug' | 'kommoSubdomain' | 'businessHoursTimezone' | 'spineTimezone'>;

export interface DepsDoAlertaDaFalha {
  estado?: Estado;
  env?: Partial<NodeJS.ProcessEnv>;
  enviar?: (a: { url: string; header: string; valor: string; numero: string; texto: string }) => Promise<ResultadoDoEnvio>;
  marcador?: Marcador;
  simular?: typeof registrarSimulacao;
  agora?: () => Date;
  /** o título do cartão no Kommo (primeira fonte do nome) */
  nomeDoCartao?: () => Promise<string | null | undefined>;
  /** `conversations.contact_name` do lead nesta unidade (segunda fonte) */
  nomeDoContato?: (unitId: string, leadId: number) => Promise<string | null>;
}

export type DesfechoDoAlerta = 'enviado' | 'incerto' | 'recusado' | 'simulado' | 'desligado' | 'sem_destino' | 'sem_config' | 'repetido' | 'falhou';

/** unidade|cartão → quando o alerta saiu (ou está saindo): a reserva é SÍNCRONA, então duas quedas ao mesmo tempo não mandam dois. */
const reservas = new Map<string, number>();
const MAX_RESERVAS = 5_000;
const jaDisseNoLog = new Set<string>();

/** Guarda a reserva do cartão; passando do teto de memória, esquece as mais antigas (vale para o «só no papel» também: antes só o ligado aparava). */
function reservar(chave: string, quando: number): void {
  if (reservas.size >= MAX_RESERVAS && !reservas.has(chave)) for (const k of [...reservas.keys()].slice(0, MAX_RESERVAS / 5)) reservas.delete(k);
  reservas.set(chave, quando);
}

/** Só teste: quantos cartões a memória guarda. */
export const tamanhoDasReservasDaFalha = (): number => reservas.size;

export function esquecerAlertasDaFalha(): void {
  reservas.clear();
  jaDisseNoLog.clear();
}

function dizerUmaVez(unit: string, motivo: string, msg: string): void {
  const k = `${unit}|${motivo}`;
  if (jaDisseNoLog.has(k)) return;
  jaDisseNoLog.add(k);
  logger.warn({ unit }, msg);
}

/** O que a fonte devolver em até `ms`; estouro ou erro = null (nunca lança). */
function comPrazo<T>(fonte: () => Promise<T>, ms: number): Promise<T | null> {
  return new Promise((resolver) => {
    const t = setTimeout(() => resolver(null), ms);
    let p: Promise<T>;
    try {
      p = fonte();
    } catch {
      clearTimeout(t);
      resolver(null);
      return;
    }
    p.then(
      (v) => {
        clearTimeout(t);
        resolver(v);
      },
      () => {
        clearTimeout(t);
        resolver(null);
      },
    );
  });
}

/**
 * Avisa o grupo da recepção que este cartão passou à equipe e o paciente segue sem resposta. Nunca lança.
 * `soSimular`: só registra «mandaria» (a passagem de verdade ainda não está ligada), mesmo com a chave `ligado`.
 */
export async function avisarGrupoDaFalha(
  a: { unit: Unit | UnidadeDoAlerta; leadId: number; soSimular?: boolean },
  deps: DepsDoAlertaDaFalha = {},
): Promise<DesfechoDoAlerta> {
  const { unit, leadId } = a;
  let reservada: string | null = null;
  /** A marca que esta chamada abriu e ainda não fechou: se algo lançar no meio, ela não pode ficar `enviando` para sempre (conta como «saiu» e nunca é tentada de novo). */
  let marcaAberta: string | null = null;
  let tentouEnviar = false;
  try {
    const env = deps.env ?? process.env;
    const estado = deps.estado ?? estadoDoAvisoDaFalha(unit.slug, env.ERRO_PASSA_A_EQUIPE_AVISA_GRUPO_SLUGS);
    if (estado === 'desligado') return 'desligado';
    if (!Number.isFinite(leadId) || leadId <= 0) return 'falhou';
    const destino = destinoDoAvisoClinica(unit.slug, env.AVISO_CLINICA_AGENDAMENTO_DESTINOS);
    const agora = (deps.agora ?? (() => new Date()))();

    const montar = async (): Promise<string> => {
      const nome = await primeiraFonteComNome([
        soDeGente(() => comPrazo(deps.nomeDoCartao ?? (() => createKommoClient(unit as Unit).getLead(leadId).then((l) => l?.name ?? null)), PRAZO_DO_NOME_MS)),
        soDeGente(() => (deps.nomeDoContato ?? nomeDoContatoDaConversa)(unit.id, leadId)),
      ]);
      return textoDoAlerta({ nome, hora: horaNaUnidade(unit, agora), link: linkDoCartao(unit, leadId) });
    };

    // «Só no papel», pedido de simular, ou simulador da clínica: decide e registra; NADA sai.
    if (estado === 'seco' || a.soSimular || emSimulacao()) {
      // Mesma janela do alerta de verdade (chave própria, para não gastar a do envio quando a chave virar «ligado»): numa queda longa do modelo, com a
      // passagem ainda no papel, cada mensagem do paciente falha de novo — sem isto cada uma refaria a busca do nome no Kommo e no banco, justo com tudo degradado.
      const chaveDoPapel = `papel|${unit.id}|${leadId}`;
      const vista = reservas.get(chaveDoPapel);
      if (vista !== undefined && agora.getTime() - vista < JANELA_DO_ALERTA_MS) return 'repetido';
      reservar(chaveDoPapel, agora.getTime());
      (deps.simular ?? registrarSimulacao)(unit, ID_AVISO_DA_FALHA_NO_GRUPO, {
        leadId,
        acao: 'mandaria',
        alvo: 'alerta ao grupo da recepção',
        valor: await montar(),
        motivo: destino
          ? 'passagem calada por a IA não ter respondido: avisaria o grupo da recepção'
          : 'SEM destino configurado (AVISO_CLINICA_AGENDAMENTO_DESTINOS): ligado, não sairia',
      });
      return 'simulado';
    }

    if (!destino) {
      dizerUmaVez(unit.slug, 'destino', `${ID_AVISO_DA_FALHA_NO_GRUPO}: ligado, mas a unidade não tem destino em AVISO_CLINICA_AGENDAMENTO_DESTINOS — não mando`);
      return 'sem_destino';
    }
    const cfg = configDaEvolution(env);
    if (!cfg) {
      dizerUmaVez(unit.slug, 'config', `${ID_AVISO_DA_FALHA_NO_GRUPO}: sem AVISO_CLINICA_AGENDAMENTO_EVOLUTION_URL/HEADER/VALUE — não mando`);
      return 'sem_config';
    }

    // Janela por cartão. Primeiro a memória (reserva síncrona, vale entre duas quedas simultâneas), depois o banco (vale entre reinícios e processos).
    const chave = `${unit.id}|${leadId}`;
    const antes = reservas.get(chave);
    if (antes !== undefined && agora.getTime() - antes < JANELA_DO_ALERTA_MS) return 'repetido';
    reservar(chave, agora.getTime());
    reservada = chave;

    const marcador = deps.marcador ?? marcadorNoBanco;
    const prefixo = prefixoDaMarcaDoAviso(unit.id, leadId);
    // Banco que falha ao ler NÃO segura o alerta: repetir um é pouco, deixar o paciente sem ninguém sabendo é o que isto existe para evitar.
    if (await marcador.houveRecente(unit.id, String(leadId), prefixo, JANELA_DO_ALERTA_MS).catch(() => false)) {
      // O alerta anterior pode ser bem mais velho que «agora» (reinício): a reserva em memória não pode esticar a janela dele.
      reservas.delete(chave);
      reservada = null;
      return 'repetido';
    }

    const texto = await montar();
    const idDaMarca = idDaMarcaDoAviso(unit.id, leadId, agora);
    const marca = await marcador.reivindicar(idDaMarca, {
      unitId: unit.id,
      leadId: String(leadId),
      titulo: 'AVISO À RECEPÇÃO · paciente aguardando a equipe (passagem calada)',
      // O texto fica na marca: é ele que a varredura de reenvio manda se a Evolution recusar (a IA já está pausada, não há «próxima queda»).
      payload: { leadId, texto },
      estado: 'enviando',
      origem: ID_AVISO_DA_FALHA_NO_GRUPO,
    });
    if (marca === 'repetido') {
      reservas.delete(chave);
      reservada = null;
      return 'repetido';
    }
    if (marca === 'novo') marcaAberta = idDaMarca;

    let resultado: ResultadoDoEnvio;
    tentouEnviar = true;
    try {
      resultado = await (deps.enviar ?? enviarPelaEvolutionComResultado)({ ...cfg, numero: destino, texto });
    } catch (err) {
      // O envio de verdade nunca lança (devolve 'recusado'/'incerto'); se alguém trocar por outro que lança, vale como não enviado: devolve a janela.
      logger.warn({ err: String(err), unit: unit.slug, leadId }, `${ID_AVISO_DA_FALHA_NO_GRUPO}: o envio lançou — conto como não enviado`);
      resultado = 'recusado';
    }
    if (resultado === 'ok') {
      logger.info({ unit: unit.slug, leadId }, `${ID_AVISO_DA_FALHA_NO_GRUPO}: alerta enviado ao grupo da recepção`);
      if (marca === 'novo') await marcador.concluir(idDaMarca, 'enviado');
      marcaAberta = null;
      return 'enviado';
    }
    if (resultado === 'recusado') {
      // Não saiu: devolve a janela (uma queda nova do cartão tenta de novo) e deixa a marca pendente (a varredura de reenvio tenta mesmo sem queda nova).
      reservas.delete(chave);
      reservada = null;
      if (marca === 'novo') await marcador.concluir(idDaMarca, 'pendente');
      marcaAberta = null;
      logger.warn({ unit: unit.slug, leadId }, `${ID_AVISO_DA_FALHA_NO_GRUPO}: a Evolution recusou o alerta — a marca fica pendente e o vigia tenta de novo`);
      return 'recusado';
    }
    // Conectou e ficou sem resposta: pode ter saído; não repete.
    if (marca === 'novo') await marcador.concluir(idDaMarca, 'incerto');
    marcaAberta = null;
    logger.warn({ unit: unit.slug, leadId }, `${ID_AVISO_DA_FALHA_NO_GRUPO}: envio sem resposta — pode ter saído, não repito`);
    return 'incerto';
  } catch (err) {
    if (reservada) reservas.delete(reservada);
    // Já tentou mandar e o erro veio depois: pode ter saído (`incerto`, não repete). Não tentou: nada saiu (`pendente`, o vigia manda).
    if (marcaAberta) await (deps.marcador ?? marcadorNoBanco).concluir(marcaAberta, tentouEnviar ? 'incerto' : 'pendente').catch(() => undefined);
    logger.warn({ err: String(err), unit: unit.slug, leadId }, `${ID_AVISO_DA_FALHA_NO_GRUPO}: falhou ao avisar o grupo — o turno e a nota no cartão seguem`);
    return 'falhou';
  }
}

/**
 * Quando `erro-passa-a-equipe` está SÓ NO PAPEL e a unidade tem o `handoff-calado`, a queda do modelo ainda não pausa nada — mas é exatamente a
 * queda que, com a passagem ligada, tocaria o grupo. Registra «mandaria» para o João ver volume e texto antes de ligar. Nunca manda, nunca lança, não espera.
 */
export function simularAlertaDaPassagem(a: { estadoDaPassagem: Estado; handoffCalado: boolean; unit: Unit | UnidadeDoAlerta; leadId: number | null | undefined }, deps: DepsDoAlertaDaFalha = {}): void {
  if (a.estadoDaPassagem !== 'seco' || !a.handoffCalado || !a.leadId) return;
  void avisarGrupoDaFalha({ unit: a.unit, leadId: Number(a.leadId), soSimular: true }, deps);
}
