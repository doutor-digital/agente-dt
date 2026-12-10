import { Hourglass } from 'lucide-react';
import { EstadoVazio } from '../componentes/Estados';
import { PaginaDoModulo } from '../componentes/PaginaDoModulo';
import { Selo } from '../componentes/Selo';
import { useCentral } from '../contexto';
import type { IdDoModulo } from '../rotas';
import type { AppTab } from '@/lib/nav';

export interface PendenciaDoModulo {
  /** A entrega que precisa existir antes (nome que a equipe reconhece). */
  dependeDe: string;
  /** O que a tela vai mostrar quando o dado existir (promessa de escopo, sem número). */
  vaiMostrar: string[];
  /** Rota e tipo PROPOSTOS em `contratos.ts` (nada disso existe no backend ainda). */
  contrato: Array<{ rota: string; tipo: string }>;
  /** O que já existe hoje em outras abas do console, para a pessoa não ficar sem caminho. */
  hoje?: Array<{ aba: AppTab; rotulo: string }>;
  /** Esclarecimento que a página mostra sob o aviso (ex.: o que este módulo NÃO é). */
  observacao?: string;
}

export const PENDENCIAS: Partial<Record<IdDoModulo, PendenciaDoModulo>> = {
  nucleo: {
    dependeDe: 'catálogo do núcleo da IA (versão do prompt em vigor, ferramentas ligadas e guardas ativas)',
    vaiMostrar: ['Qual versão do prompt está valendo e desde quando', 'Quais ferramentas estão ligadas e quantas vezes falharam na semana', 'Quais guardas (revisora de saída, trava de bastidor) barraram resposta'],
    contrato: [{ rota: 'GET /api/central-ia/nucleo', tipo: 'NucleoDaIa' }],
    hoje: [
      { aba: 'saude-ia', rotulo: 'Saúde da IA' },
      { aba: 'automacoes', rotulo: 'Automações' },
    ],
  },
  'modelos-de-mensagem': {
    dependeDe: 'catálogo dos modelos de mensagem por clínica e por caixa (templates da Meta, respostas prontas, confirmação fixa, mensagem fixa da unidade e régua) e o registro de como a IA os usa em cada atendimento',
    vaiMostrar: [
      'Cada modelo de mensagem, de onde vem, o texto, as variáveis e a situação na Meta',
      'Quais a IA pode escolher sozinha e o histórico de mudanças',
      'Por atendimento: quais modelos ela considerou, qual enviou e por quê, se ignorou um aplicável e se o envio foi barrado (e o motivo)',
    ],
    contrato: [
      { rota: 'GET /api/central-ia/modelos-de-mensagem', tipo: 'ModeloDeMensagem[]' },
      { rota: 'GET /api/central-ia/modelos-de-mensagem/uso', tipo: 'UsoDeModeloNoAtendimento[]' },
    ],
    hoje: [
      { aba: 'disparo', rotulo: 'Disparo' },
      { aba: 'follow-up', rotulo: 'Follow-up' },
    ],
    observacao: 'Isto trata das mensagens, não dos modelos de IA. O custo e o uso por modelo de IA estão na Visão geral.',
  },
  erros: {
    dependeDe: 'radar de erros agrupado (tipo, tendência e execução de exemplo por grupo)',
    vaiMostrar: ['Erros agrupados pela mesma causa, do mais frequente ao mais novo', 'Tendência por dia e clínicas afetadas', 'Uma execução de exemplo para abrir na Linha do tempo'],
    contrato: [{ rota: 'GET /api/central-ia/erros/radar', tipo: 'RadarDeErros' }],
    hoje: [{ aba: 'errors', rotulo: 'Erros' }],
  },
  clinicas: {
    dependeDe: 'painel de saúde por clínica (execuções, falhas e custo das últimas 24 horas)',
    vaiMostrar: ['Uma linha por clínica: IA pausada, última execução, falhas e custo', 'Ordenar para achar a clínica que está pior agora'],
    contrato: [{ rota: 'GET /api/central-ia/clinicas', tipo: 'SaudeDaClinica[]' }],
    hoje: [{ aba: 'units', rotulo: 'Agentes' }],
  },
  avaliacao: {
    dependeDe: 'conjuntos de avaliação e rodadas de teste da IA',
    vaiMostrar: ['Conjuntos de casos de teste', 'Nota e casos que passaram ou falharam a cada versão do prompt', 'Disparar uma rodada (com confirmação, porque gasta modelo)'],
    contrato: [
      { rota: 'GET /api/central-ia/avaliacao/conjuntos', tipo: 'ConjuntoDeAvaliacao[]' },
      { rota: 'GET /api/central-ia/avaliacao/rodadas', tipo: 'RodadaDeAvaliacao[]' },
      { rota: 'POST /api/central-ia/avaliacao/rodadas', tipo: 'RodadaDeAvaliacao' },
    ],
  },
};

