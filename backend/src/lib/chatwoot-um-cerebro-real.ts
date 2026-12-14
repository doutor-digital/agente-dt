/**
 * As PORTAS REAIS do portão `chatwoot-um-cerebro` (ver `chatwoot-um-cerebro.ts`): lê a conversa no Chatwoot, pede à Sofia a continuação e grava o registro em
 * `chatwoot_regua_disparo`. Separado do portão para o teste não precisar de rede nem de banco.
 */
import { logger } from './logger.js';
import { prisma } from './prisma.js';
import { estadoDaAutomacao, type Estado } from './automacoes-estado.js';
import { chamar, type ContextoChatwoot } from '../mcp-remoto/chatwoot.js';
import { conversaLidaDoChatwoot } from './chatwoot-porta.js';
import { tokenDoRobo } from './chatwoot-sofia-bot.js';
import { falasDaConversa, portasReais, type PortasDaIa } from './chatwoot-ia.js';
import { ID_UM_CEREBRO, UNIDADES_DO_PILOTO, linhasDaConversa, textoUtilDaContinuacao, type Conferencia, type LinhaDoRegistro, type PedidoDeConferencia, type PortaDoCerebro } from './chatwoot-um-cerebro.js';
import { criarConferidor, portasDaFranquia, type ConferidorDaAgenda } from './chatwoot-um-cerebro-agenda.js';
import { configDaUnidade, sofiaSoEquipeNaCaixa, unidadesConfiguradas } from './chatwoot-unidades.js';

/** O estado do portão numa unidade: fora do piloto é SEMPRE desligado (a tela mostra «fora», o código também recusa). */
export function estadoDoPortao(slug: string, env: NodeJS.ProcessEnv = process.env): Estado {
  if (!UNIDADES_DO_PILOTO.includes(slug)) return 'desligado';
  return estadoDaAutomacao(slug, ID_UM_CEREBRO, env.CHATWOOT_UM_CEREBRO_SLUGS);
}

/** Aviso à Sofia no lugar de uma fala do paciente (a conversa para na fala dela; `falasDaConversa` exige terminar numa fala do paciente). */
const FALA_DO_SISTEMA = '(o paciente ainda não respondeu à sua última mensagem — siga o pedido de continuação do contexto)';

export interface PortaReal {
  slug: string;
  caixa: number;
  ctx: ContextoChatwoot;
  /** os usuários do Chatwoot que são o robô nesta conta (injetado pelo worker da régua: evita import circular) */
  robos: () => Promise<ReadonlySet<number>>;
  /** os valores em reais que existem nos dados da unidade (o antecipado): o texto da Sofia só pode citar estes */
  valores?: readonly number[];
}

/** Os dados da unidade com que o texto da Sofia é conferido (`unit_chatwoot.dados_modelos` e as cidades das OUTRAS unidades da rede). */
export function fatosDaUnidade(slug: string, valores: readonly number[] = []): NonNullable<PortaDoCerebro['fatosDaUnidade']> {
  const dados = configDaUnidade(slug)?.dadosModelos;
  return {
    endereco: dados?.endereco?.trim() || null,
    mapa: dados?.mapa?.trim() || null,
    outrasCidades: unidadesConfiguradas()
      .filter((u) => u.slug !== slug)
      .map((u) => u.dadosModelos?.cidade?.trim() ?? '')
      // a cidade DESTA unidade nunca é «de outra unidade» (duas unidades na mesma cidade, ou o endereço sem a cidade)
      .filter((c) => c && c.toLowerCase() !== (dados?.cidade?.trim() ?? '').toLowerCase()),
    valores,
  };
}

