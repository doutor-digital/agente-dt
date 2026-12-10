import axios from 'axios';
import type { FonteDeDados } from './fonte';
import type {
  ChamadaAoModeloDetalhe,
  ChamadaAoModeloResumo,
  ClinicaResumo,
  Estatisticas,
  ExecucaoDetalhe,
  ExecucaoResumo,
  RespostaDaListaDeRegistros,
  RespostaDoDetalheDoRegistro,
} from '../contratos';

// Mesma regra de endereço do restante do console (`lib/api.ts`): VITE_API_URL ou caminho relativo.
const base = import.meta.env.VITE_API_URL ? `${import.meta.env.VITE_API_URL.replace(/\/$/, '')}/api` : '/api';

const http = axios.create({ baseURL: base, timeout: 20_000, withCredentials: true });

http.interceptors.response.use(
  (r) => r,
  (err) => {
    // Sessão vencida: o AuthContext escuta este evento e volta para o login.
    if (err?.response?.status === 401) window.dispatchEvent(new CustomEvent('auth:expired'));
    return Promise.reject(err);
  },
);

export const fonteReal: FonteDeDados = {
  ficticia: false,

  async listarClinicas() {
    const { data } = await http.get<{ units: ClinicaResumo[] }>('/units');
    // Só o que a Central usa: a lista cheia traz segredos de integração que não devem ficar em memória à toa.
    return data.units.map((u) => ({ id: u.id, slug: u.slug, name: u.name, isActive: u.isActive }));
  },

  async listarExecucoes({ unitId, limite }) {
    const { data } = await http.get<{ traces: ExecucaoResumo[] }>('/traces', {
      params: { limit: limite, ...(unitId ? { unitId } : {}) },
    });
    return data.traces;
  },

  async obterExecucao(id) {
    const { data } = await http.get<{ trace: ExecucaoDetalhe }>(`/traces/${encodeURIComponent(id)}`);
    return data.trace;
  },

  async listarChamadas({ unitId, traceId, limite }) {
    const { data } = await http.get<{ calls: ChamadaAoModeloResumo[] }>('/llm-calls', {
      params: { limit: limite, ...(unitId ? { unitId } : {}), ...(traceId ? { traceId } : {}) },
    });
    return data.calls;
  },

  async obterChamada(id) {
    const { data } = await http.get<{ call: ChamadaAoModeloDetalhe }>(`/llm-calls/${encodeURIComponent(id)}`);
    return data.call;
  },

  async obterEstatisticas(unitId) {
    const { data } = await http.get<Estatisticas>('/stats', { params: unitId ? { unitId } : undefined });
    return data;
  },

  async listarRegistrosDeContexto(p) {
    // Só vão os parâmetros preenchidos: a API recusa parâmetro repetido e valida cada um (400).
    const params = Object.fromEntries(Object.entries(p).filter(([, v]) => v !== undefined && v !== ''));
    const { data } = await http.get<RespostaDaListaDeRegistros>('/contexto-registros', { params });
    return data;
  },

  async obterRegistroDeContexto(id) {
    const { data } = await http.get<RespostaDoDetalheDoRegistro>(`/contexto-registros/${encodeURIComponent(id)}`);
    return data;
  },
};
