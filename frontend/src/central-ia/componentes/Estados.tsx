import type { ReactNode } from 'react';
import { CircleAlert, Inbox, Loader2, ShieldAlert } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { cn } from '@/lib/utils';
import { explicarErro } from '../dados/useConsulta';

/**
 * Estado vazio: diz o que NÃO há, por que, e o que fazer — nunca um quadro mudo.
 * Para tela que depende de entrega futura, use `ModuloPendente` (mesma moldura, texto de contrato).
 */
export function EstadoVazio({
  icone: Icone = Inbox,
  titulo,
  children,
  acao,
  compacto,
  className,
}: {
  icone?: typeof Inbox;
  titulo: string;
  children?: ReactNode;
  acao?: ReactNode;
  compacto?: boolean;
  className?: string;
}) {
  return (
    <div
      className={cn(
        'flex flex-col items-center justify-center rounded-xl border border-dashed border-border text-center',
        compacto ? 'gap-2 px-4 py-8' : 'gap-3 px-6 py-14',
        className,
      )}
    >
      <span className="flex size-10 items-center justify-center rounded-full bg-secondary text-muted-foreground">
        <Icone className="size-5" aria-hidden />
      </span>
      <p className="text-sm font-medium text-foreground">{titulo}</p>
      {children && <div className="max-w-md text-[13px] leading-relaxed text-muted-foreground">{children}</div>}
      {acao}
    </div>
  );
}

/** Erro que ensina a sair: o que houve (em português), o que fazer, e o botão de tentar de novo. */
export function EstadoDeErro({
  erro,
  aoTentar,
  compacto,
  className,
}: {
  erro: unknown;
  aoTentar?: () => void;
  compacto?: boolean;
  className?: string;
}) {
  const { titulo, detalhe, tipo } = explicarErro(erro);
  const semPermissao = tipo === 'sem_permissao';
  // Tentar de novo não resolve «sem permissão» nem «registro que não existe»: só mostra o que houve.
  const semTentar = semPermissao || tipo === 'nao_encontrado';
  const Icone = semPermissao ? ShieldAlert : CircleAlert;
  return (
    <div
      role="alert"
      className={cn(
        'flex flex-col items-center justify-center rounded-xl border border-st-critico/30 bg-st-critico/5 text-center',
        compacto ? 'gap-2 px-4 py-8' : 'gap-3 px-6 py-14',
        className,
      )}
    >
      <span className="flex size-10 items-center justify-center rounded-full bg-st-critico/15 text-st-critico">
        <Icone className="size-5" aria-hidden />
      </span>
      <p className="text-sm font-medium text-foreground">{titulo}</p>
      <p className="max-w-md text-[13px] leading-relaxed text-muted-foreground">{detalhe}</p>
      {aoTentar && !semTentar && (
        <Button variant="outline" size="sm" onClick={aoTentar} className="mt-1 min-h-9">
          Tentar de novo
        </Button>
      )}
    </div>
  );
}

/** Carregando com a FORMA do que vem (não um círculo girando): lista, cartões ou bloco. */
export function Carregando({
  forma = 'lista',
  linhas = 6,
  rotulo = 'Carregando',
}: {
  forma?: 'lista' | 'cartoes' | 'bloco';
  linhas?: number;
  rotulo?: string;
}) {
  return (
    <div role="status" aria-live="polite" aria-label={rotulo} className="space-y-2.5">
      <span className="sr-only">{rotulo}…</span>
      {forma === 'cartoes' && (
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          {Array.from({ length: linhas }, (_, i) => (
            <Skeleton key={i} className="h-[5.5rem] rounded-xl" />
          ))}
        </div>
      )}
      {forma === 'lista' &&
        Array.from({ length: linhas }, (_, i) => (
          <Skeleton key={i} className="h-11 rounded-lg" style={{ opacity: 1 - i * 0.1 }} />
        ))}
      {forma === 'bloco' && <Skeleton className="h-64 rounded-xl" />}
    </div>
  );
}

/** Pequeno aviso inline de «buscando de novo» sem trocar o conteúdo. */
export function Atualizando() {
  return (
    <span className="inline-flex items-center gap-1.5 text-[11px] text-muted-foreground" role="status">
      <Loader2 className="size-3 animate-spin" aria-hidden /> Atualizando
    </span>
  );
}
