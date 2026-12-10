import { useMemo, useState } from 'react';
import { ArrowLeft, FileJson, GanttChartSquare, Inbox, ScanSearch } from 'lucide-react';
import { BarraDeFiltros } from '../../componentes/BarraDeFiltros';
import { Button } from '@/components/ui/button';
import { Carregando, EstadoDeErro, EstadoVazio } from '../../componentes/Estados';
import { GavetaTecnica } from '../../componentes/Gaveta';
import { LegendaDosPassos, LinhaDoTempo, type ItemDaLinha } from '../../componentes/LinhaDoTempo';
import { ListaDeExecucoes, useExecucoesRecentes } from '../../componentes/ListaDeExecucoes';
import { PaginaDoModulo } from '../../componentes/PaginaDoModulo';
import { ResumoDaExecucao } from '../../componentes/ResumoDaExecucao';
import { SeloDaChamada } from '../../componentes/Selo';
import { TabelaBuscavel } from '../../componentes/TabelaBuscavel';
import { metaDoPasso } from '../../componentes/passos';
import { useCentral } from '../../contexto';
import { useConsulta } from '../../dados/useConsulta';
import type { ChamadaDaExecucao, PassoDaExecucao } from '../../contratos';
import { fmtHoraCompleta, fmtMs, fmtNum, fmtUsd } from '../../formato';
import { useMediaQuery } from '@/hooks/useMediaQuery';
import { montarCascata } from './cascata';

export function LinhaDoTempoDecisoes() {
  const { filtros, mudarFiltros, params, definirParams, erroDasClinicas } = useCentral();
  const recentes = useExecucoesRecentes();
  const { execucoes } = recentes;
  const larga = useMediaQuery('(min-width: 1700px)');
  const selecionada = params.get('execucao');

  const canais = useMemo(() => [...new Set((execucoes.dados ?? []).map((e) => e.channel))].sort(), [execucoes.dados]);

  // Telas estreitas mostram UMA coisa por vez (lista OU detalhe, com «Voltar»); a larga mostra as duas lado a lado.
  const mostrarLista = larga || !selecionada;
  const mostrarDetalhe = larga || !!selecionada;

  return (
    <PaginaDoModulo id="linha-do-tempo" larga>
      {(larga || !selecionada) && (
      <BarraDeFiltros
        valor={filtros}
        aoMudar={mudarFiltros}
        mostrar={['clinica', 'canal', 'periodo', 'tipoDeErro']}
        canais={canais}
        rodape={
          erroDasClinicas
            ? 'Não consegui carregar a lista de clínicas; o nome da clínica pode aparecer genérico.'
            : 'A clínica é filtrada no servidor. Canal, período e tipo de erro são aplicados sobre as execuções já carregadas, porque a API ainda não filtra por eles.'
        }
      />
      )}

      <div className="grid items-start gap-5 min-[1700px]:grid-cols-[minmax(21rem,27rem)_minmax(0,1fr)]">
        {mostrarLista && (
          <section aria-label="Escolher uma execução" className="min-w-0 space-y-2">
            <h2 className="text-[13px] font-medium text-foreground">Execuções recentes</h2>
            <ListaDeExecucoes recentes={recentes} selecionadoId={selecionada} aoEscolher={(e) => definirParams({ execucao: e.id, chamada: null })} compacta={larga} />
          </section>
        )}

        {mostrarDetalhe && (
          <section aria-label="Passo a passo da execução" className="min-w-0 space-y-4">
            {selecionada ? (
              <DetalheDaExecucao id={selecionada} aoVoltar={() => definirParams({ execucao: null, chamada: null })} mostrarVoltar={!larga} />
            ) : (
              <EstadoVazio icone={GanttChartSquare} titulo="Escolha uma execução na lista">
                Você vê aqui cada passo que a IA deu, na ordem, com a duração de cada um, e as chamadas feitas ao modelo.
              </EstadoVazio>
            )}
          </section>
        )}
      </div>
    </PaginaDoModulo>
  );
}

