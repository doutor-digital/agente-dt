import { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { TooltipProvider } from '@/components/ui/tooltip';
import { cn } from '@/lib/utils';
import type { AppTab } from '@/lib/nav';
import { Carregando } from './componentes/Estados';
import { FILTROS_PADRAO, centralTemSeletorProprio, clinicaEfetiva, execucaoPertenceAClinica, type Filtros } from './filtros';
import { FaixaFicticia } from './componentes/FaixaFicticia';
import { CentralContext, type ContextoDaCentral } from './contexto';
import { obterFonte, previaFicticiaPedida } from './dados/fonte';
import { useConsulta } from './dados/useConsulta';
import { MODULOS, useRotaDaCentral, type IdDoModulo } from './rotas';

const VisaoGeral = lazy(() => import('./modulos/visao-geral/VisaoGeral').then((m) => ({ default: m.VisaoGeral })));
const LinhaDoTempoDecisoes = lazy(() => import('./modulos/linha-do-tempo/LinhaDoTempoDecisoes').then((m) => ({ default: m.LinhaDoTempoDecisoes })));
const InspetorDeContexto = lazy(() => import('./modulos/inspetor/InspetorDeContexto').then((m) => ({ default: m.InspetorDeContexto })));
const ModuloPendente = lazy(() => import('./modulos/ModuloPendente').then((m) => ({ default: m.ModuloPendente })));

/**
 * Central da IA — a seção do console para inspecionar a IA: o que o modelo recebeu, o que decidiu, que ferramentas chamou
 * e onde falhou. Só para a equipe (SUPER_ADMIN): quem monta a tela garante o papel (`App.tsx`).
 */
export function CentralDaIA({ clinicaDoConsole, abrirAbaDoConsole }: { clinicaDoConsole?: string | null; abrirAbaDoConsole?: (aba: AppTab) => void }) {
  const { modulo, params, ir, definirParams } = useRotaDaCentral();
  const [filtros, setFiltros] = useState<Filtros>(FILTROS_PADRAO);
  // Uma clínica só vale. No console é a do seletor do topo (`clinicaDoConsole`, que a Central apenas lê); fora dele (prévia
  // isolada) a Central guarda a sua e desenha o seletor. Regra e teste: `filtros.ts` / `filtros.test.ts`.
  const [clinicaPropria, setClinicaPropria] = useState<string | null>(null);
  const clinicaId = clinicaEfetiva(clinicaDoConsole, clinicaPropria);
  const mudarClinica = centralTemSeletorProprio(clinicaDoConsole) ? setClinicaPropria : undefined;
  // Trocou a clínica com uma execução aberta e ela não é da clínica nova: fecha o detalhe (volta à lista).
  const execucaoAberta = params.get('execucao');
  const execucaoAbertaRef = useRef(execucaoAberta);
  execucaoAbertaRef.current = execucaoAberta;
  const registroAbertoRef = useRef(params.get('registro'));
  registroAbertoRef.current = params.get('registro');
  const clinicaAnterior = useRef(clinicaId);
  useEffect(() => {
    if (clinicaAnterior.current === clinicaId) return;
    clinicaAnterior.current = clinicaId;
    // Um registro de montagem é sempre de UMA clínica: trocou a clínica, fecha (o link direto no primeiro desenho continua valendo).
    if (registroAbertoRef.current) definirParams({ registro: null });
    const id = execucaoAbertaRef.current;
    if (!id) return;
    let vivo = true;
    void obterFonte()
      .then((f) => f.obterExecucao(id))
      .then((e) => {
        if (vivo && execucaoAbertaRef.current === id && !execucaoPertenceAClinica(e.unitId ?? e.unit?.id, clinicaId)) definirParams({ execucao: null, chamada: null });
      })
      .catch(() => {
        /* não achou a execução: o próprio detalhe já mostra o erro, com saída */
      });
    return () => {
      vivo = false;
    };
  }, [clinicaId, definirParams]);

  const [ficticia, setFicticia] = useState(previaFicticiaPedida());

  // A fonte decide se é fictícia; a faixa acompanha a fonte de verdade, não só a variável.
  useEffect(() => {
    let vivo = true;
    void obterFonte().then((f) => vivo && setFicticia(f.ficticia));
    return () => {
      vivo = false;
    };
  }, []);

  const clinicasQ = useConsulta((f) => f.listarClinicas(), []);
  const clinicas = useMemo(() => clinicasQ.dados ?? [], [clinicasQ.dados]);
  const nomeDaClinica = useCallback(
    (unitId: string | null | undefined) => (unitId ? (clinicas.find((c) => c.id === unitId)?.name ?? 'Clínica não listada') : 'Sem clínica'),
    [clinicas],
  );

  const contexto: ContextoDaCentral = useMemo(
    () => ({
      filtros,
      mudarFiltros: setFiltros,
      clinicaId,
      mudarClinica,
      clinicas,
      erroDasClinicas: clinicasQ.estado === 'erro',
      nomeDaClinica,
      params,
      ir,
      definirParams,
      abrirAbaDoConsole,
    }),
    [filtros, clinicaId, mudarClinica, clinicas, clinicasQ.estado, nomeDaClinica, params, ir, definirParams, abrirAbaDoConsole],
  );

  return (
    <CentralContext.Provider value={contexto}>
      <TooltipProvider delayDuration={150}>
        <div className="central-ia flex min-h-0 flex-1 flex-col bg-background text-foreground">
          {ficticia && <FaixaFicticia />}
          <div className="flex min-h-0 flex-1 flex-col lg:flex-row">
            <NavegacaoDaCentral atual={modulo.id} aoIr={(id) => ir(id)} />
            <main id="conteudo-da-central" className="min-h-0 min-w-0 flex-1 overflow-y-auto" tabIndex={-1}>
              <Suspense
                fallback={
                  <div className="mx-auto max-w-6xl px-4 py-6 sm:px-6">
                    <Carregando forma="lista" rotulo="Carregando o módulo" />
                  </div>
                }
              >
                {modulo.id === 'visao-geral' && <VisaoGeral />}
                {modulo.id === 'linha-do-tempo' && <LinhaDoTempoDecisoes />}
                {modulo.id === 'inspetor' && <InspetorDeContexto />}
                {modulo.situacao === 'pendente' && <ModuloPendente id={modulo.id} />}
              </Suspense>
            </main>
          </div>
        </div>
      </TooltipProvider>
    </CentralContext.Provider>
  );
}

function NavegacaoDaCentral({ atual, aoIr }: { atual: IdDoModulo; aoIr: (id: IdDoModulo) => void }) {
  return (
    <nav
      aria-label="Módulos da Central da IA"
      className="shrink-0 border-b border-border bg-card/40 lg:w-60 lg:border-b-0 lg:border-r lg:bg-card/30"
    >
      <div className="hidden px-4 pb-2 pt-5 lg:block">
        <p className="font-[Bricolage_Grotesque,Inter,sans-serif] text-[1.05rem] font-semibold leading-none tracking-tight text-foreground">Central da IA</p>
        <p className="mt-1.5 text-[11.5px] leading-snug text-muted-foreground">Inspeção da Sofia, execução por execução.</p>
      </div>
      <ul className="flex gap-1 overflow-x-auto px-2 py-2 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden lg:flex-col lg:gap-0.5 lg:overflow-visible lg:px-2.5 lg:pb-4">
        {MODULOS.map((m) => {
          const ativo = m.id === atual;
          const Icone = m.icone;
          return (
            <li key={m.id} className="shrink-0">
              <button
                type="button"
                onClick={() => aoIr(m.id)}
                aria-current={ativo ? 'page' : undefined}
                title={m.proposito}
                className={cn(
                  'group relative flex min-h-11 w-full items-center gap-2.5 whitespace-nowrap rounded-lg px-3 text-left text-[13px] transition-colors',
                  ativo ? 'bg-accent font-medium text-foreground' : 'text-muted-foreground hover:bg-accent/60 hover:text-foreground',
                )}
              >
                {ativo && <span className="absolute inset-y-2 left-0 hidden w-0.5 rounded-full bg-primary lg:block" aria-hidden />}
                <Icone className={cn('size-4 shrink-0', ativo && 'text-primary')} aria-hidden />
                <span className="flex-1">{m.rotulo}</span>
                {m.situacao === 'pendente' && (
                  <>
                    <span className="hidden size-1.5 shrink-0 rounded-full bg-muted-foreground/60 lg:inline-block" title="Ainda sem dados" aria-hidden />
                    <span className="sr-only">(em breve, ainda sem dados)</span>
                  </>
                )}
              </button>
            </li>
          );
        })}
      </ul>
      <p className="hidden items-center gap-2 px-4 pb-4 text-[11px] leading-snug text-muted-foreground lg:flex">
        <span className="inline-block size-1.5 shrink-0 rounded-full bg-muted-foreground/60" aria-hidden />
        Ainda sem dados
      </p>
    </nav>
  );
}
