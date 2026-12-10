import { useMemo } from 'react';
import { Bar, BarChart, CartesianGrid, LabelList, ResponsiveContainer, Tooltip as TooltipDoGrafico, XAxis, YAxis } from 'recharts';
import { BarraDeFiltros } from '../../componentes/BarraDeFiltros';
import { Carregando, EstadoDeErro, EstadoVazio, Atualizando } from '../../componentes/Estados';
import { Indicador, ValorUsd, type DefinicaoDoIndicador } from '../../componentes/Indicador';
import { MolduraDeGrafico } from '../../componentes/MolduraDeGrafico';
import { PaginaDoModulo } from '../../componentes/PaginaDoModulo';
import { useCentral } from '../../contexto';
import { useConsulta } from '../../dados/useConsulta';
import { fmtCompacto, fmtDataHora, fmtDiaCurto, fmtMs, fmtNum, fmtPct, fmtUsd, fmtUsdNumero } from '../../formato';
import {
  custoPorModelo,
  execucoesPorDia,
  indicadoresDaAmostra,
  fontesComProblema,
  indicadoresDaMontagem,
  indicadoresDoAcumulado,
  intervaloDaAmostra,
  type CustoDoModelo,
  type ExecucoesDoDia,
} from './calculos';
import { Gauge, Layers } from 'lucide-react';
import { LIMITE_DA_AMOSTRA, TEXTO_DO_VAZIO, rotuloDaFonte } from '../../registros';

const LIMITE_EXEC = 200;
const LIMITE_CHAMADAS = 500;

