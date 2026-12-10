import { Link2Off, TriangleAlert } from 'lucide-react';
import { cn } from '@/lib/utils';
import type { ChamadaDoRegistro, LigacaoDasChamadas, RegistroDeContexto } from '../contratos';
import { fmtDataHora, fmtMs, fmtNum, fmtUsd } from '../formato';
import {
  alertasDoRegistro,
  contagemPorSituacao,
  descricaoDaConversa,
  formatarIdade,
  ordenarFontesPorGravidade,
  quantidadeDaFonte,
  rotuloDaFonte,
  rotuloDaSituacaoDaFonte,
  rotuloDoCanalDoRegistro,
  rotuloDoDetalhe,
  tamanhoDoRegistro,
  temAlerta,
  textoDaLigacao,
  avisoDeQuantidade,
  seloDoStatusDaChamada,
  textoDoErroDeLeitura,
  tomDaSituacao,
} from '../registros';
import { Selo } from './Selo';
import { useCentral } from '../contexto';

export function SeloDaSituacaoDaFonte({ situacao }: { situacao: string }) {
  return <Selo tom={tomDaSituacao(situacao)}>{rotuloDaSituacaoDaFonte(situacao)}</Selo>;
}

/** Os alertas de uma linha da lista: só o que precisa de olho (falhou, cortada, erro de leitura). */
export function AlertasDoRegistro({ registro }: { registro: Pick<RegistroDeContexto, 'fontes' | 'errosDeLeitura'> }) {
  const a = alertasDoRegistro(registro);
  if (!temAlerta(a)) return <span className="text-[12.5px] text-muted-foreground">sem alerta</span>;
  return (
    <span className="flex flex-wrap gap-1">
      {a.falhou > 0 && <Selo tom="critico">{`${a.falhou} falhou`}</Selo>}
      {a.cortada > 0 && <Selo tom="atencao">{`${a.cortada} cortada${a.cortada > 1 ? 's' : ''}`}</Selo>}
      {a.errosDeLeitura > 0 && a.falhou === 0 && <Selo tom="critico">{`${a.errosDeLeitura} erro${a.errosDeLeitura > 1 ? 's' : ''} de leitura`}</Selo>}
    </span>
  );
}

/**
 * O que a montagem do contexto usou: tamanho, fontes (com situação), faltas e erros de leitura. O registro NÃO guarda o
 * texto do prompt nem o das fontes; a tela diz isso, em vez de sugerir que dá para ver o texto enviado.
 */