function DetalheDaExecucao({ id, aoVoltar, mostrarVoltar }: { id: string; aoVoltar: () => void; mostrarVoltar: boolean }) {
  const { ir } = useCentral();
  const consulta = useConsulta((f) => f.obterExecucao(id), [id], { intervaloMs: 15_000 });
  const [passoAberto, setPassoAberto] = useState<string | null>(null);
  const [gavetaDaExecucao, setGavetaDaExecucao] = useState<'entrada' | 'completa' | null>(null);

  const cascata = useMemo(() => (consulta.dados ? montarCascata(consulta.dados) : null), [consulta.dados]);

  const voltar = mostrarVoltar && (
    <Button variant="ghost" size="sm" onClick={aoVoltar} className="-ml-2 h-10 gap-1.5 px-2 text-[13px]">
      <ArrowLeft className="size-4" aria-hidden /> Voltar para a lista
    </Button>
  );

  if (consulta.estado === 'carregando')
    return (
      <div className="space-y-3">
        {voltar}
        <Carregando forma="bloco" rotulo="Carregando a execução" />
      </div>
    );
  if (consulta.estado === 'erro' || !consulta.dados || !cascata)
    return (
      <div className="space-y-3">
        {voltar}
        <EstadoDeErro erro={consulta.erro} aoTentar={consulta.recarregar} />
      </div>
    );

  const e = consulta.dados;
  const passo = passoAberto ? e.steps.find((p) => p.id === passoAberto) : undefined;
  const itemAberto = passo ? cascata.itens.find((i) => i.id === passo.id) : undefined;

  return (
    <div className="space-y-4">
      {voltar}
      <ResumoDaExecucao e={e} atualizaACadaSegundos={15} />

      <div className="flex flex-wrap gap-2">
        <Button variant="outline" size="sm" className="h-10 gap-1.5" onClick={() => setGavetaDaExecucao('entrada')}>
          <Inbox className="size-4" aria-hidden /> Ver a entrada
        </Button>
        <Button variant="outline" size="sm" className="h-10 gap-1.5" onClick={() => setGavetaDaExecucao('completa')}>
          <FileJson className="size-4" aria-hidden /> Registro completo (JSON)
        </Button>
        <Button
          variant="outline"
          size="sm"
          className="h-10 gap-1.5"
          disabled={e.llmCalls.length === 0}
          onClick={() => ir('inspetor', { execucao: e.id })}
        >
          <ScanSearch className="size-4" aria-hidden /> Inspecionar o contexto
        </Button>
      </div>

      <div className="space-y-2">
        <h2 className="text-[13px] font-medium text-foreground">Passo a passo</h2>
        {e.steps.length === 0 ? (
          <EstadoVazio titulo="Esta execução não gravou passos" compacto>
            {e.status === 'RUNNING'
              ? 'Ela acabou de começar; o primeiro passo aparece em instantes.'
              : 'Pode ser uma execução que terminou antes de qualquer etapa (por exemplo, agrupada em outra). Veja a decisão e o registro completo.'}
          </EstadoVazio>
        ) : (
          <>
            <LegendaDosPassos tipos={e.steps.map((s) => s.kind)} />
            <LinhaDoTempo itens={cascata.itens} totalMs={cascata.totalMs} selecionadoId={passoAberto} aoAbrir={(i: ItemDaLinha) => setPassoAberto(i.id)} />
            <p className="text-[11.5px] leading-relaxed text-muted-foreground">
              A barra termina na hora em que o passo foi gravado e tem o tamanho da duração que ele informou. Passo sem duração aparece como losango.
              Toque ou clique num passo para ver o que ele gravou.
            </p>
          </>
        )}
      </div>

      <ChamadasDaExecucao
        chamadas={e.llmCalls}
        aoInspecionar={(c) => ir('inspetor', { execucao: e.id, chamada: c.id })}
      />

      <GavetaTecnica
        aberta={!!passo}
        aoFechar={() => setPassoAberto(null)}
        titulo={passo?.title ?? ''}
        descricao={passo ? metaDoPasso(passo.kind).significado : undefined}
        resumo={passo ? resumoDoPasso(passo, itemAberto) : undefined}
        dados={passo ? (passo.payload ?? undefined) : undefined}
        rotuloDoJson="O que o passo gravou (payload)"
        filhos={passo && passo.payload == null ? <EstadoVazio titulo="Este passo não gravou conteúdo" compacto>Só o título e a duração foram registrados.</EstadoVazio> : undefined}
      />
      <GavetaTecnica
        aberta={gavetaDaExecucao !== null}
        aoFechar={() => setGavetaDaExecucao(null)}
        titulo={gavetaDaExecucao === 'entrada' ? 'Entrada da execução' : 'Registro completo da execução'}
        descricao={gavetaDaExecucao === 'entrada' ? 'O que chegou e acordou a IA (campo input).' : 'Tudo o que GET /api/traces/:id devolveu, incluindo passos e chamadas.'}
        dados={gavetaDaExecucao === 'entrada' ? e.input : e}
        rotuloDoJson={gavetaDaExecucao === 'entrada' ? 'input' : 'trace'}
      />
    </div>
  );
}

