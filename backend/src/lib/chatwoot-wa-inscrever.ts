/**
 * «INSCRIÇÃO» NA PRESENÇA DO PACIENTE (fase B do «digitando…/online», 15/12/2026).
 *
 * PROVADO EM PRODUÇÃO (15/12, 15:42–16:15 UTC): com `PRESENCE_UPDATE` no webhook da instância, 19 mensagens de pacientes chegaram e NENHUM aviso de presença veio. O Baileys nunca se
 * inscreve sozinho (`presenceSubscribe`); só a Evolution o faz ao ENVIAR com atraso ou em `POST /chat/sendPresence/<instância>` (lido no código do contêiner, v2.3.8).
 *
 * O QUE ESTA ROTA FAZ: quando alguém da equipe ABRE a conversa de um paciente da caixa não oficial (Evolution), o servidor chama
 * `POST /chat/sendPresence/<instância> {number, presence:"paused", delay:0}`. No código da Evolution isso é, nesta ordem: confere que o número existe no WhatsApp, `presenceSubscribe(jid)`,
 * manda `chatstate paused` ao paciente, espera 0 ms e manda `chatstate paused` de novo. NUNCA manda «composing» (digitando) nem «available» (online): o paciente não vê nada
 * («parou de digitar» de quem não estava digitando) e o celular da clínica continua recebendo notificação (`alwaysOnline` fica como está, `false`).
 *
 * Cuidados (cada um tem teste):
 *  - Chave própria `wa-presenca-inscrever` (catálogo de automações: a Doutor Digital liga/desliga pelo console, sem deploy; `.env` `CHATWOOT_WA_PRESENCA_INSCREVER` só como padrão). Nasce DESLIGADA.
 *    «Só no papel» conta o que faria e não chama a Evolution.
 *  - Só conversa de uma caixa Evolution, de conta em `CHATWOOT_WA_PRESENCA_CONTAS`, de paciente com telefone: grupo (`@g.us`) e `@lid` (sem telefone) ficam de fora.
 *  - Freio: no máximo 1 inscrição por paciente a cada N minutos (`CHATWOOT_WA_PRESENCA_INSCREVER_MIN`, padrão 10, de 2 a 60) e teto global de 6 por minuto; falha repetida espera 1 min.
 *    O N é uma ESCOLHA, não um fato: a documentação do Baileys não diz quanto a inscrição dura no WhatsApp; o WhatsApp Web se inscreve de novo a cada abertura de conversa, e 10 min limita o ritmo.
 *  - Credencial: a MESMA chave da instância e o mesmo endereço das fotos (`CHATWOOT_FOTOS_EVO_CHAVES`, `CHATWOOT_FOTOS_EVO_URL`): nenhuma chave nova. Nunca imprime chave, endereço nem telefone.
 *  - Falha nunca lança: o resultado é um texto que a rota devolve e o log só conta.
 */
import { logger } from './logger.js';
import { INSTANCIA_CAIXA, contaDaCaixa, unidadeDaCaixa } from './chatwoot-unidades.js';
import { chaveDoTelefone } from './chatwoot-lida.js';
import { estadoDaAutomacao, type Estado } from './automacoes-estado.js';
import { configDasFotos } from './chatwoot-fotos-contatos.js';
import { contaChatwootDoAmbiente } from '../mcp-remoto/chatwoot.js';

export const ID_INSCREVER = 'wa-presenca-inscrever';
export const INSCREVER_PADRAO_MIN = 10;
export const TETO_POR_MINUTO = 6;
export const ESPERA_DEPOIS_DE_FALHA_MS = 60_000;

export type ResultadoDaInscricao =
  | 'inscrito'
  | 'seco'
  | 'recente'
  | 'limite'
  | 'desligado'
  | 'caixa' // a conversa não é de uma caixa Evolution (ou é de outra conta)
  | 'sem-telefone' // grupo, @lid, Instagram… ou número que não é de telefone
  | 'sem-chave'
  | 'falha';

/** Minutos entre duas inscrições do mesmo paciente: de 2 a 60; lixo = 10. */
export function minutosEntreInscricoes(env: NodeJS.ProcessEnv = process.env): number {
  const n = Number(String(env.CHATWOOT_WA_PRESENCA_INSCREVER_MIN ?? '').trim());
  return Number.isFinite(n) && n > 0 ? Math.min(60, Math.max(2, Math.floor(n))) : INSCREVER_PADRAO_MIN;
}

