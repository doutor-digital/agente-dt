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
 * O que ela NUNCA faz: tirar etiqueta, mexer em etapa ou campo, mandar mensagem, apagar cartão ou contato, guardar o texto da pessoa. Também
 * não põe «Número errado» em quem já tem «Respondeu disparo» (a pessoa tocou o botão: é gente).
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
import { lerRespostaDeDisparo } from './disparo/resposta.js';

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

export type UnidadeDaResposta = Pick<Unit, 'id' | 'slug'>;
export type KommoDaResposta = Pick<KommoClient, 'tagsDoLead' | 'addTag' | 'buscarEtiquetas'>;

/** Quem recebeu o disparo: o cartão da lista (se houver) para a etiqueta ir nos dois. */
export interface Destinatario {
  kommoLeadId: number | null;
}

export interface DepsDaResposta {
  estado(slug: string): Estado;
  /** o telefone da conversa deste cartão, como o Kommo mandou */
  telefoneDaConversa(unitId: string, leadId: number): Promise<string | null>;
  /** o envio MAIS RECENTE (de verdade) a esta pessoa nesta unidade, dentro da janela; `null` = ela não recebeu disparo */
  destinatarioRecente(unitId: string, leadId: number, chave: string | null, agora: Date): Promise<Destinatario | null>;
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
      select: { kommoLeadId: true },
    });
    return achado ? { kommoLeadId: achado.kommoLeadId } : null;
  },
  kommo: (unit) => createKommoClient(unit as Unit),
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
  | 'ja-tem'
  | 'seco'
  | 'etiquetou'
  | 'erro';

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

    const agora = args.agora ?? new Date();
    const tel = telefoneWhatsapp(await deps.telefoneDaConversa(unit.id, leadId));
    const dest = await deps.destinatarioRecente(unit.id, leadId, tel ? chaveDaPessoa(tel) : null, agora);
    if (!dest) return 'nao-recebeu';

    const kommo = deps.kommo(unit);
    // o nome COMO A CONTA GUARDA («número errado» já existia em minúscula na Magalhães): gravar «Número errado» seria ignorado pelo Kommo, com 200
    const pedida = leitura === 'botao' ? regra.respondeu : regra.numeroErrado;
    const daConta = (await kommo.buscarEtiquetas(pedida)).map((t) => t.name).find((n) => typeof n === 'string' && chaveDoNome(n) === chaveDoNome(pedida));
    const etiqueta = daConta ?? pedida;
    const cartoes = [...new Set([leadId, ...(dest.kommoLeadId && dest.kommoLeadId > 0 ? [dest.kommoLeadId] : [])])];
    // lê as etiquetas dos DOIS cartões antes de gravar em qualquer um: «Respondeu disparo» em qualquer deles impede o «Número errado» nos dois
    const nomesPorCartao = new Map<number, string[]>();
    for (const id of cartoes) nomesPorCartao.set(id, await kommo.tagsDoLead(id));
    if (leitura === 'automatica' && [...nomesPorCartao.values()].some((nomes) => nomes.some((n) => chaveDoNome(n) === chaveDoNome(regra.respondeu)))) return 'conflito';
    let gravou = false;
    let tinha = 0;
    for (const id of cartoes) {
      if (nomesPorCartao.get(id)!.some((n) => chaveDoNome(n) === chaveDoNome(etiqueta))) {
        tinha += 1;
        continue;
      }
      if (deps.estado(unit.slug) === 'seco') {
        deps.simular(unit, ID_ETIQUETA_RESPOSTA_DISPARO, {
          leadId: id,
          acao: 'etiquetaria',
          alvo: etiqueta,
          motivo: leitura === 'botao' ? 'tocou no botão de um disparo' : 'respondeu ao disparo com mensagem automática de empresa',
        });
        continue;
      }
      await kommo.addTag({ leadId: id, tag: etiqueta });
      gravou = true;
      // o Kommo responde 200 mesmo quando ignora: confere no cartão, e se não entrou deixa o aviso (nunca finge que gravou)
      const depois = await kommo.tagsDoLead(id);
      if (depois.some((n) => chaveDoNome(n) === chaveDoNome(etiqueta))) logger.info({ unit: unit.slug, leadId: id, etiqueta }, `${ID_ETIQUETA_RESPOSTA_DISPARO}: etiqueta aplicada`);
      else logger.warn({ unit: unit.slug, leadId: id, etiqueta }, `${ID_ETIQUETA_RESPOSTA_DISPARO}: o Kommo respondeu OK mas a etiqueta não está no cartão (nome diferente do que a conta guarda?)`);
    }
    if (gravou) return 'etiquetou';
    return tinha === cartoes.length ? 'ja-tem' : 'seco';
  } catch (err) {
    logger.warn({ unit: unit.slug, leadId, err: String(err) }, `${ID_ETIQUETA_RESPOSTA_DISPARO}: falhou nesta tentativa (a etiqueta não foi refeita)`);
    return 'erro';
  }
}
