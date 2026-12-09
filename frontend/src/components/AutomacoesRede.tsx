/**
 * «Visão da rede» da aba Automações — o que cada chave é, onde está ligada, o que está parado no papel e o que mudou.
 *
 * Pedido do João (09/12/2026): «oq são cada uma dessas chaves? precisa ter um lugar onde a gente possa ver e explicar oq é cada uma».
 * E antes: «tem coisa que foi feita e não subiu pra produção» / «aí eu esqueço de mandar depois» — chave que fica em «só no papel»
 * sem ninguém voltar nela. A aba por unidade responde «o que a Serra tem»; esta responde «onde esta chave está» sem trocar de unidade
 * 19 vezes, e põe em destaque o papel que passou de 1 dia.
 *
 * SOMENTE LEITURA nesta versão: nada aqui liga, desliga ou grava. O estado vem do servidor já calculado pela mesma regra da tela por unidade.
 */
import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  PiArrowsClockwiseBold,
  PiArrowsLeftRightBold,
  PiCaretDownBold,
  PiChatCircleDotsBold,
  PiClipboardTextBold,
  PiGearSixBold,
  PiMagnifyingGlassBold,
  PiPencilSimpleLineBold,
  PiShareNetworkBold,
  PiSpinnerGapBold,
  PiWarningBold,
} from 'react-icons/pi';
import { api, type AutomacaoRede, type CelulaRede, type EstadoAutomacao, type RiscoAutomacao, type VisaoDaRede } from '../lib/api';

// ── textos e regras puras ────────────────────────────────────────────────────────────────────────────────────────────

const HORA = 3_600_000;
const DIA = 24 * HORA;

/** Papel de mais de 1 dia = «vencido»: a decisão do João é que «só no papel» não pode virar lugar onde a chave mora. */
const LIMITE_PAPEL_VENCIDO_MS = DIA;

const RISCO: Record<RiscoAutomacao, { rotulo: string; explica: string; Icone: typeof PiGearSixBold; ordem: number }> = {
  'move-cartao': { rotulo: 'Move cartão', explica: 'Muda a etapa do lead no Kommo sem ninguém arrastar.', Icone: PiArrowsLeftRightBold, ordem: 0 },
  'manda-mensagem': { rotulo: 'Manda mensagem', explica: 'Manda mensagem ao paciente ou aviso à equipe (o catálogo ainda não separa os dois).', Icone: PiChatCircleDotsBold, ordem: 1 },
  'escreve-campo': { rotulo: 'Escreve campo', explica: 'Preenche campo do cartão. Erro aqui é dado errado, corrigível.', Icone: PiPencilSimpleLineBold, ordem: 2 },
  'cria-tarefa': { rotulo: 'Cria tarefa', explica: 'Põe e conclui tarefas no calendário do Kommo.', Icone: PiClipboardTextBold, ordem: 3 },
  'manda-dado-externo': { rotulo: 'Manda dado à Meta', explica: 'Envia conversões para a Meta (anúncios). O que saiu não tem como desfazer.', Icone: PiShareNetworkBold, ordem: 4 },
  comportamento: { rotulo: 'Muda comportamento da Sofia', explica: 'Não move nem escreve nada: muda como a Sofia responde ou quanto ela gasta.', Icone: PiGearSixBold, ordem: 5 },
};

const ESTADO: Record<EstadoAutomacao, { rotulo: string; frase: string; cor: string; ponto: string }> = {
  ligado: { rotulo: 'Ligada', frase: 'ligada em', cor: 'text-emerald-300', ponto: 'bg-emerald-400' },
  seco: { rotulo: 'No papel', frase: 'no papel em', cor: 'text-amber-300', ponto: 'bg-amber-400' },
  desligado: { rotulo: 'Desligada', frase: 'desligada em', cor: 'text-zinc-300', ponto: 'bg-zinc-500' },
};

/** Tira acento e caixa — a busca acha «mensagem» em «Mensagém» e «confirmacao» em «confirmação». */
const sem = (t: string) => t.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

/** A primeira frase do texto (até o primeiro ponto final seguido de espaço); o resto vira «mais» no clique. */
export function primeiraFrase(texto: string): { frase: string; temMais: boolean } {
  const t = texto.trim();
  const m = /^(.+?[.!?])(?=\s|$)/s.exec(t);
  if (!m || m[1]!.length >= t.length) return { frase: t, temMais: false };
  return { frase: m[1]!, temMais: true };
}

