/**
 * «Visão da rede» da aba Automações — o que cada chave é, onde está ligada, o que está parado no papel e o que mudou.
 *
 * Pedido do João (09/12/2026): «oq são cada uma dessas chaves? precisa ter um lugar onde a gente possa ver e explicar oq é cada uma».
 * E antes: «tem coisa que foi feita e não subiu pra produção» / «aí eu esqueço de mandar depois» — chave que fica em «só no papel»
 * sem ninguém voltar nela. A aba por unidade responde «o que a Serra tem»; esta responde «onde esta chave está» sem trocar de unidade
 * a cada clínica, e separa dois tipos de papel que não são a mesma coisa: o VENCIDO (alguém pôs no papel, pela tela, e esqueceu) e o SEM DATA
 * (nasceu no papel pelo padrão, ou vem do .env, e nunca foi ligada).
 *
 * Conta SÓ as clínicas; as contas auxiliares (resgate, financeiro, laboratório, teste…) só entram quando a pessoa pede, e sempre em grupo à parte.
 *
 * SOMENTE LEITURA nesta versão: nada aqui liga, desliga ou grava. O estado vem do servidor já calculado pela mesma regra da tela por unidade;
 * a lógica de contar e filtrar mora em `lib/automacoes-rede-logica.ts` (testada).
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
import { api, type VisaoDaRedeBruta } from '../lib/api';
import {
  SEM_FILTROS,
  avisoDeAuxiliares,
  celulasVisiveis,
  decodificar,
  ehForaDaChave,
  haQuanto,
  idadeMs,
  mudouNaJanela,
  nomeCurto,
  ordenarLista,
  papelSemData,
  papelVencido,
  passa,
  placarDaRede,
  resumoDe,
  rotuloDaCelula,
  type AutomacaoRede,
  type CelulaRede,
  type EstadoRede,
  type Filtros,
  type Janela,
} from '../lib/automacoes-rede-logica';

const RISCO: Record<string, { rotulo: string; explica: string; Icone: typeof PiGearSixBold; ordem: number }> = {
  'move-cartao': { rotulo: 'Move cartão', explica: 'Muda a etapa do cartão no Kommo sem ninguém arrastar.', Icone: PiArrowsLeftRightBold, ordem: 0 },
  'manda-mensagem': { rotulo: 'Manda mensagem', explica: 'Manda mensagem ao paciente ou aviso à equipe (o catálogo ainda não separa os dois).', Icone: PiChatCircleDotsBold, ordem: 1 },
  'escreve-campo': { rotulo: 'Escreve campo', explica: 'Preenche campo do cartão. Erro aqui é dado errado, corrigível.', Icone: PiPencilSimpleLineBold, ordem: 2 },
  'cria-tarefa': { rotulo: 'Cria tarefa', explica: 'Põe e conclui tarefas no calendário do Kommo.', Icone: PiClipboardTextBold, ordem: 3 },
  'manda-dado-externo': { rotulo: 'Manda dado à Meta', explica: 'Envia conversões para a Meta (anúncios). O que saiu não tem como desfazer.', Icone: PiShareNetworkBold, ordem: 4 },
  comportamento: { rotulo: 'Muda comportamento da Sofia', explica: 'Não move nem escreve nada: muda como a Sofia responde ou quanto ela gasta.', Icone: PiGearSixBold, ordem: 5 },
};

/** Tipo de risco que o catálogo ganhar amanhã e esta tela ainda não conhece: aparece com o nome cru, no fim, em vez de quebrar a tela inteira. */
const riscoDe = (risco: string) =>
  RISCO[risco] ?? { rotulo: risco || 'Sem tipo', explica: 'Tipo novo no catálogo, ainda sem descrição nesta tela.', Icone: PiGearSixBold, ordem: 99 };

const ESTADO: Record<EstadoRede, { rotulo: string; frase: string; cor: string; ponto: string }> = {
  ligado: { rotulo: 'Ligada', frase: 'ligada em', cor: 'text-emerald-300', ponto: 'bg-emerald-400' },
  seco: { rotulo: 'No papel', frase: 'no papel em', cor: 'text-amber-300', ponto: 'bg-amber-400' },
  desligado: { rotulo: 'Desligada', frase: 'desligada em', cor: 'text-zinc-300', ponto: 'bg-zinc-500' },
};

