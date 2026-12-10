import { useMemo } from 'react';
import { Inbox } from 'lucide-react';
import type { ExecucaoResumo } from '../contratos';
import { useCentral } from '../contexto';
import { useConsulta } from '../dados/useConsulta';
import { fmtDataHora, fmtHa, fmtMs } from '../formato';
import { rotuloDoCanal } from './BarraDeFiltros';
import { coberturaDasChamadas, contarNaoConferidas, filtrarExecucoes } from '../filtros';
import { Carregando, EstadoDeErro, EstadoVazio } from './Estados';
import { SeloDaExecucao } from './Selo';
import { TabelaBuscavel, type ColunaDaTabela } from './TabelaBuscavel';

export const LIMITE_DE_EXECUCOES = 200;
export const LIMITE_DE_CHAMADAS = 500;

/** Texto curto da decisão da IA (`iaDecision` é Json livre; na prática é texto ou marcador `__x__`). */
export function rotuloDaDecisao(d: unknown): string {
  if (d == null || d === '') return '—';
  if (typeof d !== 'string') return 'estruturada';
  if (d.startsWith('__coalesced_into__')) return 'agrupada em outra';
  if (/^__.*__$/.test(d)) return d.replace(/^__|__$/g, '').replace(/_/g, ' ');
  return d.replace(/_/g, ' ');
}

/** As execuções e as chamadas ao modelo recentes, buscadas com a clínica do filtro. Usado por mais de um módulo. */
export function useExecucoesRecentes() {
  const { clinicaId } = useCentral();
  const unitId = clinicaId || undefined;
  const execucoes = useConsulta((f) => f.listarExecucoes({ unitId, limite: LIMITE_DE_EXECUCOES }), [unitId], { intervaloMs: 30_000 });
  const chamadas = useConsulta((f) => f.listarChamadas({ unitId, limite: LIMITE_DE_CHAMADAS }), [unitId], { intervaloMs: 60_000 });
  return { execucoes, chamadas, unitId };
}

/**
 * Lista de execuções para escolher uma (Linha do tempo e Inspetor). Os filtros de canal, período e tipo de erro
 * são aplicados aqui, sobre as `LIMITE_DE_EXECUCOES` mais recentes — a API só filtra por clínica.
 */
export type ExecucoesRecentes = ReturnType<typeof useExecucoesRecentes>;

