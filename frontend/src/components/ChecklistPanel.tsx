/**
 * Checklist da clínica nova (CRM Atende + IA) — uma tela por clínica.
 *
 * Pedido do João (24/12/2026, áudio): «não quero esquecer nada… tenho TDAH, me ajude». Por isso:
 * - no topo, UM número («faltam N») e UM foco (o próximo item com prazo vencido, ou o próximo da fila);
 * - nada escondido: todos os blocos abertos, cada item com bloco, quem faz, quando, status e a PROVA;
 * - item conferido sozinho (🤖) mostra o número/a data que o banco do agente devolveu e não tem botão;
 * - item manual tem «marcar feito» / «não se aplica» e mostra quem marcou e quando.
 *
 * Só lê (GET /units/:id/checklist) e grava apenas a marcação à mão e a data de entrega
 * (tabelas checklist_clinica*). Não liga nada, não manda mensagem.
 */
import { useCallback, useEffect, useState } from 'react';
import {
  PiArrowClockwiseBold,
  PiCheckCircleFill,
  PiCircleBold,
  PiMinusCircleBold,
  PiQuestionBold,
  PiRobotBold,
  PiSpinnerGapBold,
  PiWarningCircleBold,
} from 'react-icons/pi';
import { api, type ChecklistClinica, type ItemChecklist, type StatusChecklist } from '../lib/api';
import { useUnit } from '../context/UnitContext';

const STATUS: Record<StatusChecklist, { rotulo: string; cls: string; Icone: typeof PiCheckCircleFill }> = {
  feito: { rotulo: 'feito', cls: 'text-emerald-300 bg-emerald-500/10 border-emerald-500/30', Icone: PiCheckCircleFill },
  falta: { rotulo: 'falta', cls: 'text-amber-300 bg-amber-500/10 border-amber-500/30', Icone: PiCircleBold },
  nao_se_aplica: { rotulo: 'não se aplica', cls: 'text-zinc-400 bg-zinc-800/60 border-zinc-700', Icone: PiMinusCircleBold },
  sem_dado: { rotulo: 'sem dado', cls: 'text-sky-300 bg-sky-500/10 border-sky-500/30', Icone: PiQuestionBold },
};

function dataBr(iso: string | null): string {
  if (!iso) return '—';
  const [a, m, d] = iso.slice(0, 10).split('-');
  return `${d}/${m}/${a}`;
}

