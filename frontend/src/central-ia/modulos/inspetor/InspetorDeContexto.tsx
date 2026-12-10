import { useEffect, useMemo, useState } from 'react';
import { ArrowLeft, Bot, Braces, ChevronDown, Cog, Layers, ScanSearch, User, Wrench } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible';
import { cn } from '@/lib/utils';
import { BarraDeFiltros } from '../../componentes/BarraDeFiltros';
import { Carregando, EstadoDeErro, EstadoVazio } from '../../componentes/Estados';
import { JsonLegivel } from '../../componentes/JsonLegivel';
import { ListaDeExecucoes, useExecucoesRecentes } from '../../componentes/ListaDeExecucoes';
import { PaginaDoModulo } from '../../componentes/PaginaDoModulo';
import { ResumoDaExecucao } from '../../componentes/ResumoDaExecucao';
import { Selo, SeloDaChamada } from '../../componentes/Selo';
import { useCentral } from '../../contexto';
import { useConsulta } from '../../dados/useConsulta';
import type { ChamadaAoModeloDetalhe, ChamadaDaExecucao } from '../../contratos';
import { fmtMs, fmtNum, fmtUsd } from '../../formato';
import { useMediaQuery } from '@/hooks/useMediaQuery';
import { MontagemDaExecucao, MontagemDoContexto } from './MontagemDoContexto';
import { lerContexto, tamanhoDasPartes, type ContextoLido, type ParteDoContexto } from './lerContexto';

const INTERVALO_DA_EXECUCAO_MS = 15_000;

/** As duas leituras do mesmo assunto: o texto que o modelo recebeu (por execução) e a montagem do contexto (por registro). */
type Visao = 'texto' | 'montagem';

export function InspetorDeContexto() {
  const { params, definirParams } = useCentral();
  const visao: Visao = params.get('visao') === 'montagem' ? 'montagem' : 'texto';
  // Trocar de leitura troca a entrada do histórico (não empilha) e fecha o detalhe aberto da outra.
  const trocar = (v: Visao) => definirParams({ visao: v === 'montagem' ? 'montagem' : null, execucao: null, chamada: null, registro: null }, { substituir: true });
  const detalheAberto = !!params.get('execucao') || !!params.get('registro');

  return (
    <PaginaDoModulo id="inspetor" larga>
      {!detalheAberto && <AbasDoInspetor visao={visao} aoMudar={trocar} />}
      {visao === 'montagem' ? <MontagemDoContexto /> : <TextoEnviado />}
    </PaginaDoModulo>
  );
}

function AbasDoInspetor({ visao, aoMudar }: { visao: Visao; aoMudar: (v: Visao) => void }) {
  const abas: Array<[Visao, string, string]> = [
    ['texto', 'Texto enviado', 'o que o modelo recebeu em cada chamada'],
    ['montagem', 'Montagem do contexto', 'de onde veio cada pedaço e em que estado'],
  ];
  return (
    <div role="tablist" aria-label="O que inspecionar" className="flex gap-2 overflow-x-auto pb-1">
      {abas.map(([id, rotulo, dica]) => {
        const ativa = id === visao;
        return (
          <button
            key={id}
            type="button"
            role="tab"
            aria-selected={ativa}
            onClick={() => !ativa && aoMudar(id)}
            title={dica}
            className={cn(
              'flex min-h-11 shrink-0 items-center rounded-lg border px-3.5 text-[13px] transition-colors',
              ativa ? 'border-primary/60 bg-accent font-medium text-foreground' : 'border-border bg-card text-muted-foreground hover:bg-accent/60 hover:text-foreground',
            )}
          >
            {rotulo}
          </button>
        );
      })}
    </div>
  );
}

