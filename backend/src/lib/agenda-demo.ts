/**
 * A FRANQUIA DE MENTIRA da clínica de demonstração (pedido do João, 17/12/2026: «a demo NÃO pode chamar a franquia real nem gravar em clínica real»).
 *
 * A Sofia agenda pelo CRM da franquia Doutor Hérnia (`services/spine.service.ts`, API HTTP). Numa unidade com a chave explícita `demo: true` na configuração
 * (`chatwoot-unidades.ts` → `ehUnidadeDemo`), `spine.service` troca o cliente HTTP por ESTE: um servidor de mentira que fala os mesmos endereços e devolve as mesmas formas
 * de resposta. Assim buscar horários, cadastrar paciente, agendar, remarcar, cancelar e confirmar usam EXATAMENTE o código de sempre (normalização, trava, mensagens de erro) —
 * só o fim da linha é outro — e nenhuma ferramenta da Sofia precisa saber que existe demonstração (módulo fundo, interface rasa).
 *
 *  - HORÁRIOS: a agenda tem «ocupados» PLAUSÍVEIS (cerca de 28% dos horários, sempre os mesmos para o mesmo dia: o resultado é determinístico, não pisca entre uma consulta e outra) mais as
 *    consultas que a própria demonstração marcou. Cancelada some da grade (o horário volta a ficar livre).
 *  - ESCRITA: pacientes, leads e agendamentos ficam na tabela `demo_franquia_registro`, presos ao id da unidade de demonstração. Nenhuma unidade de verdade lê nem escreve ali.
 *  - ERROS: horário já ocupado ou no passado recusa com 409/422, como a franquia de verdade (o `describe` do spine.service os lê como erro de HTTP).
 *
 * Nada aqui chama a rede.
 */
import { AxiosError, type AxiosInstance } from 'axios';
import { prisma } from './prisma.js';
import { configDaUnidade } from './chatwoot-unidades.js';

/** Id público = id da linha + isto: nunca se confunde com id de franquia de verdade. */
export const ID_BASE_DEMO = 9_000_000;
const ID_BASE_DOS_OCUPADOS = 8_000_000;

export type TipoDeRegistro = 'paciente' | 'lead' | 'agendamento';

export interface RegistroDemo {
  id: number;
  tipo: TipoDeRegistro;
  dados: Record<string, unknown>;
  criadoEm: Date;
}

export interface RepositorioDemo {
  listar(unitId: string, tipo: TipoDeRegistro): Promise<RegistroDemo[]>;
  achar(unitId: string, tipo: TipoDeRegistro, id: number): Promise<RegistroDemo | null>;
  criar(unitId: string, tipo: TipoDeRegistro, dados: Record<string, unknown>): Promise<RegistroDemo>;
  atualizar(unitId: string, id: number, dados: Record<string, unknown>): Promise<void>;
}

/** A tabela `demo_franquia_registro`. Toda leitura e escrita leva o `unit_id`: uma unidade nunca enxerga o registro de outra. */
export function repositorioDoBanco(): RepositorioDemo {
  const para = (l: { id: number; tipo: string; dados: unknown; criadoEm: Date }): RegistroDemo => ({ id: l.id, tipo: l.tipo as TipoDeRegistro, dados: (l.dados ?? {}) as Record<string, unknown>, criadoEm: l.criadoEm });
  return {
    async listar(unitId, tipo) {
      return (await prisma.demoFranquiaRegistro.findMany({ where: { unitId, tipo }, orderBy: { id: 'asc' } })).map(para);
    },
    async achar(unitId, tipo, id) {
      const l = await prisma.demoFranquiaRegistro.findFirst({ where: { id, unitId, tipo } });
      return l ? para(l) : null;
    },
    async criar(unitId, tipo, dados) {
      return para(await prisma.demoFranquiaRegistro.create({ data: { unitId, tipo, dados: dados as object } }));
    },
    async atualizar(unitId, id, dados) {
      await prisma.demoFranquiaRegistro.updateMany({ where: { id, unitId }, data: { dados: dados as object } });
    },
  };
}

let repositorioForcado: RepositorioDemo | undefined;
/** Só para teste: troca a tabela por uma memória. `undefined` volta ao banco. */
export function _usarRepositorioDemo(r: RepositorioDemo | undefined): void {
  repositorioForcado = r;
}

// ── fuso e relógio (cópia mínima, sem importar o spine.service: ele importa este arquivo) ─────────────

const TZ_PADRAO = 'America/Sao_Paulo';