/** A instância Evolution de uma caixa (o mapa vem do banco, nunca do código), ou `undefined`. */
export function instanciaDaCaixa(caixa: number): string | undefined {
  return Object.entries(INSTANCIA_CAIXA).find(([, c]) => c === caixa)?.[0];
}

/** Telefone só de dígitos (10 a 15) de um contato de conversa individual; grupo, `@lid` e coisa que não é telefone = `null`. */
export function telefoneDaInscricao(sender: { phone_number?: unknown; identifier?: unknown } | null | undefined): string | null {
  const id = String(sender?.identifier ?? '');
  if (/@(?:g\.us|lid|broadcast)$/.test(id)) return null;
  const d = String(sender?.phone_number ?? '').replace(/\D/g, '');
  return d.length >= 10 && d.length <= 15 ? d : null;
}

export type EnviarPaused = (o: { url: string; instancia: string; chave: string; telefone: string }) => Promise<boolean>;

/** `POST /chat/sendPresence/<instância>` com `paused` e `delay:0`. true = a Evolution aceitou. Nunca lança. */
export const enviarPausedPelaEvolution: EnviarPaused = async (o) => {
  try {
    const r = await fetch(`${o.url}/chat/sendPresence/${encodeURIComponent(o.instancia)}`, {
      method: 'POST',
      headers: { apikey: o.chave, 'Content-Type': 'application/json' },
      body: JSON.stringify({ number: o.telefone, presence: 'paused', delay: 0 }),
      signal: AbortSignal.timeout(15_000),
    });
    return r.ok;
  } catch {
    return false;
  }
};

// ── o freio (memória) ─────────────────────────────────────────────────────────────────────────

export interface MemoriaDaInscricao {
  /** `<caixa>:<chave do telefone>` → até quando não se inscreve de novo */
  pacientes: Map<string, number>;
  /** `<conta>:<conversa>` → até quando a rota nem olha o Chatwoot (já inscrita, ou não é de caixa Evolution) */
  conversas: Map<string, number>;
  /** os instantes das inscrições do último minuto */
  minuto: number[];
}
export const novaMemoriaDaInscricao = (): MemoriaDaInscricao => ({ pacientes: new Map(), conversas: new Map(), minuto: [] });
export const memoriaPadraoDaInscricao = novaMemoriaDaInscricao();
const MAX_CHAVES = 3000;

function limpar(m: Map<string, number>, agora: number): void {
  if (m.size < MAX_CHAVES) return;
  for (const [k, ate] of m) if (ate <= agora) m.delete(k);
  while (m.size >= MAX_CHAVES) m.delete(m.keys().next().value as string);
}

/** A rota pergunta ANTES de ler a conversa no Chatwoot: conversa já tratada há pouco responde na hora, sem tocar em nada. */
export function conversaJaTratada(mem: MemoriaDaInscricao, conta: number, conversa: number, agora: number): boolean {
  return (mem.conversas.get(`${conta}:${conversa}`) ?? 0) > agora;
}

// ── contadores para o log (só números) ────────────────────────────────────────────────────────

const zerar = (): Record<ResultadoDaInscricao, number> => ({ inscrito: 0, seco: 0, recente: 0, limite: 0, desligado: 0, caixa: 0, 'sem-telefone': 0, 'sem-chave': 0, falha: 0 });
let contadores = zerar();
let ultimoResumo = 0;
function contar(r: ResultadoDaInscricao, agora: number): void {
  contadores[r]++;
  if (!ultimoResumo) ultimoResumo = agora;
  if (agora - ultimoResumo < 5 * 60_000) return;
  const c = contadores;
  contadores = zerar();
  ultimoResumo = agora;
  logger.info(c, 'wa-inscrever: resumo');
}
/** Só para teste. */
export function _esquecerAInscricao(): void {
  memoriaPadraoDaInscricao.pacientes.clear();
  memoriaPadraoDaInscricao.conversas.clear();
  memoriaPadraoDaInscricao.minuto.length = 0;
  contadores = zerar();
  ultimoResumo = 0;
}
export const _contadoresDaInscricao = (): Record<ResultadoDaInscricao, number> => ({ ...contadores });

// ── a decisão ─────────────────────────────────────────────────────────────────────────────────

export interface PedidoDeInscricao {
  conta: number;
  conversa: number;
  caixa: number;
  sender: { phone_number?: unknown; identifier?: unknown } | null | undefined;
}