export function ListaDeExecucoes({
  recentes,
  selecionadoId,
  aoEscolher,
  compacta,
}: {
  /** O resultado de `useExecucoesRecentes()`, buscado uma vez pelo módulo (ele também precisa dos canais). */
  recentes: ExecucoesRecentes;
  selecionadoId: string | null;
  aoEscolher: (e: ExecucaoResumo) => void;
  compacta?: boolean;
}) {
  const { filtros, clinicaId, nomeDaClinica } = useCentral();
  const { execucoes, chamadas } = recentes;

  const visiveis = useMemo(
    () => (execucoes.dados ? filtrarExecucoes(execucoes.dados, chamadas.dados, filtros, Date.now(), LIMITE_DE_CHAMADAS) : []),
    [execucoes.dados, chamadas.dados, filtros],
  );
  // Quantas execuções ficaram sem conferência de erro de chamada (a amostra de chamadas não chega nelas): entra na tela.
  const cobertura = useMemo(() => coberturaDasChamadas(chamadas.dados, LIMITE_DE_CHAMADAS), [chamadas.dados]);
  const naoConferidas = useMemo(
    () => (execucoes.dados ? contarNaoConferidas(execucoes.dados, chamadas.dados, LIMITE_DE_CHAMADAS) : 0),
    [execucoes.dados, chamadas.dados],
  );

  const colunas: ColunaDaTabela<ExecucaoResumo>[] = [
    {
      id: 'quando',
      titulo: 'Quando',
      ordenar: (e) => Date.parse(e.createdAt),
      celula: (e) => (
        <div className="min-w-0">
          <div className="font-mono text-[12.5px] text-foreground">{fmtDataHora(e.createdAt)}</div>
          <div className="truncate text-[11.5px] text-muted-foreground">
            {nomeDaClinica(e.unitId)} · {fmtHa(e.createdAt)}
          </div>
        </div>
      ),
    },
    {
      id: 'canal',
      titulo: 'Canal',
      ordenar: (e) => rotuloDoCanal(e.channel),
      ocultarNoCelular: true,
      celula: (e) => <span className="text-[12.5px] text-muted-foreground">{rotuloDoCanal(e.channel)}</span>,
    },
    { id: 'situacao', titulo: 'Situação', ordenar: (e) => e.status, celula: (e) => <SeloDaExecucao status={e.status} /> },
    {
      id: 'decisao',
      titulo: 'Decisão',
      ocultarNoCelular: true,
      celula: (e) => <span className="text-[12.5px] text-muted-foreground">{rotuloDaDecisao(e.iaDecision)}</span>,
    },
    {
      id: 'duracao',
      titulo: 'Duração',
      ordenar: (e) => e.latencyMs,
      alinhar: 'direita',
      ocultarNoCelular: true,
      celula: (e) => <span className="font-mono text-[12.5px] text-muted-foreground">{fmtMs(e.latencyMs)}</span>,
    },
  ];
  const colunasDaLista = compacta ? colunas.filter((c) => c.id === 'quando' || c.id === 'situacao' || c.id === 'duracao') : colunas;

  if (execucoes.estado === 'carregando') return <Carregando rotulo="Carregando execuções" />;
  if (execucoes.estado === 'erro') return <EstadoDeErro erro={execucoes.erro} aoTentar={execucoes.recarregar} compacto />;

  const cheia = (execucoes.dados?.length ?? 0) >= LIMITE_DE_EXECUCOES;

  return (
    <div className="space-y-2">
      <TabelaBuscavel
        rotulo="Execuções da IA"
        linhas={visiveis}
        colunas={colunasDaLista}
        chaveDe={(e) => e.id}
        textoDeBusca={(e) => `${e.id} ${e.threadId} ${e.leadId} ${nomeDaClinica(e.unitId)} ${rotuloDoCanal(e.channel)} ${rotuloDaDecisao(e.iaDecision)} ${e.status === 'FAILED' ? 'falhou' : e.status === 'SUCCESS' ? 'sucesso' : 'andamento'}`}
        placeholderDaBusca="Buscar por clínica, decisão ou id"
        tamanhoDaPagina={compacta ? 8 : 10}
        idDoEstado="lista-de-execucoes"
        chaveDosFiltros={`${clinicaId ?? 'rede'}|${filtros.canal}|${filtros.periodo}|${filtros.tipoDeErro}`}
        selecionadoId={selecionadoId}
        aoEscolher={aoEscolher}
        nomeDoItem={['execução', 'execuções']}
        vazio={
          (execucoes.dados?.length ?? 0) === 0 ? (
            <EstadoVazio icone={Inbox} titulo="Nenhuma execução registrada" compacto>
              Ainda não há execução {clinicaId ? 'desta clínica' : 'na rede'}. O rastro só existe para o canal do Kommo; o CRM Atende ainda não grava execução.
            </EstadoVazio>
          ) : (
            <EstadoVazio titulo="Nenhuma execução com estes filtros" compacto>
              Há {execucoes.dados?.length} execuções carregadas, mas nenhuma combina com os filtros. Afrouxe o período, o canal ou o tipo de erro.
            </EstadoVazio>
          )
        }
      />
      <p className="text-[11.5px] leading-relaxed text-muted-foreground" data-testid="cobertura-de-erro">
        {textoDaCobertura(cobertura, chamadas.estado === 'ok', naoConferidas, execucoes.dados?.length ?? 0)}
      </p>
      {cheia && (
        <p className="text-[11.5px] leading-relaxed text-muted-foreground">
          A lista traz no máximo as {LIMITE_DE_EXECUCOES} execuções mais recentes. Execuções mais antigas não aparecem aqui.
        </p>
      )}
    </div>
  );
}

/** O que a tela afirma sobre «sem erro»: diz até onde as chamadas ao modelo foram conferidas, em vez de supor. */
function textoDaCobertura(cob: ReturnType<typeof coberturaDasChamadas>, carregou: boolean, naoConferidas: number, total: number): string {
  if (!carregou) return 'As chamadas ao modelo não carregaram: nenhuma execução pode ser dada como «sem erro». O filtro «Chamadas não conferidas» lista todas.';
  if (cob.completa) return `Erros de chamada conferidos nas ${total.toLocaleString('pt-BR')} execuções (vieram todas as ${cob.carregadas.toLocaleString('pt-BR')} chamadas registradas).`;
  const desde = cob.desde ? ` a partir de ${fmtDataHora(cob.desde)}` : '';
  return `Erros de chamada conferidos só${desde}: as ${LIMITE_DE_CHAMADAS} chamadas mais recentes (juiz e revisora incluídos) não alcançam as execuções mais antigas. ${naoConferidas.toLocaleString('pt-BR')} de ${total.toLocaleString('pt-BR')} execuções ficaram sem conferência — «Sem erro (conferido)» não as inclui; veja-as em «Chamadas não conferidas».`;
}
