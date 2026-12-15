/**
 * A ENTRADA dos grupos no CRM: o aviso `messages.upsert` da Evolution (o MESMO webhook que já traz leitura e presença, `/api/public/evolution/lida`) vira uma linha em `crm_grupo_mensagens`.
 *
 * O que NÃO acontece aqui (e é o ponto): nada é criado no Chatwoot (nem contato, nem conversa, nem mensagem) e nada é respondido. Grupo não vira cartão, então Sofia, régua, avisos e demais robôs não
 * têm por onde enxergá-lo. Também não toca na integração Evolution→Chatwoot (`ignoreJids: ["@g.us"]` continua valendo lá).
 *
 * Cuidados (cada um tem teste):
 *  - NASCE DESLIGADO: sem nenhuma unidade com a chave `chatwoot-grupos` ligada o aviso é ignorado sem nem ler o corpo; fora de grupo (`@g.us`) também é ignorado, só contado.
 *  - Só entra mensagem de grupo ESCOLHIDO (ligado) da unidade dona da instância. A lista dos escolhidos vive em memória e é relida do banco a cada 60 s (e na hora quando a gestão liga/desliga);
 *    o aviso de grupo não escolhido não toca no banco.
 *  - Sem duplicar: a chave é o id da mensagem no WhatsApp; o aviso repetido, o eco do que a equipe mandou e a importação dos 7 dias convivem.
 *  - Só contagem no log (`crm-grupos: resumo` a cada 5 min), nunca texto, nome nem telefone.
 */
import { logger } from './logger.js';
import { bancoDosGrupos, type BancoDosGrupos } from './crm-grupos-banco.js';
import { algumaUnidadeComGrupos, gruposLigadoNaUnidade, unidadeDaInstancia } from './crm-grupos-chave.js';
import { ehJidDeGrupo, normalizarMensagem, type RegistroDaEvolution } from './crm-grupos-mensagem.js';
import { contaChatwootDoAmbiente } from '../mcp-remoto/chatwoot.js';

const LIGADOS_VALEM_MS = 60_000;
const RESUMO_A_CADA_MS = 5 * 60_000;

export interface DepsDaEntrada {
  env: NodeJS.ProcessEnv;
  agora(): number;
  banco: BancoDosGrupos;
  contaDoAmbiente(): number | null;
  /** foto de quem escreveu: pede à fila (quem tem foto/teto decide) */
  pedirFoto?(conta: number, unidade: string, chave: string): void;
}

/** Os grupos ESCOLHIDOS, em memória. Uma memória só (as chaves levam conta e unidade). */
export class GruposLigados {
  private set = new Set<string>();
  private ate = 0;
  private emVoo: Promise<void> | null = null;
  private emVooGeracao = 0;
  private geracao = 0;
  static chave = (conta: number, unidade: string, jid: string): string => `${conta}|${unidade}|${jid}`;

  async tem(banco: BancoDosGrupos, conta: number, unidade: string, jid: string, agora: number): Promise<boolean> {
    if (agora >= this.ate) await this.recarregar(banco, agora);
    return this.set.has(GruposLigados.chave(conta, unidade, jid));
  }

  private recarregar(banco: BancoDosGrupos, agora: number): Promise<void> {
    // uma leitura em andamento de ANTES de uma liga/desliga nasceu velha: espera ela acabar e faz outra (senão a próxima mensagem do grupo recém-ligado seria contada como «não escolhido»)
    if (this.emVoo && this.emVooGeracao !== this.geracao) return this.emVoo.then(() => this.recarregar(banco, agora));
    if (this.emVoo) return this.emVoo;
    const g = this.geracao;
    this.emVooGeracao = g;
    const p = banco
      .todosLigados()
      .then((linhas) => {
        // uma liga/desliga que aconteceu enquanto lia vale mais que esta leitura (nasceu velha)
        if (g === this.geracao) {
          this.set = new Set(linhas.map((l) => GruposLigados.chave(l.contaId, l.unidade, l.jid)));
          this.ate = agora + LIGADOS_VALEM_MS;
        }
      })
      .catch((e) => {
        // falha: o que já estava em memória segue valendo por mais um pouco (o banco volta; o aviso perdido tem a importação para cobrir)
        this.ate = agora + 10_000;
        logger.warn({ erro: (e as Error)?.name ?? 'Error' }, 'crm-grupos: não consegui ler os grupos escolhidos');
      })
      .finally(() => {
        this.emVoo = null;
      });
    this.emVoo = p;
    return p;
  }