export interface DepsDaInscricao {
  env: NodeJS.ProcessEnv;
  agora(): number;
  mem: MemoriaDaInscricao;
  enviar: EnviarPaused;
}
export const depsPadraoDaInscricao = (): DepsDaInscricao => ({ env: process.env, agora: Date.now, mem: memoriaPadraoDaInscricao, enviar: enviarPausedPelaEvolution });

/**
 * Decide e (se ligada) manda o «parou de digitar». A conta já foi conferida pela rota (login + membro + conta da chave). Nunca lança.
 * Devolve o resultado e grava no freio: a conversa tratada (inscrita, ou que não é de caixa Evolution) não volta a olhar o Chatwoot pelo mesmo prazo.
 */
export async function inscreverNaPresenca(p: PedidoDeInscricao, d: DepsDaInscricao = depsPadraoDaInscricao()): Promise<ResultadoDaInscricao> {
  const agora = d.agora();
  const minMs = minutosEntreInscricoes(d.env) * 60_000;
  const chaveConversa = `${p.conta}:${p.conversa}`;
  const fim = (r: ResultadoDaInscricao, guardarConversaMs = 0): ResultadoDaInscricao => {
    if (guardarConversaMs > 0) {
      limpar(d.mem.conversas, agora);
      d.mem.conversas.set(chaveConversa, agora + guardarConversaMs);
    }
    contar(r, agora);
    return r;
  };
  try {
    const instancia = instanciaDaCaixa(p.caixa);
    const contaDaCaixaPedida = contaDaCaixa(p.caixa);
    const contaCerta = typeof contaDaCaixaPedida === 'number' ? contaDaCaixaPedida : contaDaCaixaPedida === null ? contaChatwootDoAmbiente(d.env)?.conta : undefined;
    // caixa que não é Evolution, ou conta que não bate: nada a fazer, e nem se olha de novo por um bom tempo
    // (caixa 0 = a conversa veio sem `inbox_id`: não se guarda, para um corpo torto não envenenar a conversa)
    if (!instancia || contaCerta !== p.conta) return fim('caixa', p.caixa > 0 ? 30 * 60_000 : 0);
    const slug = unidadeDaCaixa(p.caixa);
    const estado: Estado = slug ? estadoDaAutomacao(slug, ID_INSCREVER, d.env.CHATWOOT_WA_PRESENCA_INSCREVER) : 'desligado';
    if (!slug || estado === 'desligado') return fim('desligado', 5 * 60_000); // a chave é por unidade: a conversa de uma unidade desligada não é relida por 5 min
    const telefone = telefoneDaInscricao(p.sender);
    if (!telefone) return fim('sem-telefone', 5 * 60_000); // curto: o contato pode ganhar o telefone logo depois
    const chavePaciente = `${p.caixa}:${chaveDoTelefone(telefone) ?? telefone}`;
    const ate = d.mem.pacientes.get(chavePaciente) ?? 0;
    if (ate > agora) return fim('recente', ate - agora); // a conversa fica quieta só até o fim do prazo DO PACIENTE (não ganha prazo novo)
    if (estado === 'seco') return fim('seco', minMs); // só no papel: conta, não chama a Evolution
    const cfg = configDasFotos(d.env);
    const chave = cfg.chaves[slug];
    if (!chave) return fim('sem-chave', 5 * 60_000);
    d.mem.minuto = d.mem.minuto.filter((t) => agora - t < 60_000);
    if (d.mem.minuto.length >= TETO_POR_MINUTO) return fim('limite', 30_000);
    d.mem.minuto.push(agora);
    // o prazo do paciente vale ANTES da chamada (que pode levar segundos): duas abas ou duas conversas do mesmo telefone não passam juntas; falhou, encurta para 1 min
    limpar(d.mem.pacientes, agora);
    d.mem.pacientes.set(chavePaciente, agora + minMs);
    const ok = await d.enviar({ url: cfg.url, instancia, chave, telefone });
    if (!ok) {
      d.mem.pacientes.set(chavePaciente, agora + ESPERA_DEPOIS_DE_FALHA_MS); // falha: espera 1 min, nunca martela
      return fim('falha', ESPERA_DEPOIS_DE_FALHA_MS);
    }
    return fim('inscrito', minMs);
  } catch (err) {
    logger.warn({ erro: (err as Error)?.name ?? 'Error' }, 'wa-inscrever: falhou (ignorado)');
    return fim('falha', ESPERA_DEPOIS_DE_FALHA_MS);
  }
}