/** «Fora» (regra do código: a chave nunca liga ali) não é «desligada»: ninguém escolheu desligar. Tem faixa própria. */
const NAO_SE_APLICA = { rotulo: 'Não se aplica', cor: 'text-zinc-400', ponto: 'bg-zinc-600' };

const quando = (iso: string) => new Date(iso).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });

// ── peças de tela ────────────────────────────────────────────────────────────────────────────────────────────────────

const FOCO = 'focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-400';

function Selo({ risco }: { risco: string }) {
  const { rotulo, explica, Icone } = riscoDe(risco);
  return (
    <span title={explica} className="inline-flex items-center gap-1 rounded-md border border-zinc-700 px-1.5 py-0.5 text-[11px] leading-none text-zinc-300">
      <Icone aria-hidden className="shrink-0 text-zinc-400" />
      {rotulo}
    </span>
  );
}

/** «ligada em 3 · no papel em 2 · desligada em 14 · não se aplica em 1» — só das unidades visíveis; a cor diz o estado, a palavra também (nunca só cor). */
function Placar({ cs, agora, aviso }: { cs: CelulaRede[]; agora: number; aviso: string | null }) {
  const r = resumoDe(cs);
  const vencidas = cs.filter((c) => papelVencido(c, agora)).length;
  const semData = cs.filter(papelSemData).length;
  return (
    <span className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs tabular-nums">
      {(['ligado', 'seco', 'desligado'] as const).map((e) => (
        <span key={e} className={`inline-flex items-center gap-1.5 ${r[e] === 0 ? 'text-zinc-500' : ESTADO[e].cor}`}>
          <span aria-hidden className={`size-1.5 rounded-full ${r[e] === 0 ? 'bg-zinc-700' : ESTADO[e].ponto}`} />
          {ESTADO[e].frase} <strong className="font-semibold">{r[e]}</strong>
        </span>
      ))}
      {r.naoSeAplica > 0 && (
        <span className="inline-flex items-center gap-1.5 text-zinc-400" title="Esta chave não existe nessas unidades (regra do código): não é o mesmo que estar desligada.">
          <span aria-hidden className={`size-1.5 rounded-full ${NAO_SE_APLICA.ponto}`} />
          não se aplica em <strong className="font-semibold">{r.naoSeAplica}</strong>
        </span>
      )}
      {aviso && (
        <span
          className="inline-flex items-center rounded bg-emerald-500/10 px-1.5 py-0.5 font-medium text-emerald-300 ring-1 ring-emerald-500/30"
          title="Nas clínicas não está ligada; numa conta auxiliar (resgate, financeiro, laboratório…) está. Marque «Incluir contas auxiliares» para ver qual."
        >
          {aviso}
        </span>
      )}
      {vencidas > 0 && (
        <span className="inline-flex items-center gap-1 rounded bg-amber-500/15 px-1.5 py-0.5 font-medium text-amber-200 ring-1 ring-amber-500/40">
          <PiWarningBold aria-hidden /> papel vencido em {vencidas}
        </span>
      )}
      {semData > 0 && (
        <span className="inline-flex items-center rounded px-1.5 py-0.5 text-zinc-300 ring-1 ring-zinc-600" title="No papel desde que nasceu (padrão do catálogo) ou pelo .env: não existe data.">
          no papel sem data em {semData}
        </span>
      )}
    </span>
  );
}

