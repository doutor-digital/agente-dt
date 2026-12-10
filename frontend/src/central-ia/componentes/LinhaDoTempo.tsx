import { useMemo } from 'react';
import { cn } from '@/lib/utils';
import { fmtMs } from '../formato';
import { metaDoPasso } from './passos';

export interface ItemDaLinha {
  id: string;
  tipo: string;
  titulo: string;
  ordem: number;
  /** Onde a barra começa, em ms desde o início da execução. */
  inicioMs: number;
  /** `null` = o passo não informou duração: vira um marcador (ponto), não uma barra. */
  duracaoMs: number | null;
}

/**
 * Linha do tempo em cascata (waterfall): uma linha por passo, a barra mostra QUANDO começou e QUANTO durou.
 * Posição e largura são proporcionais ao tempo real; a cor e o ícone dizem o tipo do passo, e o texto também.
 * Cada linha é um botão: abre o detalhe técnico.
 */
export function LinhaDoTempo({
  itens,
  totalMs,
  selecionadoId,
  aoAbrir,
}: {
  itens: ItemDaLinha[];
  totalMs: number;
  selecionadoId?: string | null;
  aoAbrir: (item: ItemDaLinha) => void;
}) {
  const total = Math.max(totalMs, 1);
  const marcas = useMemo(() => [0, 0.5, 1].map((f) => ({ f, rotulo: fmtMs(Math.round(total * f)) })), [total]);
  const maiorDuracao = useMemo(() => Math.max(0, ...itens.map((i) => i.duracaoMs ?? 0)), [itens]);

  return (
    <div className="overflow-hidden rounded-xl border border-border bg-card">
      {/* Régua de tempo (só no desktop; no celular a barra de cada passo já traz a duração ao lado) */}
      <div className="hidden grid-cols-[minmax(0,2fr)_minmax(0,3fr)_5.5rem] items-end gap-x-3 border-b border-border px-3 py-2 sm:grid">
        <span className="text-[11px] font-medium uppercase tracking-wider text-muted-foreground">Passo</span>
        <div className="relative h-4 text-[10.5px] text-muted-foreground" aria-hidden>
          {marcas.map((m) => (
            <span
              key={m.f}
              className="absolute top-0 whitespace-nowrap font-mono"
              style={{ left: `${m.f * 100}%`, transform: m.f === 0 ? 'none' : m.f === 1 ? 'translateX(-100%)' : 'translateX(-50%)' }}
            >
              {m.rotulo}
            </span>
          ))}
        </div>
        <span className="text-right text-[11px] font-medium uppercase tracking-wider text-muted-foreground">Duração</span>
      </div>

      <ol className="divide-y divide-border">
        {itens.map((item) => {
          const meta = metaDoPasso(item.tipo);
          const Icone = meta.icone;
          const esq = (item.inicioMs / total) * 100;
          const larg = item.duracaoMs == null ? 0 : (item.duracaoMs / total) * 100;
          const ativo = selecionadoId === item.id;
          const destaque = item.duracaoMs != null && maiorDuracao > 0 && item.duracaoMs === maiorDuracao && itens.length > 2;
          return (
            <li key={item.id}>
              <button
                type="button"
                onClick={() => aoAbrir(item)}
                aria-label={`Passo ${item.ordem}, ${meta.rotulo}: ${item.titulo}. Duração ${fmtMs(item.duracaoMs)}. Abrir detalhe técnico.`}
                className={cn(
                  'grid min-h-14 w-full grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1.5 px-3 py-2.5 text-left transition-colors hover:bg-accent/60 focus-visible:bg-accent focus-visible:outline-offset-[-2px]',
                  'sm:grid-cols-[minmax(0,2fr)_minmax(0,3fr)_5.5rem] sm:gap-y-0',
                  ativo && 'bg-accent shadow-[inset_2px_0_0_var(--primary)]',
                )}
              >
                <span className="col-start-1 row-start-1 flex min-w-0 items-start gap-2.5">
                  <span
                    className="mt-0.5 flex size-6 shrink-0 items-center justify-center rounded-md"
                    style={{ background: `color-mix(in oklab, ${meta.cor} 16%, transparent)`, color: meta.cor }}
                  >
                    <Icone className="size-3.5" aria-hidden />
                  </span>
                  <span className="min-w-0">
                    <span className="block text-[10.5px] font-medium uppercase tracking-wider text-muted-foreground">
                      <span className="font-mono">{item.ordem}</span> · {meta.rotulo}
                    </span>
                    <span className="block break-words text-[13px] leading-snug text-foreground">{item.titulo}</span>
                  </span>
                </span>

                <span
                  className={cn(
                    'col-start-2 row-start-1 text-right font-mono text-[12px] sm:col-start-3',
                    destaque ? 'font-medium text-foreground' : 'text-muted-foreground',
                  )}
                >
                  {item.duracaoMs == null ? <span title="Este passo não informou duração">—</span> : fmtMs(item.duracaoMs)}
                </span>

                {/* A trilha */}
                <span className="relative col-span-2 row-start-2 h-3.5 sm:col-span-1 sm:col-start-2 sm:row-start-1" aria-hidden>
                  <span className="absolute inset-x-0 top-1/2 h-px -translate-y-1/2 bg-border" />
                  {[0.25, 0.5, 0.75].map((f) => (
                    <span key={f} className="absolute inset-y-0 w-px bg-border/70" style={{ left: `${f * 100}%` }} />
                  ))}
                  {item.duracaoMs == null ? (
                    <span
                      className="absolute top-1/2 size-2.5 -translate-x-1/2 -translate-y-1/2 rotate-45 rounded-[2px]"
                      style={{ left: `${Math.min(99, esq)}%`, background: meta.cor }}
                    />
                  ) : (
                    <span
                      className="absolute top-1/2 h-2.5 -translate-y-1/2 rounded-[3px]"
                      style={{
                        left: `${Math.min(99.2, esq)}%`,
                        width: `max(${larg}%, 3px)`,
                        maxWidth: `${100 - Math.min(99.2, esq)}%`,
                        background: meta.cor,
                        boxShadow: `0 0 0 1px var(--card)`,
                      }}
                    />
                  )}
                </span>
              </button>
            </li>
          );
        })}
      </ol>
    </div>
  );
}

/** Legenda dos tipos de passo que aparecem na execução (só os que existem nela). */
export function LegendaDosPassos({ tipos }: { tipos: string[] }) {
  const unicos = [...new Set(tipos)];
  return (
    <ul className="flex flex-wrap gap-x-4 gap-y-1.5 text-[11.5px] text-muted-foreground" aria-label="Legenda dos tipos de passo">
      {unicos.map((t) => {
        const m = metaDoPasso(t);
        const Icone = m.icone;
        return (
          <li key={t} className="inline-flex items-center gap-1.5" title={m.significado}>
            <span className="inline-block size-2.5 rounded-[3px]" style={{ background: m.cor }} aria-hidden />
            <Icone className="size-3.5" aria-hidden />
            {m.rotulo}
          </li>
        );
      })}
    </ul>
  );
}