function TextoEnviado() {
  const { filtros, mudarFiltros, params, definirParams, erroDasClinicas } = useCentral();
  const recentes = useExecucoesRecentes();
  const { execucoes } = recentes;
  const larga = useMediaQuery('(min-width: 1700px)');
  const selecionada = params.get('execucao');
  const canais = useMemo(() => [...new Set((execucoes.dados ?? []).map((e) => e.channel))].sort(), [execucoes.dados]);

  return (
    <>
      {(larga || !selecionada) && (
        <BarraDeFiltros
          valor={filtros}
          aoMudar={mudarFiltros}
          mostrar={['clinica', 'canal', 'periodo', 'tipoDeErro']}
          canais={canais}
          rodape={erroDasClinicas ? 'Não consegui carregar a lista de clínicas; o nome da clínica pode aparecer genérico.' : 'Escolha uma execução; o inspetor mostra o que o modelo recebeu em cada chamada dela.'}
        />
      )}
      <div className="grid items-start gap-5 min-[1700px]:grid-cols-[minmax(21rem,27rem)_minmax(0,1fr)]">
        {(larga || !selecionada) && (
          <section aria-label="Escolher uma execução" className="min-w-0 space-y-2">
            <h2 className="text-[13px] font-medium text-foreground">Execuções recentes</h2>
            <ListaDeExecucoes recentes={recentes} selecionadoId={selecionada} aoEscolher={(e) => definirParams({ execucao: e.id, chamada: null })} compacta={larga} />
          </section>
        )}
        {(larga || !!selecionada) && (
          <section aria-label="Contexto enviado ao modelo" className="min-w-0 space-y-4">
            {selecionada ? (
              <ContextoDaExecucao id={selecionada} mostrarVoltar={!larga} />
            ) : (
              <EstadoVazio icone={ScanSearch} titulo="Escolha uma execução na lista">
                O inspetor mostra, para cada chamada ao modelo, o texto de sistema, as mensagens e as ferramentas que foram enviados.
              </EstadoVazio>
            )}
          </section>
        )}
      </div>
    </>
  );
}

