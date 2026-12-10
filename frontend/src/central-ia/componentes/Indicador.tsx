import { useRef, useState, type ReactNode } from 'react';
import { Info } from 'lucide-react';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { cn } from '@/lib/utils';

export interface DefinicaoDoIndicador {
  /** Como se calcula, em uma linha que dê para conferir com uma calculadora. */
  formula: string;
  /** De onde vem cada número (rota e campo). */
  fonte: string;
  /** Limite que muda a leitura (ex.: «amostra das últimas 200 execuções»). */
  ressalva?: string;
}

/**
 * Cartão de um indicador. Regra da Central: NENHUM indicador sem fórmula e fonte.
 * O «i» abre a definição ao passar o mouse, ao focar com o teclado (Tab) e ao tocar (celular).
 */
export function Indicador({
  rotulo,
  valor,
  complemento,
  definicao,
  className,
}: {
  rotulo: string;
  valor: ReactNode;
  complemento?: ReactNode;
  definicao: DefinicaoDoIndicador;
  className?: string;
}) {
  const [aberto, setAberto] = useState(false);
  const fechar = useRef<ReturnType<typeof setTimeout> | null>(null);
  const abrirAgora = () => {
    if (fechar.current) clearTimeout(fechar.current);
    setAberto(true);
  };
  const fecharDepois = () => {
    if (fechar.current) clearTimeout(fechar.current);
    fechar.current = setTimeout(() => setAberto(false), 120);
  };

  return (
    <div
      className={cn(
        'group relative flex flex-col gap-1.5 rounded-xl border border-border bg-card px-4 py-3.5',
        className,
      )}
      onPointerEnter={(e) => e.pointerType === 'mouse' && abrirAgora()}
      onPointerLeave={(e) => e.pointerType === 'mouse' && fecharDepois()}
    >
      <div className="flex items-start justify-between gap-2">
        <span className="text-[12px] leading-4 text-muted-foreground">{rotulo}</span>
        <Popover open={aberto} onOpenChange={setAberto}>
          <PopoverTrigger asChild>
            <button
              type="button"
              aria-label={`Como se calcula: ${rotulo}`}
              className="-m-1.5 flex size-8 shrink-0 items-center justify-center rounded-md text-muted-foreground/70 transition-colors hover:bg-accent hover:text-foreground focus-visible:text-foreground"
            >
              <Info className="size-3.5" aria-hidden />
            </button>
          </PopoverTrigger>
          <PopoverContent
            align="end"
            side="bottom"
            className="w-[min(22rem,calc(100vw-2rem))] space-y-2.5 p-3.5 text-xs"
            onPointerEnter={abrirAgora}
            onPointerLeave={fecharDepois}
            onOpenAutoFocus={(e) => e.preventDefault()}
          >
            <Linha titulo="Fórmula">
              <code className="block whitespace-pre-wrap break-words rounded-md bg-secondary px-2 py-1.5 font-mono text-[11.5px] leading-relaxed text-foreground">
                {definicao.formula}
              </code>
            </Linha>
            <Linha titulo="Fonte">
              <span className="font-mono text-[11.5px] leading-relaxed text-foreground">{definicao.fonte}</span>
            </Linha>
            {definicao.ressalva && (
              <Linha titulo="Atenção">
                <span className="leading-relaxed text-muted-foreground">{definicao.ressalva}</span>
              </Linha>
            )}
          </PopoverContent>
        </Popover>
      </div>
      <div className="font-mono text-[1.4rem] font-medium leading-none tracking-tight text-foreground sm:text-[1.65rem]">{valor}</div>
      {complemento && <div className="text-[11.5px] leading-4 text-muted-foreground">{complemento}</div>}
    </div>
  );
}

function Linha({ titulo, children }: { titulo: string; children: ReactNode }) {
  return (
    <div className="space-y-1">
      <div className="text-[10px] font-semibold uppercase tracking-[0.12em] text-muted-foreground">{titulo}</div>
      {children}
    </div>
  );
}

/** Valor em dólar com a unidade pequena na frente: o número fica grande e não quebra de linha em cartão estreito. */
export function ValorUsd({ v }: { v: number | null | undefined }) {
  if (v == null || !Number.isFinite(v)) return <>—</>;
  const casas = Math.abs(v) < 1 ? 4 : 2;
  return (
    <span className="whitespace-nowrap">
      <span className="mr-1 align-baseline text-[0.8rem] font-normal text-muted-foreground">US$</span>
      {new Intl.NumberFormat('pt-BR', { minimumFractionDigits: casas, maximumFractionDigits: casas }).format(v)}
    </span>
  );
}