/** «Doutor Hérnia Serra» → «Serra»: a rede toda tem o mesmo prefixo, e repeti-lo 19 vezes só atrapalha a leitura. */
const curto = (nome: string) => nome.replace(/^Doutor H[ée]rnia\s+/i, '');

function idadeMs(c: CelulaRede, agora: number): number | null {
  return c.atualizadoEm ? Math.max(0, agora - new Date(c.atualizadoEm).getTime()) : null;
}

function haQuanto(ms: number): string {
  if (ms < 60_000) return 'agora há pouco';
  if (ms < HORA) return `há ${Math.floor(ms / 60_000)} min`;
  if (ms < DIA) return `há ${Math.floor(ms / HORA)} h`;
  const d = Math.floor(ms / DIA);
  return `há ${d} ${d === 1 ? 'dia' : 'dias'}`;
}

const quando = (iso: string) => new Date(iso).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });

const papelVencido = (c: CelulaRede, agora: number) => {
  const i = idadeMs(c, agora);
  return c.estado === 'seco' && i !== null && i > LIMITE_PAPEL_VENCIDO_MS;
};

type Janela = 'hoje' | '7d';

function mudouNaJanela(c: CelulaRede, janela: Janela, agora: number): boolean {
  if (!c.atualizadoEm) return false;
  if (janela === '7d') return agora - new Date(c.atualizadoEm).getTime() <= 7 * DIA;
  return new Date(c.atualizadoEm).toDateString() === new Date(agora).toDateString(); // «hoje» = o dia do relógio de quem olha
}

type FiltroEstado = 'todas' | 'ligadas' | 'papel';
interface Filtros {
  busca: string;
  estado: FiltroEstado;
  vencidas: boolean;
  janela: Janela | null;
  soMensagem: boolean;
}
const SEM_FILTROS: Filtros = { busca: '', estado: 'todas', vencidas: false, janela: null, soMensagem: false };

function passa(a: AutomacaoRede, f: Filtros, agora: number): boolean {
  if (f.soMensagem && a.risco !== 'manda-mensagem') return false;
  if (f.estado === 'ligadas' && a.resumo.ligado === 0) return false;
  if (f.estado === 'papel') {
    if (a.resumo.seco === 0) return false;
    if (f.vencidas && !a.porUnidade.some((c) => papelVencido(c, agora))) return false;
  }
  if (f.janela && !a.porUnidade.some((c) => mudouNaJanela(c, f.janela!, agora))) return false;
  const q = sem(f.busca.trim());
  if (q && !sem(`${a.nome} ${a.oQueFaz} ${a.pegadinha ?? ''}`).includes(q)) return false;
  return true;
}

// ── peças de tela ────────────────────────────────────────────────────────────────────────────────────────────────────

const FOCO = 'focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-400';

function Selo({ risco }: { risco: RiscoAutomacao }) {
  const { rotulo, explica, Icone } = RISCO[risco];
  return (
    <span title={explica} className="inline-flex items-center gap-1 rounded-md border border-zinc-700 px-1.5 py-0.5 text-[11px] leading-none text-zinc-300">
      <Icone aria-hidden className="shrink-0 text-zinc-400" />
      {rotulo}
    </span>
  );
}

/** «ligada em 3 · no papel em 2 · desligada em 14» — a cor diz o estado, a palavra também (nunca só cor). */
function Placar({ a, agora }: { a: AutomacaoRede; agora: number }) {
  const vencidas = a.porUnidade.filter((c) => papelVencido(c, agora)).length;
  return (
    <span className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs tabular-nums">
      {(['ligado', 'seco', 'desligado'] as const).map((e) => (
        <span key={e} className={`inline-flex items-center gap-1.5 ${a.resumo[e] === 0 ? 'text-zinc-500' : ESTADO[e].cor}`}>
          <span aria-hidden className={`size-1.5 rounded-full ${a.resumo[e] === 0 ? 'bg-zinc-700' : ESTADO[e].ponto}`} />
          {ESTADO[e].frase} <strong className="font-semibold">{a.resumo[e]}</strong>
        </span>
      ))}
      {vencidas > 0 && (
        <span className="inline-flex items-center gap-1 rounded bg-amber-500/15 px-1.5 py-0.5 font-medium text-amber-200 ring-1 ring-amber-500/40">
          <PiWarningBold aria-hidden /> papel vencido em {vencidas}
        </span>
      )}
    </span>
  );
}