export function PainelDaMontagem({ registro: r }: { registro: RegistroDeContexto }) {
  const { nomeDaClinica } = useCentral();
  const tamanho = tamanhoDoRegistro(r);
  const fontes = ordenarFontesPorGravidade(r.fontes);
  const contagem = contagemPorSituacao(r.fontes);

  return (
    <div className="space-y-4">
      <div className="space-y-3 rounded-xl border border-border bg-card p-4">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
          <Selo tom="neutro">{rotuloDoCanalDoRegistro(r.canal)}</Selo>
          <span className="text-[13.5px] font-medium text-foreground">{nomeDaClinica(r.unitId)}</span>
          <span className="text-[12.5px] text-muted-foreground">{fmtDataHora(r.createdAt)}</span>
        </div>
        <dl className="grid grid-cols-2 gap-x-4 gap-y-2.5 text-[12.5px] sm:grid-cols-4">
          <Par k="Conversa" v={descricaoDaConversa(r)} />
          <Par k="Tempo de montagem" v={r.montagemMs === null ? 'não registrado' : fmtMs(r.montagemMs)} mono />
          <Par k="Passadas" v={r.passadas === null ? '—' : fmtNum(r.passadas)} mono />
          <Par k="Primeiro turno" v={r.primeiroTurno === null ? '—' : r.primeiroTurno ? 'sim' : 'não'} />
        </dl>
        {contagem.length > 0 && (
          <ul className="flex flex-wrap gap-1.5" aria-label="Fontes por situação">
            {contagem.map((c) => (
              <li key={c.situacao} className="inline-flex items-center gap-1.5 text-[12px] text-muted-foreground">
                <SeloDaSituacaoDaFonte situacao={c.situacao} />
                <span className="font-mono">{c.quantidade}</span>
              </li>
            ))}
          </ul>
        )}
      </div>

      <TamanhoDoContexto r={r} tamanho={tamanho} />

      <section aria-label="Fontes da montagem" className="space-y-2">
        <h3 className="text-[13px] font-medium text-foreground">
          Fontes da montagem <span className="font-normal text-muted-foreground">· {r.fontes.length}, as que falharam ou foram cortadas primeiro</span>
        </h3>
        {fontes.length === 0 ? (
          <p className="rounded-xl border border-dashed border-border p-4 text-[12.5px] text-muted-foreground">Este registro não lista nenhuma fonte.</p>
        ) : (
          <ul className="grid gap-2 lg:grid-cols-2">
            {fontes.map((f, i) => {
              const grave = f.situacao === 'falhou';
              const corte = f.situacao === 'cortada';
              const aviso = avisoDeQuantidade(f);
              const detalhe = aviso ? null : rotuloDoDetalhe(f.detalhe);
              return (
                <li
                  key={`${f.fonte}-${i}`}
                  className={cn(
                    'rounded-lg border bg-card px-3 py-2.5',
                    grave ? 'border-st-critico/50 bg-st-critico/5' : corte ? 'border-st-atencao/50 bg-st-atencao/5' : 'border-border',
                  )}
                >
                  <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1">
                    <span className="text-[13px] font-medium text-foreground">{rotuloDaFonte(f.fonte)}</span>
                    <SeloDaSituacaoDaFonte situacao={f.situacao} />
                  </div>
                  <dl className="mt-1.5 flex flex-wrap gap-x-4 gap-y-0.5 text-[12px] text-muted-foreground">
                    <div className="flex gap-1">
                      <dt>itens</dt>
                      <dd className="font-mono text-foreground">{quantidadeDaFonte(f)}</dd>
                    </div>
                    <div className="flex gap-1">
                      <dt>idade do dado</dt>
                      <dd className="font-mono text-foreground">{formatarIdade(f.idade_do_dado_s)}</dd>
                    </div>
                    <div className="flex gap-1">
                      <dt>leitura</dt>
                      <dd className="font-mono text-foreground">{f.ms === null ? '—' : fmtMs(f.ms)}</dd>
                    </div>
                  </dl>
                  {aviso && (
                    <p className="mt-1 flex items-start gap-1.5 text-[12px] text-foreground">
                      <TriangleAlert className="mt-0.5 size-3.5 shrink-0 text-st-atencao" aria-hidden /> {aviso}
                    </p>
                  )}
                  {detalhe && <p className="mt-1 text-[12px] text-foreground">Motivo registrado: {detalhe}</p>}
                </li>
              );
            })}
          </ul>
        )}
      </section>

      <div className="grid gap-3 md:grid-cols-2">
        <section aria-label="Erros de leitura" className={cn('rounded-xl border p-4', r.errosDeLeitura.length ? 'border-st-critico/40 bg-st-critico/5' : 'border-border bg-card')}>
          <h3 className="text-[13px] font-medium text-foreground">Erros de leitura</h3>
          {r.errosDeLeitura.length === 0 ? (
            <p className="mt-1 text-[12.5px] text-muted-foreground">Nenhuma fonte deu erro ao ser lida.</p>
          ) : (
            <>
              <ul className="mt-2 space-y-1">
                {r.errosDeLeitura.map((e, i) => (
                  <li key={i} className="font-mono text-[12.5px] text-foreground">{textoDoErroDeLeitura(e)}</li>
                ))}
              </ul>
              <p className="mt-2 text-[11.5px] leading-relaxed text-muted-foreground">O registro guarda só o nome do erro, nunca a mensagem.</p>
            </>
          )}
        </section>
        <section aria-label="Fontes marcadas como faltantes" className="rounded-xl border border-border bg-card p-4">
          <h3 className="text-[13px] font-medium text-foreground">Marcadas como faltantes</h3>
          {r.faltas.length === 0 ? (
            <p className="mt-1 text-[12.5px] text-muted-foreground">Nenhuma fonte marcada como faltante.</p>
          ) : (
            <ul className="mt-2 flex flex-wrap gap-1.5">
              {r.faltas.map((f) => (
                <li key={f} className="rounded-md bg-secondary px-2 py-1 text-[12px] text-foreground">{rotuloDaFonte(f)}</li>
              ))}
            </ul>
          )}
        </section>
      </div>

      <p className="text-[11.5px] leading-relaxed text-muted-foreground">
        Este registro guarda o que foi usado, quanto e em que estado. Ele não guarda o texto do prompt nem o das fontes: para ler o texto que o modelo
        recebeu, use «Texto enviado» na execução (quando a chamada gravou o corpo).
      </p>
    </div>
  );
}