/** Uma unidade dentro de uma automação: o nome, o que vale e — quando alguém decidiu pela tela — desde quando e por quem. */
function Unidade({ nome, c, agora, janela }: { nome: string; c: CelulaRede; agora: number; janela: Janela | null }) {
  const idade = idadeMs(c, agora);
  const vencido = papelVencido(c, agora);
  const mudou = janela ? mudouNaJanela(c, janela, agora) : false;
  const semDataNoPapel = papelSemData(c);
  const origem = rotuloDaCelula(c);
  const tooltipOrigem =
    c.origem === 'ambiente'
      ? 'Ninguém decidiu pela tela: esta unidade está na lista da variável de ambiente do servidor (.env). Por isso não existe data.'
      : c.origem === 'fora'
        ? 'Esta unidade está fora desta automação por regra do código: ela nunca liga aqui.'
        : c.origem === 'banco'
          ? 'Alguém decidiu pela tela, mas a data não veio: a decisão mudou (ou voltou ao padrão) enquanto o servidor lia. Clique em «Atualizar».'
          : 'Ninguém decidiu pela tela: vale o padrão do catálogo. Por isso não existe data.';
  return (
    <li
      className={`rounded-lg border px-3 py-2 ${
        vencido ? 'border-amber-500/50 bg-amber-500/10' : mudou ? 'border-sky-500/40 bg-sky-500/5' : semDataNoPapel ? 'border-dashed border-zinc-600 bg-zinc-950/40' : 'border-zinc-800 bg-zinc-950/40'
      }`}
    >
      <div className="flex flex-wrap items-baseline justify-between gap-x-2 gap-y-0.5">
        <span className="min-w-0 truncate text-sm font-medium text-zinc-100" title={nome}>
          {nomeCurto(nome)}
        </span>
        {c.origem === 'banco' && idade !== null ? (
          <span className={`shrink-0 text-xs tabular-nums ${vencido ? 'font-semibold text-amber-200' : 'text-zinc-300'}`} title={c.atualizadoEm ? quando(c.atualizadoEm) : undefined}>
            {c.estado === 'seco' ? `no papel ${haQuanto(idade)}` : haQuanto(idade)}
          </span>
        ) : (
          <span className="shrink-0 text-[11px] text-zinc-400" title={tooltipOrigem}>
            {origem}
          </span>
        )}
      </div>
      {(vencido || c.origem === 'banco' || semDataNoPapel) && c.origem !== 'fora' && (
        <p className="mt-0.5 flex flex-wrap items-center gap-x-2 text-[11px] text-zinc-400">
          {vencido && (
            <span className="inline-flex items-center gap-1 font-medium text-amber-200">
              <PiWarningBold aria-hidden /> papel vencido
            </span>
          )}
          {semDataNoPapel && <span>no papel, sem data</span>}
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

/** Mais antigas primeiro no papel (é onde esquecem); nas outras, quem mudou por último vem antes; sem data por último. */
function ordenarCelulas(estado: EstadoRede, cs: CelulaRede[], nomes: Map<string, string>): CelulaRede[] {
  const t = (c: CelulaRede) => (c.atualizadoEm ? new Date(c.atualizadoEm).getTime() : null);
  return [...cs].sort((x, y) => {
    const tx = t(x);
    const ty = t(y);
    if (tx !== null && ty !== null && tx !== ty) return estado === 'seco' ? tx - ty : ty - tx;
    if ((tx === null) !== (ty === null)) return tx === null ? 1 : -1; // quem tem data vem antes de quem é padrão
    return (nomes.get(x.slug) ?? x.slug).localeCompare(nomes.get(y.slug) ?? y.slug, 'pt-BR');
  });
}

/** As faixas de estado de um conjunto de unidades (ligada / no papel / desligada / não se aplica). */
function GruposDeEstado({ cs, nomes, agora, janela, rotulo }: { cs: CelulaRede[]; nomes: Map<string, string>; agora: number; janela: Janela | null; rotulo: string }) {
  const faixas: Array<{ chave: string; estado: EstadoRede; cels: CelulaRede[]; visual: { rotulo: string; cor: string; ponto: string } }> = [
    { chave: 'ligado', estado: 'ligado', cels: cs.filter((c) => c.estado === 'ligado'), visual: ESTADO.ligado },
    { chave: 'seco', estado: 'seco', cels: cs.filter((c) => c.estado === 'seco'), visual: ESTADO.seco },
    { chave: 'desligado', estado: 'desligado', cels: cs.filter((c) => c.estado === 'desligado' && !ehForaDaChave(c)), visual: ESTADO.desligado },
    { chave: 'fora', estado: 'desligado', cels: cs.filter(ehForaDaChave), visual: NAO_SE_APLICA },
  ];
  return (
    <>
      {faixas.map(({ chave, estado, cels, visual }) => {
        if (cels.length === 0) return null;
        const doEstado = ordenarCelulas(estado, cels, nomes);
        return (
          <section key={chave} aria-label={`${rotulo}: ${visual.rotulo} em ${doEstado.length}`}>
            <h4 className={`mb-2 flex items-center gap-2 text-xs font-semibold uppercase tracking-wide ${visual.cor}`}>
              <span aria-hidden className={`size-2 rounded-full ${visual.ponto}`} />
              {visual.rotulo} em <span className="tabular-nums">{doEstado.length}</span>
            </h4>
            <ul className="grid grid-cols-[repeat(auto-fill,minmax(min(15rem,100%),1fr))] gap-2">
              {doEstado.map((c) => (
                <Unidade key={c.slug} nome={nomes.get(c.slug) ?? c.slug} c={c} agora={agora} janela={janela} />
              ))}
            </ul>
          </section>
        );
      })}
    </>
  );
}

/** O que cada filtro de papel/mudança mostra SEM abrir a linha: quem, quando. */
function ResumoDoFiltro({ cs, f, agora, nomes }: { cs: CelulaRede[]; f: Filtros; agora: number; nomes: Map<string, string> }) {
  let titulo: string | null = null;
  let itens: CelulaRede[] = [];
  if (f.janela) {
    const j = f.janela;
    titulo = j === 'hoje' ? 'Mudou hoje' : 'Mudou em 7 dias';
    itens = cs.filter((c) => mudouNaJanela(c, j, agora)).sort((x, y) => new Date(y.atualizadoEm!).getTime() - new Date(x.atualizadoEm!).getTime());
  } else if (f.estado === 'papel') {
    titulo = f.papel === 'semData' ? 'No papel, sem data' : f.papel === 'vencido' ? 'Papel vencido' : 'No papel';
    const doPapel = cs.filter((c) => c.estado === 'seco');
    itens = ordenarCelulas('seco', f.papel === 'vencido' ? doPapel.filter((c) => papelVencido(c, agora)) : f.papel === 'semData' ? doPapel.filter(papelSemData) : doPapel, nomes);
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
            <span className={vencido ? 'font-medium text-amber-200' : ''}>{nomeCurto(nomes.get(c.slug) ?? c.slug)}</span>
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
                {idade !== null ? haQuanto(idade) : (rotuloDaCelula(c) ?? '')}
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

function Linha({ a, f, agora, nomes, incluirAuxiliares }: { a: AutomacaoRede; f: Filtros; agora: number; nomes: Map<string, string>; incluirAuxiliares: boolean }) {
  const [aberta, setAberta] = useState(false);
  const idPainel = `rede-${a.id}`;
  const clinicas = a.porUnidade.filter((c) => c.tipo === 'clinica');
  const auxiliares = a.porUnidade.filter((c) => c.tipo === 'auxiliar');
  const visiveis = celulasVisiveis(a, incluirAuxiliares);

  return (
    <li className="border-b border-zinc-800/70 last:border-b-0">
      <button
        type="button"
        onClick={() => setAberta((v) => !v)}
        aria-expanded={aberta}
        aria-controls={aberta ? idPainel : undefined}
        className={`flex min-h-11 w-full items-start gap-3 px-4 py-3.5 text-left transition hover:bg-zinc-800/30 ${FOCO}`}
      >
        <PiCaretDownBold aria-hidden className={`mt-1 shrink-0 text-zinc-400 transition ${aberta ? 'rotate-180' : ''}`} />
        <span className="min-w-0 flex-1">
          <span className="flex flex-wrap items-center gap-x-2.5 gap-y-1.5">
            <span className="font-medium text-zinc-100">{a.nome}</span>
            <Selo risco={a.risco} />
          </span>
          <span className="mt-1 block text-sm leading-relaxed text-zinc-200">{a.resumo}</span>
          <span className="mt-2 block">
            <Placar cs={visiveis} agora={agora} aviso={avisoDeAuxiliares(a, incluirAuxiliares)} />
          </span>
          {!aberta && <ResumoDoFiltro cs={visiveis} f={f} agora={agora} nomes={nomes} />}
        </span>
      </button>

      {aberta && (
        <div id={idPainel} className="space-y-4 px-4 pb-4 sm:pl-10">
          <section aria-label="Detalhe técnico" className="max-w-prose space-y-3 rounded-lg border border-zinc-800 bg-zinc-950/40 p-3">
            <h3 className="text-[11px] font-semibold uppercase tracking-wider text-zinc-400">Detalhe técnico</h3>
            <p className="text-sm leading-relaxed text-zinc-300">{a.oQueFaz}</p>
            {a.pegadinha && (
              <div className="rounded border-l-2 border-amber-500/50 bg-zinc-900/60 px-3 py-2">
                <p className="text-[11px] font-semibold uppercase tracking-wider text-zinc-400">O que ninguém te conta</p>
                <p className="mt-1 text-xs leading-relaxed text-zinc-300">{a.pegadinha}</p>
              </div>
            )}
            <p className="text-xs text-zinc-400">
              {a.temSeco ? 'Tem modo «só no papel» (decide e anota, não mexe em nada).' : 'Não tem modo «só no papel»: ou liga, ou desliga.'}
              {a.exigeSecoAntes && ' Só liga depois de rodar no papel.'}
            </p>
          </section>

          <div className="space-y-4">
            <h3 className="text-[11px] font-semibold uppercase tracking-wider text-zinc-400">
              Clínicas <span className="tabular-nums">({clinicas.length})</span>
            </h3>
            <GruposDeEstado cs={clinicas} nomes={nomes} agora={agora} janela={f.janela} rotulo="Clínicas" />
          </div>

          {incluirAuxiliares && auxiliares.length > 0 && (
            <div className="space-y-4 rounded-lg border border-dashed border-zinc-700 p-3">
              <h3 className="text-[11px] font-semibold uppercase tracking-wider text-zinc-400" title="Contas de campanha (resgate), financeiro, laboratório, teste: não são clínicas.">
                Contas auxiliares <span className="tabular-nums">({auxiliares.length})</span>
              </h3>
              <GruposDeEstado cs={auxiliares} nomes={nomes} agora={agora} janela={f.janela} rotulo="Contas auxiliares" />
            </div>
          )}
        </div>
      )}
    </li>
  );
}

function Chip({ ativo, onClick, children, title }: { ativo: boolean; onClick: () => void; children: React.ReactNode; title?: string }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={ativo}
      title={title}
      className={`min-h-10 rounded-lg px-3 py-1.5 text-xs font-medium transition sm:min-h-9 ${FOCO} ${
        ativo ? 'bg-zinc-100 text-zinc-900' : 'bg-zinc-900 text-zinc-300 ring-1 ring-zinc-700 hover:bg-zinc-800'
      }`}
    >
      {children}
    </button>
  );
}

export function AutomacoesRede() {
  const [visao, setVisao] = useState<VisaoDaRedeBruta | null>(null);
  const [carregando, setCarregando] = useState(true);
  const [erro, setErro] = useState<string | null>(null);
  const [f, setF] = useState<Filtros>(SEM_FILTROS);
  const [incluirAuxiliares, setIncluirAuxiliares] = useState(false);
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

  // «há 3 h» e o papel vencido envelhecem com a tela aberta: o relógio anda a cada minuto, SEM refazer a chamada ao servidor (isso é o «Atualizar»)
  useEffect(() => {
    const t = setInterval(() => setAgora(Date.now()), 60_000);
    return () => clearInterval(t);
  }, []);

  const nomes = useMemo(() => new Map((visao?.unidades ?? []).map((u) => [u.slug, u.nome])), [visao]);
  const todas = useMemo(() => (visao ? decodificar(visao) : []), [visao]);
  const nClinicas = visao?.unidades.filter((u) => u.tipo === 'clinica').length ?? 0;
  const nAuxiliares = (visao?.unidades.length ?? 0) - nClinicas;

  const placar = useMemo(() => placarDaRede(todas, agora, incluirAuxiliares), [todas, agora, incluirAuxiliares]);

  const visiveis = useMemo(
    () => ordenarLista(
      todas.filter((a) => passa(a, f, agora, incluirAuxiliares)),
      f,
      agora,
      incluirAuxiliares,
    ),
    [todas, f, agora, incluirAuxiliares],
  );

  const achatada = f.janela !== null || f.estado === 'papel';
  const filtrando = f.busca.trim() !== '' || f.estado !== 'todas' || f.janela !== null || f.soMensagem;
  const set = (p: Partial<Filtros>) => setF((a) => ({ ...a, ...p }));
  const limpar = () => setF(SEM_FILTROS);

  // os tipos de risco que aparecem, na ordem conhecida; um tipo novo no catálogo vai para o fim com o nome cru
  const riscos = useMemo(() => [...new Set(visiveis.map((a) => a.risco))].sort((x, y) => riscoDe(x).ordem - riscoDe(y).ordem || x.localeCompare(y)), [visiveis]);

  return (
    <div className="flex-1 overflow-y-auto">
      <div className="mx-auto max-w-4xl px-4 py-6 sm:px-6">
        <header className="mb-5">
          <h1 className="text-xl font-semibold text-zinc-100">Automações da rede</h1>
          <p className="mt-1.5 max-w-2xl text-sm leading-relaxed text-zinc-400">
            Cada chave, o que ela faz e onde está: ligada, só no papel ou desligada, nas clínicas de uma vez. Só leitura — para ligar ou desligar,
            use <strong className="text-zinc-200">Esta unidade</strong>.
          </p>
          {visao && (
            <p className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs tabular-nums text-zinc-400">
              <span>
                {todas.length} automações · {nClinicas} {nClinicas === 1 ? 'clínica' : 'clínicas'} · {nAuxiliares} {nAuxiliares === 1 ? 'conta auxiliar' : 'contas auxiliares'} · lido às{' '}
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
              <div className="mb-3 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-amber-500/40 bg-amber-500/10 px-4 py-3">
                <p className="flex items-start gap-2 text-sm leading-relaxed text-amber-100">
                  <PiWarningBold aria-hidden className="mt-0.5 shrink-0 text-amber-300" />
                  <span>
                    <strong className="tabular-nums">{placar.vencidas}</strong> {placar.vencidas === 1 ? 'chave está' : 'chaves estão'} no papel há mais de 1 dia
                    ({placar.vencidasCelulas} {placar.vencidasCelulas === 1 ? 'combinação' : 'combinações'} chave × unidade): alguém pôs no papel pela tela e não voltou.
                  </span>
                </p>
                <button
                  type="button"
                  onClick={() => set({ estado: 'papel', papel: 'vencido', janela: null })}
                  className={`min-h-10 rounded-md bg-amber-500/20 px-3 text-xs font-medium text-amber-100 ring-1 ring-amber-500/50 hover:bg-amber-500/30 sm:min-h-9 ${FOCO}`}
                >
                  Ver só as vencidas
                </button>
              </div>
            )}
            {placar.semData > 0 && (
              <div className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-zinc-700 bg-zinc-900/60 px-4 py-3">
                <p className="text-sm leading-relaxed text-zinc-200">
                  <strong className="tabular-nums">{placar.semData}</strong> {placar.semData === 1 ? 'chave está' : 'chaves estão'} no papel por padrão, sem data
                  ({placar.semDataCelulas} {placar.semDataCelulas === 1 ? 'combinação' : 'combinações'} chave × unidade): nasceram no papel (ou vêm do .env) e ninguém gravou nada. Não é «esquecida»
                  — é «nunca foi ligada».
                </p>
                <button
                  type="button"
                  onClick={() => set({ estado: 'papel', papel: 'semData', janela: null })}
                  className={`min-h-10 rounded-md px-3 text-xs font-medium text-zinc-100 ring-1 ring-zinc-500 hover:bg-zinc-800 sm:min-h-9 ${FOCO}`}
                >
                  Ver só as sem data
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
                <Chip ativo={f.estado === 'ligadas'} onClick={() => set({ estado: f.estado === 'ligadas' ? 'todas' : 'ligadas', papel: 'todos' })}>
                  Ligadas <span className="tabular-nums opacity-70">{placar.ligadas}</span>
                </Chip>
                <Chip ativo={f.estado === 'papel'} onClick={() => set({ estado: f.estado === 'papel' ? 'todas' : 'papel', papel: 'todos' })}>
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
              </div>

              {f.estado === 'papel' && (
                <div className="flex flex-wrap items-center gap-2" role="group" aria-label="Que tipo de papel">
                  <span className="text-xs text-zinc-400">No papel:</span>
                  <Chip ativo={f.papel === 'vencido'} onClick={() => set({ papel: f.papel === 'vencido' ? 'todos' : 'vencido' })} title="Com data: alguém pôs no papel pela tela há mais de 1 dia.">
                    Vencido, com data (&gt; 1 dia) <span className="tabular-nums opacity-70">{placar.vencidas}</span>
                  </Chip>
                  <Chip ativo={f.papel === 'semData'} onClick={() => set({ papel: f.papel === 'semData' ? 'todos' : 'semData' })} title="Sem data: nasceu no papel pelo padrão, ou vem do .env.">
                    Por padrão, sem data <span className="tabular-nums opacity-70">{placar.semData}</span>
                  </Chip>
                </div>
              )}

              <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                <Chip
                  ativo={incluirAuxiliares}
                  onClick={() => setIncluirAuxiliares((v) => !v)}
                  title="Contas de campanha (resgate), financeiro, laboratório, teste: não são clínicas. Ficam de fora das contas; ligadas aqui, aparecem em grupo separado."
                >
                  Incluir contas auxiliares <span className="tabular-nums opacity-70">({nAuxiliares})</span>
                </Chip>
                <span className="text-xs text-zinc-400">{incluirAuxiliares ? 'Contando clínicas e contas auxiliares.' : `Contando só as ${nClinicas} clínicas.`}</span>
              </div>

              <p className="max-w-prose text-xs leading-relaxed text-zinc-400">
                Como ler as datas: «Mudou hoje / em 7 dias» só enxerga o que foi gravado pela tela — quem voltou ao padrão (a seta «devolver ao .env») apaga a linha e
                não aparece. E «no papel há N dias» conta da <em>última</em> gravação desta chave nesta unidade, não do primeiro dia em que ela foi pro papel.
              </p>

              <p className="text-xs tabular-nums text-zinc-400" aria-live="polite">
                Mostrando {visiveis.length} de {todas.length}
                {filtrando && (
                  <>
                    {' · '}
                    <button type="button" onClick={limpar} className={`rounded underline underline-offset-2 hover:text-zinc-200 ${FOCO}`}>
                      limpar filtros
                    </button>
                  </>
                )}
              </p>
            </div>

            {visiveis.length === 0 && (
              <div className="rounded-xl border border-dashed border-zinc-700 px-4 py-10 text-center text-sm text-zinc-300">
                <p>Nenhuma automação com esses filtros.</p>
                <button type="button" onClick={limpar} className={`mt-3 min-h-10 rounded-md px-3 text-xs font-medium text-zinc-100 ring-1 ring-zinc-600 hover:bg-zinc-800 ${FOCO}`}>
                  Limpar filtros
                </button>
              </div>
            )}

            {visiveis.length > 0 && achatada && (
              <ul className="overflow-hidden rounded-xl border border-zinc-800 bg-zinc-900/40">
                {visiveis.map((a) => (
                  <Linha key={a.id} a={a} f={f} agora={agora} nomes={nomes} incluirAuxiliares={incluirAuxiliares} />
                ))}
              </ul>
            )}

            {visiveis.length > 0 &&
              !achatada &&
              riscos.map((risco) => {
                const doGrupo = visiveis.filter((a) => a.risco === risco);
                const { rotulo, explica, Icone } = riscoDe(risco);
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
                        <Linha key={a.id} a={a} f={f} agora={agora} nomes={nomes} incluirAuxiliares={incluirAuxiliares} />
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
