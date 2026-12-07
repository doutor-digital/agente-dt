/**
 * Etiqueta automática da RESPOSTA a um disparo (Magalhães Advocacia, pedido da Suzanne de 06/12/2026).
 *
 *  - «Respondeu disparo»: a pessoa tocou no botão que quer conversar («Quero saber mais»…). É quem a equipe liga no mesmo dia.
 *  - «Número errado»: a resposta é a mensagem automática de uma EMPRESA (restaurante, auto center, salão…). O número não é do paciente.
 *
 * Só age em quem RECEBEU um disparo desta unidade (envio de verdade, com `wamid`, nos últimos `DISPARO_OFERTA_DIAS` dias, casado pelo cartão ou
 * pelo telefone): sem isso, qualquer conversa avulsa com «Boa tarde, seja bem-vindo» viraria etiqueta. A resposta costuma chegar num cartão NOVO
 * do Kommo (o disparo saiu do cartão da lista, o paciente responde e o Kommo abre outro), então a etiqueta vai nos DOIS: no cartão da conversa e
 * no cartão da lista que originou o envio, e é o da lista que a próxima montagem lê.
 *
 * O que ela NUNCA faz: mexer em etapa ou campo, mandar mensagem, apagar cartão ou contato, guardar o texto da pessoa. A ÚNICA etiqueta que ela tira é
 * o «Número errado» de quem TOCOU NO BOTÃO (clique no botão = é gente, vale em qualquer ordem: ver `REGRA_DO_QUE_VENCE`). «Número errado» só entra na
 * primeira mensagem depois do envio ou nas primeiras horas dele (`HORAS_DA_AUTOMATICA`). Resultado `etiquetou` só quando a releitura do cartão mostra
 * a etiqueta; se o Kommo respondeu OK e ela não está lá, o resultado é `erro`.
 *
 * Nasce DESLIGADA (chave `ETIQUETA_RESPOSTA_DISPARO_SLUGS`) e só tem regra para a Magalhães. Em «só no papel» decide e registra na tela de
 * Automações, sem gravar no Kommo. Quem chama é o webhook (`ehFalaDoPaciente`): texto do painel ou da Ponte não conta.
 */
import type { Unit } from '@prisma/client';
import { prisma } from './prisma.js';
import { logger } from './logger.js';
import { estadoDaAutomacao, type Estado } from './automacoes-estado.js';
import { registrarSimulacao } from './so-no-papel.js';
import { createKommoClient, type KommoClient } from '../services/kommo.service.js';
import { diasDaOferta } from './disparo/oferta.js';
import { chaveDaPessoa, telefoneWhatsapp } from './disparo/regras.js';
import { lerRespostaDeDisparo, type LeituraDaResposta } from './disparo/resposta.js';

export const ID_ETIQUETA_RESPOSTA_DISPARO = 'etiqueta-resposta-disparo';

export interface RegraDeResposta {
  /** a etiqueta de quem tocou o botão */
  respondeu: string;
  /** a etiqueta de quem respondeu com mensagem automática de empresa */
  numeroErrado: string;
}

/** Unidade fora desta lista não tem regra: mesmo ligada na tela, nada acontece. */
export const REGRAS_DE_RESPOSTA: Readonly<Record<string, RegraDeResposta>> = {
  'magalhaes-advocacia': { respondeu: 'Respondeu disparo', numeroErrado: 'Número errado' },
};

export const estadoDaEtiquetaDeResposta = (slug: string, raw: string | undefined = process.env.ETIQUETA_RESPOSTA_DISPARO_SLUGS): Estado =>
  estadoDaAutomacao(slug, ID_ETIQUETA_RESPOSTA_DISPARO, raw);

export type UnidadeDaResposta = Pick<Unit, 'id' | 'slug'> & Parameters<typeof createKommoClient>[0];
export type KommoDaResposta = Pick<KommoClient, 'tagsDoLead' | 'addTag' | 'removeTag' | 'buscarEtiquetas'>;

/** Quem recebeu o disparo: o cartão da lista (se houver) para a etiqueta ir nos dois. */
export interface Destinatario {
  kommoLeadId: number | null;
  /** quando o disparo saiu: a leitura de «mensagem automática» só vale logo depois dele */
  enviadoEm: Date;
}

