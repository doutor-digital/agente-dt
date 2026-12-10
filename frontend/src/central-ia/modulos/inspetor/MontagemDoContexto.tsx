import { useState } from 'react';
import { ArrowLeft, ExternalLink, Layers, Loader2, TriangleAlert } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { useMediaQuery } from '@/hooks/useMediaQuery';
import { AlertasDoRegistro, ChamadasDoRegistro, PainelDaMontagem } from '../../componentes/PainelDaMontagem';
import { BarraDeFiltros } from '../../componentes/BarraDeFiltros';
import { Atualizando, Carregando, EstadoDeErro, EstadoVazio } from '../../componentes/Estados';
import { TabelaBuscavel, type ColunaDaTabela } from '../../componentes/TabelaBuscavel';
import { useCentral } from '../../contexto';
import type { ExecucaoDetalhe, RegistroDeContexto } from '../../contratos';
import { useConsulta } from '../../dados/useConsulta';
import { useRegistrosDeContexto } from '../../dados/useRegistros';
import { fmtDataHora, fmtHa, fmtNum } from '../../formato';
import {
  FILTROS_DE_MONTAGEM_PADRAO,
  TEXTO_DO_VAZIO,
  chaveDaLista,
  descricaoDaConversa,
  estadoDaLista,
  procurarRegistroDaExecucao,
  rotuloDoCanalDoRegistro,
  type FiltrosDeMontagem,
} from '../../registros';
import { ScanSearch } from 'lucide-react';

const CANAIS_DO_REGISTRO = ['kommo', 'chatwoot'];

/**
 * Montagem do contexto: a lista dos registros de uma clínica (`GET /contexto-registros`, paginada por cursor) e o detalhe de um
 * (`GET /contexto-registros/:id`). Mostra de onde veio cada pedaço do contexto, em que estado e o que deu errado. NÃO mostra o
 * texto do prompt: a API não o guarda.
 */
export function MontagemDoContexto() {
  const { clinicaId, mudarClinica, params, definirParams, erroDasClinicas } = useCentral();
  const [filtros, setFiltros] = useState<FiltrosDeMontagem>(FILTROS_DE_MONTAGEM_PADRAO);
  const larga = useMediaQuery('(min-width: 1700px)');
  const selecionado = params.get('registro');
  const lista = useRegistrosDeContexto(clinicaId, filtros);
  const estado = estadoDaLista(clinicaId, lista.estado, lista.registros.length);

  return (
    <>
      {(larga || !selecionado) && (
        <BarraDeFiltros
          valor={{ ...filtros, tipoDeErro: 'todos' }}
          aoMudar={(n) => setFiltros({ canal: n.canal === 'kommo' || n.canal === 'chatwoot' ? n.canal : '', periodo: n.periodo })}
          mostrar={['clinica', 'canal', 'periodo']}
          canais={CANAIS_DO_REGISTRO}
          rodape={
            erroDasClinicas
              ? 'Não consegui carregar a lista de clínicas; o nome da clínica pode aparecer genérico.'
              : 'Canal e período são filtrados no servidor. A consulta é sempre de UMA clínica: a API exige a clínica.'
          }
        />
      )}
      <div className="grid items-start gap-5 min-[1700px]:grid-cols-[minmax(21rem,27rem)_minmax(0,1fr)]">
        {(larga || !selecionado) && (
          <section aria-label="Escolher um registro de montagem" className="min-w-0 space-y-2">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-[13px] font-medium text-foreground">Montagens recentes</h2>
              {lista.atualizando && <Atualizando />}
            </div>
            {estado === 'pedir_clinica' && (
              <EstadoVazio icone={Layers} titulo="Escolha uma clínica" compacto>
                A montagem do contexto é consultada clínica por clínica.{' '}
                {mudarClinica ? 'Escolha uma no filtro «Clínica» acima.' : 'Escolha uma no seletor «Todos os agentes», na barra de cima do console.'}
              </EstadoVazio>
            )}
            {estado === 'carregando' && <Carregando rotulo="Carregando as montagens" />}
            {estado === 'erro' && <EstadoDeErro erro={lista.erro} aoTentar={lista.recarregar} compacto />}
            {estado === 'vazio' && (
              <EstadoVazio icone={Layers} titulo="Nenhum registro de montagem" compacto>
                {TEXTO_DO_VAZIO}
              </EstadoVazio>
            )}
            {estado === 'lista' && (
              <ListaDeRegistros
                registros={lista.registros}
                chave={chaveDaLista(clinicaId, filtros)}
                selecionadoId={selecionado}
                aoEscolher={(r) => definirParams({ registro: r.id, execucao: null, chamada: null })}
                compacta={larga}
              />
            )}
            {estado === 'lista' && (
              <div className="space-y-2">
                {lista.lacuna && (
                  <p role="status" className="flex items-start gap-1.5 text-[11.5px] leading-relaxed text-foreground">
                    <TriangleAlert className="mt-0.5 size-3.5 shrink-0 text-st-atencao" aria-hidden /> Chegaram mais registros novos do que cabem numa página entre duas
                    atualizações: os do meio não foram carregados. Reduza o período ou o canal para vê-los.
                  </p>
                )}
                {lista.erroDeMais != null && <EstadoDeErro erro={lista.erroDeMais} aoTentar={lista.carregarMais} compacto />}
                <div className="flex flex-wrap items-center gap-3">
                  {lista.haMais ? (
                    <Button variant="outline" size="sm" className="h-10 gap-1.5" onClick={() => void lista.carregarMais()} disabled={lista.carregandoMais}>
                      {lista.carregandoMais && <Loader2 className="size-4 animate-spin" aria-hidden />} Carregar mais
                    </Button>
                  ) : (
                    <span className="text-[12px] text-muted-foreground">Não há registros mais antigos neste filtro.</span>
                  )}
                  <span className="text-[11.5px] text-muted-foreground">
                    {fmtNum(lista.registros.length)} carregados. A primeira página se atualiza a cada 30 s e o que já foi carregado fica.
                  </span>
                </div>
              </div>
            )}
          </section>
        )}
        {(larga || !!selecionado) && (
          <section aria-label="Montagem do contexto" className="min-w-0 space-y-4">
            {selecionado ? (
              <DetalheDoRegistro id={selecionado} mostrarVoltar={!larga} />
            ) : (
              <EstadoVazio icone={ScanSearch} titulo="Escolha um registro na lista">
                Você vê de onde veio cada pedaço do contexto da Sofia naquele turno, em que estado ficou (usada, cortada, falhou…) e o que deu erro ao ler.
              </EstadoVazio>
            )}
          </section>
        )}
      </div>
    </>
  );
}