function TamanhoDoContexto({ r, tamanho }: { r: RegistroDeContexto; tamanho: ReturnType<typeof tamanhoDoRegistro> }) {
  const cores = { prefixo: 'var(--viz-7)', dinamico: 'var(--viz-1)' } as const;
  return (
    <section aria-label="Tamanho do contexto" className="space-y-2.5 rounded-xl border border-border bg-card p-4">
      <h3 className="text-[13px] font-medium text-foreground">Tamanho do contexto <span className="font-normal text-muted-foreground">· em caracteres</span></h3>
      {tamanho.tipo === 'sem_registro' && <p className="text-[12.5px] text-muted-foreground">Este registro não guardou o tamanho.</p>}
      {tamanho.tipo === 'so_total' && (
        <p className="text-[12.5px] text-muted-foreground">
          <span className="font-mono text-foreground">{fmtNum(tamanho.total)}</span> caracteres no total. Este registro não separou a parte fixa da parte dinâmica (prefixo e dinâmico vieram vazios: o prompt foi montado numa string só), então só o total existe.
        </p>
      )}
      {tamanho.tipo === 'dividido' && (
        <>
          <div
            className="flex h-3 w-full overflow-hidden rounded-[4px] bg-secondary"
            role="img"
            aria-label={`Parte fixa: ${fmtNum(tamanho.prefixo)} caracteres; parte dinâmica: ${fmtNum(tamanho.dinamico)} caracteres`}
          >
            <span className="h-full" style={{ width: `${(tamanho.prefixo / Math.max(1, tamanho.prefixo + tamanho.dinamico)) * 100}%`, background: cores.prefixo, boxShadow: '0 0 0 1px var(--card)' }} />
            <span className="h-full" style={{ width: `${(tamanho.dinamico / Math.max(1, tamanho.prefixo + tamanho.dinamico)) * 100}%`, background: cores.dinamico }} />
          </div>
          <ul className="grid gap-x-6 gap-y-1.5 sm:grid-cols-3">
            <Legenda cor={cores.prefixo} rotulo="Parte fixa (prefixo)" v={tamanho.prefixo} />
            <Legenda cor={cores.dinamico} rotulo="Parte dinâmica" v={tamanho.dinamico} />
            <li className="text-[12.5px]">
              <span className="text-foreground">Total</span>
              <span className="block font-mono text-[12px] text-muted-foreground">{fmtNum(tamanho.total)} car.</span>
            </li>
          </ul>
          {!tamanho.confere && r.caracteresTotal !== null && (
            <p className="flex items-start gap-1.5 text-[11.5px] text-foreground">
              <TriangleAlert className="mt-0.5 size-3.5 shrink-0 text-st-atencao" aria-hidden /> A parte fixa mais a dinâmica não somam o total gravado ({fmtNum(r.caracteresTotal)}). O número está como o registro o trouxe.
            </p>
          )}
        </>
      )}
    </section>
  );
}

function Legenda({ cor, rotulo, v }: { cor: string; rotulo: string; v: number }) {
  return (
    <li className="flex items-start gap-2 text-[12.5px]">
      <span className="mt-1 inline-block size-2.5 shrink-0 rounded-[3px]" style={{ background: cor }} aria-hidden />
      <span>
        <span className="text-foreground">{rotulo}</span>
        <span className="block font-mono text-[12px] text-muted-foreground">{fmtNum(v)} car.</span>
      </span>
    </li>
  );
}

function Par({ k, v, mono }: { k: string; v: string; mono?: boolean }) {
  return (
    <div className="min-w-0">
      <dt className="text-muted-foreground">{k}</dt>
      <dd className={cn('truncate text-foreground', mono && 'font-mono')} title={v}>{v}</dd>
    </div>
  );
}

/** As chamadas ao modelo ligadas ao registro. Ligação impossível NUNCA aparece como «sem chamadas». */
export function ChamadasDoRegistro({ ligacao, chamadas }: { ligacao: LigacaoDasChamadas | string; chamadas: ChamadaDoRegistro[] }) {
  const t = textoDaLigacao(ligacao, chamadas.length);
  if (t.tipo === 'nao_ligado')
    return (
      <section aria-label="Chamadas ao modelo" role="note" className="flex items-start gap-3 rounded-xl border border-st-atencao/40 bg-st-atencao/5 p-4">
        <Link2Off className="mt-0.5 size-4 shrink-0 text-st-atencao" aria-hidden />
        <div>
          <h3 className="text-[13px] font-medium text-foreground">{t.titulo}</h3>
          <p className="mt-0.5 text-[12.5px] leading-relaxed text-muted-foreground">{t.texto}</p>
        </div>
      </section>
    );
  return (
    <section aria-label="Chamadas ao modelo" className="space-y-2">
      <h3 className="text-[13px] font-medium text-foreground">{t.titulo}</h3>
      <p className="text-[12px] text-muted-foreground">{t.texto}</p>
      {chamadas.length > 0 && (
        <ul className="space-y-2">
          {chamadas.map((c) => (
            <li key={c.id} className="rounded-lg border border-border bg-card px-3 py-2.5">
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                <StatusDaChamadaDoRegistro status={c.status} />
                <span className="font-mono text-[12.5px] text-foreground">{c.model}</span>
                <span className="text-[11.5px] text-muted-foreground">{c.endpoint}</span>
              </div>
              <dl className="mt-1.5 grid grid-cols-2 gap-x-4 gap-y-1 text-[12px] sm:grid-cols-4">
                <Par k="Tokens de entrada" v={fmtNum(c.promptTokens)} mono />
                <Par k="Tokens de saída" v={fmtNum(c.completionTokens)} mono />
                <Par k="Custo" v={fmtUsd(c.costUsd)} mono />
                <Par k="Duração" v={fmtMs(c.latencyMs)} mono />
              </dl>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

/** O status vem da tabela de chamadas (`success`/`error`/`cancelled`); qualquer outro valor aparece cru. */
function StatusDaChamadaDoRegistro({ status }: { status: string }) {
  const s = seloDoStatusDaChamada(status);
  return <Selo tom={s.tom}>{s.rotulo}</Selo>;
}
