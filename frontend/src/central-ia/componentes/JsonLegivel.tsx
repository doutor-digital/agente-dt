import { memo, useMemo, useState } from 'react';
import { Check, ChevronRight, Copy } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';

const LIMITE_DE_TEXTO = 4000;

/** Cópia que funciona mesmo sem permissão da área de transferência (página em http, navegador antigo). */
async function copiar(texto: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(texto);
    return true;
  } catch {
    try {
      const area = document.createElement('textarea');
      area.value = texto;
      area.style.position = 'fixed';
      area.style.opacity = '0';
      document.body.appendChild(area);
      area.select();
      const ok = document.execCommand('copy');
      area.remove();
      return ok;
    } catch {
      return false;
    }
  }
}

/**
 * JSON legível: árvore que abre e fecha, texto longo em bloco (quebra de linha preservada, sem rolar para o lado),
 * cores com contraste alto no escuro, botão de copiar. Aceita qualquer valor, inclusive texto que É um JSON.
 */
export function JsonLegivel({ valor, abertoAte = 2, className }: { valor: unknown; abertoAte?: number; className?: string }) {
  const [copiado, setCopiado] = useState<'sim' | 'nao' | null>(null);
  // Mudar este número remonta a árvore: é o jeito mais simples de «expandir tudo / recolher tudo».
  const [versao, setVersao] = useState({ n: 0, ate: abertoAte });
  const normalizado = useMemo(() => tentarLerTexto(valor), [valor]);

  const aoCopiar = async () => {
    const ok = await copiar(typeof normalizado === 'string' ? normalizado : JSON.stringify(normalizado, null, 2));
    setCopiado(ok ? 'sim' : 'nao');
    setTimeout(() => setCopiado(null), 1800);
  };

  if (valor === undefined) return <p className="text-xs text-muted-foreground">Sem conteúdo gravado.</p>;

  return (
    <div className={cn('rounded-lg border border-border bg-background', className)}>
      <div className="flex flex-wrap items-center gap-1 border-b border-border px-2 py-1.5">
        <Button variant="ghost" size="sm" className="h-8 px-2 text-xs" onClick={() => setVersao((v) => ({ n: v.n + 1, ate: 99 }))}>
          Abrir tudo
        </Button>
        <Button variant="ghost" size="sm" className="h-8 px-2 text-xs" onClick={() => setVersao((v) => ({ n: v.n + 1, ate: 0 }))}>
          Fechar tudo
        </Button>
        <Button variant="ghost" size="sm" className="ml-auto h-8 gap-1.5 px-2 text-xs" onClick={aoCopiar} aria-live="polite">
          {copiado === 'sim' ? <Check className="size-3.5 text-st-bom" aria-hidden /> : <Copy className="size-3.5" aria-hidden />}
          {copiado === 'sim' ? 'Copiado' : copiado === 'nao' ? 'Não deu para copiar' : 'Copiar JSON'}
        </Button>
      </div>
      <div className="max-h-[60vh] overflow-auto p-3 font-mono text-[12px] leading-[1.65]">
        <No key={versao.n} valor={normalizado} nivel={0} abertoAte={versao.ate} raiz />
      </div>
    </div>
  );
}

/** Texto que na verdade é JSON (`"{\"a\":1}"`) vira objeto — o corpo das chamadas às vezes chega assim. */
function tentarLerTexto(v: unknown): unknown {
  if (typeof v !== 'string') return v;
  const t = v.trim();
  if ((t.startsWith('{') && t.endsWith('}')) || (t.startsWith('[') && t.endsWith(']'))) {
    try {
      return JSON.parse(t);
    } catch {
      return v;
    }
  }
  return v;
}