/** Uma clínica dentro de uma automação: o nome, o que vale e — quando alguém decidiu pela tela — desde quando e por quem. */
function Clinica({ nome, c, agora, janela }: { nome: string; c: CelulaRede; agora: number; janela: Janela | null }) {
  const idade = idadeMs(c, agora);
  const vencido = papelVencido(c, agora);
  const mudou = janela ? mudouNaJanela(c, janela, agora) : false;
  return (
    <li
      className={`rounded-lg border px-3 py-2 ${
        vencido ? 'border-amber-500/50 bg-amber-500/10' : mudou ? 'border-sky-500/40 bg-sky-500/5' : 'border-zinc-800 bg-zinc-950/40'
      }`}
    >
      <div className="flex flex-wrap items-baseline justify-between gap-x-2 gap-y-0.5">
        <span className="min-w-0 truncate text-sm font-medium text-zinc-100" title={nome}>
          {curto(nome)}
        </span>
        {c.fora ? (
          <span className="shrink-0 text-[11px] text-zinc-400" title="Esta unidade está fora desta automação por regra do código: ela nunca liga aqui.">
            fora (regra do código)
          </span>
        ) : c.origem === 'banco' && idade !== null ? (
          <span className={`shrink-0 text-xs tabular-nums ${vencido ? 'font-semibold text-amber-200' : 'text-zinc-300'}`} title={c.atualizadoEm ? quando(c.atualizadoEm) : undefined}>
            {c.estado === 'seco' ? `no papel ${haQuanto(idade)}` : haQuanto(idade)}
          </span>
        ) : (
          <span className="shrink-0 text-[11px] text-zinc-400" title="Ninguém decidiu nada pela tela: vale o padrão do catálogo (ou a configuração do servidor), e por isso não existe data.">
            padrão do catálogo
          </span>
        )}
      </div>
      {(vencido || c.origem === 'banco') && !c.fora && (
        <p className="mt-0.5 flex flex-wrap items-center gap-x-2 text-[11px] text-zinc-400">
          {vencido && (
            <span className="inline-flex items-center gap-1 font-medium text-amber-200">
              <PiWarningBold aria-hidden /> papel vencido
            </span>
          )}
          {c.atualizadoEm && <span className="tabular-nums">{quando(c.atualizadoEm)}</span>}
          {c.atualizadoPor && (
            <span className="min-w-0 truncate" title={c.atualizadoPor}>
              por {c.atualizadoPor}
            </span>
          )}
        </p>
      )}
    </li>
  );
}

/** Mais antigas primeiro no papel (é onde esquecem); nas outras, quem mudou por último vem antes. */
function ordenarCelulas(estado: EstadoAutomacao, cs: CelulaRede[], nomes: Map<string, string>): CelulaRede[] {
  const t = (c: CelulaRede) => (c.atualizadoEm ? new Date(c.atualizadoEm).getTime() : null);
  return [...cs].sort((x, y) => {
    const tx = t(x);
    const ty = t(y);
    if (tx !== null && ty !== null && tx !== ty) return estado === 'seco' ? tx - ty : ty - tx;
    if ((tx === null) !== (ty === null)) return tx === null ? 1 : -1; // quem tem data vem antes de quem é padrão
    return (nomes.get(x.slug) ?? x.slug).localeCompare(nomes.get(y.slug) ?? y.slug, 'pt-BR');
  });
}

