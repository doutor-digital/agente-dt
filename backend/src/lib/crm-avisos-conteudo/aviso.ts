/**
 * Os avisos do CRM pelo CONTEÚDO da mensagem do paciente: ver `regras.ts` (o que cada um é) e as quatro chaves `chatwoot-aviso-*` em `lib/automacoes.ts`.
 *
 * Por que no receptor de eventos do Chatwoot (`message_created`, o mesmo da Sofia) e não num worker que varre as conversas: o gatilho É a mensagem — chegou,
 * decide na hora, sem relógio nem varredura (e sem reler a caixa inteira a cada minuto). Entre o evento e o paciente tem só: esta função, o banco e o WhatsApp.
 * Todas as portas entram por parâmetro (o teste troca tudo); as de verdade estão em `portas.ts`.
 *
 * As travas (as mesmas do `crm-demora`):
 *  - SECO (de fábrica ao ligar): decide tudo e só anota «mandaria…» em `chatwoot_regua_disparo` (regra com `~seco`, para o ligado nascer limpo). Não escreve na
 *    conversa nem no WhatsApp. (Ler a imagem pela visão e a agenda da franquia são LEITURAS: acontecem também no seco.)
 *  - UMA VEZ por episódio: a linha (caixa+conversa+regra+chave, UNIQUE) é gravada ANTES de agir. Chave: desmarcar = a consulta; os outros = o dia (fuso da unidade).
 *    O WhatsApp e a nota têm cada um a sua linha: o WhatsApp recusado tenta de novo UMA vez (na próxima mensagem do paciente) sem repetir a nota.
 *  - HORÁRIO: o WhatsApp ao grupo só sai de 8h às 20h no fuso da unidade (CRM_TAREFAS_JANELA muda). FORA dele a nota privada sai na hora e o WhatsApp fica
 *    GUARDADO na fila (linha `aviso-x-fila` pendente) e sai no 1º ciclo depois das 8h: o texto é REMONTADO no envio (o «hoje/amanhã» do dia de então) e só sai se
 *    ainda faz sentido (conversa não resolvida, equipe não respondeu, etapa ainda PERDIDO / consulta ainda de pé; ver `fila.ts`).
 *  - LGPD: o WhatsApp do GRUPO nunca leva a fala do paciente (pode ter queixa de saúde): a fala vai só na nota privada da conversa.
 *  - Nos avisos de «dia», no máximo 1 WhatsApp por conversa+regra a cada 18 h (o evento da madrugada e o das 8h30 não saem em dobro).
 *  - Nada de grupo de WhatsApp, contato `interno`, etiqueta `historico` nem caixa de histórico (fora do mapa de caixas). Mensagem com mais de 15 min de idade
 *    (importação, reenvio do webhook) não conta.
 *  - Sem grupo configurado (`CRM_DEMORA_GRUPOS`) o WhatsApp NÃO sai (o aviso é do grupo; nunca vira mensagem para um número individual): só a nota.
 *  - Teto de WhatsApp por unidade por hora (defeito não vira metralhadora).
 */
import type { Unit } from '@prisma/client';
import { logger } from '../logger.js';
import type { Estado } from '../automacoes-estado.js';
import type { ConversaLida } from '../chatwoot-porta.js';
import type { ConsultaReal } from '../chatwoot-horario-combinado.js';
import type { ResultadoDoEnvio } from '../alerta-whatsapp.js';
import { CAIXAS_REGUA } from '../chatwoot-regua.js';
import { dentroDaJanela, janelaDeEnvio } from '../crm-tarefas/regras.js';
import { diaNoFuso } from '../crm-demora/regras.js';
import {
  anexosDaMensagem,
  AUTOMACAO_DO_AVISO,
  AVISOS,
  descricaoDosAnexos,
  nomeNoGrupo,
  pediuParar,
  querDesmarcar,
  REGRA_DO_AVISO,
  textoDeComprovante,
  textoDeExame,
  textoDoGrupo,
  corpoDoAviso,
  trechoDoPaciente,
  valorEmReais,
  type Anexo,
  type Aviso,
  type DadosDoTexto,
} from './regras.js';

