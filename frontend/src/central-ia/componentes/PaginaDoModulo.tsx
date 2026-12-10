import type { ReactNode } from 'react';
import { cn } from '@/lib/utils';
import { moduloPorId, type IdDoModulo } from '../rotas';

/** Moldura de toda página da Central: título e frase de propósito do módulo, e o corpo. */
export function PaginaDoModulo({
  id,
  larga,
  acoes,
  children,
}: {
  id: IdDoModulo;
  /** Ocupa a largura toda (a linha do tempo precisa de espaço); o padrão limita a 72rem para texto não esticar. */
  larga?: boolean;
  acoes?: ReactNode;
  children: ReactNode;
}) {
  const m = moduloPorId(id);
  const Icone = m.icone;
  return (
    <div className={cn('mx-auto w-full space-y-5 px-4 py-5 sm:px-6 sm:py-6', larga ? 'max-w-[96rem]' : 'max-w-6xl')}>
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-[0.14em] text-muted-foreground">
            <Icone className="size-3.5" aria-hidden /> Central da IA
          </p>
          <h1 className="mt-1 font-[Bricolage_Grotesque,Inter,sans-serif] text-[1.5rem] font-semibold leading-tight tracking-tight text-foreground sm:text-[1.75rem]">
            {m.rotulo}
          </h1>
          <p className="mt-1 max-w-2xl text-[13.5px] leading-relaxed text-muted-foreground">{m.proposito}</p>
        </div>
        {acoes}
      </header>
      {children}
    </div>
  );
}
