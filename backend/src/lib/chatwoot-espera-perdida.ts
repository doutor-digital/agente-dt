/**
 * «Espera perdida» (10/12/2026): a Sofia do CRM atende a mensagem do paciente que ficou sem rodada porque o servidor trocou (deploy) ou caiu DENTRO da espera de 60 s.
 *
 * Por que existe: ao chegar uma mensagem, `aoChegar` (chatwoot-ia.ts) põe a etiqueta `sofia-atendendo` e agenda a rodada para daqui a `ESPERA_SOFIA_MS` (60 s). Esse agendamento é um
 * `setTimeout` na memória do processo (`mem.esperas`); o desligamento do servidor espera os turnos de IA em andamento, não esses timers. Se o processo morre dentro dos 60 s, a rodada
 * nunca roda: nenhuma linha em `sofia_evento`, nenhuma em `sofia_mensagem`, nenhuma nota, e a etiqueta `sofia-atendendo` FICA dizendo que a Sofia está atendendo. Caso medido: conversa 2857 da
 * caixa 10 (Parauapebas), 09/12/2026 21:26 UTC — o contêiner antigo recebeu o webhook (etiqueta às 21:26:25), o novo subiu às 21:26:22 e só passou a ouvir às 21:26:28; o paciente ficou 6 h sem
 * resposta. A retomada (`chatwoot-sofia-retomada.ts`) não pega este caso por construção: só olha conversa cuja última decisão em `sofia_evento` é um silêncio da lista, e aqui não há linha nenhuma.
 * A morte do contêiner antigo é INFERÊNCIA dos horários (o log dele já não existe).
 *
 * O QUE FAZ: a cada varredura, nas caixas em que a Sofia atende (`chatwoot-ia`, estado `ligado`, e só onde o «Sofia atendendo» está ativo), lista as conversas com a etiqueta
 * `sofia-atendendo` e entrega ao MESMO caminho que o timer de 60 s dispararia (`rodarSofia`, com as portas e a memória da conta que o receptor do Chatwoot usa: pausa, atendente que assumiu,
 * cartão no Kommo, modo seco, horário da IA, teto do dia… tudo o que a rodada normal já confere). Nenhum caminho de resposta novo, nenhuma chave nova de automação, o tempo de 60 s não muda.
 *
 * É CANDIDATA a conversa com a etiqueta cuja última mensagem PÚBLICA é do paciente, com idade entre 2 e 15 min, sem rodada neste processo (`mem.emAndamento`) nem espera pendente nele
 * (`mem.esperas`: o timer cuida), sem nenhuma linha em `sofia_evento` ou `sofia_mensagem` depois da mensagem (qualquer processo que tenha rodado deixa uma) e sem motivo para a Sofia calar
 * (`motivoDeNaoResponder`: pausa da IA, equipe que assumiu, interno, tratamento, grupo).
 *
 * POR QUE NÃO RESPONDE EM DOBRO:
 *  - contêiner antigo VIVO: o timer dele dispara em 60 s e a rodada dele deixa uma saída pública (a conversa deixa de ser candidata) ou uma linha no Registro. A varredura só olha mensagem com 2 min ou mais:
 *    medido em produção (183 respostas em 14 dias), do último recado do paciente até a resposta levou p50 63,8 s, p90 67,6 s, p99 86,8 s, máximo 98,4 s — 120 s cobre o máximo medido com folga. No MESMO processo
 *    do timer, `mem.esperas` e `mem.emAndamento` seguram.
 *  - no deploy normal (`start-first`) a varredura do processo novo nem existe enquanto o antigo vive: só o líder dos workers varre, o lease só é solto no FIM do desligamento do antigo e a 1ª varredura do novo
 *    é 2 min depois de ele assumir. O desligamento do antigo também PARA a varredura dele no começo (server.ts), antes da drenagem.
 *  - duas varreduras seguidas (ou dois líderes): a marca `espera-perdida` é gravada ANTES da rodada, dentro de uma transação com `pg_advisory_xact_lock` por (unidade, conversa), e a
 *    própria marca é uma linha «depois da mensagem»: a segunda varredura não é mais candidata.
 *  - webhook no meio: a mensagem nova entra no `aoChegar` (timer de 60 s em `mem.esperas`); a rodada da varredura relê as mensagens ao começar (já a inclui) ou, se já estava pensando, descarta a
 *    resposta no fim (`mudou`); o timer depois só acha a última fala NOSSA e não responde (a decisão `equipe-respondeu` fica no Registro).
 *  LIMITE DECLARADO: só em estado ANORMAL — dois processos vivos e líderes por mais de 2 min (lease sem banco, processo antigo que não sai) — uma rodada do OUTRO processo que dure mais que o máximo
 *  medido não é vista por esta varredura; a barreira que sobra é a releitura do fim da rodada (`mudou`), que tem uma janela curta entre reler e enviar.
 *
 * Passou de 15 min: NÃO responde (resposta velha é pior que nenhuma). Registra UMA vez por mensagem (`espera-perdida` / `velha-demais`, também em `sofia_evento`) e deixa o resto para o aviso de demora
 * à equipe (`chatwoot-demora-equipe`).
 *
 * TRAVAS: no máximo 5 conversas atendidas por varredura (as mais antigas primeiro) e 40 lidas; só o processo que lidera os workers varre (conferido antes de cada marca); leitura do Chatwoot ou do
 * Registro que falha = não age (calar é o lado seguro); `catch` na varredura inteira. A marca vem ANTES da rodada, como a da retomada: se o processo cair entre a marca e a resposta, aquela mensagem não é
 * atendida de novo por aqui — é o preço de nunca mandar duas vezes. A marca guarda só o id da mensagem, a idade e a caixa: nunca telefone, nome nem texto do paciente.
 * NÃO COBRE: processo que morre e não volta em 15 min; anexo sem texto (a rodada vê `[anexo]`); áudio que ninguém transcreveu (fica de fora e, passados 15 min, vira «velha demais»).
 */