export const ID_AVISO = 'crm-avisos-conteudo';
/** A etapa PERDIDO, em papel (a conta pode chamá-la de outro nome; `porta.conversa` já devolve o papel). */
export const ETAPA_PERDIDO = 'Perdido';
export const SUFIXO_SECO = '~seco';
/** A linha da FILA do que caiu fora do horário: `aviso-x-fila`, modo `pendente` → `enviado` | `dispensado` | `incerto` | `falhou` (ver `fila.ts`). */
export const SUFIXO_FILA = '-fila';
/** Nos avisos de «dia», o WhatsApp não repete na mesma conversa dentro desta janela (cobre a virada da meia-noite e a fila das 8h). */
export const JANELA_DO_DIA_MS = 18 * 3600_000;
/** Mensagem mais velha que isto não gera aviso (importação de histórico, reenvio do webhook). */
export const IDADE_MAXIMA_MS = 15 * 60_000;
export const TETO_DE_WHATSAPP_POR_HORA = 20;
/** Quantos anexos de uma mesma mensagem a visão lê. */
export const MAX_ANEXOS_LIDOS = 2;
/** Teto de leituras de imagem (cada uma é uma chamada paga) por conversa por dia, por processo. */
export const MAX_LEITURAS_POR_CONVERSA_POR_DIA = 6;

/** As variáveis de ambiente de cada chave (lista de slugs ligados, no mesmo formato das outras automações). */
export const ENV_DO_AVISO: Readonly<Record<Aviso, string>> = {
  desmarcar: 'CHATWOOT_AVISO_DESMARCAR_SLUGS',
  comprovante: 'CHATWOOT_AVISO_COMPROVANTE_SLUGS',
  exame: 'CHATWOOT_AVISO_EXAME_SLUGS',
  'perdido-voltou': 'CHATWOOT_AVISO_PERDIDO_VOLTOU_SLUGS',
};

export interface EventoDoConteudo {
  conversa: number;
  caixa: number;
  slug: string;
  mensagem: number | null;
  texto: string;
  anexos: Anexo[];
  criadaEm: Date | null;
}

const numero = (v: unknown): number | null => {
  const n = Number(v);
  return Number.isInteger(n) && n > 0 ? n : null;
};

/** `message_created` de ENTRADA, pública, de uma caixa do mapa, fora de grupo → o que o paciente mandou; senão null. */
export function eventoDoConteudo(corpo: any, caixas: Readonly<Record<number, string>> = CAIXAS_REGUA): EventoDoConteudo | null {
  if (corpo?.event !== 'message_created') return null;
  if (!(corpo?.message_type === 'incoming' || corpo?.message_type === 0) || corpo?.private === true) return null;
  const conversa = numero(corpo?.conversation?.id);
  const caixa = numero(corpo?.conversation?.inbox_id ?? corpo?.inbox?.id);
  const slug = caixa ? caixas[caixa] : undefined;
  if (!conversa || !caixa || !slug) return null;
  const ident = String(corpo?.sender?.identifier ?? corpo?.conversation?.meta?.sender?.identifier ?? '');
  if (/@g\.us$/i.test(ident)) return null;
  const bruto = corpo?.created_at;
  const quando = typeof bruto === 'number' ? new Date(bruto * 1000) : typeof bruto === 'string' && bruto ? new Date(bruto) : null;
  return {
    conversa,
    caixa,
    slug,
    mensagem: numero(corpo?.id),
    texto: typeof corpo?.content === 'string' ? corpo.content : '',
    anexos: anexosDaMensagem(corpo),
    criadaEm: quando && Number.isFinite(quando.getTime()) ? quando : null,
  };
}

export interface LeituraDoAnexo {
  /** o que a visão achou */
  tipo: 'exame' | 'comprovante' | 'outro';
  /** o valor lido do comprovante, só quando a leitura em campos veio (null = não dá para afirmar) */
  valor: number | null;
}

export interface UnidadeDoAviso {
  slug: string;
  nome: string;
  fuso: string;
  unit: Unit;
}

export interface LinhaDoRegistro {
  caixa: number;
  conversationId: number;
  regra: string;
  chave: string;
}