function instanteNoFuso(d: Date, tz: string): string {
  const fmt = new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false });
  const p: Record<string, string> = {};
  for (const part of fmt.formatToParts(d)) p[part.type] = part.value;
  const hora = p.hour === '24' ? '00' : p.hour;
  return `${p.year}-${p.month}-${p.day}T${hora}:${p.minute}:${p.second}`;
}

const deslocamentoMs = (d: Date, tz: string): number => Date.parse(`${instanteNoFuso(d, tz)}Z`) - d.getTime();

function localParaUtc(local: string, tz: string): string {
  const palpite = Date.parse(`${local}Z`);
  let ms = palpite - deslocamentoMs(new Date(palpite), tz);
  ms = palpite - deslocamentoMs(new Date(ms), tz);
  return new Date(ms).toISOString();
}

const somarDias = (dia: string, n: number): string => new Date(Date.parse(`${dia}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);

// ── a grade de mentira ─────────────────────────────────────────────────────────────────────────────

/** Horários que existem na grade de mentira (de 30 em 30 min); a grade da unidade (`spine_agenda_*`) escolhe quais a Sofia oferece. */
const PRIMEIRO_MINUTO = 7 * 60;
const ULTIMO_MINUTO = 19 * 60;
const PASSO = 30;
/** Fração aproximada de horários «ocupados» por pacientes inventados. */
export const PERCENTUAL_OCUPADO = 28;

const hhmm = (m: number): string => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
const minutos = (t: string): number => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));

/** Hash estável (FNV-1a) — o mesmo dia/horário/unidade dá sempre o mesmo resultado. */
function hash(texto: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < texto.length; i++) {
    h ^= texto.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h >>> 0;
}

/** Este horário (local, na grade de 30 min) é um dos «ocupados» inventados? Só dia de semana: sábado e domingo nunca têm «ocupados» inventados. */
export function ocupadoInventado(chave: string, dia: string, hora: string): boolean {
  const dow = new Date(`${dia}T00:00:00Z`).getUTCDay();
  if (dow === 0 || dow === 6) return false;
  return hash(`${chave}|${dia}|${hora}`) % 100 < PERCENTUAL_OCUPADO;
}

const NOMES_INVENTADOS = ['Marlene P.', 'José Carlos T.', 'Aparecida S.', 'Rogério M.', 'Luzia F.', 'Antônio B.', 'Cleide R.', 'Valdir N.', 'Sônia A.', 'Edson L.'];

function nomeInventado(unitId: string, dia: string, hora: string): string {
  return `${NOMES_INVENTADOS[hash(`n|${unitId}|${dia}|${hora}`) % NOMES_INVENTADOS.length]} (demonstração)`;
}

const CATEGORIAS = [
  { idCategory: 1, name: 'Avaliação' },
  { idCategory: 2, name: 'Reavaliação' },
  { idCategory: 3, name: 'Retorno' },
  { idCategory: 4, name: 'Retorno com exames' },
  { idCategory: 5, name: 'Sessão' },
];

const ORIGENS = [
  { idSource: 20, name: 'Anúncio Meta' },
  { idSource: 21, name: 'Indicação' },
  { idSource: 22, name: 'IA SOFIA' },
];

const STATUS: Record<number, string> = { 37: 'Agendado', 38: 'Confirmado', 42: 'Atendido', 57: 'Desmarcado' };

// ── o servidor de mentira ──────────────────────────────────────────────────────────────────────────

export interface UnidadeDaDemo {
  /** o slug da unidade é a ÚNICA chave do que a demonstração grava e lê (o `unit_id` da tabela): quem chama com a `Unit` inteira e quem chama só com o slug enxergam o mesmo */
  slug: string;
  spineTimezone?: string | null;
}

function recusa(status: number, mensagem: string): AxiosError {
  return new AxiosError(mensagem, status >= 500 ? 'ERR_BAD_RESPONSE' : 'ERR_BAD_REQUEST', undefined, null, {
    status,
    statusText: mensagem,
    data: { error: mensagem },
    headers: {},
    config: { headers: {} } as never,
  });
}

/** Um agendamento por vez em cada unidade (o conflito é conferido e a linha gravada sem ninguém no meio): retentativa de webhook ou dois pacientes no mesmo segundo não marcam o mesmo horário duas vezes. Um só processo serve. */
const filas = new Map<string, Promise<unknown>>();
function umPorVez<T>(chave: string, fn: () => Promise<T>): Promise<T> {
  const anterior = filas.get(chave) ?? Promise.resolve();
  const atual = anterior.catch(() => undefined).then(fn);
  filas.set(chave, atual.catch(() => undefined));
  return atual;
}

const sem = (v: unknown): string => String(v ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').trim().toLowerCase();
const soDigitos = (v: unknown): string => String(v ?? '').replace(/\D/g, '');
const idPublico = (idLinha: number): number => ID_BASE_DEMO + idLinha;
const idDaLinha = (idPublico_: unknown): number => Number(idPublico_) - ID_BASE_DEMO;

function paginar<T>(lista: T[], corpo: { pagination?: { page?: number; rowsPerPage?: number } } | undefined): { data: T[]; total: number; page: number; totalPages: number; rowsPerPage: number } {
  const rowsPerPage = Math.min(100, Math.max(1, Number(corpo?.pagination?.rowsPerPage) || 50));
  const page = Math.max(1, Number(corpo?.pagination?.page) || 1);
  const totalPages = Math.max(1, Math.ceil(lista.length / rowsPerPage));
  return { data: lista.slice((page - 1) * rowsPerPage, page * rowsPerPage), total: lista.length, page, totalPages, rowsPerPage };
}

/**
 * O cliente HTTP de mentira. Só implementa o que `spine.service` usa; endereço que não existe aqui devolve 404, como a franquia devolveria
 * (quem chama já trata «endpoint não encontrado»).
 */
export function criarHttpDemo(unit: UnidadeDaDemo, o: { repo?: RepositorioDemo; agora?: () => Date } = {}): AxiosInstance {
  const unitId = String(unit.slug ?? '').trim();
  if (!unitId) throw new Error('agenda-demo: unidade sem slug');
  const repo = (): RepositorioDemo => o.repo ?? repositorioForcado ?? repositorioDoBanco();
  const tz = unit.spineTimezone || TZ_PADRAO;
  const agora = (): Date => (o.agora ? o.agora() : new Date());
  const agoraLocal = (): string => instanteNoFuso(agora(), tz);

  /**
   * TODOS os agendamentos gravados pela demonstração, inclusive o desmarcado (status 57). A franquia de verdade DEVOLVE o desmarcado na busca e na ficha — é assim que o worker da agenda
   * (`chatwoot-agenda`, que só enxerga o que a busca devolve) grava «Desmarcado» no cartão e a régua para de lembrar. Tirá-lo daqui deixaria o cartão «Agendado» para sempre.
   */
  const todas = async (): Promise<RegistroDemo[]> => repo().listar(unitId, 'agendamento');
  /** Só os de pé: é com estes que um horário novo conflita (o desmarcado libera o horário). */
  const marcadas = async (): Promise<RegistroDemo[]> => (await todas()).filter((r) => Number(r.dados.idStatus) !== 57);
  /** Quem atende na demonstração: vem da configuração da unidade (`dados_modelos.demoProfissional`); nada de nome fixo no código genérico. */
  const profissional = (): string => configDaUnidade(unitId)?.dadosModelos.demoProfissional?.trim() || 'Profissional (demonstração)';

  const cru = (r: RegistroDemo, nomes: Map<number, string>) => ({
    idSchedule: idPublico(r.id),
    clientName: nomes.get(Number(r.dados.idClient)) ?? 'Paciente (demonstração)',
    dateAttendance: localParaUtc(String(r.dados.local), tz),
    idCategory: Number(r.dados.idCategory) || 1,
    categoryName: String(r.dados.categoryName ?? 'Avaliação'),
    physicalTherapist: String(r.dados.physicalTherapist ?? profissional()),
    idStatus: Number(r.dados.idStatus) || 37,
    statusName: STATUS[Number(r.dados.idStatus) || 37] ?? 'Agendado',
    modified: String(r.dados.modified ?? r.criadoEm.toISOString()),
    modifiedBy: String(r.dados.modifiedBy ?? 'I.A Sofia'),
  });

  const nomesDosPacientes = async (): Promise<Map<number, string>> => new Map((await repo().listar(unitId, 'paciente')).map((p) => [idPublico(p.id), String(p.dados.name ?? '')] as const));

  async function buscarAgenda(corpo: { initialDate?: string; endDate?: string; pagination?: { page?: number; rowsPerPage?: number } }) {
    const ini = String(corpo.initialDate ?? '').slice(0, 10);
    const fimExclusivo = String(corpo.endDate ?? '').slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(ini) || !/^\d{4}-\d{2}-\d{2}$/.test(fimExclusivo)) throw recusa(422, 'initialDate e endDate são obrigatórios (AAAA-MM-DD)');
    const dias: string[] = [];
    for (let d = ini, n = 0; d < fimExclusivo && n < 62; d = somarDias(d, 1), n++) dias.push(d);
    const mias = await todas();
    const nomes = await nomesDosPacientes();
    const donosDoHorario = new Set(mias.map((r) => String(r.dados.local).slice(0, 16)));
    const todos: Array<ReturnType<typeof cru>> = [];
    for (const dia of dias) {
      for (let m = PRIMEIRO_MINUTO; m + PASSO <= ULTIMO_MINUTO; m += PASSO) {
        const h = hhmm(m);
        if (donosDoHorario.has(`${dia}T${h}`) || !ocupadoInventado(unitId, dia, h)) continue;
        todos.push({
          // o id nasce do dia e do horário (não da posição na resposta): a mesma consulta inventada tem o mesmo id em qualquer período pedido
          idSchedule: ID_BASE_DOS_OCUPADOS + (hash(`id|${unitId}|${dia}|${h}`) % 900_000),
          clientName: nomeInventado(unitId, dia, h),
          dateAttendance: localParaUtc(`${dia}T${h}:00`, tz),
          idCategory: 1,
          categoryName: 'Avaliação',
          physicalTherapist: profissional(),
          idStatus: 37,
          statusName: 'Agendado',
          modified: `${dia}T00:00:00.000Z`,
          modifiedBy: 'Recepção',
        });
      }
    }
    for (const r of mias) {
      const dia = String(r.dados.local).slice(0, 10);
      if (dia >= ini && dia < fimExclusivo) todos.push(cru(r, nomes));
    }
    todos.sort((a, b) => a.dateAttendance.localeCompare(b.dateAttendance));
    return { data: paginar(todos, corpo) };
  }

  async function agendar(corpo: { idClient?: number; dateAttendance?: string; idCategory?: number; idStaff?: number }) {
    const local = String(corpo.dateAttendance ?? '').trim();
    if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2})?$/.test(local)) throw recusa(422, 'dateAttendance inválida');
    const l16 = local.slice(0, 16);
    if (l16 <= agoraLocal().slice(0, 16)) throw recusa(422, 'Horário no passado');
    const dia = l16.slice(0, 10);
    const emMinutos = minutos(l16.slice(11, 16));
    // a franquia de verdade recusa agendamento de paciente que não existe: a demonstração também (senão um bug de cadastro passaria despercebido)
    const idLinha = idDaLinha(corpo.idClient);
    const paciente = Number.isInteger(idLinha) && idLinha > 0 ? await repo().achar(unitId, 'paciente', idLinha) : null;
    if (!paciente) throw recusa(422, 'Paciente não encontrado');
    return umPorVez(unitId, async () => {
      // a consulta dura 30 min na franquia: horário que CRUZA outra consulta marcada é recusado, como lá
      const mias = await marcadas();
      const cruza = mias.some((r) => {
        const d = String(r.dados.local);
        return d.slice(0, 10) === dia && Math.abs(minutos(d.slice(11, 16)) - emMinutos) < PASSO;
      });
      // ... e o que cruza um dos «ocupados» inventados (a janela de 30 min encosta no horário da grade antes e no seguinte)
      const grade = Math.floor(emMinutos / PASSO) * PASSO;
      const cruzaInventado = [grade, grade + PASSO].some((m) => Math.abs(m - emMinutos) < PASSO && ocupadoInventado(unitId, dia, hhmm(m)));
      if (cruza || cruzaInventado) throw recusa(409, 'Horário indisponível');
      const idCategory = Number(corpo.idCategory) || 1;
      const categoria = CATEGORIAS.find((c) => c.idCategory === idCategory);
      const r = await repo().criar(unitId, 'agendamento', {
        idClient: idPublico(paciente.id),
        local: `${l16}:00`,
        idCategory,
        categoryName: categoria?.name ?? 'Avaliação',
        idStaff: corpo.idStaff ?? null,
        physicalTherapist: profissional(),
        idStatus: 37,
        modified: agora().toISOString(),
        modifiedBy: 'I.A Sofia',
      });
      return { data: { idSchedule: idPublico(r.id) } };
    });
  }

  async function mudarStatus(idSchedule: unknown, idStatus: number) {
    const id = idDaLinha(idSchedule);
    const r = Number.isInteger(id) && id > 0 ? await repo().achar(unitId, 'agendamento', id) : null;
    if (!r) throw recusa(404, 'Agendamento não encontrado');
    // consulta cancelada não volta com uma confirmação tardia
    if (Number(r.dados.idStatus) === 57 && idStatus !== 57) throw recusa(409, 'Agendamento cancelado');
    await repo().atualizar(unitId, r.id, { ...r.dados, idStatus, modified: agora().toISOString() });
    return { data: { idSchedule: idPublico(r.id) } };
  }

  async function pacientes(corpo: { name?: string; pagination?: { page?: number; rowsPerPage?: number } } | undefined) {
    const nome = sem(corpo?.name);
    const lista = (await repo().listar(unitId, 'paciente'))
      .filter((p) => !nome || sem(p.dados.name).includes(nome))
      .map((p) => ({ idClient: idPublico(p.id), name: String(p.dados.name ?? ''), whatsapp: String(p.dados.whatsapp ?? ''), created: p.criadoEm.toISOString() }));
    return { data: paginar(lista, corpo) };
  }

  async function criarPaciente(corpo: Record<string, unknown>, deLead?: number) {
    const fone = soDigitos(corpo.whatsapp);
    const existentes = await repo().listar(unitId, 'paciente');
    // mesmo telefone e mesmo nome: devolve o que já existe (cadastro repetido não cria fantasma)
    const igual = fone ? existentes.find((p) => soDigitos(p.dados.whatsapp) === fone && sem(p.dados.name) === sem(corpo.name)) : undefined;
    if (igual) return { data: { idClient: idPublico(igual.id) } };
    const r = await repo().criar(unitId, 'paciente', {
      name: String(corpo.name ?? '').slice(0, 255),
      whatsapp: fone ? String(corpo.whatsapp ?? '') : '',
      email: corpo.email ?? null,
      idSource: corpo.idSource ?? null,
      idLead: deLead ?? corpo.idLead ?? null,
      addressCity: corpo.addressCity ?? null,
      addressUf: corpo.addressUf ?? null,
    });
    return { data: { idClient: idPublico(r.id) } };
  }

  async function ficha(id: unknown) {
    const linha = idDaLinha(id);
    const p = Number.isInteger(linha) && linha > 0 ? await repo().achar(unitId, 'paciente', linha) : null;
    if (!p) throw recusa(404, 'Paciente não encontrado');
    const nomes = new Map([[idPublico(p.id), String(p.dados.name ?? '')]]);
    const dele = (await todas()).filter((r) => Number(r.dados.idClient) === idPublico(p.id));
    return {
      success: true,
      data: {
        data: {
          idClient: idPublico(p.id),
          name: String(p.dados.name ?? ''),
          whatsapp: String(p.dados.whatsapp ?? ''),
          email: p.dados.email ?? null,
          addressCity: p.dados.addressCity ?? null,
          addressUf: p.dados.addressUf ?? null,
          status: 'Ativo',
          schedules: dele.map((r) => {
            const c = cru(r, nomes);
            return { idSchedule: c.idSchedule, dateAttendance: c.dateAttendance, category: c.categoryName, physicalTherapist: c.physicalTherapist, idStatus: c.idStatus, statusName: c.statusName };
          }),
          treatments: [],
        },
      },
    };
  }

  const falso = {
    async post(url: string, corpo?: Record<string, any>) {
      switch (url) {
        case '/api/schedules/search':
          return { data: await buscarAgenda(corpo ?? {}) };
        case '/api/schedules':
          return { data: await agendar(corpo ?? {}) };
        case '/api/clients/search':
          return { data: await pacientes(corpo) };
        case '/api/clients':
          return { data: await criarPaciente(corpo ?? {}) };
        case '/api/leads': {
          const r = await repo().criar(unitId, 'lead', { ...(corpo ?? {}) });
          return { data: { data: { idLead: idPublico(r.id) } } };
        }
        case '/api/leads/convert':
          return { data: await criarPaciente(corpo ?? {}, Number(corpo?.idLead) || undefined) };
        case '/api/leads/search':
        case '/api/treatments/search':
          return { data: { data: paginar([], corpo) } };
        default:
          throw recusa(404, 'endpoint não encontrado');
      }
    },
    async get(url: string) {
      if (url === '/api/general/sources') return { data: { data: ORIGENS } };
      if (url === '/api/general/schedules/categories') return { data: { data: CATEGORIAS } };
      const m = /^\/api\/clients\/(\d+)$/.exec(url);
      if (m) return { data: await ficha(Number(m[1])) };
      throw recusa(404, 'endpoint não encontrado');
    },
    async delete(url: string, cfg?: { data?: { idSchedule?: number } }) {
      if (url === '/api/schedules') return { data: await mudarStatus(cfg?.data?.idSchedule, 57) };
      throw recusa(404, 'endpoint não encontrado');
    },
    async patch(url: string, corpo?: { idSchedule?: number }) {
      if (url === '/api/schedules/confirm') return { data: await mudarStatus(corpo?.idSchedule, 38) };
      throw recusa(404, 'endpoint não encontrado');
    },
  };
  return falso as unknown as AxiosInstance;
}