  /** a gestão ligou/desligou: o que está em memória já não vale */
  invalidar(): void {
    this.geracao++;
    this.ate = 0;
  }

  /** só para teste */
  _esquecer(): void {
    this.set = new Set();
    this.ate = 0;
    this.emVoo = null;
    this.emVooGeracao = 0;
    this.geracao = 0;
  }
}
export const gruposLigados = new GruposLigados();

const zerar = () => ({ grupoEscolhido: 0, gravadas: 0, repetidas: 0, naoEscolhido: 0, individual: 0, semUnidade: 0, ignoradas: 0, falhas: 0 });
let contadores = zerar();
let ultimoResumo = 0;
export const _contadoresDosGrupos = (): ReturnType<typeof zerar> => ({ ...contadores });
export function _esquecerOsContadoresDosGrupos(): void {
  contadores = zerar();
  ultimoResumo = 0;
}
function resumir(agora: number): void {
  if (!ultimoResumo) ultimoResumo = agora;
  if (agora - ultimoResumo < RESUMO_A_CADA_MS) return;
  const c = contadores;
  contadores = zerar();
  ultimoResumo = agora;
  if (Object.values(c).some((n) => n > 0)) logger.info(c, 'crm-grupos: resumo');
}

export const depsPadraoDaEntrada = (): DepsDaEntrada => ({ env: process.env, agora: Date.now, banco: bancoDosGrupos, contaDoAmbiente: () => contaChatwootDoAmbiente()?.conta ?? null });

/** Os registros do corpo do webhook: `data` pode ser um objeto, uma lista, ou `{ messages: [...] }`. */
function registrosDoCorpo(corpo: any): RegistroDaEvolution[] {
  const d = corpo?.data;
  if (Array.isArray(d)) return d;
  if (Array.isArray(d?.messages)) return d.messages;
  return d && typeof d === 'object' ? [d] : [];
}

/**
 * Trata o corpo de um webhook da Evolution. Nunca lança. Devolve quantas mensagens novas gravou (para o teste).
 * Chamado DEPOIS de a chave do webhook já ter sido conferida (`lidaEvolutionHandler`).
 */
export async function registrarGrupoDoWebhook(corpo: unknown, deps?: DepsDaEntrada): Promise<number> {
  try {
    const d = deps ?? depsPadraoDaEntrada();
    const c = corpo as { event?: unknown; instance?: unknown } | null;
    const evento = String(c?.event ?? '').toLowerCase().replace(/_/g, '.');
    if (evento !== 'messages.upsert') return 0; // todo outro evento (leitura, presença, entrega) nem chega aqui
    if (!algumaUnidadeComGrupos(d.env)) return 0; // desligado (padrão): nem lê o corpo
    const dono = unidadeDaInstancia(String(c?.instance ?? ''), d.contaDoAmbiente());
    if (!dono || !gruposLigadoNaUnidade(dono.slug, d.env)) {
      contadores.semUnidade++;
      return 0;
    }
    const agora = d.agora();
    let novas = 0;
    for (const r of registrosDoCorpo(corpo)) {
      const jid = r?.key?.remoteJid;
      if (!ehJidDeGrupo(jid)) {
        contadores.individual++;
        continue;
      }
      if (!(await gruposLigados.tem(d.banco, dono.conta, dono.slug, jid, agora))) {
        contadores.naoEscolhido++;
        continue;
      }
      contadores.grupoEscolhido++;
      const m = normalizarMensagem(r);
      if (!m) {
        contadores.ignoradas++;
        continue;
      }
      const n = await d.banco.gravarMensagens(dono.conta, dono.slug, [m]);
      if (n > 0) {
        contadores.gravadas++;
        novas++;
        if (m.autorChave && !m.deMim && !m.autorChave.startsWith('lid:')) d.pedirFoto?.(dono.conta, dono.slug, `p:${m.autorChave}`);
      } else contadores.repetidas++;
    }
    resumir(agora);
    return novas;
  } catch (e) {
    contadores.falhas++;
    logger.warn({ erro: (e as Error)?.name ?? 'Error' }, 'crm-grupos: aviso ignorado');
    return 0;
  }
}