/** O que cada filtro de estado/mudança mostra SEM abrir a linha: quem, quando. */
function ResumoDoFiltro({ a, f, agora, nomes }: { a: AutomacaoRede; f: Filtros; agora: number; nomes: Map<string, string> }) {
  let titulo: string | null = null;
  let itens: CelulaRede[] = [];
  if (f.janela) {
    titulo = f.janela === 'hoje' ? 'Mudou hoje' : 'Mudou em 7 dias';
    itens = a.porUnidade.filter((c) => mudouNaJanela(c, f.janela!, agora)).sort((x, y) => new Date(y.atualizadoEm!).getTime() - new Date(x.atualizadoEm!).getTime());
  } else if (f.estado === 'papel') {
    titulo = 'No papel';
    itens = ordenarCelulas('seco', a.porUnidade.filter((c) => c.estado === 'seco'), nomes);
  }
  if (!titulo || itens.length === 0) return null;
  const mostra = itens.slice(0, 3);
  return (
    <span className="mt-1.5 block text-xs leading-relaxed text-zinc-300">
      <span className="font-semibold text-zinc-200">{titulo}:</span>{' '}
      {mostra.map((c, i) => {
        const idade = idadeMs(c, agora);
        const vencido = papelVencido(c, agora);
        return (
          <span key={c.slug}>
            {i > 0 && ' · '}
            <span className={vencido ? 'font-medium text-amber-200' : ''}>{curto(nomes.get(c.slug) ?? c.slug)}</span>
            {f.janela ? (
              <span className="text-zinc-400">
                {' '}
                {c.estado === 'ligado' ? 'ligou' : c.estado === 'seco' ? 'pôs no papel' : 'desligou'}
                {c.atualizadoPor ? ` (${c.atualizadoPor})` : ''}
                {idade !== null ? `, ${haQuanto(idade)}` : ''}
              </span>
            ) : (
              <span className={vencido ? 'text-amber-200' : 'text-zinc-400'}>
                {' '}
                {idade !== null ? haQuanto(idade) : 'padrão do catálogo'}
                {vencido ? ' (vencido)' : ''}
              </span>
            )}
          </span>
        );
      })}
      {itens.length > mostra.length && <span className="text-zinc-400"> · +{itens.length - mostra.length}</span>}
    </span>
  );
}

function Linha({ a, f, agora, nomes }: { a: AutomacaoRede; f: Filtros; agora: number; nomes: Map<string, string> }) {
  const [aberta, setAberta] = useState(false);
  const { frase, temMais } = primeiraFrase(a.oQueFaz);
  const idPainel = `rede-${a.id}`;

  return (
    <li className="border-b border-zinc-800/70 last:border-b-0">
      <button
        type="button"
        onClick={() => setAberta((v) => !v)}
        aria-expanded={aberta}
        aria-controls={idPainel}
        className={`flex min-h-11 w-full items-start gap-3 px-4 py-3.5 text-left transition hover:bg-zinc-800/30 ${FOCO}`}
      >
        <PiCaretDownBold aria-hidden className={`mt-1 shrink-0 text-zinc-400 transition ${aberta ? 'rotate-180' : ''}`} />
        <span className="min-w-0 flex-1">
          <span className="flex flex-wrap items-center gap-x-2.5 gap-y-1.5">
            <span className="font-medium text-zinc-100">{a.nome}</span>
            <Selo risco={a.risco} />
          </span>
          <span className={`mt-1 text-sm leading-relaxed text-zinc-400 ${aberta ? 'hidden' : 'line-clamp-2'}`}>
            {frase}
            {temMais && <span className="text-zinc-500"> …</span>}
          </span>
          <span className="mt-2 block">
            <Placar a={a} agora={agora} />
          </span>
          {!aberta && <ResumoDoFiltro a={a} f={f} agora={agora} nomes={nomes} />}
        </span>
      </button>

      {aberta && (
        <div id={idPainel} className="space-y-4 px-4 pb-4 sm:pl-10">
          <p className="max-w-prose text-sm leading-relaxed text-zinc-300">{a.oQueFaz}</p>
          {a.pegadinha && (
            <div className="max-w-prose rounded border-l-2 border-amber-500/50 bg-zinc-900/60 px-3 py-2">
              <p className="text-[11px] font-semibold uppercase tracking-wider text-zinc-400">O que ninguém te conta</p>
              <p className="mt-1 text-xs leading-relaxed text-zinc-300">{a.pegadinha}</p>
            </div>
          )}
          <p className="text-xs text-zinc-400">
            {a.temSeco ? 'Tem modo «só no papel» (decide e anota, não mexe em nada).' : 'Não tem modo «só no papel»: ou liga, ou desliga.'}
            {a.exigeSecoAntes && ' Só liga depois de rodar no papel.'}
          </p>
          {(['ligado', 'seco', 'desligado'] as const).map((e) => {
            const cs = ordenarCelulas(e, a.porUnidade.filter((c) => c.estado === e), nomes);
            if (cs.length === 0) return null;
            return (
              <section key={e} aria-label={`${ESTADO[e].rotulo} em ${cs.length}`}>
                <h3 className={`mb-2 flex items-center gap-2 text-xs font-semibold uppercase tracking-wide ${ESTADO[e].cor}`}>
                  <span aria-hidden className={`size-2 rounded-full ${ESTADO[e].ponto}`} />
                  {ESTADO[e].rotulo} em <span className="tabular-nums">{cs.length}</span>
                </h3>
                <ul className="grid grid-cols-[repeat(auto-fill,minmax(min(15rem,100%),1fr))] gap-2">
                  {cs.map((c) => (
                    <Clinica key={c.slug} nome={nomes.get(c.slug) ?? c.slug} c={c} agora={agora} janela={f.janela} />
                  ))}
                </ul>
              </section>
            );
          })}
        </div>
      )}
    </li>
  );
}