export interface PortasDoAviso {
  estado(slug: string, aviso: Aviso): Estado;
  unidade(slug: string): Promise<UnidadeDoAviso | null>;
  conversa(id: number): Promise<ConversaLida | null>;
  /** a próxima consulta de pé na franquia (mesma fonte da `chatwoot-agenda`); null = sem consulta ou não deu para conferir */
  consultaFutura(u: UnidadeDoAviso, lida: ConversaLida, agora: Date): Promise<ConsultaReal | null>;
  /** a visão lê o anexo; null = não deu para ler */
  /** `comValor`: pede também a leitura do recibo em campos (2ª chamada, só quando é comprovante); sem ele o valor vem null */
  ler(u: UnidadeDoAviso, anexo: Anexo, opcoes: { comValor: boolean }): Promise<LeituraDoAnexo | null>;
  /** false = a linha já existia */
  registrar(l: LinhaDoRegistro & { modo: string; texto: string }): Promise<boolean>;
  desfazer(l: LinhaDoRegistro): Promise<void>;
  existe(l: LinhaDoRegistro): Promise<boolean>;
  /** já SAIU (linha do WhatsApp em modo ligado) um aviso desta regra nesta conversa, com qualquer chave, desde `desde`? */
  enviadoRecente(l: { caixa: number; conversationId: number; regra: string }, desde: Date): Promise<boolean>;
  nota(conversa: number, texto: string): Promise<void>;
  zap(grupo: string, texto: string): Promise<ResultadoDoEnvio>;
  grupo(slug: string): string | null;
  link(conversa: number): string;
  agora(): Date;
  env?: NodeJS.ProcessEnv;
}

export interface MemoriaDoAviso {
  /** `slug|hora` → WhatsApp já mandados na hora (teto) */
  zaps: Map<string, number>;
  /** `caixa|conversa|dia` → leituras de imagem já feitas (teto de custo) */
  leituras: Map<string, number>;
  /** mensagens já tratadas por este processo (o webhook pode chegar duas vezes) */
  mensagens: Set<string>;
}
export const novaMemoriaDoAviso = (): MemoriaDoAviso => ({ zaps: new Map(), leituras: new Map(), mensagens: new Set() });

export type DesfechoDoAviso =
  | { aviso: Aviso; tipo: 'seco'; texto: string }
  | { aviso: Aviso; tipo: 'enviado'; texto: string }
  | { aviso: Aviso; tipo: 'so-nota'; motivo: string; texto: string }
  | { aviso: Aviso; tipo: 'ja-tinha' }
  | { aviso: Aviso; tipo: 'nao-se-aplica'; motivo: string }
  | { aviso: Aviso; tipo: 'falhou'; motivo: string };

const msgDoErro = (e: unknown): string => String(e instanceof Error ? e.message : e).slice(0, 200);
const statusDoErro = (e: unknown): number | undefined => {
  const s = (e as { status?: number } | null)?.status;
  return typeof s === 'number' ? s : undefined;
};

interface Contexto {
  ev: EventoDoConteudo;
  u: UnidadeDoAviso;
  lida: ConversaLida;
  agora: Date;
  hoje: string;
  p: PortasDoAviso;
  mem: MemoriaDoAviso;
}

/** O que é o episódio de cada aviso: a consulta (desmarcar) ou o dia no fuso da unidade (os demais). */
const chaveDoDia = (c: Contexto): string => `dia-${c.hoje}`;

