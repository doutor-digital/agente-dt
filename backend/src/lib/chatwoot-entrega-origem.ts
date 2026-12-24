/**
 * «De quem é esta mensagem?» — a ponte entre o aviso de ENTREGA da Evolution e a mensagem do Chatwoot que nasceu no Chatwoot.
 *
 * O PROBLEMA (provado em 17/12/2026, número 5883, caixa 2): a mensagem que sai pelo CRM (Sofia, régua, resposta da equipe) é criada no Chatwoot SEM `source_id`; o Chatwoot a
 * entrega à Evolution, que a envia e guarda, no banco dela, o id do WhatsApp e o id da mensagem do Chatwoot. Quando o WhatsApp confirma a entrega, o aviso `messages.update` traz só o
 * id do WhatsApp (`keyId`) e o `@lid` do paciente: sem telefone e sem como achar a mensagem no Chatwoot. Resultado: de 53 mensagens entregues e ainda não lidas em 5 dias, 38 ficaram
 * com 1 risquinho (✓) e nunca o segundo (✓✓).
 *
 * O QUE ESTE ARQUIVO FAZ: pergunta à Evolution (`POST /chat/findMessages/<instância>` com `where.key.id`, uma leitura, ~170 ms) quem é esse `keyId`: o telefone verdadeiro
 * (`key.remoteJid` @s.whatsapp.net), o texto e a hora do envio. Com isso `processarEntrega` (chatwoot-lida.ts) acha a conversa pelo telefone e a ÚNICA mensagem em «sent» com esse texto
 * criada naquela janela. Nada de palpite: ambígua = não marca.
 *
 * CHAVE DE DESLIGAR: nasce LIGADO (se a unidade tem a chave da Evolution). `CHATWOOT_ENTREGA_ORIGEM_DESLIGADA=1` (ou `true`/`sim`/`yes`/`on`) desliga SÓ esta consulta, sem tirar a chave da Evolution (que serve também às
 * fotos e aos grupos); desligada, o aviso de entrega segue só pelo `WAID`, como antes.
 *
 * Credencial: a MESMA chave da instância e o mesmo endereço das fotos/grupos (`CHATWOOT_FOTOS_EVO_CHAVES`, `CHATWOOT_GRUPOS_EVO_CHAVES`): nenhuma chave nova. Só LEITURA: nada é enviado ao
 * paciente, nada é gravado na Evolution. A chave vai só no cabeçalho `apikey`: nunca em log nem em erro. Sem chave configurada para a unidade = sem consulta (o caminho de sempre segue).
 */
import { unidadeDaCaixa } from './chatwoot-unidades.js';
import { evolutionDaUnidade } from './crm-grupos-chave.js';
import type { OrigemDaMensagem } from './chatwoot-lida.js';

const PRAZO_MS = 8_000;

const texto = (v: unknown): string | null => (typeof v === 'string' && v.trim() ? v : null);

/** Mídia que pode sair SEM legenda: só nelas «sem texto» é um fato (o Chatwoot também guarda o anexo com conteúdo vazio). */
const MIDIAS = ['audioMessage', 'stickerMessage', 'imageMessage', 'videoMessage', 'documentMessage', 'ptvMessage'] as const;

/** Desembrulha mensagem temporária / «ver uma vez» / documento com legenda: o conteúdo de verdade está um nível abaixo. */
function conteudoDe(m: any): any {
  let atual = m ?? {};
  for (let i = 0; i < 4; i++) {
    const dentro = atual.ephemeralMessage?.message ?? atual.viewOnceMessage?.message ?? atual.viewOnceMessageV2?.message ?? atual.documentWithCaptionMessage?.message ?? atual.editedMessage?.message;
    if (!dentro) break;
    atual = dentro;
  }
  return atual;
}

/**
 * O registro da Evolution (`messages.records[i]`) → a origem, ou null se não é uma mensagem NOSSA com o id pedido. Telefone só de `@s.whatsapp.net` com 10+ dígitos (o sufixo `:12` do aparelho sai).
 * Sem texto e sem ser mídia conhecida (localização, contato, modelo, botões…): `enviadaEm` fica null e nada é marcado, porque «sem texto» só casa com anexo sem legenda se o tipo é de anexo.
 */
