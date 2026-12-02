import { logger } from './logger.js';
import { renovarTokensDeChat, provarSessaoWeb } from '../services/kommo-chat.service.js';
import { avisarJoao } from './alerta-whatsapp.js';
import { avisoDeSessaoCaida } from './prova-de-sessao.js';
import { audioProtegido } from './audio-protegido-regras.js';
import { vigiaDaSessaoLigado } from './vigia-canais-banco.js';

/** Falha que é a sessão web caída. Com a parte `sessao` do vigia ligada ela já tem o aviso dela (Telegram): este, do guardião, calaria só para duplicar. */
const ehDeSessao = (erro: string) => /sess[aã]o web/i.test(erro);

/**
 * Guardião da voz: renova os tokens de chat do Kommo antes de vencerem.
 *
 * Existe porque em 05/09/2026 a sessão web copiada do navegador morreu uma hora
 * depois, e sem token de chat toda resposta em áudio cai em texto sem ninguém
 * perceber. Roda no líder (worker-lease), a cada 12 h, renovando o que vence em
 * menos de 48 h. Se a renovação falhar em alguma unidade, avisa o João no
 * WhatsApp — é o sinal de que a sessão caiu e alguém precisa logar de novo.
 *
 * 15/09/2026 — a PROVA semanal: renovar só acontece nas últimas 48 h do token, então
 * entre uma renovação e outra ninguém testa a sessão e ninguém sabe se ela vale. Duas
 * consequências apareceram no mesmo dia: a falha só seria descoberta com 48 h de
 * margem, e o campo `ultimo_ok` ficava velho mesmo com tudo saudável — eu li aquele
 * campo e dei alarme falso de "voz quebrada na rede inteira". Agora, quando a
 * varredura não tem o que renovar e a última prova passou de 7 dias, o guardião emite
 * um token de teste. Ver `prova-de-sessao.ts`.
 */

const SWEEP_MS = Number(process.env.VOZ_SESSAO_SWEEP_MS) || 12 * 60 * 60_000;
const ATRASO_INICIAL_MS = Number(process.env.VOZ_SESSAO_DELAY_MS) || 3 * 60_000;

let timer: NodeJS.Timeout | null = null;
let primeira: NodeJS.Timeout | null = null;
let rodando = false;

/** A falha da unidade protegida não entra no aviso da rede: nem o erro dela, nem o silêncio de 6 h que ele abre. */
export function separarFalhas<T extends { slug: string }>(falhas: readonly T[]): { protegidas: T[]; rede: T[] } {
  return { protegidas: falhas.filter((f) => audioProtegido(f.slug)), rede: falhas.filter((f) => !audioProtegido(f.slug)) };
}

export async function varrerSessaoDeVoz(): Promise<void> {
  if (rodando) return;
  rodando = true;
  try {
    const r = await renovarTokensDeChat(48);
    logger.info({ ...r, falhas: r.falhas.length }, 'voz-sessao: tokens de chat verificados');

    // Uma varredura que não renovou nada NÃO provou que a sessão funciona: ela só
    // constatou que ainda não era hora. Sem esta prova, a queda da sessão só
    // aparece nas últimas 48 h — quando já não sobra margem pra alguém logar.
    const prova = await provarSessaoWeb({ renovouAgora: r.renovadas > 0 });
    if (prova.testou) logger.info({ ok: prova.ok, idadeDias: prova.idadeDias }, 'voz-sessao: prova da sessão web');
    const calarSessao = vigiaDaSessaoLigado();
    if (prova.testou && !prova.ok && !(calarSessao && ehDeSessao(prova.erro ?? ''))) {
      void avisarJoao(avisoDeSessaoCaida(prova.erro ?? 'sem detalhe', prova.margemDias), 'voz-sessao', 6 * 60 * 60_000);
    }

    // Unidade protegida tem aviso próprio: o da rede corta a lista em 6 e fica 6 h calado depois do primeiro.
    const { protegidas, rede } = separarFalhas(calarSessao ? r.falhas.filter((f) => !ehDeSessao(f.erro)) : r.falhas);
    for (const f of protegidas) {
      void avisarJoao(
        `🔊 Guardião da voz: não consegui renovar o token de chat de ${f.slug}. Quando o atual vencer, as respostas saem em texto.\n` +
          'A sessão web do Kommo caiu, ou o usuário dela não tem acesso a esta conta.',
        `voz-sessao-renovacao:${f.slug}`,
        6 * 60 * 60_000,
      );
    }

    if (rede.length) {
      const lista = rede.slice(0, 6).map((f) => `• ${f.slug}: ${f.erro.slice(0, 90)}`).join('\n');
      void avisarJoao(
        `🔊 Guardião da voz: não consegui renovar o token de chat em ${rede.length} unidade(s). ` +
          `Quando o token atual vencer, as respostas em áudio dessas unidades vão sair em texto.\n${lista}\n\n` +
          'Provável causa: a sessão web do Kommo caiu — precisa logar de novo.',
        'voz-sessao',
        6 * 60 * 60_000,
      );
    }
  } catch (err) {
    logger.warn({ err: String(err) }, 'voz-sessao: varredura falhou');
  } finally {
    rodando = false;
  }
}

export function startVozSessaoWorker(): void {
  if (timer) return;
  primeira = setTimeout(() => void varrerSessaoDeVoz(), ATRASO_INICIAL_MS);
  timer = setInterval(() => void varrerSessaoDeVoz(), SWEEP_MS);
  logger.info({ sweepMs: SWEEP_MS }, 'voz-sessao: guardião ligado');
}

export function stopVozSessaoWorker(): void {
  if (timer) clearInterval(timer);
  if (primeira) clearTimeout(primeira);
  timer = null;
  primeira = null;
}