/** Grava a linha, avisa e faz (ou só anota, no seco). Cada aviso chega aqui com o texto pronto. */
async function agir(c: Contexto, aviso: Aviso, chave: string, d: DadosDoTexto): Promise<DesfechoDoAviso> {
  const { p, ev, u } = c;
  const seco = p.estado(ev.slug, aviso) === 'seco';
  const sufixo = seco ? SUFIXO_SECO : '';
  const regra = REGRA_DO_AVISO[aviso];
  const modo = seco ? 'seco' : 'ligado';
  const corpo = corpoDoAviso(d, c.hoje).join('\n'); // a NOTA (privada): leva a fala do paciente
  const link = p.link(ev.conversa);
  const texto = textoDoGrupo(u.nome, d, link, c.hoje); // o GRUPO: sem a fala do paciente (LGPD)
  const base = { caixa: ev.caixa, conversationId: ev.conversa, chave };

  // 1. a nota privada na conversa (com o mesmo conteúdo, sem cabeçalho nem link)
  const notaRegra = `${regra}-nota${sufixo}`;
  let notaNova = false;
  try {
    notaNova = await p.registrar({ ...base, regra: notaRegra, modo, texto: seco ? `mandaria a nota: ${corpo}` : corpo });
  } catch (err) {
    logger.warn({ unit: ev.slug, conversa: ev.conversa, aviso, err: msgDoErro(err) }, `${ID_AVISO}: não consegui gravar a linha da nota — não aviso (melhor perder um aviso que repetir)`);
    return { aviso, tipo: 'falhou', motivo: 'banco' };
  }
  if (notaNova && !seco) {
    try {
      await p.nota(ev.conversa, `🔔 ${corpo}`);
    } catch (err) {
      const s = statusDoErro(err);
      // recusa do CRM (4xx): não escreveu, devolve a linha; sem resposta (pode ter escrito): a linha fica
      if (s !== undefined && s >= 400 && s < 500) await p.desfazer({ ...base, regra: notaRegra }).catch(() => undefined);
      logger.warn({ unit: ev.slug, conversa: ev.conversa, aviso, status: s, err: msgDoErro(err) }, `${ID_AVISO}: não consegui deixar a nota na conversa`);
    }
  }

  // 2. o WhatsApp do grupo
  // avisos de «dia»: no máximo 1 por conversa a cada 18 h (o da madrugada que foi para a fila e o das 8h30 não saem os dois); desmarcar tem a consulta como chave
  if (!seco && aviso !== 'desmarcar') {
    // trava que não deu para conferir (banco): NÃO manda — melhor perder o WhatsApp que repetir (a nota já ficou)
    const recente = await p.enviadoRecente({ caixa: ev.caixa, conversationId: ev.conversa, regra }, new Date(c.agora.getTime() - JANELA_DO_DIA_MS)).catch(() => null);
    if (recente === null) return { aviso, tipo: 'falhou', motivo: 'banco (trava de 18 h)' };
    if (recente) return { aviso, tipo: 'ja-tinha' };
  }
  const env = p.env ?? process.env;
  const grupo = p.grupo(ev.slug);
  const dentro = dentroDaJanela(c.agora, u.fuso, janelaDeEnvio(env));
  const semZap = !grupo ? 'sem grupo de WhatsApp da unidade (CRM_DEMORA_GRUPOS)' : !dentro ? 'fora do horário (8h-20h da unidade)' : null;
  if (semZap) {
    // fora do horário, com grupo e no ligado: o WhatsApp fica GUARDADO na fila (linha pendente) e sai às 8h, se ainda fizer sentido (fila.ts)
    let guardado = false;
    if (grupo && !dentro && !seco) guardado = await p.registrar({ ...base, regra: `${regra}${SUFIXO_FILA}`, modo: 'pendente', texto: JSON.stringify({ unidade: u.nome, link, d: { ...d, trecho: '' } }) }).catch(() => false);
    if (guardado) {
      logger.info({ unit: ev.slug, conversa: ev.conversa, aviso }, `${ID_AVISO}: fora do horário — o WhatsApp fica guardado para as 8h`);
      return { aviso, tipo: 'so-nota', motivo: 'fora do horário: guardado para as 8h', texto };
    }
    if (notaNova) logger.info({ unit: ev.slug, conversa: ev.conversa, aviso, seco }, `${ID_AVISO}: ${seco ? 'SECO — ' : ''}${semZap}: o WhatsApp não sai agora${seco ? '' : ' (só a nota na conversa)'}`);
    return notaNova ? { aviso, tipo: 'so-nota', motivo: semZap, texto } : { aviso, tipo: 'ja-tinha' };
  }
  // o teto vem ANTES da linha do WhatsApp: acima dele o aviso fica só na nota, e o banco não diz que o WhatsApp saiu
  const hora = `${ev.slug}|${Math.floor(c.agora.getTime() / 3_600_000)}`;
  if (!seco && (c.mem.zaps.get(hora) ?? 0) >= TETO_DE_WHATSAPP_POR_HORA) {
    logger.warn({ unit: ev.slug, conversa: ev.conversa, aviso, teto: TETO_DE_WHATSAPP_POR_HORA }, `${ID_AVISO}: teto de WhatsApp por hora atingido — o aviso fica só na nota`);
    return { aviso, tipo: 'so-nota', motivo: 'teto por hora', texto };
  }
  const zapNovo = await p.registrar({ ...base, regra: `${regra}${sufixo}`, modo, texto: seco ? `mandaria ao grupo: ${texto}` : texto }).catch((err) => {
    logger.warn({ unit: ev.slug, conversa: ev.conversa, aviso, err: msgDoErro(err) }, `${ID_AVISO}: não consegui gravar a linha do WhatsApp — não mando`);
    return null;
  });
  if (zapNovo === null) return { aviso, tipo: 'falhou', motivo: 'banco' };
  if (!zapNovo) return { aviso, tipo: 'ja-tinha' };
  if (seco) {
    logger.info({ unit: ev.slug, conversa: ev.conversa, aviso }, `${ID_AVISO}: SECO — mandaria o aviso ao grupo (nada foi enviado)`);
    return { aviso, tipo: 'seco', texto };
  }
  c.mem.zaps.set(hora, (c.mem.zaps.get(hora) ?? 0) + 1); // conta ao tentar: sem resposta, pode ter saído
  const r = await p.zap(grupo!, texto);
  if (r === 'ok') return { aviso, tipo: 'enviado', texto };
  if (r === 'incerto') {
    logger.warn({ unit: ev.slug, conversa: ev.conversa, aviso }, `${ID_AVISO}: WhatsApp sem resposta (pode ter saído) — não repito`);
    return { aviso, tipo: 'falhou', motivo: 'sem resposta do WhatsApp (pode ter saído)' };
  }
  // recusado: não saiu. Uma nova tentativa (na próxima mensagem do paciente); a segunda recusa fecha a conta
  const primeira = await p.registrar({ ...base, regra: `${regra}-recusa${sufixo}`, modo, texto: 'WhatsApp recusado pela Evolution (1 nova tentativa permitida)' }).catch(() => false);
  if (primeira) await p.desfazer({ ...base, regra }).catch(() => undefined);
  else logger.warn({ unit: ev.slug, conversa: ev.conversa, aviso }, `${ID_AVISO}: WhatsApp recusado pela 2ª vez — desisto deste aviso`);
  return { aviso, tipo: 'falhou', motivo: 'WhatsApp recusado' };
}