import { logger } from './logger.js';
import { ETIQUETA_SOFIA_ATENDENDO } from './chatwoot-sofia-atendendo.js';
import { motivoDeNaoResponder } from './chatwoot-sofia.js';
import { ultimaPublicaDoPaciente } from './chatwoot-sofia-parou.js';
import { sofiaSoEquipeNaCaixa } from './chatwoot-unidades.js';
import { ESPERA_SOFIA_MS, falasDaConversa, type Desfecho, type MemoriaDaIa, type MensagemDoPaciente, type PortasDaIa } from './chatwoot-ia.js';

export const ID_ESPERA_PERDIDA = 'chatwoot-espera-perdida';
/** `sofia_evento.tipo` das marcas desta varredura (a tela do Registro, o painel e a vigia «Sofia parou» não as usam) */
export const TIPO_DA_ESPERA_PERDIDA = 'espera-perdida';
export const NOME_ATENDIDA = 'atendida';
export const NOME_VELHA_DEMAIS = 'velha-demais';

/** o timer de 60 s já teve a sua chance e a rodada, tempo de acabar (60 s de espera + 60 s de folga) */
export const IDADE_MINIMA_MS = 2 * 60_000;
/** passou disto, resposta é pior que nenhuma */
export const IDADE_MAXIMA_MS = 15 * 60_000;
/**
 * A rodada desta mensagem só roda DEPOIS do timer de 60 s; uma linha do Registro mais nova que a mensagem mas anterior a isto é de uma rodada ANTERIOR que ainda estava pensando quando o
 * paciente escreveu (termina em `mudou`, ou grava a resposta da fala velha): não prova que a espera DESTA mensagem foi cumprida. 10 s a menos que o timer cobrem o arredondamento do `created_at`
 * (segundos) e o relógio. LIMITE: uma rodada anterior que ainda esteja pensando 50 s depois da mensagem seguinte tira a conversa da lista.
 */
