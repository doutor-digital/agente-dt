import type { ComponentType } from 'react';
import { CheckCircle2, CircleDashed, CircleSlash, Info, OctagonAlert, TriangleAlert, XCircle } from 'lucide-react';
import { cn } from '@/lib/utils';
import type { SituacaoDaExecucao, StatusDaChamada } from '../contratos';
import { rotuloDaSituacao } from '../filtros';

export type TomDoSelo = 'bom' | 'atencao' | 'grave' | 'critico' | 'neutro' | 'info';

const TONS: Record<TomDoSelo, { icone: ComponentType<{ className?: string }>; cor: string; fundo: string }> = {
  bom: { icone: CheckCircle2, cor: 'text-st-bom', fundo: 'bg-st-bom/10 ring-st-bom/30' },
  atencao: { icone: TriangleAlert, cor: 'text-st-atencao', fundo: 'bg-st-atencao/10 ring-st-atencao/30' },
  grave: { icone: OctagonAlert, cor: 'text-st-grave', fundo: 'bg-st-grave/10 ring-st-grave/30' },
  critico: { icone: XCircle, cor: 'text-st-critico', fundo: 'bg-st-critico/10 ring-st-critico/35' },
  neutro: { icone: CircleSlash, cor: 'text-muted-foreground', fundo: 'bg-secondary ring-border' },
  info: { icone: Info, cor: 'text-viz-1', fundo: 'bg-viz-1/10 ring-viz-1/30' },
};

/**
 * Selo de situação. Cor NUNCA sozinha: sempre ícone + palavra. O texto usa a cor de texto do tema
 * (a cor de estado fica no ícone e no fundo), para manter contraste ≥ 4,5:1 mesmo no vermelho.
 */
export function Selo({
  tom,
  children,
  icone,
  className,
}: {
  tom: TomDoSelo;
  children: string;
  icone?: ComponentType<{ className?: string }>;
  className?: string;
}) {
  const t = TONS[tom];
  const Icone = icone ?? t.icone;
  return (
    <span
      className={cn(
        'inline-flex shrink-0 items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-medium leading-5 text-foreground ring-1 ring-inset',
        t.fundo,
        className,
      )}
    >
      <Icone className={cn('size-3.5', t.cor)} aria-hidden />
      {children}
    </span>
  );
}

export function SeloDaExecucao({ status }: { status: SituacaoDaExecucao }) {
  const rotulo = rotuloDaSituacao(status);
  if (status === 'SUCCESS') return <Selo tom="bom">{rotulo}</Selo>;
  if (status === 'FAILED') return <Selo tom="critico">{rotulo}</Selo>;
  return <Selo tom="info" icone={CircleDashed}>{rotulo}</Selo>;
}

export function SeloDaChamada({ status }: { status: StatusDaChamada }) {
  if (status === 'success') return <Selo tom="bom">Ok</Selo>;
  if (status === 'error') return <Selo tom="critico">Erro</Selo>;
  return <Selo tom="neutro">Cancelada</Selo>;
}