export function portaDoCerebro(p: PortaReal): PortaDoCerebro {
  const estado = estadoDoPortao(p.slug);
  const sofiaLigada = estadoDaAutomacao(p.slug, 'chatwoot-ia', process.env.CHATWOOT_IA_SLUGS) === 'ligado';
  // caixa «só equipe»: a régua segue, mas a Sofia NÃO escreve a continuação (follow-up, lembrete, encerramento na janela de 24 h): vai o texto pronto da régua, como sem a Sofia
  const sofiaEscreve = sofiaLigada && !sofiaSoEquipeNaCaixa(p.caixa);
  let portas: PortasDaIa | null = null;
  // a agenda da franquia relida na hora: um conferidor por ciclo da régua (o teto de chamadas e o cache curto moram nele)
  let conferidor: Promise<ConferidorDaAgenda | null> | null = null;
  const conferidorDaUnidade = (): Promise<ConferidorDaAgenda | null> =>
    (conferidor ??= prisma.unit
      .findUnique({ where: { slug: p.slug } })
      .then((u) => (u?.spineToken ? criarConferidor(portasDaFranquia(u, p.slug)) : null))
      .catch(() => null));
  return {
    estado,
    sofiaPodeContinuar: sofiaEscreve,
    fatosDaUnidade: fatosDaUnidade(p.slug, p.valores),
    async conferirAgenda(pedido: PedidoDeConferencia): Promise<Conferencia> {
      const c = await conferidorDaUnidade();
      return c ? c.conferir(pedido) : { tipo: 'sem-confirmar', detalhe: 'unidade sem franquia ligada' };
    },
    async ler(conversa) {
      const [bruta, msgs, robos] = await Promise.all([
        chamar(p.ctx, 'GET', `conversations/${conversa}`) as Promise<unknown>,
        chamar(p.ctx, 'GET', `conversations/${conversa}/messages`) as Promise<{ payload?: unknown[] } | null>,
        p.robos(),
      ]);
      const lida = conversaLidaDoChatwoot(bruta);
      if (!lida || !Array.isArray(msgs?.payload)) return null;
      const reengajamento = await prisma.chatwootReguaDisparo
        .findFirst({ where: { caixa: p.caixa, conversationId: conversa, regra: 'followup-48h', modo: 'ligado' }, select: { id: true } })
        .catch(() => null);
      return {
        agora: new Date(),
        linhas: linhasDaConversa(msgs.payload, robos, sofiaLigada && !tokenDoRobo()),
        etiquetas: lida.etiquetas,
        attrs: lida.attrs,
        reengajamentoMandado: reengajamento !== null,
        contato: { nome: lida.nome, telefone: lida.telefone },
      };
    },
    async continuar(conversa, pedido) {
      if (!sofiaEscreve || sofiaSoEquipeNaCaixa(p.caixa)) return null; // (relida: a marca pode ter chegado depois de a porta ser montada)
      portas ??= portasReais(p.ctx);
      const unit = await portas.unidade(p.slug);
      const lida = await portas.conversa(conversa);
      if (!unit || !lida) return null;
      const cruas = await portas.mensagens(conversa);
      // a conversa como está + uma fala do SISTEMA no lugar da do paciente. Modo «seco» SEMPRE: aqui só queremos o texto — as ferramentas que gravam ficam simuladas
      // (quem manda o texto ao paciente é a régua, no ligado, depois de conferir o portão)
      const falas = falasDaConversa([...cruas, { message_type: 0, private: false, content: FALA_DO_SISTEMA }]);
      if (!falas) return null;
      const r = await portas.sofia(unit, falas, { caixa: p.caixa, conversa, modo: 'seco', lida, continuacao: pedido });
      return textoUtilDaContinuacao(r);
    },
    gravar: gravarDecisaoDoCerebro,
  };
}

/** Uma linha por (conversa, regra, chave): a decisão mais recente vale (o ligado re-avalia a cada ciclo enquanto cala). */
export async function gravarDecisaoDoCerebro(l: LinhaDoRegistro): Promise<void> {
  await prisma.chatwootReguaDisparo
    .upsert({ where: { caixa_conversationId_regra_chave: { caixa: l.caixa, conversationId: l.conversationId, regra: l.regra, chave: l.chave } }, create: l, update: { modo: l.modo, texto: l.texto, criadoEm: new Date() } })
    .catch((err) => logger.warn({ err: String(err), conversa: l.conversationId }, `${ID_UM_CEREBRO}: não consegui gravar a decisão`));
}
