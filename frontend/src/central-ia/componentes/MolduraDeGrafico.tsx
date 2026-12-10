import { useState, type ReactNode } from 'react';
import { BarChart3, Table2 } from 'lucide-react';
import { cn } from '@/lib/utils';

/**
 * Moldura de gráfico: título que diz o que mede, fonte, legenda e a ALTERNATIVA EM TABELA (todo gráfico da Central
 * tem os números em tabela — para leitor de tela, para conferir valor exato e para quem não distingue as cores).
 */
export function MolduraDeGrafico({
  titulo,
  descricao,
  fonte,
  legenda,
  grafico,
  tabela,
  className,
  alturaDoGrafico = 'h-64',
}: {
  titulo: string;
  descricao: string;
  fonte: string;
  legenda?: ReactNode;
  grafico: ReactNode;
  tabela: ReactNode;
  className?: string;
  alturaDoGrafico?: string;
}) {
  const [vista, setVista] = useState<'grafico' | 'tabela'>('grafico');
  return (
    <section className={cn('flex flex-col gap-3 rounded-xl border border-border bg-card p-4', className)} aria-label={titulo}>
      <header className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2">
        <div className="min-w-0">
          <h3 className="font-[Bricolage_Grotesque,Inter,sans-serif] text-[15px] font-semibold leading-snug text-foreground">{titulo}</h3>
          <p className="mt-0.5 text-[12px] leading-relaxed text-muted-foreground">{descricao}</p>
        </div>
        <div role="group" aria-label="Forma de mostrar" className="flex shrink-0 rounded-lg bg-secondary p-0.5">
          <BotaoDeVista ativo={vista === 'grafico'} aoClicar={() => setVista('grafico')} icone={BarChart3} rotulo="Gráfico" />
          <BotaoDeVista ativo={vista === 'tabela'} aoClicar={() => setVista('tabela')} icone={Table2} rotulo="Tabela" />
        </div>
      </header>
      {legenda && vista === 'grafico' && <div className="text-[12px]">{legenda}</div>}
      {vista === 'grafico' ? <div className={cn('w-full', alturaDoGrafico)}>{grafico}</div> : <div className="max-h-72 overflow-auto rounded-lg border border-border">{tabela}</div>}
      <footer className="text-[11px] text-muted-foreground">
        Fonte: <span className="font-mono">{fonte}</span>
      </footer>
    </section>
  );
}

function BotaoDeVista({ ativo, aoClicar, icone: Icone, rotulo }: { ativo: boolean; aoClicar: () => void; icone: typeof Table2; rotulo: string }) {
  return (
    <button
      type="button"
      onClick={aoClicar}
      aria-pressed={ativo}
      className={cn(
        'inline-flex h-8 items-center gap-1.5 rounded-md px-2.5 text-[12px] font-medium transition-colors',
        ativo ? 'bg-background text-foreground shadow-sm' : 'text-muted-foreground hover:text-foreground',
      )}
    >
      <Icone className="size-3.5" aria-hidden /> {rotulo}
    </button>
  );
}