const No = memo(function No({
  nome,
  valor,
  nivel,
  abertoAte,
  raiz,
  emLista,
}: {
  nome?: string;
  valor: unknown;
  nivel: number;
  abertoAte: number;
  raiz?: boolean;
  /** Filho de uma lista: o índice não é nome de campo, então não se mostra. */
  emLista?: boolean;
}) {
  const ehLista = Array.isArray(valor);
  const ehObjeto = valor !== null && typeof valor === 'object';
  const [aberto, setAberto] = useState(nivel < abertoAte);

  const chave =
    nome !== undefined && !emLista ? (
      <>
        <span className="text-zinc-300">{ehLista || raiz ? nome : `"${nome}"`}</span>
        <span className="text-zinc-500">: </span>
      </>
    ) : null;

  if (!ehObjeto) {
    return (
      <div className="pl-4">
        {chave}
        <Primitivo valor={valor} />
      </div>
    );
  }

  const entradas: Array<[string, unknown]> = ehLista
    ? (valor as unknown[]).map((v, i) => [String(i), v])
    : Object.entries(valor as Record<string, unknown>);
  const [abre, fecha] = ehLista ? ['[', ']'] : ['{', '}'];

  return (
    <div className={cn(!raiz && 'pl-4')}>
      <button
        type="button"
        onClick={() => setAberto((a) => !a)}
        aria-expanded={aberto}
        className="-ml-4 flex min-h-6 w-[calc(100%+1rem)] items-start gap-0.5 rounded px-0 text-left hover:bg-accent/60"
      >
        <ChevronRight className={cn('mt-[0.2rem] size-3.5 shrink-0 text-zinc-500 transition-transform', aberto && 'rotate-90')} aria-hidden />
        <span>
          {chave}
          <span className="text-zinc-400">{abre}</span>
          {!aberto && (
            <span className="text-zinc-500">
              {' '}
              {entradas.length === 0 ? '' : `${entradas.length} ${ehLista ? (entradas.length === 1 ? 'item' : 'itens') : entradas.length === 1 ? 'campo' : 'campos'} `}
              <span className="text-zinc-400">{fecha}</span>
            </span>
          )}
          {aberto && entradas.length === 0 && <span className="text-zinc-400">{fecha}</span>}
        </span>
      </button>
      {aberto && entradas.length > 0 && (
        <>
          <div className="border-l border-zinc-800 ml-[0.4rem]">
            {entradas.map(([k, v]) => (
              <No key={k} nome={k} valor={tentarLerTexto(v)} nivel={nivel + 1} abertoAte={abertoAte} emLista={ehLista} />
            ))}
          </div>
          <div className="pl-0.5 text-zinc-400">{fecha}</div>
        </>
      )}
    </div>
  );
});

function Primitivo({ valor }: { valor: unknown }) {
  const [tudo, setTudo] = useState(false);
  if (valor === null) return <span className="italic text-zinc-500">null</span>;
  if (typeof valor === 'number') return <span className="text-amber-300">{String(valor)}</span>;
  if (typeof valor === 'boolean') return <span className="text-violet-300">{String(valor)}</span>;
  if (typeof valor === 'string') {
    const longo = valor.length > LIMITE_DE_TEXTO && !tudo;
    const texto = longo ? valor.slice(0, LIMITE_DE_TEXTO) : valor;
    const multilinha = texto.includes('\n') || texto.length > 90;
    return (
      <span className="text-emerald-300">
        {multilinha ? (
          <span className="mt-0.5 block whitespace-pre-wrap break-words rounded-md border-l-2 border-zinc-700 bg-secondary/50 py-1 pl-2.5 pr-2 text-zinc-100">
            {texto}
            {longo && '…'}
          </span>
        ) : (
          <span className="break-words">&quot;{texto}&quot;</span>
        )}
        {longo && (
          <button type="button" onClick={() => setTudo(true)} className="ml-1 mt-1 inline-flex min-h-7 items-center rounded px-1.5 text-[11px] text-zinc-300 underline underline-offset-2 hover:text-zinc-50">
            mostrar tudo ({valor.length.toLocaleString('pt-BR')} caracteres)
          </button>
        )}
      </span>
    );
  }
  return <span className="text-zinc-400">{String(valor)}</span>;
}