function ListaDeRegistros({
  registros,
  chave,
  selecionadoId,
  aoEscolher,
  compacta,
}: {
  registros: RegistroDeContexto[];
  chave: string;
  selecionadoId: string | null;
  aoEscolher: (r: RegistroDeContexto) => void;
  compacta?: boolean;
}) {
  const { nomeDaClinica } = useCentral();
  const colunas: ColunaDaTabela<RegistroDeContexto>[] = [
    {
      id: 'quando',
      titulo: 'Quando',
      // Em tela estreita a linha de baixo (canal e conversa) se corta com «…» para o «Alertas» caber sem rolar para o lado.
      classe: 'max-w-[10.5rem] sm:max-w-none',
      ordenar: (r) => Date.parse(r.createdAt),
      celula: (r) => (
        <div className="min-w-0">
          <div className="font-mono text-[12.5px] text-foreground">{fmtDataHora(r.createdAt)}</div>
          <div className="truncate text-[11.5px] text-muted-foreground">
            {rotuloDoCanalDoRegistro(r.canal)} · {descricaoDaConversa(r)} · {fmtHa(r.createdAt)}
          </div>
        </div>
      ),
    },
    { id: 'alertas', titulo: 'Alertas', celula: (r) => <AlertasDoRegistro registro={r} /> },
    {
      id: 'tamanho',
      titulo: 'Caracteres',
      alinhar: 'direita',
      ocultarNoCelular: true,
      ordenar: (r) => r.caracteresTotal,
      celula: (r) => <span className="font-mono text-[12.5px] text-muted-foreground">{r.caracteresTotal === null ? '—' : fmtNum(r.caracteresTotal)}</span>,
    },
    {
      id: 'montagem',
      titulo: 'Montagem',
      alinhar: 'direita',
      ocultarNoCelular: true,
      ordenar: (r) => r.montagemMs,
      celula: (r) => <span className="font-mono text-[12.5px] text-muted-foreground">{r.montagemMs === null ? '—' : `${fmtNum(r.montagemMs)} ms`}</span>,
    },
  ];
  const mostradas = compacta ? colunas.filter((c) => c.id === 'quando' || c.id === 'alertas') : colunas;
  return (
    <TabelaBuscavel
      rotulo="Montagens de contexto"
      linhas={registros}
      colunas={mostradas}
      chaveDe={(r) => r.id}
      textoDeBusca={(r) => `${r.id} ${descricaoDaConversa(r)} ${r.traceId ?? ''} ${rotuloDoCanalDoRegistro(r.canal)} ${nomeDaClinica(r.unitId)}`}
      placeholderDaBusca="Buscar por conversa, trace ou id"
      tamanhoDaPagina={compacta ? 8 : 10}
      selecionadoId={selecionadoId}
      aoEscolher={aoEscolher}
      nomeDoItem={['registro', 'registros']}
      idDoEstado="lista-de-registros-de-contexto"
      chaveDosFiltros={chave}
    />
  );
}