function Chip({ ativo, onClick, children }: { ativo: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={ativo}
      className={`min-h-10 rounded-lg px-3 py-1.5 text-xs font-medium transition sm:min-h-9 ${FOCO} ${
        ativo ? 'bg-zinc-100 text-zinc-900' : 'bg-zinc-900 text-zinc-300 ring-1 ring-zinc-700 hover:bg-zinc-800'
      }`}
    >
      {children}
    </button>
  );
}

export function AutomacoesRede() {
  const [visao, setVisao] = useState<VisaoDaRede | null>(null);
  const [carregando, setCarregando] = useState(true);
  const [erro, setErro] = useState<string | null>(null);
  const [f, setF] = useState<Filtros>(SEM_FILTROS);
  const [agora, setAgora] = useState(() => Date.now());

  const carregar = useCallback(async () => {
    setCarregando(true);
    setErro(null);
    try {
      setVisao(await api.visaoDaRede());
      setAgora(Date.now());
    } catch (e) {
      const status = (e as { response?: { status?: number } }).response?.status;
      setErro(status === 403 ? 'A visão da rede é só para o administrador geral.' : 'não consegui ler a rede agora — nada foi alterado');
    } finally {
      setCarregando(false);
    }
  }, []);

  useEffect(() => {
    void carregar();
  }, [carregar]);

  const nomes = useMemo(() => new Map((visao?.unidades ?? []).map((u) => [u.slug, u.nome])), [visao]);
  const todas = visao?.automacoes ?? [];

  const placar = useMemo(() => {
    let ligadas = 0;
    let papel = 0;
    let vencidas = 0;
    let hoje = 0;
    let semana = 0;
    let mensagem = 0;
    for (const a of todas) {
      if (a.resumo.ligado > 0) ligadas++;
      if (a.resumo.seco > 0) papel++;
      if (a.porUnidade.some((c) => papelVencido(c, agora))) vencidas++;
      if (a.porUnidade.some((c) => mudouNaJanela(c, 'hoje', agora))) hoje++;
      if (a.porUnidade.some((c) => mudouNaJanela(c, '7d', agora))) semana++;
      if (a.risco === 'manda-mensagem') mensagem++;
    }
    return { ligadas, papel, vencidas, hoje, semana, mensagem };
  }, [todas, agora]);

  const visiveis = useMemo(() => {
    const lista = todas.filter((a) => passa(a, f, agora));
    // com filtro de papel ou de mudança a ordem é a da urgência (o mais antigo no papel / o que mudou por último); sem filtro, por tipo de risco
    if (f.janela) {
      const ultima = (a: AutomacaoRede) => Math.max(...a.porUnidade.filter((c) => mudouNaJanela(c, f.janela!, agora)).map((c) => new Date(c.atualizadoEm!).getTime()));
      return lista.sort((x, y) => ultima(y) - ultima(x));
    }
    if (f.estado === 'papel') {
      const maisAntigo = (a: AutomacaoRede) => Math.min(...a.porUnidade.filter((c) => c.estado === 'seco').map((c) => (c.atualizadoEm ? new Date(c.atualizadoEm).getTime() : Infinity)));
      return lista.sort((x, y) => maisAntigo(x) - maisAntigo(y));
    }
    return lista;
  }, [todas, f, agora]);

  const achatada = f.janela !== null || f.estado === 'papel';
  const filtrando = f.busca.trim() !== '' || f.estado !== 'todas' || f.janela !== null || f.soMensagem;
  const set = (p: Partial<Filtros>) => setF((a) => ({ ...a, ...p }));

  return (
    <div className="flex-1 overflow-y-auto">
      <div className="mx-auto max-w-4xl px-4 py-6 sm:px-6">
        <header className="mb-5">
          <h1 className="text-xl font-semibold text-zinc-100">Automações da rede</h1>
          <p className="mt-1.5 max-w-2xl text-sm leading-relaxed text-zinc-400">
            Cada chave, o que ela faz e onde está: ligada, só no papel ou desligada, em todas as unidades ativas de uma vez. Só leitura —
            para ligar ou desligar, use <strong className="text-zinc-200">Esta unidade</strong>.
          </p>
          {visao && (
            <p className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs tabular-nums text-zinc-400">
              <span>
                {todas.length} automações · {visao.unidades.length} unidades ativas · lido às{' '}
                {new Date(visao.geradoEm).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}
              </span>
              <button
                type="button"
                onClick={() => void carregar()}
                disabled={carregando}
                className={`inline-flex min-h-8 items-center gap-1.5 rounded px-2 text-zinc-300 transition hover:bg-zinc-800 disabled:opacity-50 ${FOCO}`}
              >
                {carregando ? <PiSpinnerGapBold aria-hidden className="animate-spin" /> : <PiArrowsClockwiseBold aria-hidden />}
                Atualizar
              </button>
            </p>
          )}
        </header>

        {erro && (
          <div role="alert" className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-rose-500/30 bg-rose-500/5 px-4 py-3 text-sm text-rose-200">
            <span>{erro}</span>
            <button type="button" onClick={() => void carregar()} className={`min-h-9 rounded-md px-3 text-xs font-medium text-rose-100 ring-1 ring-rose-400/50 hover:bg-rose-500/10 ${FOCO}`}>
              Tentar de novo
            </button>
          </div>
        )}

        {carregando && !visao && (
          <div role="status" className="flex items-center gap-2 px-4 py-10 text-sm text-zinc-400">
            <PiSpinnerGapBold aria-hidden className="animate-spin" /> lendo a rede inteira…
          </div>
        )}

        {visao && (
          <>
            {placar.vencidas > 0 && (
              <div className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-amber-500/40 bg-amber-500/10 px-4 py-3">
                <p className="flex items-start gap-2 text-sm leading-relaxed text-amber-100">
                  <PiWarningBold aria-hidden className="mt-0.5 shrink-0 text-amber-300" />
                  <span>
                    <strong className="tabular-nums">{placar.vencidas}</strong> {placar.vencidas === 1 ? 'chave está' : 'chaves estão'} no papel há mais de 1 dia em alguma clínica.
                  </span>
                </p>
                <button
                  type="button"
                  onClick={() => set({ estado: 'papel', vencidas: true, janela: null })}
                  className={`min-h-10 rounded-md bg-amber-500/20 px-3 text-xs font-medium text-amber-100 ring-1 ring-amber-500/50 hover:bg-amber-500/30 sm:min-h-9 ${FOCO}`}
                >
                  Ver só as vencidas
                </button>
              </div>
            )}

            <div className="mb-4 space-y-3">
              <div>
                <label htmlFor="busca-rede" className="mb-1 block text-xs font-medium text-zinc-300">
                  Buscar por nome ou pelo que ela faz
                </label>
                <div className="relative">
                  <PiMagnifyingGlassBold aria-hidden className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-zinc-400" />
                  <input
                    id="busca-rede"
                    type="search"
                    value={f.busca}
                    onChange={(e) => set({ busca: e.target.value })}
                    className={`min-h-11 w-full rounded-lg border border-zinc-700 bg-zinc-900 py-2 pl-9 pr-3 text-sm text-zinc-100 placeholder:text-zinc-500 sm:min-h-10 ${FOCO}`}
                    placeholder="ex.: confirmação, Pix, lembrete…"
                  />
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2" role="group" aria-label="Filtros">
                <Chip ativo={f.estado === 'ligadas'} onClick={() => set({ estado: f.estado === 'ligadas' ? 'todas' : 'ligadas', vencidas: false })}>
                  Ligadas <span className="tabular-nums opacity-70">{placar.ligadas}</span>
                </Chip>
                <Chip ativo={f.estado === 'papel'} onClick={() => set({ estado: f.estado === 'papel' ? 'todas' : 'papel', vencidas: false })}>
                  No papel <span className="tabular-nums opacity-70">{placar.papel}</span>
                </Chip>
                <Chip ativo={f.janela === 'hoje'} onClick={() => set({ janela: f.janela === 'hoje' ? null : 'hoje' })}>
                  Mudou hoje <span className="tabular-nums opacity-70">{placar.hoje}</span>
                </Chip>
                <Chip ativo={f.janela === '7d'} onClick={() => set({ janela: f.janela === '7d' ? null : '7d' })}>
                  Mudou em 7 dias <span className="tabular-nums opacity-70">{placar.semana}</span>
                </Chip>
                <Chip ativo={f.soMensagem} onClick={() => set({ soMensagem: !f.soMensagem })}>
                  Manda mensagem <span className="tabular-nums opacity-70">{placar.mensagem}</span>
                </Chip>
                {f.estado === 'papel' && (
                  <Chip ativo={f.vencidas} onClick={() => set({ vencidas: !f.vencidas })}>
                    Só papel vencido (&gt; 1 dia) <span className="tabular-nums opacity-70">{placar.vencidas}</span>
                  </Chip>
                )}
              </div>

              <p className="text-xs tabular-nums text-zinc-400" aria-live="polite">
                Mostrando {visiveis.length} de {todas.length}
                {filtrando && (
                  <>
                    {' · '}
                    <button type="button" onClick={() => setF(SEM_FILTROS)} className={`rounded underline underline-offset-2 hover:text-zinc-200 ${FOCO}`}>
                      limpar filtros
                    </button>
                  </>
                )}
              </p>
            </div>

            {visiveis.length === 0 && (
              <div className="rounded-xl border border-dashed border-zinc-700 px-4 py-10 text-center text-sm text-zinc-300">
                <p>Nenhuma automação com esses filtros.</p>
                <button type="button" onClick={() => setF(SEM_FILTROS)} className={`mt-3 min-h-10 rounded-md px-3 text-xs font-medium text-zinc-100 ring-1 ring-zinc-600 hover:bg-zinc-800 ${FOCO}`}>
                  Limpar filtros
                </button>
              </div>
            )}

            {visiveis.length > 0 && achatada && (
              <ul className="overflow-hidden rounded-xl border border-zinc-800 bg-zinc-900/40">
                {visiveis.map((a) => (
                  <Linha key={a.id} a={a} f={f} agora={agora} nomes={nomes} />
                ))}
              </ul>
            )}

            {visiveis.length > 0 &&
              !achatada &&
              (Object.keys(RISCO) as RiscoAutomacao[])
                .sort((x, y) => RISCO[x].ordem - RISCO[y].ordem)
                .map((risco) => {
                  const doGrupo = visiveis.filter((a) => a.risco === risco);
                  if (doGrupo.length === 0) return null;
                  const { rotulo, explica, Icone } = RISCO[risco];
                  return (
                    <section key={risco} className="mb-6" aria-label={rotulo}>
                      <div className="mb-2 flex items-start gap-2.5 px-1">
                        <Icone aria-hidden className="mt-0.5 shrink-0 text-zinc-400" />
                        <div>
                          <h2 className="text-sm font-semibold uppercase tracking-wide text-zinc-200">
                            {rotulo} <span className="font-normal tabular-nums text-zinc-400">({doGrupo.length})</span>
                          </h2>
                          <p className="mt-0.5 text-xs leading-relaxed text-zinc-400">{explica}</p>
                        </div>
                      </div>
                      <ul className="overflow-hidden rounded-xl border border-zinc-800 bg-zinc-900/40">
                        {doGrupo.map((a) => (
                          <Linha key={a.id} a={a} f={f} agora={agora} nomes={nomes} />
                        ))}
                      </ul>
                    </section>
                  );
                })}
          </>
        )}
      </div>
    </div>
  );
}

export default AutomacoesRede;