function ContextoDaExecucao({ id, mostrarVoltar }: { id: string; mostrarVoltar: boolean }) {
  const { params, definirParams } = useCentral();
  // Execução em andamento ganha passos novos: só ela é buscada de novo (15 s). Terminada, não gasta chamada à toa.
  const [andando, setAndando] = useState(false);
  const consulta = useConsulta((f) => f.obterExecucao(id), [id], { intervaloMs: andando ? INTERVALO_DA_EXECUCAO_MS : undefined });
  useEffect(() => setAndando(consulta.dados?.status === 'RUNNING'), [consulta.dados?.status]);
  const chamadaParam = params.get('chamada');

  const voltar = mostrarVoltar && (
    <Button variant="ghost" size="sm" onClick={() => definirParams({ execucao: null, chamada: null })} className="-ml-2 h-10 gap-1.5 px-2 text-[13px]">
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
  if (consulta.estado === 'erro' || !consulta.dados)
    return (
      <div className="space-y-3">
        {voltar}
        <EstadoDeErro erro={consulta.erro} aoTentar={consulta.recarregar} />
      </div>
    );

  const e = consulta.dados;
  // A chamada escolhida; sem escolha, a primeira — é a que montou o contexto inicial do turno.
  const escolhida = e.llmCalls.find((c) => c.id === chamadaParam) ?? e.llmCalls[0];

  return (
    <div className="space-y-4">
      {voltar}
      <ResumoDaExecucao e={e} atualizaACadaSegundos={andando ? INTERVALO_DA_EXECUCAO_MS / 1000 : undefined} />
      {e.llmCalls.length === 0 || !escolhida ? (
        <EstadoVazio icone={Braces} titulo="Esta execução não chamou o modelo" compacto>
          Não há contexto enviado para inspecionar. A decisão saiu de uma regra fixa, de uma resposta pronta ou de um turno agrupado em outro.
        </EstadoVazio>
      ) : (
        <>
          <SeletorDeChamada chamadas={e.llmCalls} escolhidaId={escolhida.id} aoEscolher={(c) => definirParams({ chamada: c.id })} />
          {/* key: ao trocar de chamada o painel é refeito do zero (o que estava aberto/fechado na outra não vale nesta). */}
          <ContextoDaChamada key={escolhida.id} resumo={escolhida} />
        </>
      )}
      <MontagemDaExecucao execucao={e} />
    </div>
  );
}

function SeletorDeChamada({ chamadas, escolhidaId, aoEscolher }: { chamadas: ChamadaDaExecucao[]; escolhidaId: string; aoEscolher: (c: ChamadaDaExecucao) => void }) {
  return (
    <div className="space-y-1.5">
      <h2 className="text-[13px] font-medium text-foreground">
        Chamada ao modelo <span className="font-normal text-muted-foreground">({chamadas.length} nesta execução)</span>
      </h2>
      <div role="tablist" aria-label="Chamadas ao modelo desta execução" className="flex gap-2 overflow-x-auto pb-1">
        {chamadas.map((c, i) => {
          const ativa = c.id === escolhidaId;
          return (
            <button
              key={c.id}
              type="button"
              role="tab"
              aria-selected={ativa}
              onClick={() => aoEscolher(c)}
              className={cn(
                'flex min-h-12 shrink-0 flex-col items-start justify-center rounded-lg border px-3 py-1.5 text-left transition-colors',
                ativa ? 'border-primary/60 bg-accent' : 'border-border bg-card hover:bg-accent/60',
              )}
            >
              <span className="text-[11px] text-muted-foreground">
                Chamada {i + 1} {c.status !== 'success' && <span className="text-foreground">· {c.status === 'error' ? 'com erro' : 'cancelada'}</span>}
              </span>
              <span className="font-mono text-[12.5px] text-foreground">{c.model}</span>
            </button>
          );
        })}
      </div>
    </div>
  );
}

function ContextoDaChamada({ resumo }: { resumo: ChamadaDaExecucao }) {
  const consulta = useConsulta((f) => f.obterChamada(resumo.id), [resumo.id]);
  const contexto = useMemo(() => (consulta.dados ? lerContexto(consulta.dados.requestBody) : null), [consulta.dados]);

  if (consulta.estado === 'carregando') return <Carregando forma="bloco" rotulo="Carregando o contexto enviado" />;
  if (consulta.estado === 'erro' || !consulta.dados || !contexto) return <EstadoDeErro erro={consulta.erro} aoTentar={consulta.recarregar} compacto />;
  const c = consulta.dados;

  return (
    <div className="space-y-4">
      <ResumoDaChamada c={c} contexto={contexto} />

      {contexto.tipo === 'completo' ? (
        <ContextoCompleto contexto={contexto} />
      ) : (
        <EstadoVazio icone={Layers} titulo="Esta chamada não guardou as mensagens" compacto>
          {contexto.tipo === 'sem_mensagens' || contexto.tipo === 'outro_formato' || contexto.tipo === 'vazio' ? contexto.motivo : ''}
        </EstadoVazio>
      )}

      <Collapsible className="rounded-xl border border-border bg-card">
        <CollapsibleTrigger className="group flex min-h-12 w-full items-center justify-between gap-2 px-4 text-left text-[13px] font-medium text-foreground">
          Corpo bruto gravado (JSON)
          <ChevronDown className="size-4 text-muted-foreground transition-transform group-data-[state=open]:rotate-180" aria-hidden />
        </CollapsibleTrigger>
        <CollapsibleContent className="space-y-4 border-t border-border p-4">
          <div className="space-y-1.5">
            <h3 className="text-[11px] font-semibold uppercase tracking-[0.12em] text-muted-foreground">Requisição (requestBody)</h3>
            <JsonLegivel valor={c.requestBody ?? undefined} abertoAte={1} />
          </div>
          <div className="space-y-1.5">
            <h3 className="text-[11px] font-semibold uppercase tracking-[0.12em] text-muted-foreground">Resposta do modelo (responseBody)</h3>
            <JsonLegivel valor={c.responseBody ?? undefined} abertoAte={1} />
          </div>
        </CollapsibleContent>
      </Collapsible>
    </div>
  );
}

function ResumoDaChamada({ c, contexto }: { c: ChamadaAoModeloDetalhe; contexto: ContextoLido }) {
  return (
    <div className="space-y-2 rounded-xl border border-border bg-card p-4">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
        <SeloDaChamada status={c.status} />
        <span className="font-mono text-[13px] text-foreground">{c.model}</span>
        <span className="text-[12px] text-muted-foreground">{c.provider} · {c.endpoint}</span>
      </div>
      <dl className="grid grid-cols-2 gap-x-4 gap-y-2.5 text-[12.5px] sm:grid-cols-4">
        <Par k="Tokens de entrada" v={fmtNum(c.promptTokens)} />
        <Par k="Tokens de saída" v={fmtNum(c.completionTokens)} />
        <Par k="Custo" v={fmtUsd(c.costUsd)} />
        <Par k="Duração" v={fmtMs(c.latencyMs)} />
      </dl>
      {c.errorMessage && (
        <p className="rounded-lg border border-st-critico/30 bg-st-critico/5 px-3 py-2 text-[12.5px] leading-relaxed text-foreground">
          <span className="font-medium">Erro da chamada:</span> {c.errorMessage}
        </p>
      )}
      {contexto.tipo === 'completo' && (
        <p className="text-[11.5px] leading-relaxed text-muted-foreground">
          «≈» = estimativa por caracteres ÷ 4. O número real de tokens de entrada é o contado pelo provedor, acima.
        </p>
      )}
    </div>
  );
}

function Par({ k, v }: { k: string; v: string }) {
  return (
    <div>
      <dt className="text-muted-foreground">{k}</dt>
      <dd className="font-mono text-foreground">{v}</dd>
    </div>
  );
}

function ContextoCompleto({ contexto }: { contexto: Extract<ContextoLido, { tipo: 'completo' }> }) {
  const fatias = tamanhoDasPartes(contexto);
  const totalCaracteres = Math.max(1, fatias.reduce((t, f) => t + f.caracteres, 0));
  const cores = { sistema: 'var(--viz-7)', mensagens: 'var(--viz-1)', ferramentas: 'var(--viz-3)' } as const;

  return (
    <div className="space-y-4">
      {/* Tamanho de cada parte */}
      <section aria-label="Tamanho de cada parte" className="space-y-2.5 rounded-xl border border-border bg-card p-4">
        <h2 className="text-[13px] font-medium text-foreground">Tamanho de cada parte</h2>
        <div className="flex h-3 w-full overflow-hidden rounded-[4px] bg-secondary" role="img" aria-label={fatias.map((f) => `${f.rotulo}: ${fmtNum(f.caracteres)} caracteres`).join('; ')}>
          {fatias.map((f) => (
            <span key={f.chave} className="h-full" style={{ width: `${(f.caracteres / totalCaracteres) * 100}%`, background: cores[f.chave], boxShadow: '0 0 0 1px var(--card)' }} />
          ))}
        </div>
        <ul className="grid gap-x-6 gap-y-1.5 sm:grid-cols-3">
          {fatias.map((f) => (
            <li key={f.chave} className="flex items-start gap-2 text-[12.5px]">
              <span className="mt-1 inline-block size-2.5 shrink-0 rounded-[3px]" style={{ background: cores[f.chave] }} aria-hidden />
              <span>
                <span className="text-foreground">{f.rotulo}</span>
                <span className="block font-mono text-[12px] text-muted-foreground">
                  {fmtNum(f.caracteres)} car. · ≈ {fmtNum(f.tokensAprox)} tokens
                </span>
              </span>
            </li>
          ))}
        </ul>
      </section>

      <BlocoDoContexto titulo="Texto de sistema" quantidade={contexto.sistema.length} contagem={`${contexto.sistema.length} ${contexto.sistema.length === 1 ? 'bloco' : 'blocos'}`} cor={cores.sistema} vazio="O modelo não recebeu texto de sistema nesta chamada.">
        {contexto.sistema.map((p, i) => (
          <ParteComTexto key={i} p={p} abertaPorPadrao />
        ))}
      </BlocoDoContexto>

      <BlocoDoContexto titulo="Mensagens" quantidade={contexto.mensagens.length} contagem={`${contexto.mensagens.length} ${contexto.mensagens.length === 1 ? 'mensagem' : 'mensagens'}`} cor={cores.mensagens} vazio="Nenhuma mensagem foi enviada além do texto de sistema.">
        {contexto.mensagens.map((p, i) => (
          <ParteComTexto key={i} p={p} ordem={i + 1} abertaPorPadrao={i >= contexto.mensagens.length - 3} />
        ))}
      </BlocoDoContexto>

      <BlocoDoContexto titulo="Ferramentas" quantidade={contexto.ferramentas.length} contagem={`${contexto.ferramentas.length} ${contexto.ferramentas.length === 1 ? 'ferramenta' : 'ferramentas'}`} cor={cores.ferramentas} vazio="Nenhuma ferramenta foi oferecida ao modelo nesta chamada.">
        <div className="space-y-2">
          <ul className="flex flex-wrap gap-1.5">
            {contexto.ferramentas.map((t) => (
              <li key={t} className="rounded-md bg-secondary px-2 py-1 font-mono text-[12px] text-foreground">
                {t}
              </li>
            ))}
          </ul>
          <p className="text-[11.5px] leading-relaxed text-muted-foreground">
            O registro guarda só o nome de cada ferramenta. A descrição e os parâmetros que o modelo recebeu junto não ficam gravados, então o tamanho real das ferramentas é maior que o mostrado.
          </p>
        </div>
      </BlocoDoContexto>
    </div>
  );
}

function BlocoDoContexto({ titulo, quantidade, contagem, cor, vazio, children }: { titulo: string; quantidade: number; contagem: string; cor: string; vazio: string; children: React.ReactNode }) {
  // Conta pelos ITENS, não pelos filhos do React: um bloco com um <div> dentro nunca parece vazio.
  const temFilhos = quantidade > 0;
  return (
    <section aria-label={titulo} className="space-y-2.5 rounded-xl border border-border bg-card p-4">
      <h2 className="flex items-center gap-2 text-[13px] font-medium text-foreground">
        <span className="inline-block size-2.5 rounded-[3px]" style={{ background: cor }} aria-hidden />
        {titulo}
        <span className="font-normal text-muted-foreground">· {contagem}</span>
      </h2>
      {temFilhos ? <div className="space-y-2">{children}</div> : <p className="text-[12.5px] text-muted-foreground">{vazio}</p>}
    </section>
  );
}

const ROTULO_DO_PAPEL: Record<string, string> = {
  system: 'Sistema',
  human: 'Mensagem recebida',
  ai: 'Resposta da IA',
  tool: 'Retorno de ferramenta',
  function: 'Retorno de função',
  generic: 'Mensagem',
};

const ICONE_DO_PAPEL: Record<string, typeof User> = { system: Cog, human: User, ai: Bot, tool: Wrench, function: Wrench };

function ParteComTexto({ p, ordem, abertaPorPadrao }: { p: ParteDoContexto; ordem?: number; abertaPorPadrao?: boolean }) {
  const [aberta, setAberta] = useState(!!abertaPorPadrao);
  const [tudo, setTudo] = useState(false);
  useEffect(() => setAberta(!!abertaPorPadrao), [abertaPorPadrao]);
  const LIMITE = 1800;
  const longa = p.texto.length > LIMITE && !tudo;

  return (
    <div className="rounded-lg border border-border bg-background">
      <button
        type="button"
        onClick={() => setAberta((a) => !a)}
        aria-expanded={aberta}
        className="flex min-h-11 w-full items-center gap-2 px-3 text-left"
      >
        {ordem != null && <span className="font-mono text-[11px] text-muted-foreground">{ordem}</span>}
        <Selo tom={p.papel === 'ai' ? 'info' : 'neutro'} icone={ICONE_DO_PAPEL[p.papel] ?? User}>
          {ROTULO_DO_PAPEL[p.papel] ?? p.papel}
        </Selo>
        <span className="ml-auto font-mono text-[11.5px] text-muted-foreground">
          {fmtNum(p.caracteres)} car. · ≈ {fmtNum(p.tokensAprox)} tok
        </span>
        <ChevronDown className={cn('size-4 shrink-0 text-muted-foreground transition-transform', aberta && 'rotate-180')} aria-hidden />
      </button>
      {aberta && (
        <div className="border-t border-border px-3 py-2.5">
          <pre className="whitespace-pre-wrap break-words font-mono text-[12px] leading-[1.65] text-foreground">
            {longa ? `${p.texto.slice(0, LIMITE)}…` : p.texto}
          </pre>
          {longa && (
            <button type="button" onClick={() => setTudo(true)} className="mt-1 min-h-8 text-[12px] text-muted-foreground underline underline-offset-2 hover:text-foreground">
              Mostrar tudo ({fmtNum(p.caracteres)} caracteres)
            </button>
          )}
        </div>
      )}
    </div>
  );
}