function DetalheDoRegistro({ id, mostrarVoltar }: { id: string; mostrarVoltar: boolean }) {
  const { definirParams, ir } = useCentral();
  const consulta = useConsulta((f) => f.obterRegistroDeContexto(id), [id]);
  const voltar = mostrarVoltar && (
    <Button variant="ghost" size="sm" onClick={() => definirParams({ registro: null })} className="-ml-2 h-10 gap-1.5 px-2 text-[13px]">
      <ArrowLeft className="size-4" aria-hidden /> Voltar para a lista
    </Button>
  );
  if (consulta.estado === 'carregando')
    return (
      <div className="space-y-3">
        {voltar}
        <Carregando forma="bloco" rotulo="Carregando o registro" />
      </div>
    );
  if (consulta.estado === 'erro' || !consulta.dados)
    return (
      <div className="space-y-3">
        {voltar}
        <EstadoDeErro erro={consulta.erro} aoTentar={consulta.recarregar} />
      </div>
    );
  const { registro, ligacao, chamadas } = consulta.dados;
  return (
    <div className="space-y-4">
      {voltar}
      <PainelDaMontagem registro={registro} />
      <ChamadasDoRegistro ligacao={ligacao} chamadas={chamadas} />
      {registro.traceId && (
        <Button variant="outline" size="sm" className="h-10 gap-1.5" onClick={() => ir('inspetor', { execucao: registro.traceId })}>
          <ExternalLink className="size-4" aria-hidden /> Ver a execução e o texto enviado
        </Button>
      )}
    </div>
  );
}

/**
 * Dentro de uma execução: a montagem do contexto DELA, achada pela lista do mesmo fio de conversa (`threadId`) e pelo `traceId`.
 * Só existe para o Kommo; sem registro, diz por quê pode não haver.
 */
export function MontagemDaExecucao({ execucao: e }: { execucao: ExecucaoDetalhe }) {
  const unitId = e.unitId ?? e.unit?.id ?? null;
  const criada = Date.parse(e.createdAt);
  const consulta = useConsulta(
    (f) =>
      procurarRegistroDaExecucao(
        (antes) =>
          f.listarRegistrosDeContexto({
            unitId: unitId!,
            threadId: e.threadId,
            de: new Date(criada - 10 * 60_000).toISOString(),
            ate: new Date(criada + 60 * 60_000).toISOString(),
            limite: 50,
            antes,
          }),
        e.id,
      ),
    [e.id],
    { ativo: !!unitId && !!e.threadId },
  );
  const achado = consulta.dados;

  return (
    <section aria-label="Montagem do contexto desta execução" className="space-y-2">
      <h2 className="text-[13px] font-medium text-foreground">Montagem do contexto desta execução</h2>
      {!unitId || !e.threadId ? (
        <p className="rounded-xl border border-dashed border-border p-4 text-[12.5px] text-muted-foreground">Esta execução não tem clínica ou conversa gravada: não há como procurar o registro da montagem.</p>
      ) : consulta.estado === 'carregando' ? (
        <Carregando forma="bloco" rotulo="Procurando o registro da montagem" />
      ) : consulta.estado === 'erro' ? (
        <EstadoDeErro erro={consulta.erro} aoTentar={consulta.recarregar} compacto />
      ) : achado?.tipo === 'achado' ? (
        <PainelDaMontagem registro={achado.registro} />
      ) : achado?.tipo === 'nao_achado_entre_os_lidos' ? (
        <EstadoVazio icone={Layers} titulo="Não achei o registro entre os mais recentes" compacto>
          Li os {achado.lidos.toLocaleString('pt-BR')} registros mais recentes desta conversa na janela desta execução e nenhum é dela, mas há mais antigos que não li. Não dá para dizer que ela não tem registro.
        </EstadoVazio>
      ) : (
        <EstadoVazio icone={Layers} titulo="Sem registro de montagem para esta execução" compacto>
          {TEXTO_DO_VAZIO} Execuções anteriores ao registro também não têm.
        </EstadoVazio>
      )}
    </section>
  );
}
