/**
 * DADOS FICTÍCIOS — SÓ PARA A PRÉVIA LOCAL (importado por `ficticia.ts`, que só entra no `vite dev`).
 * Devolve EXATAMENTE o formato de `GET /api/contexto-registros` e `GET /api/contexto-registros/:id` (`contratos.ts`, parte A2),
 * inclusive a paginação por cursor `"<createdAt ISO>|<id>"` e os erros 400/404 com `{ error }`. Nada daqui é de uma clínica real.
 */
import type {
  CanalDoRegistro,
  ChamadaDoRegistro,
  ErroDeLeituraDoRegistro,
  FonteDoRegistro,
  NomeDaFonte,
  RegistroDeContexto,
  RespostaDaListaDeRegistros,
  RespostaDoDetalheDoRegistro,
  SituacaoDaFonte,
} from '../contratos';
import type { PedidoDeRegistros } from './fonte';

interface ExecucaoBase {
  id: string;
  threadId: string;
  unitId: string;
  createdAt: string;
  latencyMs: number | null;
}

function sorteioDeSemente(semente: number) {
  let a = semente >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const FONTES_KOMMO: NomeDaFonte[] = ['historico_do_checkpoint', 'memoria_do_lead', 'consulta_do_lead', 'etapa_do_cartao', 'paciente_na_franquia', 'conversa_com_outra_sofia', 'base_de_conhecimento', 'licoes', 'modelos_de_mensagem'];
const FONTES_ATENDE: NomeDaFonte[] = ['chatwoot_mensagens_lidas', 'chatwoot_falas', 'chatwoot_anexos_lidos', 'contexto_do_paciente', 'base_de_conhecimento', 'licoes', 'modelos_de_mensagem'];
const ERROS = ['P2024', 'TypeError', 'ECONNRESET', 'Erro'];

export function gerarRegistrosFicticios(execucoes: ExecucaoBase[], unidades: Array<{ id: string; slug: string }>, agora: number) {
  const rnd = sorteioDeSemente(1210);
  const entre = (a: number, b: number) => Math.round(a + rnd() * (b - a));
  const pick = <T,>(l: readonly T[]): T => l[Math.floor(rnd() * l.length)]!;
  let seq = 0;
  const novoId = () => `00000000-0000-4000-8000-${String(++seq).padStart(12, '0')}`;

  const fontesDe = (canal: CanalDoRegistro): { fontes: FonteDoRegistro[]; erros: ErroDeLeituraDoRegistro[]; faltas: NomeDaFonte[] } => {
    const nomes = canal === 'kommo' ? FONTES_KOMMO : FONTES_ATENDE;
    const erros: ErroDeLeituraDoRegistro[] = [];
    const faltas: NomeDaFonte[] = [];
    const fontes = nomes.map((fonte): FonteDoRegistro => {
      const r = rnd();
      let situacao: SituacaoDaFonte = r < 0.62 ? 'usada' : r < 0.74 ? 'vazia' : r < 0.84 ? 'desligada' : r < 0.93 ? 'cortada' : 'falhou';
      if (fonte === 'conversa_com_outra_sofia' && canal === 'kommo' && rnd() < 0.7) situacao = 'desligada';
      if (fonte === 'paciente_na_franquia' && rnd() < 0.3) situacao = 'inexistente_no_canal';
      const total = situacao === 'cortada' ? entre(30, 120) : null;
      const base: FonteDoRegistro = {
        fonte,
        situacao,
        quantidade: situacao === 'usada' || situacao === 'cortada' ? (total ? Math.round(total * (0.4 + rnd() * 0.4)) : entre(1, 12)) : situacao === 'vazia' ? 0 : null,
        total_disponivel: total,
        idade_do_dado_s: situacao === 'usada' && rnd() < 0.5 ? entre(5, 90_000) : null,
        ms: situacao === 'desligada' || situacao === 'inexistente_no_canal' ? null : entre(1, situacao === 'falhou' ? 8000 : 140),
        detalhe: null,
      };
      if (situacao === 'cortada') base.detalhe = fonte === 'historico_do_checkpoint' ? 'poda_do_historico' : fonte === 'chatwoot_falas' ? 'teto_de_falas' : 'pagina_cheia';
      if (situacao === 'falhou') {
        base.detalhe = rnd() < 0.5 ? 'tempo_esgotado' : null;
        erros.push({ fonte, tipo: pick(ERROS) });
      }
      if (situacao === 'desligada') base.detalhe = rnd() < 0.5 ? 'nao_consultada' : null;
      if (situacao === 'vazia') base.detalhe = rnd() < 0.4 ? 'resposta_vazia' : null;
      if (situacao === 'falhou' || situacao === 'cortada') faltas.push(fonte);
      return base;
    });
    return { fontes, erros, faltas };
  };

  const montar = (unitId: string, canal: CanalDoRegistro, quando: number, extra: Partial<RegistroDeContexto>): RegistroDeContexto => {
    const { fontes, erros, faltas } = fontesDe(canal);
    const forma = rnd();
    const prefixo = forma < 0.62 ? entre(12_000, 22_000) : null;
    const dinamico = prefixo !== null ? entre(800, 6_000) : null;
    const total = forma < 0.62 && prefixo !== null && dinamico !== null ? prefixo + dinamico : forma < 0.92 ? entre(8_000, 26_000) : null;
    if (forma >= 0.62 && forma < 0.92 && fontes[0]) fontes[0] = { ...fontes[0], detalhe: 'prompt_unico' };
    return {
      id: novoId(),
      unitId,
      canal,
      threadId: canal === 'kommo' ? `exemplo-lead-${entre(100, 999)}` : null,
      contaChatwoot: canal === 'chatwoot' ? (rnd() < 0.8 ? 4 : null) : null,
      caixaChatwoot: canal === 'chatwoot' ? entre(1, 12) : null,
      conversaChatwoot: canal === 'chatwoot' ? entre(1000, 3000) : null,
      traceId: null,
      montagemMs: forma < 0.95 ? entre(40, 900) : null,
      passadas: entre(1, 3),
      primeiroTurno: forma < 0.95 ? rnd() < 0.2 : null,
      caracteresPrefixo: prefixo,
      caracteresDinamico: dinamico,
      caracteresTotal: total,
      fontes,
      faltas,
      errosDeLeitura: erros,
      createdAt: new Date(quando).toISOString(),
      ...extra,
    };
  };

  const registros: RegistroDeContexto[] = [];
  // 1) um registro Kommo para cada execução fictícia (traceId = id da execução: dá para abrir no Inspetor)
  for (const e of execucoes) {
    registros.push(montar(e.unitId, 'kommo', Date.parse(e.createdAt) + (e.latencyMs ?? 3000), { traceId: e.id, threadId: e.threadId }));
  }
  // 2) o restante de uma clínica grande (para haver mais de uma página) e do CRM Atende
  const [norte, sul] = unidades;
  if (norte) {
    for (let i = 0; i < 70; i++) {
      const semTrace = i % 17 === 5; // linha do Kommo gravada sem trace: a tela não pode dizer «sem chamadas»
      registros.push(montar(norte.id, 'kommo', agora - (20 + i * 31) * 60_000, { traceId: semTrace ? null : `trace-ficticio-${i}` }));
    }
    for (let i = 0; i < 42; i++) registros.push(montar(norte.id, 'chatwoot', agora - (8 + i * 47) * 60_000, {}));
  }
  if (sul) for (let i = 0; i < 6; i++) registros.push(montar(sul.id, 'chatwoot', agora - (60 + i * 200) * 60_000, {}));

  // 3) um registro com valores que a tela ainda não conhece: aparecem crus, sem quebrar
  if (norte) {
    const r = montar(norte.id, 'kommo', agora - 4 * 60_000, { traceId: 'trace-ficticio-novo' });
    r.fontes = [
      ...r.fontes.slice(0, 3),
      { fonte: 'fonte_nova_inventada' as NomeDaFonte, situacao: 'em_cache' as SituacaoDaFonte, quantidade: 2, total_disponivel: null, idade_do_dado_s: 40, ms: 3, detalhe: 'motivo_novo' as FonteDoRegistro['detalhe'] },
    ];
    r.faltas = [];
    r.errosDeLeitura = [];
    registros.push(r);
  }
  return registros.sort(ordem);
}

const ordem = (a: RegistroDeContexto, b: RegistroDeContexto): number => (a.createdAt === b.createdAt ? (a.id < b.id ? 1 : -1) : a.createdAt < b.createdAt ? 1 : -1);

/** Erro HTTP no formato que o axios entrega. */
function http(status: number, error?: string) {
  return Object.assign(new Error(`HTTP ${status}`), { response: { status, data: error ? { error } : {} } });
}

const lerData = (v: string | undefined): number | 'invalida' | undefined => {
  if (!v) return undefined;
  const t = Date.parse(v);
  return Number.isNaN(t) ? 'invalida' : t;
};

/** A mesma validação do controller real, para a prévia mostrar os mesmos 400. */
export function listarFicticio(todos: RegistroDeContexto[], p: PedidoDeRegistros): RespostaDaListaDeRegistros {
  if (!p.unitId) throw http(400, 'unitId_obrigatorio');
  const de = lerData(p.de);
  const ate = lerData(p.ate);
  const [dataDoCursor, ...resto] = (p.antes ?? '').split('|');
  const antesEm = p.antes ? lerData(dataDoCursor) : undefined;
  if (de === 'invalida' || ate === 'invalida' || antesEm === 'invalida') throw http(400, 'data_invalida');
  if (p.canal && p.canal !== 'kommo' && p.canal !== 'chatwoot') throw http(400, 'canal_invalido');
  const limite = p.limite ?? 50;
  if (!Number.isInteger(limite) || limite < 1 || limite > 200) throw http(400, 'limite_invalido');
  const antesId = resto.join('|') || undefined;
  const filtrados = todos
    .filter((r) => r.unitId === p.unitId)
    .filter((r) => !p.canal || r.canal === p.canal)
    .filter((r) => !p.threadId || r.threadId === p.threadId)
    .filter((r) => de === undefined || Date.parse(r.createdAt) >= de)
    .filter((r) => ate === undefined || Date.parse(r.createdAt) <= ate)
    .filter((r) => {
      if (antesEm === undefined) return true;
      const t = Date.parse(r.createdAt);
      return t < antesEm || (t === antesEm && antesId !== undefined && r.id < antesId);
    })
    .sort(ordem);
  const pagina = filtrados.slice(0, limite);
  const ultimo = pagina[pagina.length - 1];
  return { registros: pagina, proximo: pagina.length === limite && ultimo ? `${ultimo.createdAt}|${ultimo.id}` : null };
}

export function detalheFicticio(todos: RegistroDeContexto[], id: string, chamadasDaExecucao: (traceId: string) => ChamadaDoRegistro[] | null): RespostaDoDetalheDoRegistro {
  const registro = todos.find((r) => r.id === id);
  if (!registro) throw http(404, 'registro_nao_encontrado');
  if (registro.traceId) {
    const reais = chamadasDaExecucao(registro.traceId);
    const chamadas = reais ?? [chamadaInventada(registro, 1), ...(registro.passadas && registro.passadas > 1 ? [chamadaInventada(registro, 2)] : [])];
    return { registro, ligacao: 'trace_id', chamadas };
  }
  if (registro.canal === 'chatwoot') return { registro, ligacao: 'contexto_registro_id', chamadas: [chamadaInventada(registro, 1)] };
  return { registro, ligacao: 'indisponivel_sem_trace_id', chamadas: [] };
}

function chamadaInventada(r: RegistroDeContexto, n: number): ChamadaDoRegistro {
  const entrada = 6_000 + (n * 733) % 3000;
  return {
    id: `chamada-ficticia-${r.id.slice(-6)}-${n}`,
    model: 'exemplo-grande',
    endpoint: 'chat.completions',
    promptTokens: entrada,
    completionTokens: 120 + n * 40,
    totalTokens: entrada + 120 + n * 40,
    costUsd: 0.0214 * n,
    latencyMs: 1800 + n * 400,
    status: 'success',
    createdAt: new Date(Date.parse(r.createdAt) - (3 - n) * 1500).toISOString(),
  };
}

/** `?estado=…` da prévia, para os estados de erro desta API: 401, 403, 400 (limite) e 404 no detalhe. */
export function erroSimulado(estado: string | null, ehDetalhe: boolean) {
  if (estado === '401') return http(401);
  if (estado === '403') return http(403);
  if (estado === '400') return http(400, 'limite_invalido');
  if (estado === '404' && ehDetalhe) return http(404, 'registro_nao_encontrado');
  return null;
}