export interface DepsDaResposta {
  estado(slug: string): Estado;
  /** o telefone da conversa deste cartão, como o Kommo mandou */
  telefoneDaConversa(unitId: string, leadId: number): Promise<string | null>;
  /** o envio MAIS RECENTE (de verdade) a esta pessoa nesta unidade, dentro da janela; `null` = ela não recebeu disparo */
  destinatarioRecente(unitId: string, leadId: number, chave: string | null, agora: Date): Promise<Destinatario | null>;
  /** quantas mensagens o paciente escreveu neste cartão desde o envio, CONTANDO a de agora (que já foi guardada antes de esta automação rodar) */
  mensagensDoPacienteDesde(unitId: string, leadId: number, desde: Date): Promise<number>;
  kommo(unit: UnidadeDaResposta): KommoDaResposta;
  simular: typeof registrarSimulacao;
}

export const depsReais: DepsDaResposta = {
  estado: (slug) => estadoDaEtiquetaDeResposta(slug),
  async telefoneDaConversa(unitId, leadId) {
    const c = await prisma.conversation.findUnique({ where: { unitId_leadId: { unitId, leadId: String(leadId) } }, select: { phone: true } });
    return c?.phone ?? null;
  },
  async destinatarioRecente(unitId, leadId, chave, agora) {
    const quem: Array<{ kommoLeadId: number } | { chave: string }> = [{ kommoLeadId: leadId }];
    if (chave) quem.push({ chave });
    const achado = await prisma.disparoDestinatario.findFirst({
      where: {
        unitId,
        estado: 'enviado',
        wamid: { not: null },
        enviadoEm: { gte: new Date(agora.getTime() - diasDaOferta() * 86_400_000) },
        OR: quem,
      },
      orderBy: { enviadoEm: 'desc' },
      select: { kommoLeadId: true, enviadoEm: true },
    });
    return achado?.enviadoEm ? { kommoLeadId: achado.kommoLeadId, enviadoEm: achado.enviadoEm } : null;
  },
  mensagensDoPacienteDesde: (unitId, leadId, desde) =>
    prisma.message.count({ where: { role: 'user', createdAt: { gte: desde }, conversation: { unitId, leadId: String(leadId) } } }),
  kommo: (unit) => createKommoClient(unit),
  simular: registrarSimulacao,
};

/** O Kommo guarda UMA etiqueta por nome sem olhar maiúscula/acento e IGNORA em silêncio (200, nada gravado) o `tags_to_add` com a caixa diferente da que já existe. */
const chaveDoNome = (nome: string): string => nome.trim().normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();

export type ResultadoDaResposta =
  | 'sem-regra'
  | 'desligada'
  | 'ignorada'
  | 'nao-e-resposta'
  | 'nao-recebeu'
  | 'conflito'
  | 'tarde-demais'
  | 'ja-tem'
  | 'seco'
  | 'etiquetou'
  | 'erro';

/**
 * Quanto tempo depois do envio ainda vale a leitura de «mensagem automática de empresa» numa mensagem que NÃO é a primeira. A saudação
 * automática responde na hora, ao primeiro contato; semanas depois, uma frase parecida de quem já conversou não é mais isso.
 */
export const HORAS_DA_AUTOMATICA = 6;

/**
 * O que vence quando as duas leituras aparecem para a mesma pessoa, em QUALQUER ordem: **o clique no botão vence**. Quem toca no botão é gente.
 *  - saudação automática DEPOIS do clique: não põe «Número errado» (`conflito`);
 *  - clique DEPOIS da saudação: põe «Respondeu disparo» e TIRA o «Número errado» dos dois cartões.
 */
export const REGRA_DO_QUE_VENCE = 'clique no botão = é gente';

