import type { ReactNode } from 'react';
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '@/components/ui/sheet';
import { JsonLegivel } from './JsonLegivel';

/**
 * Gaveta de detalhe técnico: abre pela direita (tela cheia no celular), com um resumo em pares «rótulo → valor»
 * e o JSON legível do que foi gravado. Fecha com Esc, clique fora ou o X.
 */
export function GavetaTecnica({
  aberta,
  aoFechar,
  titulo,
  descricao,
  resumo,
  dados,
  rotuloDoJson = 'Conteúdo gravado',
  filhos,
}: {
  aberta: boolean;
  aoFechar: () => void;
  titulo: string;
  descricao?: string;
  resumo?: Array<[string, ReactNode]>;
  dados?: unknown;
  rotuloDoJson?: string;
  filhos?: ReactNode;
}) {
  return (
    <Sheet open={aberta} onOpenChange={(o) => !o && aoFechar()}>
      <SheetContent side="right" className="w-full gap-0 overflow-hidden p-0 sm:max-w-xl">
        <SheetHeader className="border-b border-border px-5 py-4 pr-12 text-left">
          <SheetTitle className="font-[Bricolage_Grotesque,Inter,sans-serif] text-base leading-snug">{titulo}</SheetTitle>
          <SheetDescription className={descricao ? 'text-[13px]' : 'sr-only'}>{descricao ?? 'Detalhe técnico'}</SheetDescription>
        </SheetHeader>
        <div className="min-h-0 flex-1 space-y-5 overflow-y-auto px-5 py-4">
          {resumo && resumo.length > 0 && (
            <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-2 text-[13px]">
              {resumo.map(([k, v]) => (
                <div key={k} className="contents">
                  <dt className="text-muted-foreground">{k}</dt>
                  <dd className="min-w-0 break-words text-foreground">{v}</dd>
                </div>
              ))}
            </dl>
          )}
          {filhos}
          {dados !== undefined && (
            <section className="space-y-2">
              <h3 className="text-[11px] font-semibold uppercase tracking-[0.12em] text-muted-foreground">{rotuloDoJson}</h3>
              <JsonLegivel valor={dados} />
            </section>
          )}
        </div>
      </SheetContent>
    </Sheet>
  );
}