export const FOLGA_DA_RODADA_ANTERIOR_MS = ESPERA_SOFIA_MS - 10_000;
/** conversas ATENDIDAS por varredura */
export const POR_VARREDURA = 5;
/** conversas lidas (mensagens) por varredura */
export const LEITURAS_POR_VARREDURA = 40;
/** quanto tempo uma conversa lida e sem nada a fazer (mesma atividade no Chatwoot) fica sem ser relida */
export const MEMORIA_DO_DESCARTE_MS = 10 * 60_000;
/** o que depende da conversa (pausa, etiqueta) e pode mudar sem mexer na atividade: memória curta, só para não reler a conversa a cada varredura */
export const MEMORIA_DO_QUE_MUDA_MS = 4 * 60_000;

export interface UnidadeDaEspera {
  slug: string;
  /** as caixas em que a Sofia atende (`caixasDaAutomacao('chatwoot-ia')`) */
  caixas: ReadonlySet<number>;
}

/** O que a varredura usa da conta do Chatwoot da unidade: as MESMAS portas e a MESMA memória que o receptor de eventos usa. */
export interface ContaDaEspera {
  portas: PortasDaIa;
  mem: MemoriaDaIa;
}

export type ResultadoDaMarca = 'gravada' | 'ja-houve';

export interface DepsDaEsperaPerdida {
  agora(): number;
  unidades(): UnidadeDaEspera[];
  /** a conta do Chatwoot da unidade; null = conta que o servidor não conhece (nunca cai na conta de outra clínica) */
  conta(slug: string): ContaDaEspera | null;
  /** há linha em `sofia_evento` ou `sofia_mensagem` desta conversa depois de `desde`? LANÇA se o banco falhar (então não se age) */
  houveRodadaDepois(slug: string, conversa: number, desde: Date): Promise<boolean>;
  /**
   * Grava a marca ATOMICAMENTE entre processos (o real faz dentro de uma transação com `pg_advisory_xact_lock`): confere de novo se há linha depois de `desde` e só então grava.
   * `gravada` = pode agir; `ja-houve` = outro processo (ou outra varredura) chegou antes. LANÇA se o banco falhar (e então não se age).
   */
  marcar(m: { slug: string; conversa: number; nome: string; detalhe: string; desde: Date }): Promise<ResultadoDaMarca>;
  /** este processo ainda lidera os workers? (conferido antes de cada marca) */
  lider(): Promise<boolean>;
  /** a rodada normal da Sofia (`rodarSofia`) */
  rodar(m: MensagemDoPaciente, conta: ContaDaEspera): Promise<Desfecho>;
  /** o servidor está saindo (ou perdeu a liderança): nenhuma conversa nova é marcada nem atendida; a que já está rodando termina */
  parando?(): boolean;
}

export interface ResumoDaEspera {
  /** conversas com a etiqueta, nas caixas varridas */
  candidatas: number;
  /** conversas cujas mensagens foram lidas */
  lidas: number;
  /** rodadas entregues à Sofia */
  atendidas: number;
  /** «velha demais» registradas (sem responder) */
  velhas: number;
  /** por que as outras não foram atendidas: motivo → quantas */
  puladas: Record<string, number>;
  /** desfecho de cada rodada entregue (só o nome do desfecho) */
  desfechos: string[];
}

/** `slug|conversa|atividade` → até quando não precisa ser relida (nada a fazer enquanto a conversa não mexer) */
const descartadas = new Map<string, number>();
export const esquecerDescartesDaEspera = (): void => descartadas.clear();