const naoSeAplica = (aviso: Aviso, motivo: string): DesfechoDoAviso => ({ aviso, tipo: 'nao-se-aplica', motivo });

// ── os quatro avisos ──────────────────────────────────────────────────────────────────────────────

async function avisoDesmarcar(c: Contexto): Promise<DesfechoDoAviso> {
  const aviso: Aviso = 'desmarcar';
  if (!querDesmarcar(c.ev.texto)) return naoSeAplica(aviso, 'a fala não pede para desmarcar');
  const consulta = await c.p.consultaFutura(c.u, c.lida, c.agora);
  if (!consulta) return naoSeAplica(aviso, 'sem consulta de pé na franquia (ou não deu para conferir)');
  const chave = `consulta-${consulta.dia}T${consulta.hora}`;
  return agir(c, aviso, chave, { aviso, nome: nomeNoGrupo(c.lida.nome), trecho: trechoDoPaciente(c.ev.texto), consulta });
}

async function avisoPerdidoVoltou(c: Contexto): Promise<DesfechoDoAviso> {
  const aviso: Aviso = 'perdido-voltou';
  if (String(c.lida.attrs.etapa ?? '').trim() !== ETAPA_PERDIDO) return naoSeAplica(aviso, 'a conversa não está em PERDIDO');
  if (pediuParar(c.ev.texto)) return naoSeAplica(aviso, 'o paciente pediu para parar de receber mensagem');
  return agir(c, aviso, chaveDoDia(c), { aviso, nome: nomeNoGrupo(c.lida.nome), trecho: trechoDoPaciente(c.ev.texto) });
}