/** Chamada a cada mensagem do paciente. Nunca lança e ninguém espera por ela. Desligada ou sem regra: nenhuma consulta. */
export async function aplicarEtiquetaDeResposta(
  args: { unit: UnidadeDaResposta; leadId: number; texto: string; agora?: Date },
  deps: DepsDaResposta = depsReais,
): Promise<ResultadoDaResposta> {
  const { unit, leadId } = args;
  try {
    const regra = Object.hasOwn(REGRAS_DE_RESPOSTA, unit.slug) ? REGRAS_DE_RESPOSTA[unit.slug] : undefined;
    if (!regra) return 'sem-regra';
    if (deps.estado(unit.slug) === 'desligado') return 'desligada';
    if (!Number.isFinite(leadId) || leadId <= 0) return 'ignorada';
    // texto lido ANTES de qualquer consulta: a maioria das mensagens não é resposta de disparo e não custa banco nem Kommo
    const leitura = lerRespostaDeDisparo(args.texto);
    if (!leitura) return 'nao-e-resposta';

    // as duas mensagens (saudação e clique) chegam em webhooks separados, quase juntas: sem fila, cada uma lê as etiquetas ANTES de a outra gravar e o
    // cartão fica com as duas. Uma de cada vez por conversa (um processo só roda o serviço; o `--scale` > 1 pediria trava no banco).
    return await emFila(`${unit.id}|${leadId}`, () => aplicar(args, deps, regra, leitura));
  } catch (err) {
    logger.warn({ unit: unit.slug, leadId, err: String(err) }, `${ID_ETIQUETA_RESPOSTA_DISPARO}: falhou nesta tentativa (a etiqueta não foi refeita)`);
    return 'erro';
  }
}

const filas = new Map<string, Promise<unknown>>();
/** Roda `fn` depois de tudo o que já entrou na fila desta chave; a falha de uma não trava a seguinte. */
function emFila<T>(chave: string, fn: () => Promise<T>): Promise<T> {
  const anterior = filas.get(chave) ?? Promise.resolve();
  const minha = anterior.then(fn, fn);
  const cauda = minha.catch(() => undefined);
  filas.set(chave, cauda);
  void cauda.then(() => {
    if (filas.get(chave) === cauda) filas.delete(chave);
  });
  return minha;
}