// ---- definições: a fórmula e a fonte de CADA indicador. Nenhum indicador existe sem estar aqui. --------------------------
const D = {
  execucoes: { formula: 'total = contagem de execuções (tabela execution_traces)', fonte: 'GET /api/stats → total', ressalva: 'Acumulado de sempre. A rota não aceita período nem canal.' },
  sucesso: { formula: 'taxa de sucesso = success ÷ total', fonte: 'GET /api/stats → successRate (= success ÷ total)', ressalva: 'Execuções em andamento contam no total e ainda não são sucesso.' },
  falhas: { formula: 'falhas = contagem de execuções com status FAILED', fonte: 'GET /api/stats → failed' },
  tempo: { formula: 'tempo médio = média de latencyMs das execuções com status SUCCESS e latência gravada', fonte: 'GET /api/stats → avgLatencyMs', ressalva: 'Ignora execuções com falha e as que não gravaram latência.' },
  chamadas: { formula: 'chamadas = contagem de chamadas ao modelo (tabela llm_calls)', fonte: 'GET /api/stats → llm.calls', ressalva: 'Inclui o avaliador (juiz) e a revisora de saída, que não têm execução própria.' },
  custo: { formula: 'custo = soma de costUsd de todas as chamadas', fonte: 'GET /api/stats → llm.costUsd', ressalva: 'Em dólar, como o provedor cobra. Soma tudo, inclusive chamadas com erro que consumiram token.' },
  custoChamada: { formula: 'custo por chamada = llm.costUsd ÷ llm.calls', fonte: 'GET /api/stats → llm.costUsd e llm.calls', ressalva: 'Sem chamada registrada, não há valor (mostra —).' },
  tokens: { formula: 'tokens por chamada = llm.totalTokens ÷ llm.calls', fonte: 'GET /api/stats → llm.totalTokens e llm.calls' },
  falhaAmostra: { formula: 'taxa de falha = execuções FAILED ÷ execuções da amostra', fonte: `GET /api/traces?limit=${LIMITE_EXEC}`, ressalva: `Só as ${LIMITE_EXEC} execuções mais recentes (a rota não pagina). Execuções em andamento contam no total.` },
  p50: { formula: 'mediana (p50) de latencyMs das execuções SUCCESS da amostra, pelo método do posto mais próximo: ordena e pega a posição ⌈0,50 × n⌉', fonte: `GET /api/traces?limit=${LIMITE_EXEC} → latencyMs`, ressalva: 'Não interpola: o número mostrado é sempre um tempo que de fato ocorreu.' },
  p95: { formula: 'p95 de latencyMs das execuções SUCCESS da amostra: ordena e pega a posição ⌈0,95 × n⌉', fonte: `GET /api/traces?limit=${LIMITE_EXEC} → latencyMs`, ressalva: 'Com poucas execuções, o p95 é praticamente o maior valor.' },
  erroModelo: { formula: 'taxa de erro = chamadas com status error ÷ (chamadas success + error) da amostra', fonte: `GET /api/llm-calls?limit=${LIMITE_CHAMADAS} → status`, ressalva: 'Chamadas canceladas (quem chamou desistiu) ficam de fora, como o backend as trata.' },
  latModelo: { formula: 'p95 de latencyMs das chamadas com status success da amostra: ordena e pega a posição ⌈0,95 × n⌉', fonte: `GET /api/llm-calls?limit=${LIMITE_CHAMADAS} → latencyMs` },
  custoAmostra: { formula: 'custo da amostra = soma de costUsd das chamadas da amostra', fonte: `GET /api/llm-calls?limit=${LIMITE_CHAMADAS} → costUsd`, ressalva: 'Só as chamadas mais recentes; por isso é menor que o custo acumulado acima.' },
  regTempoP50: { formula: 'mediana (p50) de montagemMs dos registros da amostra que gravaram o tempo, pelo posto mais próximo: ordena e pega a posição ⌈0,50 × n⌉', fonte: `GET /api/contexto-registros?unitId=&limite=${LIMITE_DA_AMOSTRA} → montagemMs (tabela contexto_registros)`, ressalva: 'Registro sem montagemMs fica fora; o n está no cartão.' },
  regTempoP95: { formula: 'p95 de montagemMs dos registros da amostra que gravaram o tempo: ordena e pega a posição ⌈0,95 × n⌉', fonte: `GET /api/contexto-registros?unitId=&limite=${LIMITE_DA_AMOSTRA} → montagemMs (tabela contexto_registros)`, ressalva: 'Com poucos registros, o p95 é praticamente o maior valor.' },
  regTamanho: { formula: 'mediana (p50) de caracteresTotal dos registros da amostra que gravaram o tamanho', fonte: `GET /api/contexto-registros?unitId=&limite=${LIMITE_DA_AMOSTRA} → caracteresTotal`, ressalva: 'Em caracteres, não em tokens. Registro sem caracteresTotal fica fora; o n está no cartão.' },
  regFalhou: { formula: 'registros com ao menos uma fonte de situacao «falhou» ÷ registros da amostra', fonte: `GET /api/contexto-registros?unitId=&limite=${LIMITE_DA_AMOSTRA} → fontes[].situacao`, ressalva: 'A base é TODOS os registros da amostra.' },
  regCortada: { formula: 'registros com ao menos uma fonte de situacao «cortada» ÷ registros da amostra', fonte: `GET /api/contexto-registros?unitId=&limite=${LIMITE_DA_AMOSTRA} → fontes[].situacao`, ressalva: 'A base é TODOS os registros da amostra.' },
  regErroLeitura: { formula: 'registros com errosDeLeitura não vazio ÷ registros da amostra', fonte: `GET /api/contexto-registros?unitId=&limite=${LIMITE_DA_AMOSTRA} → errosDeLeitura`, ressalva: 'A base é TODOS os registros da amostra. O registro guarda só o nome do erro.' },
} satisfies Record<string, DefinicaoDoIndicador>;

