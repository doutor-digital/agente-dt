import { useState } from 'react';
import { Check, Copy } from 'lucide-react';
import type { ExecucaoDetalhe } from '../contratos';
import { useCentral } from '../contexto';
import { fmtDataHora, fmtMs, fmtNum, fmtUsd } from '../formato';
import { rotuloDoCanal } from './BarraDeFiltros';
import { rotuloDaDecisao } from './ListaDeExecucoes';
import { SeloDaExecucao } from './Selo';

/** Identificação da execução escolhida + números do que ela gastou. Aparece no alto da Linha do tempo e do Inspetor. */
export function ResumoDaExecucao({ e, atualizaACadaSegundos }: { e: ExecucaoDetalhe; atualizaACadaSegundos?: number }) {
  const { nomeDaClinica } = useCentral();
  const [copiado, setCopiado] = useState(false);
  const tokens = e.llmCalls.reduce((t, c) => t + c.totalTokens, 0);
  const custo = e.llmCalls.reduce((t, c) => t + c.costUsd, 0);
  const tempoNoModelo = e.llmCalls.reduce((t, c) => t + c.latencyMs, 0);

  const copiarId = async () => {
    try {
      await navigator.clipboard.writeText(e.id);
      setCopiado(true);
      setTimeout(() => setCopiado(false), 1500);
    } catch {
      /* sem permissão da área de transferência: o id continua selecionável na tela */
    }
  };

  return (
    <div className="space-y-3 rounded-xl border border-border bg-card p-4">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <SeloDaExecucao status={e.status} />
        <span className="text-[13.5px] font-medium text-foreground">{nomeDaClinica(e.unitId ?? e.unit?.id)}</span>
        <span className="text-[12.5px] text-muted-foreground">
          {rotuloDoCanal(e.channel)} · {fmtDataHora(e.createdAt)}
        </span>
        <button
          type="button"
          onClick={copiarId}
          title="Copiar o id da execução"
          className="ml-auto inline-flex min-h-8 items-center gap-1.5 rounded-md px-2 font-mono text-[11.5px] text-muted-foreground hover:bg-accent hover:text-foreground"
        >
          {copiado ? <Check className="size-3.5 text-st-bom" aria-hidden /> : <Copy className="size-3.5" aria-hidden />}
          <span className="max-w-[11rem] truncate sm:max-w-none">{e.id}</span>
        </button>
      </div>

      <dl className="grid grid-cols-2 gap-x-4 gap-y-2.5 text-[12.5px] sm:grid-cols-3 lg:grid-cols-6">
        <Par k="Decisão da IA" v={rotuloDaDecisao(e.iaDecision)} />
        <Par k="Duração total" v={fmtMs(e.latencyMs)} mono />
        <Par k="Passos" v={fmtNum(e.steps.length)} mono />
        <Par k="Chamadas ao modelo" v={fmtNum(e.llmCalls.length)} mono />
        <Par k="Tokens" v={fmtNum(tokens)} mono />
        <Par k="Custo" v={fmtUsd(custo)} mono dica={e.llmCalls.length ? `Tempo no modelo: ${fmtMs(tempoNoModelo)}` : undefined} />
      </dl>

      {e.errorMessage && (
        <p className="rounded-lg border border-st-critico/30 bg-st-critico/5 px-3 py-2 text-[12.5px] leading-relaxed text-foreground">
          <span className="font-medium">Falha registrada:</span> {e.errorMessage}
        </p>
      )}
      {e.status === 'RUNNING' && (
        <p className="rounded-lg border border-viz-1/30 bg-viz-1/5 px-3 py-2 text-[12.5px] leading-relaxed text-foreground">
          Esta execução ainda está em andamento: novos passos podem aparecer.{' '}
          {atualizaACadaSegundos ? `Esta tela busca de novo a cada ${atualizaACadaSegundos} segundos enquanto ela roda.` : 'Esta tela não se atualiza: volte à lista e abra a execução de novo para ver o que mudou.'}
        </p>
      )}
    </div>
  );
}

function Par({ k, v, mono, dica }: { k: string; v: string; mono?: boolean; dica?: string }) {
  return (
    <div className="min-w-0" title={dica}>
      <dt className="text-muted-foreground">{k}</dt>
      <dd className={mono ? 'font-mono text-foreground' : 'truncate text-foreground'}>{v}</dd>
    </div>
  );
}