function resumoDoPasso(p: PassoDaExecucao, item?: ItemDaLinha): Array<[string, string]> {
  const m = metaDoPasso(p.kind);
  const linhas: Array<[string, string]> = [
    ['Tipo', m.rotulo],
    ['Ordem', `${p.sequence}º passo`],
    ['Duração', p.latencyMs == null ? 'não informada' : fmtMs(p.latencyMs)],
    ['Gravado às', fmtHoraCompleta(p.createdAt)],
  ];
  if (item) linhas.push(['Desde o início', `${fmtMs(item.inicioMs)} (estimado)`]);
  return linhas;
}

function ChamadasDaExecucao({ chamadas, aoInspecionar }: { chamadas: ChamadaDaExecucao[]; aoInspecionar: (c: ChamadaDaExecucao) => void }) {
  return (
    <div className="space-y-2">
      <h2 className="text-[13px] font-medium text-foreground">Chamadas ao modelo</h2>
      {chamadas.length === 0 ? (
        <EstadoVazio titulo="Nenhuma chamada ao modelo nesta execução" compacto>
          A decisão foi tomada sem consultar o modelo (por regra fixa, por exemplo).
        </EstadoVazio>
      ) : (
        <TabelaBuscavel
          rotulo="Chamadas ao modelo desta execução"
          linhas={chamadas}
          chaveDe={(c) => c.id}
          textoDeBusca={(c) => `${c.model} ${c.endpoint} ${c.status}`}
          placeholderDaBusca="Buscar pelo modelo"
          tamanhoDaPagina={8}
          nomeDoItem={['chamada', 'chamadas']}
          aoEscolher={aoInspecionar}
          colunas={[
            { id: 'modelo', titulo: 'Modelo', celula: (c) => <span className="font-mono text-[12.5px]">{c.model}</span> },
            { id: 'tokens', titulo: 'Tokens (entrada / saída)', alinhar: 'direita', ocultarNoCelular: true, celula: (c) => <span className="font-mono text-[12.5px]">{fmtNum(c.promptTokens)} / {fmtNum(c.completionTokens)}</span> },
            { id: 'custo', titulo: 'Custo', alinhar: 'direita', celula: (c) => <span className="font-mono text-[12.5px]">{fmtUsd(c.costUsd)}</span> },
            { id: 'duracao', titulo: 'Duração', alinhar: 'direita', celula: (c) => <span className="font-mono text-[12.5px]">{fmtMs(c.latencyMs)}</span> },
            { id: 'status', titulo: 'Situação', celula: (c) => <SeloDaChamada status={c.status} /> },
          ]}
        />
      )}
      {chamadas.length > 0 && <p className="text-[11.5px] text-muted-foreground">Clique numa chamada para abrir o contexto que o modelo recebeu.</p>}
    </div>
  );
}

