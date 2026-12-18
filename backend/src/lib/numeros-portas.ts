/**
 * As PORTAS da tela «Números» com o contexto (token) da CONTA: caixas da configuração, caixas do Chatwoot, Kapso, Evolution e a série horária de mensagens. Moram aqui (e não no
 * controller) para a tela e o sino de avisos (varredura de fundo, sem pessoa logada) usarem as MESMAS leituras sem a lib depender de um controller. SÓ LEITURA.
 */
import { prisma } from './prisma.js';
import { chamar, contextoDaCaixa, unidadesDaContaDoChatwoot, type ContextoChatwoot } from '../mcp-remoto/chatwoot.js';
import { configDaUnidade, numeroDaCaixa } from './chatwoot-unidades.js';
import { kapsoReal } from './caixa-vigia.js';
import { configDaEvolution, fusoDoCadastro, inboxesDaResposta, lerEvolution, linkDoKapso, serieDaTela, type CaixaDaTela, type PortasDaTela } from './numeros-conectados.js';

/** «Parauapebas» (a cidade dos dados dos modelos) ou, sem ela, o nome da clínica ou o slug sem o prefixo. */
export function nomeDaUnidade(slug: string): string {
  const d = configDaUnidade(slug)?.dadosModelos;
  const nome = (d?.cidade || d?.nome || slug.replace(/^doutor-hernia-/, '').replace(/-/g, ' ')).trim();
  return nome.slice(0, 80);
}

/** As caixas de WhatsApp (oficial e não oficial) das unidades da conta. O histórico fica de fora. */
export function caixasDaContaParaTela(conta: number): CaixaDaTela[] {
  const saida: CaixaDaTela[] = [];
  for (const slug of unidadesDaContaDoChatwoot(conta)) {
    for (const cx of configDaUnidade(slug)?.caixas ?? []) {
      if (cx.tipo !== 'cloud' && cx.tipo !== 'evolution') continue;
      saida.push({ caixa: cx.id, slug, tipo: cx.tipo, instancia: cx.tipo === 'evolution' ? (cx.instanciaEvolution ?? null) : null, numeroKapso: cx.tipo === 'cloud' ? numeroDaCaixa(cx.id) : null });
    }
  }
  return saida;
}

/** As portas da tela «Números» com o contexto (token) da CONTA: serve à tela (depois do login da gestão) e ao sino de avisos (varredura de fundo, sem pessoa). */
export function portasDaConta(ctx: ContextoChatwoot, conta: number, agora: () => number = Date.now): PortasDaTela {
  const evo = configDaEvolution();
  const chaveKapso = (process.env.KAPSO_API_KEY ?? '').trim();
  return {
    agora,
    caixas: () => caixasDaContaParaTela(conta),
    // as caixas são as da CONFIGURAÇÃO da conta (a pessoa da gestão já foi conferida): o nome e o número delas vêm com o token da conta, não com o que o login enxerga
    inboxes: async () => inboxesDaResposta(await chamar(ctx, 'GET', 'inboxes', { origem: 'numeros' })),
    kapso: async () => {
      if (!chaveKapso) return null;
      const m = await kapsoReal(chaveKapso).numeros();
      return m.size ? m : null; // o leitor do vigia devolve vazio quando o Kapso não respondeu: a conta sempre tem número
    },
    evolution: async () => (evo ? lerEvolution(evo) : null),
    serie: async (caixa, _slug, agoraMs, tz) => {
      const c = contextoDaCaixa(ctx, caixa);
      if (!c) return null;
      return serieDaTela(c, caixa, agoraMs, tz);
    },
    unidade: async (slug) => {
      const u = await prisma.unit.findUnique({ where: { slug }, select: { businessHoursTimezone: true, spineTimezone: true } }).catch(() => null);
      return { nome: nomeDaUnidade(slug), tz: fusoDoCadastro(u) };
    },
    linkDoKapso: linkDoKapso(process.env.KAPSO_PROJECT_ID),
    evolutionPublica: evo?.publica ?? null,
  };
}

