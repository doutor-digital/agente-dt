/**
 * O cliente da Evolution para os grupos do CRM. Uma instância por unidade (a do número não oficial). `buscar` é injetável: o teste troca por um falso e NADA sai pela rede.
 *
 * LEITURA: estado da conexão, lista de grupos, mensagens de um grupo, foto, arquivo de uma mensagem.
 * ESCRITA: UMA só, `enviarTexto` (a resposta da equipe ao grupo). Quem decide mandar é sempre uma pessoa logada, num grupo escolhido (`controllers/crm-grupos.controller.ts`).
 * A chave da instância vai só no cabeçalho `apikey`: nunca em log, nunca em erro.
 */
import type { EvolutionDosGrupos } from './crm-grupos-chave.js';
import type { RegistroDaEvolution } from './crm-grupos-mensagem.js';

export class ErroDaEvolution extends Error {
  constructor(readonly status: number | null, mensagem: string) {
    super(mensagem);
    this.name = 'ErroDaEvolution';
  }
}

export interface GrupoDaEvolution {
  jid: string;
  nome: string;
  participantes: number | null;
  fotoUrl: string | null;
  /** só os administradores escrevem */
  soAdmins: boolean;
}

export interface ArquivoDaMensagem {
  base64: string;
  mime: string;
  nome: string | null;
  tamanho: number | null;
}

/** A foto do WhatsApp só vem destes hosts (CDN do próprio WhatsApp/Meta): qualquer outro endereço devolvido pela Evolution é recusado (nunca baixamos de um destino qualquer). */
export function hostDeFotoPermitido(url: string): boolean {
  try {
    const u = new URL(url);
    if (u.protocol !== 'https:' || u.port) return false;
    return /(^|\.)(whatsapp\.net|whatsapp\.com|fbcdn\.net|cdninstagram\.com)$/.test(u.hostname);
  } catch {
    return false;
  }
}

export interface ClienteDaEvolution {
  conectada(): Promise<boolean>;
  listarGrupos(): Promise<GrupoDaEvolution[]>;
  /** as mensagens do grupo mais novas que `desdeSeg`, da mais nova para a mais velha, até `max` (e `maxPaginas` de 100) */
  mensagensDoGrupo(jid: string, desdeSeg: number, max?: number): Promise<{ registros: RegistroDaEvolution[]; truncado: boolean }>;
  /** o endereço da foto de perfil (de pessoa ou de grupo) ou null; erro de acesso lança */
  fotoDe(jid: string): Promise<string | null>;
  arquivoDaMensagem(waId: string): Promise<ArquivoDaMensagem | null>;
  enviarTexto(jid: string, texto: string): Promise<{ waId: string | null }>;
  /** os 4 últimos dígitos do número da instância (só para o rótulo «API não oficial · 5883»), ou null */
  finalDoNumero(): Promise<string | null>;
}

export function clienteDaEvolution(cfg: EvolutionDosGrupos, buscar: typeof fetch = globalThis.fetch): ClienteDaEvolution {
  const inst = encodeURIComponent(cfg.instancia);
  async function pedir(metodo: 'GET' | 'POST', caminho: string, corpo?: unknown, prazoMs = 20_000): Promise<any> {
    let r: Response;
    try {
      r = await buscar(`${cfg.url}${caminho}`, {
        method: metodo,
        headers: { apikey: cfg.chave, 'Content-Type': 'application/json' },
        ...(corpo === undefined ? {} : { body: JSON.stringify(corpo) }),
        signal: AbortSignal.timeout(prazoMs),
      });
    } catch (e) {
      throw new ErroDaEvolution(null, `sem resposta da Evolution (${(e as Error)?.name ?? 'erro'})`);
    }
    if (!r.ok) throw new ErroDaEvolution(r.status, `a Evolution respondeu ${r.status}`);
    try {
      return await r.json();
    } catch {
      throw new ErroDaEvolution(r.status, 'resposta da Evolution ilegível');
    }
  }
  return {
    async conectada() {
      try {
        const j = await pedir('GET', `/instance/connectionState/${inst}`, undefined, 15_000);
        return String(j?.instance?.state ?? j?.state ?? '') === 'open';
      } catch {
        return false;
      }
    },
    async listarGrupos() {
      const j = await pedir('GET', `/group/fetchAllGroups/${inst}?getParticipants=false`, undefined, 30_000);
      const lista: any[] = Array.isArray(j) ? j : [];
      return lista
        .filter((g) => /^[0-9-]+@g\.us$/.test(String(g?.id ?? '')))
        .map((g) => ({
          jid: String(g.id),
          nome: String(g.subject ?? '').trim().slice(0, 120) || 'Grupo sem nome',
          participantes: Number.isFinite(Number(g.size)) ? Number(g.size) : null,
          fotoUrl: typeof g.pictureUrl === 'string' && hostDeFotoPermitido(g.pictureUrl) ? g.pictureUrl : null,
          soAdmins: g.announce === true,
        }));
    },
    async mensagensDoGrupo(jid, desdeSeg, max = 2000) {
      const registros: RegistroDaEvolution[] = [];
      let alcancou = false;
      const MAX_PAGINAS = 25;
      for (let pagina = 1; pagina <= MAX_PAGINAS && registros.length < max; pagina++) {
        const j = await pedir('POST', `/chat/findMessages/${inst}`, { where: { key: { remoteJid: jid } }, page: pagina, offset: 100 });
        const lote: RegistroDaEvolution[] = j?.messages?.records ?? [];
        if (!lote.length) {
          alcancou = true;
          break;
        }
        for (const r of lote) {
          const t = Number((r.messageTimestamp as any)?.low ?? r.messageTimestamp);
          if (!(t > 0)) continue; // sem horário: não se sabe se é novo, nunca encerra a leitura
          if (t <= desdeSeg) alcancou = true;
          else registros.push(r);
        }
        if (alcancou || pagina >= Number(j?.messages?.pages ?? 1)) {
          alcancou = true;
          break;
        }
      }
      return { registros: registros.slice(0, max), truncado: !alcancou };
    },
    async fotoDe(jid) {
      const j = await pedir('POST', `/chat/fetchProfilePictureUrl/${inst}`, { number: jid }, 15_000);
      const u = j?.profilePictureUrl;
      return typeof u === 'string' && hostDeFotoPermitido(u) ? u : null;
    },
    async arquivoDaMensagem(waId) {
      const j = await pedir('POST', `/chat/getBase64FromMediaMessage/${inst}`, { message: { key: { id: waId } }, convertToMp4: false }, 60_000);
      if (typeof j?.base64 !== 'string' || !j.base64) return null;
      return { base64: j.base64, mime: String(j.mimetype ?? 'application/octet-stream'), nome: typeof j.fileName === 'string' ? j.fileName : null, tamanho: Number.isFinite(Number(j.size?.fileLength ?? j.size)) ? Number(j.size?.fileLength ?? j.size) : null };
    },
    async enviarTexto(jid, texto) {
      const j = await pedir('POST', `/message/sendText/${inst}`, { number: jid, text: texto }, 30_000);
      const id = j?.key?.id;
      return { waId: typeof id === 'string' && id ? id : null };
    },
    async finalDoNumero() {
      try {
        const j = await pedir('GET', `/instance/fetchInstances?instanceName=${inst}`, undefined, 15_000);
        const i = Array.isArray(j) ? j[0] : j;
        const n = String(i?.ownerJid ?? i?.number ?? '').replace(/@.*/, '').replace(/\D/g, '');
        return n.length >= 8 ? n.slice(-4) : null;
      } catch {
        return null;
      }
    },
  };
}