/**
 * Página de módulo que ainda não tem dado. É honesta: diz que não há dado, do que depende, o que vai mostrar
 * e onde olhar enquanto isso. Não desenha número, gráfico nem tabela de mentira.
 */
export function ModuloPendente({ id }: { id: IdDoModulo }) {
  const { abrirAbaDoConsole } = useCentral();
  const p = PENDENCIAS[id];
  if (!p) return null;
  return (
    <PaginaDoModulo id={id}>
      <EstadoVazio icone={Hourglass} titulo="Ainda sem dados">
        Esta tela depende de: <strong className="font-medium text-foreground">{p.dependeDe}</strong>. Enquanto essa entrega não existir, não há número para mostrar.
        {p.observacao && <span className="mt-2 block">{p.observacao}</span>}
      </EstadoVazio>

      <div className="grid gap-4 md:grid-cols-2">
        <section className="space-y-2.5 rounded-xl border border-border bg-card p-4" aria-label="O que vai aparecer">
          <h2 className="text-[13px] font-medium text-foreground">O que vai aparecer aqui</h2>
          <ul className="list-disc space-y-1.5 pl-4 text-[13px] leading-relaxed text-muted-foreground marker:text-border">
            {p.vaiMostrar.map((t) => (
              <li key={t}>{t}</li>
            ))}
          </ul>
        </section>

        <section className="space-y-2.5 rounded-xl border border-border bg-card p-4" aria-label="Contrato proposto">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="text-[13px] font-medium text-foreground">Rotas que faltam no backend</h2>
            <Selo tom="atencao">Proposto</Selo>
          </div>
          <ul className="space-y-1.5">
            {p.contrato.map((c) => (
              <li key={c.rota} className="rounded-md bg-secondary px-2.5 py-1.5 font-mono text-[12px] leading-relaxed text-foreground">
                {c.rota} <span className="text-muted-foreground">→ {c.tipo}</span>
              </li>
            ))}
          </ul>
          <p className="text-[11.5px] leading-relaxed text-muted-foreground">
            Os tipos estão no arquivo <span className="font-mono">central-ia/contratos.ts</span>, na parte «PROPOSTO». Nenhuma destas rotas existe hoje.
          </p>
        </section>
      </div>

      {p.hoje && abrirAbaDoConsole && (
        <section className="space-y-2" aria-label="O que já existe hoje">
          <h2 className="text-[13px] font-medium text-foreground">Enquanto isso, no console</h2>
          <div className="flex flex-wrap gap-2">
            {p.hoje.map((h) => (
              <button
                key={h.aba}
                type="button"
                onClick={() => abrirAbaDoConsole(h.aba)}
                className="inline-flex min-h-10 items-center rounded-lg border border-border bg-card px-3 text-[13px] text-foreground transition-colors hover:bg-accent"
              >
                {h.rotulo}
              </button>
            ))}
          </div>
        </section>
      )}
    </PaginaDoModulo>
  );
}