/** Uma varredura. Nunca lança. */
export async function varrerEsperaPerdida(deps: DepsDaEsperaPerdida): Promise<ResumoDaEspera> {
  const r: ResumoDaEspera = { candidatas: 0, lidas: 0, atendidas: 0, velhas: 0, puladas: {}, desfechos: [] };
  const pular = (motivo: string) => void (r.puladas[motivo] = (r.puladas[motivo] ?? 0) + 1);
  try {
    interface Candidata {
      slug: string;
      caixa: number;
      conversa: number;
      atividade: number;
      conta: ContaDaEspera;
    }
    const candidatas: Candidata[] = [];
    for (const u of deps.unidades()) {
      const conta = deps.conta(u.slug);
      if (!conta) {
        pular('sem-conta');
        continue;
      }
      const { portas } = conta;
      // a etiqueta só vale onde o «Sofia atendendo» está ativo (robô configurado e recurso ligado) e a Sofia está LIGADA: no seco ela nem põe a etiqueta
      if (!portas.conversasComAEtiqueta || portas.atendimentoAtivo !== true || portas.estado(u.slug) !== 'ligado') {
        pular('sofia-nao-atende-aqui');
        continue;
      }
      for (const caixa of u.caixas) {
        try {
          for (const c of await portas.conversasComAEtiqueta(caixa, ETIQUETA_SOFIA_ATENDENDO)) candidatas.push({ slug: u.slug, caixa, conversa: c.id, atividade: c.atividade, conta });
        } catch (err) {
          logger.warn({ err: String(err), caixa, unit: u.slug }, `${ID_ESPERA_PERDIDA}: não consegui listar as conversas da caixa — nada a fazer nela nesta varredura`);
          pular('lista-falhou');
        }
      }
    }
    r.candidatas = candidatas.length;
    if (!candidatas.length) return r;
    // primeiro as que podem estar na janela de 2 a 15 min (pela última atividade da lista), a mais antiga primeiro; depois as outras (muito antigas, mais novas que 2 min ou sem atividade: 0 = o Chatwoot
    // não disse). A etiqueta fica na conversa enquanto a Sofia conversa, então logo depois de um deploy (memória de descarte vazia) as antigas já respondidas não podem gastar as leituras da perdida.
    const agoraDaLista = deps.agora();
    const naJanela = (c: Candidata) => c.atividade > 0 && agoraDaLista - c.atividade * 1000 >= IDADE_MINIMA_MS && agoraDaLista - c.atividade * 1000 <= IDADE_MAXIMA_MS;
    const chaveDaOrdem = (c: Candidata) => (naJanela(c) ? 0 : Number.MAX_SAFE_INTEGER / 2) + (c.atividade || Number.MAX_SAFE_INTEGER / 4);
    candidatas.sort((a, b) => chaveDaOrdem(a) - chaveDaOrdem(b));

    for (const c of candidatas) {
      const agora = deps.agora();
      if (deps.parando?.()) {
        pular('parando');
        break;
      }
      if (r.atendidas >= POR_VARREDURA) {
        pular('teto-da-varredura');
        continue;
      }
      const { portas, mem } = c.conta;
      // o timer deste processo cuida (esperas) ou a rodada já está rodando (emAndamento): nada a fazer
      if (mem.emAndamento.has(c.conversa)) {
        pular('rodada-em-andamento');
        continue;
      }
      if (mem.esperas.has(c.conversa)) {
        pular('espera-pendente');
        continue;
      }
      const descarte = `${c.slug}|${c.conversa}|${c.atividade}`;
      if (c.atividade > 0 && (descartadas.get(descarte) ?? 0) > agora) {
        pular('ja-conferida');
        continue;
      }
      const descartar = (motivo: string, por = MEMORIA_DO_DESCARTE_MS) => {
        if (descartadas.size > 5000) descartadas.clear();
        if (c.atividade > 0) descartadas.set(descarte, agora + por);
        pular(motivo);
      };
      if (r.lidas >= LEITURAS_POR_VARREDURA) {
        pular('limite-de-leituras');
        continue;
      }
      r.lidas++;
      const mensagens = await portas.mensagens(c.conversa).catch((err: unknown) => {
        logger.warn({ err: String(err), conversa: c.conversa }, `${ID_ESPERA_PERDIDA}: não consegui ler as mensagens`);
        return null;
      });
      if (!mensagens) {
        pular('leitura-falhou');
        continue;
      }
      const ultima = ultimaPublicaDoPaciente(mensagens);
      if (!ultima) {
        descartar('respondida'); // a última pública é nossa (a Sofia ou a equipe já respondeu)
        continue;
      }
      if (!ultima.em) {
        descartar('mensagem-sem-data');
        continue;
      }
      const idade = agora - ultima.em;
      if (idade < IDADE_MINIMA_MS) {
        pular('recente'); // o timer de 60 s ainda pode estar certo; vira elegível numa varredura seguinte (não decora)
        continue;
      }
      // só vale linha de uma rodada que começou DEPOIS da espera desta mensagem (ver FOLGA_DA_RODADA_ANTERIOR_MS)
      const desde = new Date(ultima.em + FOLGA_DA_RODADA_ANTERIOR_MS);
      // alguma rodada (deste ou de outro processo) já deixou linha depois da mensagem: não foi espera perdida
      let jaHouve: boolean;
      try {
        jaHouve = await deps.houveRodadaDepois(c.slug, c.conversa, desde);
      } catch (err) {
        logger.warn({ err: String(err), conversa: c.conversa, unit: c.slug }, `${ID_ESPERA_PERDIDA}: não consegui ler o Registro — não ajo`);
        pular('registro-falhou');
        continue;
      }
      if (jaHouve) {
        descartar('ja-houve-rodada');
        continue;
      }
      const idadeMin = Math.floor(idade / 60_000);
      const detalhe = `${ultima.id ?? 'sem-id'}|${idadeMin}min|cx${c.caixa}`;

      if (idade > IDADE_MAXIMA_MS) {
        // resposta velha é pior que nenhuma: só registra, UMA vez por mensagem (a própria marca é a linha «depois da mensagem» que a tira da lista)
        // (não mexe na etiqueta nem na conversa: de propósito, o aviso de demora à equipe é quem cobre este resto)
        if (!(await deps.lider().catch(() => false))) {
          pular('sem-lideranca');
          break;
        }
        let marca: ResultadoDaMarca;
        try {
          marca = await deps.marcar({ slug: c.slug, conversa: c.conversa, nome: NOME_VELHA_DEMAIS, detalhe, desde });
        } catch (err) {
          logger.warn({ err: String(err), conversa: c.conversa, unit: c.slug }, `${ID_ESPERA_PERDIDA}: não consegui gravar o registro de «velha demais»`);
          pular('marca-nao-gravou');
          continue;
        }
        if (marca !== 'gravada') {
          descartar('ja-houve-rodada'); // outro processo chegou antes: a linha dele é a que vale
          continue;
        }
        r.velhas++;
        logger.warn({ unit: c.slug, conversa: c.conversa, idadeMin, mensagem: ultima.id }, `${ID_ESPERA_PERDIDA}: velha demais — não respondo (a mensagem ficou sem rodada e já passou de ${IDADE_MAXIMA_MS / 60_000} min)`);
        descartar('velha-demais');
        continue;
      }

      // áudio que ninguém transcreveu: a rodada só veria «[áudio]» e responderia no escuro (a transcrição é feita na chegada, `aoChegar`)
      if (falasDaConversa(mensagens)?.at(-1)?.content.split('\n').includes('[áudio]')) {
        descartar('audio-sem-transcricao');
        continue;
      }
      // a conversa como está agora: a etiqueta pode ter saído, a equipe pode ter assumido (a rodada confere de novo, mas aqui nem se grava marca à toa)
      const lida = await portas.conversa(c.conversa).catch(() => null);
      if (!lida) {
        pular('leitura-falhou');
        continue;
      }
      if (!lida.etiquetas.includes(ETIQUETA_SOFIA_ATENDENDO)) {
        descartar('sem-etiqueta', MEMORIA_DO_QUE_MUDA_MS);
        continue;
      }
      if (motivoDeNaoResponder(lida)) {
        descartar('ja-tem-gente', MEMORIA_DO_QUE_MUDA_MS);
        continue;
      }
      // as leituras levaram tempo: o paciente pode ter escrito (timer novo) ou a rodada pode ter começado
      if (mem.emAndamento.has(c.conversa) || mem.esperas.has(c.conversa)) {
        pular('espera-pendente');
        continue;
      }
      if (portas.estado(c.slug) !== 'ligado') {
        pular('sofia-nao-atende-aqui');
        continue;
      }
      // a caixa foi marcada «só equipe» depois de a lista sair: nem grava a marca (a rodada calaria, e a conversa ficaria «atendida» sem ter sido)
      if (sofiaSoEquipeNaCaixa(c.caixa)) {
        pular('caixa-so-equipe');
        continue;
      }
      // só quem lidera os workers age (a varredura em andamento não sobrevive à perda do lease)
      if (!(await deps.lider().catch(() => false))) {
        pular('sem-lideranca');
        break;
      }
      let marca: ResultadoDaMarca;
      try {
        marca = await deps.marcar({ slug: c.slug, conversa: c.conversa, nome: NOME_ATENDIDA, detalhe, desde });
      } catch (err) {
        logger.warn({ err: String(err), conversa: c.conversa, unit: c.slug }, `${ID_ESPERA_PERDIDA}: não consegui gravar a marca no Registro — não atendo`);
        pular('marca-nao-gravou');
        continue;
      }
      if (marca !== 'gravada') {
        descartar('ja-houve-rodada');
        continue;
      }
      r.atendidas++;
      // `audios: []` de propósito: a transcrição já foi feita na chegada (ou a conversa nem chega aqui, acima) e refazê-la deixaria uma nota privada repetida
      const m: MensagemDoPaciente = { conversa: c.conversa, caixa: c.caixa, slug: c.slug, audios: [], ...(ultima.id ? { mensagem: ultima.id } : {}) };
      try {
        const desfecho = await deps.rodar(m, c.conta);
        // `ocupada`: o timer (ou o webhook) pegou a conversa entre a conferência e a rodada — é ele quem a atende; a rodada daqui não fez nada e não conta
        if (desfecho === 'ocupada') {
          r.atendidas--;
          pular('ocupada-depois-da-marca');
          logger.info({ unit: c.slug, conversa: c.conversa, idadeMin }, `${ID_ESPERA_PERDIDA}: a rodada normal pegou a conversa antes — nada a fazer aqui`);
          continue;
        }
        // `so-equipe`: a caixa foi marcada «só equipe» entre a conferência acima e a rodada (a rodada calou sem responder): a conversa NÃO foi atendida, e contá-la como atendida esconderia um paciente sem resposta
        if (desfecho === 'so-equipe') {
          r.atendidas--;
          pular('caixa-so-equipe');
          logger.info({ unit: c.slug, conversa: c.conversa, idadeMin }, `${ID_ESPERA_PERDIDA}: a caixa virou «só equipe» antes da rodada — a Sofia não respondeu, a equipe atende`);
          continue;
        }
        r.desfechos.push(desfecho);
        logger.info({ unit: c.slug, conversa: c.conversa, desfecho, idadeMin, mensagem: ultima.id }, `${ID_ESPERA_PERDIDA}: espera perdida — rodada entregue à Sofia`);
      } catch (err) {
        logger.warn({ err: String(err), conversa: c.conversa, unit: c.slug }, `${ID_ESPERA_PERDIDA}: a rodada entregue à Sofia falhou`);
        r.desfechos.push('erro');
      }
    }
    return r;
  } catch (err) {
    logger.warn({ err: String(err) }, `${ID_ESPERA_PERDIDA}: a varredura falhou`);
    return r;
  }
}