function Selo({ status }: { status: StatusChecklist }) {
  const s = STATUS[status];
  return (
    <span className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-xs font-medium ${s.cls}`}>
      <s.Icone className="h-3.5 w-3.5" /> {s.rotulo}
    </span>
  );
}

function LinhaDoItem({
  item,
  ocupado,
  marcar,
}: {
  item: ItemChecklist;
  ocupado: boolean;
  marcar: (item: ItemChecklist, status: 'feito' | 'nao_se_aplica' | 'falta') => void;
}) {
  const apagado = item.status === 'feito' || item.status === 'nao_se_aplica';
  return (
    <li
      className={`rounded-xl border px-4 py-3 ${
        item.vencido ? 'border-red-500/50 bg-red-500/5' : 'border-zinc-800 bg-zinc-900/40'
      } ${apagado ? 'opacity-70' : ''}`}
    >
      <div className="flex flex-wrap items-start gap-x-3 gap-y-1">
        <span className="font-mono text-xs text-zinc-500 pt-0.5 w-9 shrink-0">{item.id}</span>
        <div className="flex-1 min-w-[16rem]">
          <p className="text-sm text-zinc-100">
            {item.robo && <PiRobotBold className="inline h-4 w-4 mr-1 text-violet-300" title="conferido sozinho" />}
            {item.titulo}
          </p>
          <p className="mt-1 text-xs text-zinc-400">
            <strong className="text-zinc-300">Quem:</strong> {item.quem.join(' + ')} ·{' '}
            <strong className="text-zinc-300">Quando:</strong> {item.quando}
            {item.prazo && (
              <>
                {' '}· <strong className={item.vencido ? 'text-red-300' : 'text-zinc-300'}>Prazo:</strong>{' '}
                <span className={item.vencido ? 'text-red-300 font-semibold' : ''}>
                  {dataBr(item.prazo)}
                  {item.vencido ? ' (VENCIDO)' : ''}
                </span>
              </>
            )}
          </p>
          {item.condicional && <p className="mt-1 text-xs text-sky-300">Condicional: {item.condicional}</p>}
          {item.aviso && <p className="mt-1 text-xs text-amber-300">⚠ {item.aviso}</p>}
          <p className="mt-1 text-xs text-zinc-300">
            <strong>Prova:</strong> {item.prova || '—'}
          </p>
          {item.marcadoPor && (
            <p className="mt-0.5 text-xs text-zinc-500">
              Marcado por {item.marcadoPor} em {item.marcadoEm ?? '—'}
              {item.obs ? ` · «${item.obs}»` : ''}
            </p>
          )}
          {item.licao && <p className="mt-0.5 text-xs italic text-zinc-500">Lição: {item.licao}</p>}
        </div>
        <div className="flex flex-col items-end gap-2">
          <Selo status={item.status} />
          {item.manual && (
            <div className="flex gap-1">
              {item.status !== 'feito' && (
                <button
                  disabled={ocupado}
                  onClick={() => marcar(item, 'feito')}
                  className="rounded-lg border border-emerald-500/40 px-2 py-1 text-xs text-emerald-200 hover:bg-emerald-500/10 disabled:opacity-40"
                >
                  marcar feito
                </button>
              )}
              {item.status !== 'nao_se_aplica' && item.status !== 'feito' && (
                <button
                  disabled={ocupado}
                  onClick={() => marcar(item, 'nao_se_aplica')}
                  className="rounded-lg border border-zinc-700 px-2 py-1 text-xs text-zinc-300 hover:bg-zinc-800 disabled:opacity-40"
                >
                  não se aplica
                </button>
              )}
              {(item.status === 'feito' || item.status === 'nao_se_aplica') && item.marcadoPor && (
                <button
                  disabled={ocupado}
                  onClick={() => marcar(item, 'falta')}
                  className="rounded-lg border border-zinc-700 px-2 py-1 text-xs text-zinc-400 hover:bg-zinc-800 disabled:opacity-40"
                >
                  desfazer
                </button>
              )}
            </div>
          )}
        </div>
      </div>
    </li>
  );
}

export default function ChecklistPanel() {
  const { selectedUnit: unit } = useUnit();
  const [dados, setDados] = useState<ChecklistClinica | null>(null);
  const [carregando, setCarregando] = useState(false);
  const [ocupado, setOcupado] = useState(false);
  const [erro, setErro] = useState<string | null>(null);
  const [entrega, setEntrega] = useState('');

  const carregar = useCallback(async () => {
    if (!unit) return;
    setCarregando(true);
    setErro(null);
    try {
      const r = await api.checklistClinica(unit.id);
      setDados(r);
      setEntrega(r.dataEntrega ?? '');
    } catch (e) {
      setErro(e instanceof Error ? e.message : 'Não consegui conferir o checklist.');
    } finally {
      setCarregando(false);
    }
  }, [unit]);

  useEffect(() => {
    void carregar();
  }, [carregar]);

  async function marcar(item: ItemChecklist, status: 'feito' | 'nao_se_aplica' | 'falta') {
    if (!unit) return;
    setOcupado(true);
    setErro(null);
    try {
      setDados(await api.checklistMarcar(unit.id, item.id, status));
    } catch (e) {
      setErro(e instanceof Error ? e.message : 'Não consegui marcar.');
    } finally {
      setOcupado(false);
    }
  }

  async function salvarEntrega() {
    if (!unit) return;
    setOcupado(true);
    setErro(null);
    try {
      const r = await api.checklistEntrega(unit.id, entrega || null);
      setDados(r);
      setEntrega(r.dataEntrega ?? '');
    } catch (e) {
      setErro(e instanceof Error ? e.message : 'Não consegui salvar a data de entrega.');
    } finally {
      setOcupado(false);
    }
  }

  if (!unit) {
    return <div className="flex flex-1 items-center justify-center p-6 text-sm text-zinc-400">Escolha uma clínica no topo.</div>;
  }

  return (
    <ChecklistView
      dados={dados}
      nome={unit.name}
      carregando={carregando}
      ocupado={ocupado}
      erro={erro}
      entrega={entrega}
      setEntrega={setEntrega}
      onRecarregar={() => void carregar()}
      onSalvarEntrega={salvarEntrega}
      marcar={marcar}
    />
  );
}

/** A tela em si, sem buscar nada — a prévia de desenvolvimento (previa/checklist.tsx) usa a mesma. */
export function ChecklistView({
  dados,
  nome,
  carregando,
  ocupado,
  erro,
  entrega,
  setEntrega,
  onRecarregar,
  onSalvarEntrega,
  marcar,
}: {
  dados: ChecklistClinica | null;
  nome: string;
  carregando: boolean;
  ocupado: boolean;
  erro: string | null;
  entrega: string;
  setEntrega: (v: string) => void;
  onRecarregar: () => void;
  onSalvarEntrega: () => void;
  marcar: (item: ItemChecklist, status: 'feito' | 'nao_se_aplica' | 'falta') => void;
}) {
  const foco = dados?.proximoVencido ?? null;
  const total = dados ? dados.blocos.reduce((n, b) => n + b.itens.length, 0) : 0;

  return (
    <div className="flex-1 overflow-y-auto p-6 space-y-5">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-xl font-semibold text-zinc-100">Checklist da clínica nova — {dados?.unidade.nome ?? nome}</h1>
          <p className="text-xs text-zinc-500">
            CRM Atende + IA · conferido em {dados ? dataBr(dados.hoje) : '—'} · 🤖 = conferido sozinho no banco do agente
          </p>
        </div>
        <div className="flex items-end gap-2">
          <label className="text-xs text-zinc-400">
            Data de entrega
            <input
              type="date"
              value={entrega}
              onChange={(e) => setEntrega(e.target.value)}
              className="mt-1 block rounded-lg border border-zinc-700 bg-zinc-900 px-2 py-1 text-sm text-zinc-100"
            />
          </label>
          <button
            disabled={ocupado || entrega === (dados?.dataEntrega ?? '')}
            onClick={onSalvarEntrega}
            className="rounded-lg border border-zinc-700 px-3 py-1.5 text-sm text-zinc-200 hover:bg-zinc-800 disabled:opacity-40"
          >
            salvar
          </button>
          <button
            onClick={onRecarregar}
            disabled={carregando}
            className="rounded-lg border border-zinc-700 px-3 py-1.5 text-sm text-zinc-200 hover:bg-zinc-800 disabled:opacity-40"
            title="Conferir de novo"
          >
            {carregando ? <PiSpinnerGapBold className="h-4 w-4 animate-spin" /> : <PiArrowClockwiseBold className="h-4 w-4" />}
          </button>
        </div>
      </header>

      {erro && (
        <div className="rounded-xl border border-red-500/40 bg-red-500/10 px-4 py-3 text-sm text-red-200">
          <PiWarningCircleBold className="inline h-4 w-4 mr-1" /> {erro}
        </div>
      )}

      {dados && (
        <>
          <section className="grid gap-3 md:grid-cols-[14rem_1fr]">
            <div className="rounded-2xl border border-zinc-800 bg-zinc-900/60 p-5 text-center">
              <p className="text-5xl font-bold text-zinc-50">{dados.faltam}</p>
              <p className="mt-1 text-sm text-zinc-400">
                {dados.faltam === 1 ? 'item falta' : 'itens faltam'} de {total}
              </p>
              {!dados.dataEntrega && <p className="mt-2 text-xs text-amber-300">Sem data de entrega: os prazos não aparecem.</p>}
            </div>
            <div
              className={`rounded-2xl border p-5 ${
                foco?.vencido ? 'border-red-500/60 bg-red-500/10' : 'border-violet-500/40 bg-violet-500/5'
              }`}
            >
              {foco ? (
                <>
                  <p className={`text-xs font-semibold uppercase tracking-wide ${foco.vencido ? 'text-red-300' : 'text-violet-300'}`}>
                    {foco.vencido ? `Vencido em ${dataBr(foco.prazo)} — faça agora` : 'Próximo da fila'}
                  </p>
                  <p className="mt-1 text-lg font-medium text-zinc-50">
                    <span className="font-mono text-sm text-zinc-400 mr-2">{foco.id}</span>
                    {foco.titulo}
                  </p>
                  <p className="mt-1 text-sm text-zinc-300">
                    Bloco {foco.bloco} · {foco.blocoNome} · quem: {foco.quem.join(' + ')} · quando: {foco.quando}
                  </p>
                  <p className="mt-1 text-sm text-zinc-400">Prova: {foco.prova || '—'}</p>
                </>
              ) : (
                <p className="flex items-center gap-2 text-lg text-emerald-300">
                  <PiCheckCircleFill className="h-6 w-6" /> Nada pendente. Pode entregar.
                </p>
              )}
            </div>
          </section>

          {dados.avisos.length > 0 && (
            <ul className="rounded-xl border border-amber-500/40 bg-amber-500/10 px-4 py-3 text-sm text-amber-200 list-disc pl-8">
              {dados.avisos.map((a) => (
                <li key={a}>{a}</li>
              ))}
            </ul>
          )}

          {dados.blocos.map((b) => {
            const faltamNoBloco = b.itens.filter((i) => i.status === 'falta' || i.status === 'sem_dado').length;
            return (
              <section key={b.bloco} className="space-y-2">
                <h2 className="flex items-center gap-2 text-sm font-semibold text-zinc-200">
                  <span className="rounded-md bg-zinc-800 px-2 py-0.5 font-mono text-xs">{b.bloco}</span>
                  {b.nome}
                  <span className={`text-xs font-normal ${faltamNoBloco ? 'text-amber-300' : 'text-emerald-300'}`}>
                    {faltamNoBloco ? `faltam ${faltamNoBloco}` : 'completo'}
                  </span>
                </h2>
                <ul className="space-y-2">
                  {b.itens.map((i) => (
                    <LinhaDoItem key={i.id} item={i} ocupado={ocupado} marcar={marcar} />
                  ))}
                </ul>
              </section>
            );
          })}
        </>
      )}
    </div>
  );
}
