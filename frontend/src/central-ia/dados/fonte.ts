/**
 * De onde a Central da IA lê. Duas fontes com a mesma forma:
 *  - REAL: as rotas do backend que já existem (`fonte-real.ts`).
 *  - FICTÍCIA: dados inventados, SÓ para a prévia local (`ficticia.ts`). Só é carregada no servidor de desenvolvimento
 *    (`import.meta.env.DEV`) e ligada por `VITE_CENTRAL_IA_FICTICIO=1` ou pela rota `/__previa/central-ia`.
 *    No build de produção o ramo inteiro some (o Vite troca `import.meta.env.DEV` por `false`).
 */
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

export interface PedidoDeExecucoes {
  unitId?: string;
  limite: number;
}
export interface PedidoDeChamadas {
  unitId?: string;
  traceId?: string;
  limite: number;
}

/** Os filtros de `GET /contexto-registros`. `unitId` é obrigatório; `antes` é o `proximo` da página anterior. */
export interface PedidoDeRegistros {
  unitId: string;
  de?: string;
  ate?: string;
  canal?: 'kommo' | 'chatwoot';
  threadId?: string;
  /** Número da conta do CRM Atende, ou `'ambiente'`. Só vale com `canal: 'chatwoot'`. */
  conta?: number | 'ambiente';
  conversa?: number;
  /** 1 a 200. */
  limite?: number;
  antes?: string;
}

export interface FonteDeDados {
  /** `true` só na fonte fictícia: a tela mostra a faixa fixa «DADOS FICTÍCIOS». */
  readonly ficticia: boolean;
  listarClinicas(): Promise<ClinicaResumo[]>;
  listarExecucoes(p: PedidoDeExecucoes): Promise<ExecucaoResumo[]>;
  obterExecucao(id: string): Promise<ExecucaoDetalhe>;
  listarChamadas(p: PedidoDeChamadas): Promise<ChamadaAoModeloResumo[]>;
  obterChamada(id: string): Promise<ChamadaAoModeloDetalhe>;
  obterEstatisticas(unitId?: string): Promise<Estatisticas>;
  listarRegistrosDeContexto(p: PedidoDeRegistros): Promise<RespostaDaListaDeRegistros>;
  obterRegistroDeContexto(id: string): Promise<RespostaDoDetalheDoRegistro>;
}

/** A prévia local com dados inventados está pedida? Sempre `false` fora do `vite dev`. */
export function previaFicticiaPedida(): boolean {
  if (!import.meta.env.DEV) return false;
  return (
    import.meta.env.VITE_CENTRAL_IA_FICTICIO === '1' ||
    window.location.pathname.startsWith('/__previa/central-ia')
  );
}

let promessa: Promise<FonteDeDados> | null = null;

export function obterFonte(): Promise<FonteDeDados> {
  if (promessa) return promessa;
  if (import.meta.env.DEV && previaFicticiaPedida()) {
    promessa = import('./ficticia').then((m) => m.fonteFicticia);
  } else {
    promessa = import('./fonte-real').then((m) => m.fonteReal);
  }
  return promessa;
}