export function VisaoGeral() {
  const { filtros, mudarFiltros, clinicaId, mudarClinica, erroDasClinicas } = useCentral();
  const unitId = clinicaId || undefined;

  const stats = useConsulta((f) => f.obterEstatisticas(unitId), [unitId], { intervaloMs: 60_000 });
  const execs = useConsulta((f) => f.listarExecucoes({ unitId, limite: LIMITE_EXEC }), [unitId], { intervaloMs: 60_000 });
  const chamadas = useConsulta((f) => f.listarChamadas({ unitId, limite: LIMITE_CHAMADAS }), [unitId], { intervaloMs: 60_000 });

  const acumulado = useMemo(() => (stats.dados ? indicadoresDoAcumulado(stats.dados) : null), [stats.dados]);
  const amostra = useMemo(
    () => (execs.dados && chamadas.dados ? indicadoresDaAmostra(execs.dados, chamadas.dados) : null),
    [execs.dados, chamadas.dados],
  );
  const porDia = useMemo(() => (execs.dados ? execucoesPorDia(execs.dados) : []), [execs.dados]);
  const porModelo = useMemo(() => (chamadas.dados ? custoPorModelo(chamadas.dados) : []), [chamadas.dados]);
  const intervaloExec = useMemo(() => (execs.dados ? intervaloDaAmostra(execs.dados) : null), [execs.dados]);
  const intervaloCham = useMemo(() => (chamadas.dados ? intervaloDaAmostra(chamadas.dados) : null), [chamadas.dados]);

  // Montagem do contexto: a API exige a clínica, então sem clínica nem chama (`ativo`).
  const registros = useConsulta((f) => f.listarRegistrosDeContexto({ unitId: unitId!, limite: LIMITE_DA_AMOSTRA }), [unitId], { intervaloMs: 60_000, ativo: !!unitId });
  const montagem = useMemo(() => (registros.dados ? indicadoresDaMontagem(registros.dados.registros) : null), [registros.dados]);
  const fontesProblema = useMemo(() => (registros.dados ? fontesComProblema(registros.dados.registros) : []), [registros.dados]);

  const atualizando = stats.atualizando || execs.atualizando || chamadas.atualizando || registros.atualizando;

  return (
    <PaginaDoModulo id="visao-geral" acoes={atualizando ? <Atualizando /> : undefined}>
      <BarraDeFiltros
        valor={filtros}
        aoMudar={mudarFiltros}
        mostrar={['clinica']}
        rodape={
          erroDasClinicas
            ? 'Não consegui carregar a lista de clínicas; o nome da clínica pode aparecer genérico.'
            : 'Esta tela só filtra por clínica: as rotas de números não aceitam canal, período nem tipo de erro. Esses filtros aparecem na Linha do tempo.'
        }
      />

      {/* ------------------------------ ACUMULADO ------------------------------ */}
      <section aria-labelledby="t-acumulado" className="space-y-3">
        <TituloDeBloco id="t-acumulado" titulo="Acumulado" detalhe="Tudo o que já foi registrado, sem recorte de data." />
        {stats.estado === 'carregando' ? (
          <Carregando forma="cartoes" linhas={8} rotulo="Carregando indicadores" />
        ) : stats.estado === 'erro' ? (
          <EstadoDeErro erro={stats.erro} aoTentar={stats.recarregar} compacto />
        ) : !acumulado || acumulado.execucoes === 0 ? (
          <EstadoVazio icone={Gauge} titulo="Nenhuma execução registrada ainda" compacto>
            {clinicaId ? 'Esta clínica ainda não tem execução gravada.' : 'A rede ainda não gravou nenhuma execução.'} Quando a IA responder o primeiro
            atendimento pelo Kommo, os indicadores aparecem aqui.
          </EstadoVazio>
        ) : (
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <Indicador rotulo="Execuções registradas" valor={fmtNum(acumulado.execucoes)} definicao={D.execucoes} />
            <Indicador
              rotulo="Taxa de sucesso"
              valor={fmtPct(acumulado.taxaDeSucesso)}
              complemento={`${fmtNum(stats.dados?.success)} de ${fmtNum(acumulado.execucoes)}`}
              definicao={D.sucesso}
            />
            <Indicador
              rotulo="Execuções com falha"
              valor={fmtNum(acumulado.falhas)}
              complemento={acumulado.execucoes > 0 ? `${fmtPct(acumulado.falhas / acumulado.execucoes)} do total` : undefined}
              definicao={D.falhas}
            />
            <Indicador rotulo="Tempo médio de execução" valor={fmtMs(acumulado.tempoMedioMs)} definicao={D.tempo} />
            <Indicador rotulo="Chamadas ao modelo" valor={fmtCompacto(acumulado.chamadas)} complemento={`${fmtNum(acumulado.chamadas)} no total`} definicao={D.chamadas} />
            <Indicador rotulo="Custo do modelo" valor={<ValorUsd v={acumulado.custoUsd} />} definicao={D.custo} />
            <Indicador rotulo="Custo por chamada" valor={<ValorUsd v={acumulado.custoPorChamadaUsd} />} definicao={D.custoChamada} />
            <Indicador rotulo="Tokens por chamada" valor={fmtNum(acumulado.tokensPorChamada == null ? null : Math.round(acumulado.tokensPorChamada))} definicao={D.tokens} />
          </div>
        )}
      </section>

      {/* ------------------------------ AMOSTRA ------------------------------ */}
      <section aria-labelledby="t-amostra" className="space-y-3">
        <TituloDeBloco
          id="t-amostra"
          titulo="Amostra recente"
          detalhe={`As ${LIMITE_EXEC} execuções e as ${LIMITE_CHAMADAS} chamadas ao modelo mais recentes. Serve para ver tendência e cauda de tempo, que o acumulado esconde.`}
        />
        {execs.estado === 'carregando' || chamadas.estado === 'carregando' ? (
          <Carregando forma="cartoes" linhas={5} rotulo="Carregando a amostra recente" />
        ) : execs.estado === 'erro' || chamadas.estado === 'erro' ? (
          <EstadoDeErro
            erro={execs.estado === 'erro' ? execs.erro : chamadas.erro}
            aoTentar={() => {
              execs.recarregar();
              chamadas.recarregar();
            }}
            compacto
          />
        ) : !amostra || (amostra.execucoes === 0 && amostra.chamadas === 0) ? (
          <EstadoVazio icone={Gauge} titulo="Sem execução nem chamada recente" compacto>
            Nada foi gravado {clinicaId ? 'para esta clínica' : 'na rede'} ainda. Os gráficos abaixo ficam vazios até haver dado.
          </EstadoVazio>
        ) : (
          <>
            <p className="text-[12px] leading-relaxed text-muted-foreground">
              {intervaloExec && (
                <>
                  Execuções: {fmtNum(amostra.execucoes)}, de {fmtDataHora(intervaloExec.de)} a {fmtDataHora(intervaloExec.ate)}.{' '}
                </>
              )}
              {intervaloCham && (
                <>
                  Chamadas ao modelo: {fmtNum(amostra.chamadas)}, de {fmtDataHora(intervaloCham.de)} a {fmtDataHora(intervaloCham.ate)}.
                </>
              )}
              {amostra.execucoes >= LIMITE_EXEC && ' A lista de execuções está no limite: as mais antigas ficaram de fora.'}
            </p>
            <div className="grid grid-cols-2 gap-3 md:grid-cols-3 2xl:grid-cols-6">
              <Indicador
                rotulo="Falhas na amostra"
                valor={fmtPct(amostra.taxaDeFalha)}
                complemento={`${fmtNum(amostra.execucoesComFalha)} de ${fmtNum(amostra.execucoes)} execuções`}
                definicao={D.falhaAmostra}
              />
              <Indicador rotulo="Tempo de execução, mediana" valor={fmtMs(amostra.tempoP50Ms)} complemento={`n = ${fmtNum(amostra.execucoesNoTempo)} execuções`} definicao={D.p50} />
              <Indicador rotulo="Tempo de execução, p95" valor={fmtMs(amostra.tempoP95Ms)} complemento={`n = ${fmtNum(amostra.execucoesNoTempo)} execuções`} definicao={D.p95} />
              <Indicador
                rotulo="Erro nas chamadas ao modelo"
                valor={fmtPct(amostra.taxaDeErroDoModelo)}
                complemento={`${fmtNum(amostra.chamadasComErro)} de ${fmtNum(amostra.chamadasConcluidas)} chamadas concluídas${amostra.chamadasCanceladas > 0 ? ` (${fmtNum(amostra.chamadasCanceladas)} canceladas fora da conta)` : ''}`}
                definicao={D.erroModelo}
              />
              <Indicador rotulo="Resposta do modelo, p95" valor={fmtMs(amostra.latenciaDoModeloP95Ms)} complemento={`n = ${fmtNum(amostra.chamadasNoTempo)} chamadas`} definicao={D.latModelo} />
              <Indicador rotulo="Custo da amostra" valor={<ValorUsd v={amostra.custoUsd} />} definicao={D.custoAmostra} />
            </div>

            <div className="grid gap-4 lg:grid-cols-2">
              <MolduraDeGrafico
                titulo="Execuções por dia"
                descricao="Quantas execuções por dia, separadas por situação. Dia sem execução aparece como zero."
                fonte={`GET /api/traces?limit=${LIMITE_EXEC}, agrupado por dia (relógio de Brasília)`}
                legenda={<LegendaDasSituacoes />}
                grafico={<GraficoPorDia dados={porDia} />}
                tabela={<TabelaPorDia dados={porDia} />}
              />
              <MolduraDeGrafico
                titulo="Custo por modelo"
                descricao="Quanto cada modelo custou, em dólar (US$), nas chamadas da amostra. O número na ponta da barra é o custo."
                fonte={`GET /api/llm-calls?limit=${LIMITE_CHAMADAS}, agrupado por modelo`}
                grafico={<GraficoPorModelo dados={porModelo} />}
                tabela={<TabelaPorModelo dados={porModelo} />}
                alturaDoGrafico={porModelo.length > 4 ? 'h-80' : 'h-56'}
              />
            </div>
          </>
        )}
      </section>

      {/* ------------------------------ MONTAGEM DO CONTEXTO ------------------------------ */}
      <section aria-labelledby="t-montagem" className="space-y-3">
        <TituloDeBloco
          id="t-montagem"
          titulo="Montagem do contexto"
          detalhe={`Do registro da montagem (tabela contexto_registros): os ${LIMITE_DA_AMOSTRA} registros mais recentes de UMA clínica. Só o que esse registro guarda: tempo, tamanho em caracteres e o estado de cada fonte.`}
        />
        {!unitId ? (
          <EstadoVazio icone={Layers} titulo="Escolha uma clínica" compacto>
            O registro da montagem é consultado clínica por clínica (a API exige a clínica).{' '}
            {mudarClinica ? 'Escolha uma no filtro «Clínica» acima.' : 'Escolha uma no seletor «Todos os agentes», na barra de cima do console.'}
          </EstadoVazio>
        ) : registros.estado === 'carregando' ? (
          <Carregando forma="cartoes" linhas={6} rotulo="Carregando a montagem do contexto" />
        ) : registros.estado === 'erro' ? (
          <EstadoDeErro erro={registros.erro} aoTentar={registros.recarregar} compacto />
        ) : !montagem || montagem.registros === 0 ? (
          <EstadoVazio icone={Layers} titulo="Nenhum registro de montagem" compacto>
            {TEXTO_DO_VAZIO}
          </EstadoVazio>
        ) : (
          <>
            <p className="text-[12px] leading-relaxed text-muted-foreground">
              Amostra: {fmtNum(montagem.registros)} registros.
              {registros.dados?.proximo && ' Há registros mais antigos fora da amostra.'}
            </p>
            <div className="grid grid-cols-2 gap-3 md:grid-cols-3 2xl:grid-cols-6">
              <Indicador rotulo="Tempo de montagem, mediana" valor={fmtMs(montagem.montagemP50Ms)} complemento={`n = ${fmtNum(montagem.comTempo)} registros`} definicao={D.regTempoP50} />
              <Indicador rotulo="Tempo de montagem, p95" valor={fmtMs(montagem.montagemP95Ms)} complemento={`n = ${fmtNum(montagem.comTempo)} registros`} definicao={D.regTempoP95} />
              <Indicador
                rotulo="Tamanho do contexto, mediana"
                valor={montagem.tamanhoP50Caracteres === null ? '—' : `${fmtNum(montagem.tamanhoP50Caracteres)} car.`}
                complemento={`n = ${fmtNum(montagem.comTamanho)} registros`}
                definicao={D.regTamanho}
              />
              <Indicador
                rotulo="Com fonte que falhou"
                valor={fmtPct(montagem.taxaComFonteQueFalhou)}
                complemento={`${fmtNum(montagem.comFonteQueFalhou)} de ${fmtNum(montagem.registros)} registros`}
                definicao={D.regFalhou}
              />
              <Indicador
                rotulo="Com fonte cortada"
                valor={fmtPct(montagem.taxaComFonteCortada)}
                complemento={`${fmtNum(montagem.comFonteCortada)} de ${fmtNum(montagem.registros)} registros`}
                definicao={D.regCortada}
              />
              <Indicador
                rotulo="Com erro de leitura"
                valor={fmtPct(montagem.taxaComErroDeLeitura)}
                complemento={`${fmtNum(montagem.comErroDeLeitura)} de ${fmtNum(montagem.registros)} registros`}
                definicao={D.regErroLeitura}
              />
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <SemFonte rotulo="Uso do orçamento de tokens" motivo="O registro guarda caracteres, não tokens nem o limite do contexto: não dá para dizer quanto do orçamento foi usado." />
              <SemFonte rotulo="Relevância das memórias usadas" motivo="O registro guarda a situação e a quantidade de cada fonte, não a relevância de cada memória." />
            </div>
            {fontesProblema.length > 0 && (
              <div className="space-y-1.5">
                <h3 className="text-[13px] font-medium text-foreground">Fontes que mais falham ou são cortadas</h3>
                <ul className="grid gap-1.5 sm:grid-cols-2">
                  {fontesProblema.map((f) => (
                    <li key={f.fonte} className="flex items-center justify-between gap-3 rounded-lg border border-border bg-card px-3 py-2 text-[12.5px]">
                      <span className="text-foreground">{rotuloDaFonte(f.fonte)}</span>
                      <span className="font-mono text-muted-foreground">
                        {f.falhou > 0 && <span className="text-foreground">{f.falhou} falhou</span>}
                        {f.falhou > 0 && f.cortada > 0 && ' · '}
                        {f.cortada > 0 && <span className="text-foreground">{f.cortada} cortada</span>} de {f.registros}
                      </span>
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </>
        )}
      </section>
    </PaginaDoModulo>
  );
}

/** Indicador que a API ainda não permite calcular: diz «sem fonte ainda» e por quê, em vez de inventar um número. */
function SemFonte({ rotulo, motivo }: { rotulo: string; motivo: string }) {
  return (
    <Indicador
      rotulo={rotulo}
      valor={<span className="text-base font-medium text-muted-foreground">sem fonte ainda</span>}
      complemento={motivo}
      definicao={{ formula: 'Sem fórmula: nenhuma rota entrega este dado hoje.', fonte: 'nenhuma (GET /api/contexto-registros não traz este campo)', ressalva: motivo }}
    />
  );
}

function TituloDeBloco({ id, titulo, detalhe }: { id: string; titulo: string; detalhe: string }) {
  return (
    <div>
      <h2 id={id} className="font-[Bricolage_Grotesque,Inter,sans-serif] text-[1.05rem] font-semibold leading-tight text-foreground">
        {titulo}
      </h2>
      <p className="mt-0.5 max-w-3xl text-[12.5px] leading-relaxed text-muted-foreground">{detalhe}</p>
    </div>
  );
}

// ---------------------------------------------------------------------------------------------------------------------
// Gráficos. Cores: as da paleta validada (variáveis --st-* e --viz-*), grade quase invisível, barras finas com topo
// arredondado, 2 px de respiro entre os segmentos empilhados. Nada de número em toda barra: só a legenda e o tooltip.
// ---------------------------------------------------------------------------------------------------------------------
const EIXO = { fontSize: 11, fill: 'var(--z-400)' } as const;

const SERIES_DO_DIA = [
  { chave: 'sucesso', rotulo: 'Sucesso', cor: 'var(--st-bom)' },
  { chave: 'falhas', rotulo: 'Falhou', cor: 'var(--st-critico)' },
  { chave: 'emAndamento', rotulo: 'Em andamento', cor: 'var(--viz-1)' },
] as const;

function LegendaDasSituacoes() {
  return (
    <ul className="flex flex-wrap gap-x-4 gap-y-1 text-muted-foreground" aria-label="Legenda">
      {SERIES_DO_DIA.map((s) => (
        <li key={s.chave} className="inline-flex items-center gap-1.5">
          <span className="inline-block size-2.5 rounded-[3px]" style={{ background: s.cor }} aria-hidden />
          {s.rotulo}
        </li>
      ))}
    </ul>
  );
}

function GraficoPorDia({ dados }: { dados: ExecucoesDoDia[] }) {
  if (dados.length === 0) return <EstadoVazio titulo="Sem execução para desenhar" compacto className="h-full" />;
  return (
    <ResponsiveContainer width="100%" height="100%">
      <BarChart data={dados} margin={{ top: 8, right: 8, bottom: 0, left: -12 }} barCategoryGap="28%">
        <CartesianGrid vertical={false} stroke="var(--z-800)" />
        <XAxis dataKey="dia" tickFormatter={fmtDiaCurto} tick={EIXO} tickLine={false} axisLine={{ stroke: 'var(--z-700)' }} interval="preserveStartEnd" minTickGap={18} />
        <YAxis allowDecimals={false} tick={EIXO} tickLine={false} axisLine={false} width={42} />
        <TooltipDoGrafico
          cursor={{ fill: 'var(--z-800)', opacity: 0.5 }}
          content={({ active, payload, label }) => {
            if (!active || !payload?.length) return null;
            const linha = payload[0]!.payload as ExecucoesDoDia;
            const total = linha.sucesso + linha.falhas + linha.emAndamento;
            return (
              <div className="min-w-40 rounded-lg border border-border bg-popover px-3 py-2 text-xs shadow-lg">
                <div className="mb-1.5 font-medium text-foreground">{fmtDiaCurto(String(label))} · {fmtNum(total)} no total</div>
                {SERIES_DO_DIA.map((s) => (
                  <div key={s.chave} className="flex items-center justify-between gap-4 py-0.5 text-muted-foreground">
                    <span className="inline-flex items-center gap-1.5">
                      <span className="inline-block size-2.5 rounded-[3px]" style={{ background: s.cor }} aria-hidden />
                      {s.rotulo}
                    </span>
                    <span className="font-mono text-foreground">{fmtNum(linha[s.chave])}</span>
                  </div>
                ))}
              </div>
            );
          }}
        />
        {SERIES_DO_DIA.map((s, i) => (
          <Bar
            key={s.chave}
            dataKey={s.chave}
            stackId="dia"
            fill={s.cor}
            stroke="var(--card)"
            strokeWidth={2}
            maxBarSize={26}
            radius={i === SERIES_DO_DIA.length - 1 ? [4, 4, 0, 0] : 0}
            isAnimationActive={false}
          />
        ))}
      </BarChart>
    </ResponsiveContainer>
  );
}

function TabelaPorDia({ dados }: { dados: ExecucoesDoDia[] }) {
  return (
    <table className="w-full text-[12.5px]">
      <caption className="sr-only">Execuções por dia e situação</caption>
      <thead className="sticky top-0 bg-card text-left text-[11px] uppercase tracking-wider text-muted-foreground">
        <tr>
          <th className="px-3 py-2 font-medium">Dia</th>
          <th className="px-3 py-2 text-right font-medium">Sucesso</th>
          <th className="px-3 py-2 text-right font-medium">Falhou</th>
          <th className="px-3 py-2 text-right font-medium">Em andamento</th>
        </tr>
      </thead>
      <tbody>
        {dados.map((d) => (
          <tr key={d.dia} className="border-t border-border">
            <td className="px-3 py-1.5 font-mono">{fmtDiaCurto(d.dia)}</td>
            <td className="px-3 py-1.5 text-right font-mono">{fmtNum(d.sucesso)}</td>
            <td className="px-3 py-1.5 text-right font-mono">{fmtNum(d.falhas)}</td>
            <td className="px-3 py-1.5 text-right font-mono">{fmtNum(d.emAndamento)}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function GraficoPorModelo({ dados }: { dados: CustoDoModelo[] }) {
  if (dados.length === 0) return <EstadoVazio titulo="Sem chamada ao modelo para desenhar" compacto className="h-full" />;
  return (
    <ResponsiveContainer width="100%" height="100%">
      <BarChart data={dados} layout="vertical" margin={{ top: 4, right: 64, bottom: 0, left: 0 }} barCategoryGap="32%">
        <CartesianGrid horizontal={false} stroke="var(--z-800)" />
        <XAxis type="number" hide />
        <YAxis type="category" dataKey="modelo" tick={{ ...EIXO, fill: 'var(--z-300)' }} tickLine={false} axisLine={false} width={104} interval={0} />
        <TooltipDoGrafico
          cursor={{ fill: 'var(--z-800)', opacity: 0.5 }}
          content={({ active, payload }) => {
            if (!active || !payload?.length) return null;
            const l = payload[0]!.payload as CustoDoModelo;
            return (
              <div className="min-w-44 rounded-lg border border-border bg-popover px-3 py-2 text-xs shadow-lg">
                <div className="mb-1.5 font-mono font-medium text-foreground">{l.modelo}</div>
                <Linha k="Custo" v={fmtUsd(l.custoUsd)} />
                <Linha k="Chamadas" v={fmtNum(l.chamadas)} />
                <Linha k="Com erro" v={fmtNum(l.comErro)} />
                <Linha k="Tokens" v={fmtNum(l.tokens)} />
              </div>
            );
          }}
        />
        <Bar dataKey="custoUsd" fill="var(--viz-1)" radius={[0, 4, 4, 0]} maxBarSize={22} isAnimationActive={false}>
          <LabelList dataKey="custoUsd" position="right" formatter={(v) => fmtUsdNumero(Number(v))} style={{ fontSize: 11, fill: 'var(--z-200)', fontFamily: 'var(--font-mono)' }} />
        </Bar>
      </BarChart>
    </ResponsiveContainer>
  );
}

function Linha({ k, v }: { k: string; v: string }) {
  return (
    <div className="flex items-center justify-between gap-4 py-0.5 text-muted-foreground">
      <span>{k}</span>
      <span className="font-mono text-foreground">{v}</span>
    </div>
  );
}

function TabelaPorModelo({ dados }: { dados: CustoDoModelo[] }) {
  return (
    <table className="w-full text-[12.5px]">
      <caption className="sr-only">Custo e uso por modelo</caption>
      <thead className="sticky top-0 bg-card text-left text-[11px] uppercase tracking-wider text-muted-foreground">
        <tr>
          <th className="px-3 py-2 font-medium">Modelo</th>
          <th className="px-3 py-2 text-right font-medium">Chamadas</th>
          <th className="px-3 py-2 text-right font-medium">Com erro</th>
          <th className="px-3 py-2 text-right font-medium">Tokens</th>
          <th className="px-3 py-2 text-right font-medium">Custo</th>
        </tr>
      </thead>
      <tbody>
        {dados.map((d) => (
          <tr key={d.modelo} className="border-t border-border">
            <td className="px-3 py-1.5 font-mono">{d.modelo}</td>
            <td className="px-3 py-1.5 text-right font-mono">{fmtNum(d.chamadas)}</td>
            <td className="px-3 py-1.5 text-right font-mono">{fmtNum(d.comErro)}</td>
            <td className="px-3 py-1.5 text-right font-mono">{fmtNum(d.tokens)}</td>
            <td className="px-3 py-1.5 text-right font-mono">{fmtUsd(d.custoUsd)}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}