async function aplicar(
  args: { unit: UnidadeDaResposta; leadId: number; texto: string; agora?: Date },
  deps: DepsDaResposta,
  regra: RegraDeResposta,
  leitura: Exclude<LeituraDaResposta, null>,
): Promise<ResultadoDaResposta> {
  const { unit, leadId } = args;
  {
    const agora = args.agora ?? new Date();
    const tel = telefoneWhatsapp(await deps.telefoneDaConversa(unit.id, leadId));
    const dest = await deps.destinatarioRecente(unit.id, leadId, tel ? chaveDaPessoa(tel) : null, agora);
    if (!dest) return 'nao-recebeu';

    // «Número errado» só na PRIMEIRA mensagem depois do envio ou nas primeiras horas dele: a mesma frase semanas depois, no meio de uma conversa, é gente
    if (leitura === 'automatica') {
      const horas = (agora.getTime() - dest.enviadoEm.getTime()) / 3_600_000;
      const eAPrimeira = horas <= HORAS_DA_AUTOMATICA || (await deps.mensagensDoPacienteDesde(unit.id, leadId, dest.enviadoEm)) <= 1;
      if (!eAPrimeira) return 'tarde-demais';
    }

    const kommo = deps.kommo(unit);
    // o nome COMO A CONTA GUARDA («número errado» já existia em minúscula na Magalhães): gravar «Número errado» seria ignorado pelo Kommo, com 200
    const pedida = leitura === 'botao' ? regra.respondeu : regra.numeroErrado;
    // a busca do Kommo é por texto: pela ÚLTIMA palavra, sem acento nem caixa («errado», «disparo»), para achar «número errado» seja qual for a grafia da conta
    const daConta = (await kommo.buscarEtiquetas(chaveDoNome(pedida).split(' ').pop() ?? pedida)).map((t) => t.name).find((n) => typeof n === 'string' && chaveDoNome(n) === chaveDoNome(pedida));
    const etiqueta = daConta ?? pedida;
    const cartoes = [...new Set([leadId, ...(dest.kommoLeadId && dest.kommoLeadId > 0 ? [dest.kommoLeadId] : [])])];
    // lê as etiquetas dos DOIS cartões antes de mexer em qualquer um
    const nomesPorCartao = new Map<number, string[]>();
    let falhou = false;
    // cada cartão é tratado por si: um cartão da lista apagado ou mesclado (404) não pode impedir a etiqueta do cartão da conversa
    for (const id of cartoes) {
      try {
        nomesPorCartao.set(id, await kommo.tagsDoLead(id));
      } catch (err) {
        falhou = true;
        logger.warn({ unit: unit.slug, leadId: id, err: String(err) }, `${ID_ETIQUETA_RESPOSTA_DISPARO}: não consegui ler as etiquetas deste cartão; sigo com os outros`);
      }
    }
    const tem = (nomes: readonly string[], alvo: string) => nomes.some((n) => chaveDoNome(n) === chaveDoNome(alvo));
    if (leitura === 'automatica' && [...nomesPorCartao.values()].some((nomes) => tem(nomes, regra.respondeu))) return 'conflito';

    const seco = deps.estado(unit.slug) === 'seco';
    let mexeu = false;
    let simulou = false;
    for (const id of cartoes) {
      const nomes = nomesPorCartao.get(id);
      if (!nomes) continue;
      try {
        if (!tem(nomes, etiqueta)) {
          if (seco) {
            deps.simular(unit, ID_ETIQUETA_RESPOSTA_DISPARO, { leadId: id, acao: 'etiquetaria', alvo: etiqueta, motivo: leitura === 'botao' ? 'tocou no botão de um disparo' : 'respondeu ao disparo com mensagem automática de empresa' });
            simulou = true;
          } else {
            await kommo.addTag({ leadId: id, tag: etiqueta });
            mexeu = true;
            // o Kommo responde 200 mesmo quando ignora: só vale o que a releitura do cartão mostra. Não entrou = ERRO, nunca «etiquetou»
            if (tem(await kommo.tagsDoLead(id), etiqueta)) logger.info({ unit: unit.slug, leadId: id, etiqueta }, `${ID_ETIQUETA_RESPOSTA_DISPARO}: etiqueta aplicada`);
            else {
              falhou = true;
              logger.error({ unit: unit.slug, leadId: id, etiqueta }, `${ID_ETIQUETA_RESPOSTA_DISPARO}: o Kommo respondeu OK mas a etiqueta NÃO está no cartão (nome diferente do que a conta guarda?)`);
            }
          }
        }
        // clique no botão vence a saudação automática: tira o «Número errado» que já estava (pelo nome que o cartão tem).
        // Vale também para um «Número errado» posto À MÃO: quem tocou no botão de um disparo é gente, então a marca de
        // gente prevalece (decisão registrada em REGRA_DO_QUE_VENCE; teste: «o que vence: clique no botão = é gente, em QUALQUER ordem»).
        // Cartões de OUTRA lista com o mesmo telefone não são tocados aqui: a montagem tira o número da exclusão se ele tem «Respondeu disparo» em qualquer cartão.
        if (leitura === 'botao') {
          const erradas = nomes.filter((n) => chaveDoNome(n) === chaveDoNome(regra.numeroErrado));
          for (const nome of erradas) {
            if (seco) {
              deps.simular(unit, ID_ETIQUETA_RESPOSTA_DISPARO, { leadId: id, acao: 'etiquetaria', alvo: `sem ${nome}`, motivo: 'TIRARIA a etiqueta «' + nome + '»: tocou no botão, é gente, não é número errado' });
              simulou = true;
            } else {
              await kommo.removeTag(id, nome);
              mexeu = true;
              if (tem(await kommo.tagsDoLead(id), nome)) {
                falhou = true;
                logger.error({ unit: unit.slug, leadId: id, etiqueta: nome }, `${ID_ETIQUETA_RESPOSTA_DISPARO}: não consegui tirar «Número errado» de quem tocou no botão`);
              }
            }
          }
        }
      } catch (err) {
        falhou = true;
        logger.warn({ unit: unit.slug, leadId: id, err: String(err) }, `${ID_ETIQUETA_RESPOSTA_DISPARO}: falhou neste cartão; sigo com os outros`);
      }
    }
    if (falhou) return 'erro';
    if (mexeu) return 'etiquetou';
    return simulou ? 'seco' : 'ja-tem';
  }
}