export function origemDoRegistro(r: any, keyId: string): OrigemDaMensagem | null {
  if (!r || r?.key?.id !== keyId || r?.key?.fromMe !== true) return null;
  const jid = [r.key.remoteJid, r.key.remoteJidAlt].find((j): j is string => typeof j === 'string' && /@s\.whatsapp\.net$/.test(j));
  const digitos = jid ? jid.split('@')[0]!.split(':')[0]!.replace(/\D/g, '') : '';
  const m = conteudoDe(r.message);
  const legenda = m.imageMessage?.caption ?? m.videoMessage?.caption ?? m.documentMessage?.caption;
  const t = texto(m.conversation) ?? texto(m.extendedTextMessage?.text) ?? texto(legenda);
  const ehMidia = MIDIAS.some((k) => m[k] !== undefined);
  const ts = Number(r.messageTimestamp?.low ?? r.messageTimestamp);
  return {
    telefone: digitos.length >= 10 ? digitos : null,
    texto: t,
    enviadaEm: (t !== null || ehMidia) && Number.isFinite(ts) && ts > 0 ? ts : null,
  };
}

export interface ContaDaEvolution {
  url: string;
  instancia: string;
  chave: string;
}

/** Pergunta à Evolution. Erro de rede/HTTP LANÇA (quem chama decide); mensagem desconhecida = null. */
export async function buscarOrigemNaEvolution(cfg: ContaDaEvolution, keyId: string, buscar: typeof fetch = globalThis.fetch): Promise<OrigemDaMensagem | null> {
  let r: Response;
  try {
    r = await buscar(`${cfg.url}/chat/findMessages/${encodeURIComponent(cfg.instancia)}`, {
      method: 'POST',
      headers: { apikey: cfg.chave, 'Content-Type': 'application/json' },
      body: JSON.stringify({ where: { key: { id: keyId } }, page: 1, offset: 5 }),
      signal: AbortSignal.timeout(PRAZO_MS),
    });
  } catch (e) {
    throw new Error(`sem resposta da Evolution (${(e as Error)?.name ?? 'erro'})`);
  }
  if (!r.ok) throw new Error(`a Evolution respondeu ${r.status} ao procurar a mensagem`);
  let j: any;
  try {
    j = await r.json();
  } catch {
    throw new Error('resposta da Evolution ilegível ao procurar a mensagem');
  }
  const registros: any[] = Array.isArray(j?.messages?.records) ? j.messages.records : [];
  for (const rec of registros) {
    const o = origemDoRegistro(rec, keyId);
    if (o) return o;
  }
  return null;
}

/**
 * A função de consulta da caixa (para a porta do Chatwoot), ou undefined quando a unidade não tem chave/instância da Evolution — ou quando a instância do aviso não é a da unidade
 * (nunca se pergunta a uma instância sobre mensagem de outra) — ou quando a chave `CHATWOOT_ENTREGA_ORIGEM_DESLIGADA` está ligada.
 */
export const CHAVE_DESLIGAR_ENTREGA_ORIGEM = 'CHATWOOT_ENTREGA_ORIGEM_DESLIGADA';

/** `1`, `true`, `sim`, `yes` ou `on` (qualquer caixa) desliga; vazio, ausente ou qualquer outra coisa deixa LIGADO. */
export const entregaOrigemDesligada = (env: NodeJS.ProcessEnv = process.env): boolean => ['1', 'true', 'sim', 'yes', 'on'].includes(String(env[CHAVE_DESLIGAR_ENTREGA_ORIGEM] ?? '').trim().toLowerCase());

export function consultaDaOrigem(caixa: number, instancia: string, env: NodeJS.ProcessEnv = process.env, buscar?: typeof fetch): ((keyId: string) => Promise<OrigemDaMensagem | null>) | undefined {
  if (entregaOrigemDesligada(env)) return undefined;
  const slug = unidadeDaCaixa(caixa);
  const cfg = slug ? evolutionDaUnidade(slug, env) : null;
  if (!cfg || cfg.instancia !== instancia || cfg.caixa !== caixa) return undefined;
  return (keyId) => buscarOrigemNaEvolution(cfg, keyId, buscar);
}