/** Comprovante e exame: o que a mensagem É, pelas palavras e (se preciso) pela visão. Uma leitura só vale os dois. */
async function avisosDeAnexo(c: Contexto, quais: readonly Aviso[]): Promise<DesfechoDoAviso[]> {
  const { ev, p } = c;
  const comAnexo = ev.anexos.length > 0;
  const nomes = ev.anexos.map((a) => a.nome).join(' ');
  const palavras = `${ev.texto} ${nomes}`;
  const queroComprovante = quais.includes('comprovante');
  const queroExame = quais.includes('exame');
  const saida: DesfechoDoAviso[] = [];

  // as palavras sozinhas decidem quando só um dos dois aparece («segue minha ressonância», «paguei»); com os dois («comprovante do exame») quem decide é a visão,
  // e sem leitura vale o comprovante (o erro mais barato: a equipe confere o extrato à toa; o contrário deixaria um sinal Pix passar batido)
  const palavraDeExame = comAnexo && textoDeExame(palavras);
  const palavraDeComprovante = textoDeComprovante(palavras, comAnexo);
  const emDuvida = palavraDeExame && palavraDeComprovante;
  let ehExame = palavraDeExame && !palavraDeComprovante;
  let ehComprovante = palavraDeComprovante && !palavraDeExame;
  let valor: number | null = null;
  let leituraDisseOutro = false;

  // a visão: só quando há anexo, o episódio ainda não foi tratado (ela custa) e as palavras não decidiram que é exame
  const tratado = new Set<Aviso>();
  if (comAnexo && !ehExame) {
    for (const a of quais) {
      const sufixo = p.estado(ev.slug, a) === 'seco' ? SUFIXO_SECO : '';
      if (await p.existe({ caixa: ev.caixa, conversationId: ev.conversa, regra: `${REGRA_DO_AVISO[a]}-nota${sufixo}`, chave: chaveDoDia(c) })) tratado.add(a);
    }
    const chaveLeitura = `${ev.caixa}|${ev.conversa}|${chaveDoDia(c)}`;
    const jaLidas = c.mem.leituras.get(chaveLeitura) ?? 0;
    if (jaLidas >= MAX_LEITURAS_POR_CONVERSA_POR_DIA) logger.warn({ unit: ev.slug, conversa: ev.conversa, teto: MAX_LEITURAS_POR_CONVERSA_POR_DIA }, `${ID_AVISO}: teto de leituras de imagem da conversa no dia — não leio mais`);
    else if (quais.some((a) => !tratado.has(a))) {
      if (c.mem.leituras.size > 5000) c.mem.leituras.clear();
      let lidas = jaLidas;
      for (const anexo of ev.anexos.slice(0, MAX_ANEXOS_LIDOS)) {
        if (lidas >= MAX_LEITURAS_POR_CONVERSA_POR_DIA) break;
        lidas++;
        c.mem.leituras.set(chaveLeitura, lidas);
        let leitura: LeituraDoAnexo | null = null;
        try {
          leitura = await p.ler(c.u, anexo, { comValor: queroComprovante });
        } catch (err) {
          logger.warn({ unit: ev.slug, conversa: ev.conversa, err: msgDoErro(err) }, `${ID_AVISO}: a visão não leu o anexo`);
        }
        if (!leitura) continue;
        if (leitura.tipo === 'outro') leituraDisseOutro = true;
        if (leitura.tipo === 'exame') {
          ehExame = true;
          ehComprovante = false;
          break;
        }
        if (leitura.tipo === 'comprovante') {
          leituraDisseOutro = false; // outro anexo da mesma mensagem É comprovante
          ehComprovante = true;
          if (leitura.valor !== null && Number.isFinite(leitura.valor) && leitura.valor > 0 && leitura.valor <= 100_000) valor = leitura.valor;
          break;
        }
      }
    }
  }

  // a imagem foi lida e é «outro» (nem exame nem comprovante): a palavra solta da legenda não vale («pix» numa foto qualquer não é comprovante)
  if (leituraDisseOutro) ehComprovante = false;
  else if (emDuvida && !ehExame && !ehComprovante) ehComprovante = true;
  if (queroExame) {
    if (!ehExame) saida.push(tratado.has('exame') ? { aviso: 'exame', tipo: 'ja-tinha' } : naoSeAplica('exame', 'o anexo não é exame'));
    else saida.push(await agir(c, 'exame', chaveDoDia(c), { aviso: 'exame', nome: nomeNoGrupo(c.lida.nome), trecho: '', anexos: descricaoDosAnexos(ev.anexos), naFranquia: false }));
  }
  if (queroComprovante) {
    if (!ehComprovante) saida.push(tratado.has('comprovante') ? { aviso: 'comprovante', tipo: 'ja-tinha' } : naoSeAplica('comprovante', 'não é comprovante'));
    else saida.push(await agir(c, 'comprovante', chaveDoDia(c), { aviso: 'comprovante', nome: nomeNoGrupo(c.lida.nome), trecho: '', valor: valor !== null ? valorEmReais(valor) : null }));
  }
  return saida;
}

// ── a entrada ────────────────────────────────────────────────────────────────────────────────────

/**
 * Uma mensagem do paciente → os avisos que ela dispara (de 0 a 4), cada um do jeito do seu estado (desligado: nada; seco: só anota; ligado: faz).
 * Nunca lança. Retorna os desfechos para o teste e o log; o receptor de eventos ignora o retorno.
 */
export async function avisarPeloConteudo(corpo: any, p: PortasDoAviso, mem: MemoriaDoAviso, caixas: Readonly<Record<number, string>> = CAIXAS_REGUA): Promise<DesfechoDoAviso[]> {
  try {
    const ev = eventoDoConteudo(corpo, caixas);
    if (!ev) return [];
    const ligados = AVISOS.filter((a) => p.estado(ev.slug, a) !== 'desligado');
    if (!ligados.length) return []; // tudo desligado: nem lê a conversa
    const agora = p.agora();
    if (ev.criadaEm && agora.getTime() - ev.criadaEm.getTime() > IDADE_MAXIMA_MS) return [];
    const chaveMsg = `${ev.caixa}|${ev.conversa}|${ev.mensagem ?? `${ev.texto}|${ev.criadaEm?.getTime() ?? ''}`}`;
    if (mem.mensagens.has(chaveMsg)) return [];

    // só o que a mensagem pode ser (barato) decide se vale reler a conversa
    const comAnexo = ev.anexos.length > 0;
    const candidatos = ligados.filter((a) => {
      if (a === 'desmarcar') return querDesmarcar(ev.texto);
      if (a === 'perdido-voltou') return true;
      if (!comAnexo) return a === 'comprovante' && textoDeComprovante(ev.texto, false);
      return true;
    });
    if (!candidatos.length) return [];

    // dedupe em memória ANTES do await (dois webhooks iguais ao mesmo tempo não passam os dois); se a leitura falhar, solta a marca: o reenvio ainda pode avisar
    if (mem.mensagens.size > 5000) mem.mensagens.clear();
    mem.mensagens.add(chaveMsg);
    let u: UnidadeDoAviso | null;
    let lida: ConversaLida | null;
    try {
      [u, lida] = await Promise.all([p.unidade(ev.slug), p.conversa(ev.conversa)]);
    } catch (err) {
      mem.mensagens.delete(chaveMsg);
      throw err;
    }
    if (!u || !lida) {
      mem.mensagens.delete(chaveMsg);
      return [];
    }
    if (lida.grupo || lida.interno || lida.etiquetas.some((e) => e.trim().toLowerCase() === 'historico')) return [];
    const c: Contexto = { ev, u, lida, agora, hoje: diaNoFuso(agora, u.fuso), p, mem };

    const saida: DesfechoDoAviso[] = [];
    const deAnexo = candidatos.filter((a): a is 'comprovante' | 'exame' => a === 'comprovante' || a === 'exame');
    for (const a of candidatos) {
      try {
        if (a === 'desmarcar') saida.push(await avisoDesmarcar(c));
        else if (a === 'perdido-voltou') saida.push(await avisoPerdidoVoltou(c));
      } catch (err) {
        logger.warn({ unit: ev.slug, conversa: ev.conversa, aviso: a, err: msgDoErro(err) }, `${ID_AVISO}: falhou (segue com os outros)`);
        saida.push({ aviso: a, tipo: 'falhou', motivo: msgDoErro(err) });
      }
    }
    if (deAnexo.length) {
      try {
        saida.push(...(await avisosDeAnexo(c, deAnexo)));
      } catch (err) {
        logger.warn({ unit: ev.slug, conversa: ev.conversa, err: msgDoErro(err) }, `${ID_AVISO}: falhou nos avisos de anexo`);
        for (const a of deAnexo) saida.push({ aviso: a, tipo: 'falhou', motivo: msgDoErro(err) });
      }
    }
    return saida;
  } catch (err) {
    logger.warn({ err: msgDoErro(err) }, `${ID_AVISO}: falha inesperada (ignorada)`);
    return [];
  }
}

export { AUTOMACAO_DO_AVISO };
