/**
 * LEMBRETE SEGURO (02/12/2026): as checagens que faltavam ANTES de o servidor lembrar uma consulta, e o "seco" que
 * compara o que o servidor faria com o que os robôs do Kommo mandam.
 *
 * Medido em produção (30 dias, 02/12/2026): o servidor mandou 43 confirmações de consulta; os robôs do Kommo mandam o
 * grosso (Açailândia, Salto, Balsas, Boa Vista: 488 respostas da Sofia a toques em lembrete de robô, 349 em sessão).
 * Os erros que a rede reclama (repetido, a quem já confirmou, nome trocado) nascem nos robôs; o que é NOSSO é o
 * caminho do reminder-worker, e nele faltavam três coisas — todas aqui, atrás de UMA chave (`lembrete-seguro`):
 *  1. quem já confirmou (franquia em CONFIRMADO, ou "✅ Agendamento confirmado" há menos de 12 h) não é perguntado de
 *     novo. Antes, só Petrópolis (`confirmacao-dia-util`) tinha essa trava;
 *  2. lembrete que OUTRO já mandou (robô do Kommo, a equipe à mão) para a mesma consulta, nas últimas 30 h, não é
 *     repetido — a marca por consulta (`avisoRecente`) só conhece o que o próprio servidor mandou;
 *  3. o nome do cumprimento vem da FRANQUIA (o paciente da consulta), não do título do cartão nem do perfil do WhatsApp.
 *
 * Nasce DESLIGADA. «Só no papel» decide e registra "mandaria/pularia (motivo)" na tela de Automações, SEM mudar nada do
 * que o servidor faz hoje — e também nas unidades em que quem manda a véspera é o robô do Kommo (lá o servidor nunca manda;
 * o registro serve para comparar com o robô). Caxias e Petrópolis ficam FORA, por código (pedido do João, 27/11/2026).
 *
 * Funções puras: quem lê Kommo, banco e franquia é o reminder-worker.
 */
import { estadoDaAutomacao, type Estado } from './automacoes-estado.js';
import { UNIDADES_FORA_DAS_FALTAS } from './automacoes.js';
import { normalizar } from './franquia-sync.js';
import { horaDaMensagem, lembreteDaMensagem } from './resposta-ao-lembrete.js';
import { nomeApresentavel } from './nome-apresentavel.js';
import { desistenciaEscrita, etapaSemVespera } from './vespera-segura.js';
import { jaConfirmou } from './confirmacao-unidade.js';
import type { MensagemOficial } from '../services/kommo-talks-normalizar.js';

export const ID_LEMBRETE_SEGURO = 'lembrete-seguro';

/** O estado da chave na unidade; Caxias e Petrópolis valem «desligado» mesmo com `*` ou linha gravada. */
export function estadoDoLembreteSeguro(slug: string, env: NodeJS.ProcessEnv = process.env): Estado {
  if (UNIDADES_FORA_DAS_FALTAS.includes(slug)) return 'desligado';
  return estadoDaAutomacao(slug, ID_LEMBRETE_SEGURO, env.LEMBRETE_SEGURO_SLUGS);
}

/** Quanto tempo antes um lembrete de outro ainda conta como "este paciente já foi lembrado": cobre a véspera de robô (24 h) com folga. */
export const JANELA_LEMBRETE_DE_OUTRO_MS = 30 * 3600_000;

/** Uma saída até 20 min de uma marca de envio do servidor é o envio do servidor (a marca sai logo depois de o canal aceitar). */
export const JUNTO_DO_NOSSO_ENVIO_MS = 20 * 60_000;

/** Quem ainda é nosso: o que o servidor/a Sofia já disse (gravado no nosso banco). O Kommo pode partir a fala longa, por isso o prefixo. */
function ehNossaFala(texto: string, nossasFalas: readonly string[]): boolean {
  const alvo = normalizar(texto).slice(0, 60);
  if (alvo.length < 8) return false;
  return nossasFalas.some((f) => normalizar(f).includes(alvo));
}

/**
 * Já saiu, para ESTA consulta, um lembrete que NÃO foi nosso? Robô do Kommo ("A sua consulta é amanhã. Data e horário: 03/12
 * 14:30") ou a equipe à mão. Só conta o que fala de consulta (não de sessão), parece lembrete e traz a MESMA hora — horário
 * remarcado é lembrete novo. null = não achei prova (e quem não achou prova manda, como hoje).
 */
export function lembreteDeOutroNaConversa(args: {
  oficiais: ReadonlyArray<{ direcao: 'entrada' | 'saida'; em: Date; texto: string }> | null | undefined;
  /** "AAAA-MM-DDTHH:mm" local da consulta */
  quando: string;
  nossasFalas: readonly string[];
  /** Quando o SERVIDOR mandou lembrete desta consulta (marcas do D-2/D-1): o que saiu junto é nosso — vale também para modelo/Salesbot, que não grava o texto. */
  nossosEnviosEm?: readonly Date[];
  agora?: Date;
}): { haHoras: number } | null {
  const hora = args.quando.slice(11, 16);
  if (!/^\d{2}:\d{2}$/.test(hora)) return null;
  const agora = (args.agora ?? new Date()).getTime();
  for (const m of args.oficiais ?? []) {
    const idade = agora - m.em.getTime();
    if (m.direcao !== 'saida' || idade < 0 || idade > JANELA_LEMBRETE_DE_OUTRO_MS) continue;
    if (ehNossaFala(m.texto, args.nossasFalas)) continue;
    if ((args.nossosEnviosEm ?? []).some((e) => Math.abs(e.getTime() - m.em.getTime()) <= JUNTO_DO_NOSSO_ENVIO_MS)) continue;
    if (/agendamento confirmado/i.test(m.texto)) continue; // a confirmação do agendamento não é lembrete
    if (lembreteDaMensagem(m.texto) !== 'consulta') continue;
    if (horaDaMensagem(m.texto) !== hora) continue;
    return { haHoras: Math.round(idade / 3600_000) };
  }
  return null;
}

/**
 * O nome do cumprimento. A franquia sabe de quem é a consulta; o título do cartão é o que a Sofia gravou e o perfil do WhatsApp é de quem
 * tem o celular (a mãe, a filha). Só um deles serve: usa-o. Os dois servem e BATEM: usa. Os dois servem e NÃO batem (`divergente`, ex.: o
 * telefone da família): cumprimento sem nome, e a divergência vai para o «seco» (sem nome nenhum no registro).
 */
export function nomeDoLembrete(args: { tituloDoCartao: string | null | undefined; pacienteNaFranquia: string | null | undefined }): {
  /** o texto cru que `primeiroNomeDoPaciente` reduz ao primeiro nome; null = cumprimento SEM nome ("Oi!") */
  titulo: string | null;
  divergente: boolean;
} {
  const daFranquia = nomeApresentavel(args.pacienteNaFranquia, null);
  const doCartao = nomeApresentavel(args.tituloDoCartao, null);
  const divergente = !!daFranquia && !!doCartao && normalizar(daFranquia) !== normalizar(doCartao);
  // Divergiu: o cartão é de quem conversa (a mãe) e a consulta é de outra pessoa (a filha) — qualquer um dos dois nomes erraria o cumprimento. Sem nome.
  if (divergente) return { titulo: null, divergente };
  return { titulo: daFranquia ? (args.pacienteNaFranquia ?? null) : (args.tituloDoCartao ?? null), divergente };
}

export type MotivoDoLembrete =
  | 'desligada'
  | 'consulta_nao_confirmada'
  | 'ja_avisado'
  | 'etapa'
  | 'desistiu'
  | 'ja_confirmou'
  | 'confirmou_no_whatsapp'
  | 'lembrete_de_outro';

export interface FatosDoLembrete {
  estado: Estado;
  /** A consulta que a franquia devolveu agora: `quando` só vale com estado `confirmada` (data verificada, de pé na agenda). */
  consulta: { estado: string; quando?: string | null; idStatus?: number | null } | null;
  /** O servidor já mandou este toque para ESTE horário (marca por consulta). */
  jaAvisado: boolean;
  /** Cartão fechado ou em etapa de quem não vem (`etapaSemVespera`). Leitura que falhou = false (a véspera não é segurada por um soluço do Kommo). */
  etapaSemVespera: boolean;
  /** O paciente escreveu que não vem. */
  desistiu: boolean;
  /** `jaConfirmou()`: CONFIRMADO na franquia ou «Agendamento confirmado» da Sofia há menos de 12 h. */
  confirmadaNaFranquia: string | null;
  /** O toque anterior (reforço D-2) DESTA consulta foi respondido com «confirmo». */
  confirmouNoWhatsapp: boolean;
  /** `lembreteDeOutroNaConversa`: robô do Kommo ou equipe já lembraram esta consulta. */
  lembreteDeOutro: { haHoras: number } | null;
}

/** O que o worker leu (cartão, etapas, conversa, marcas) → os fatos da decisão. Puro: quem lê é o worker. */
export function montarFatos(a: {
  estado: Estado;
  consulta: FatosDoLembrete['consulta'];
  toque: 'd1' | 'd2';
  /** `lead.status_id` do cartão; null = cartão ilegível (aí a véspera sai, como sempre) */
  statusId: number | null;
  etapa: string | null;
  /** a conversa oficial do Kommo; null = não deu para ler */
  oficiais: MensagemOficial[] | null;
  /** quando o horário atual foi gravado: o que o paciente escreveu antes é da consulta velha */
  marcadaEm: Date;
  jaAvisado: boolean;
  /** `conv.confirmacaoD1Resposta === 'confirmou'` */
  respostaGuardadaConfirmou: boolean;
  /** a marca do reforço D-2 DESTA consulta existe (só ela amarra a resposta guardada a este horário) */
  reforcoDestaConsultaEnviado: boolean;
  nossasFalas: readonly string[];
  nossosEnviosEm?: readonly Date[];
  agora?: Date;
}): FatosDoLembrete {
  const quando = a.consulta?.estado === 'confirmada' ? (a.consulta.quando ?? null) : null;
  return {
    estado: a.estado,
    consulta: a.consulta,
    jaAvisado: a.jaAvisado,
    etapaSemVespera: a.statusId !== null && etapaSemVespera({ statusId: a.statusId, nome: a.etapa }) !== null,
    desistiu: !!a.oficiais && !!desistenciaEscrita(a.oficiais, a.marcadaEm),
    confirmadaNaFranquia: jaConfirmou({ idStatus: a.consulta?.idStatus ?? null, oficiais: a.oficiais, agora: a.agora }),
    confirmouNoWhatsapp: a.toque === 'd1' && a.respostaGuardadaConfirmou && a.reforcoDestaConsultaEnviado,
    lembreteDeOutro: quando ? lembreteDeOutroNaConversa({ oficiais: a.oficiais, quando, nossasFalas: a.nossasFalas, nossosEnviosEm: a.nossosEnviosEm, agora: a.agora }) : null,
  };
}

export type DecisaoDoLembrete = { acao: 'mandar' } | { acao: 'pular'; motivo: MotivoDoLembrete };

/** A ordem vai do mais barato ao mais caro, e cada «não» tem nome para o log e para a tela. */
export function decidirLembrete(f: FatosDoLembrete): DecisaoDoLembrete {
  const nao = (motivo: MotivoDoLembrete): DecisaoDoLembrete => ({ acao: 'pular', motivo });
  if (f.estado === 'desligado') return nao('desligada');
  if (!f.consulta || f.consulta.estado !== 'confirmada' || !f.consulta.quando) return nao('consulta_nao_confirmada');
  if (f.jaAvisado) return nao('ja_avisado');
  if (f.etapaSemVespera) return nao('etapa');
  if (f.desistiu) return nao('desistiu');
  if (f.confirmadaNaFranquia) return nao('ja_confirmou');
  if (f.confirmouNoWhatsapp) return nao('confirmou_no_whatsapp');
  if (f.lembreteDeOutro) return nao('lembrete_de_outro');
  return { acao: 'mandar' };
}

/** O que a tela de Automações mostra no «porquê» (sem nome de paciente). */
export function motivoPorExtenso(m: MotivoDoLembrete, f: Pick<FatosDoLembrete, 'confirmadaNaFranquia' | 'lembreteDeOutro'>): string {
  switch (m) {
    case 'desligada':
      return 'chave desligada';
    case 'consulta_nao_confirmada':
      return 'a franquia não devolveu a consulta de pé (desmarcada, não compareceu ou não achada)';
    case 'ja_avisado':
      return 'o servidor já lembrou esta consulta';
    case 'etapa':
      return 'cartão em etapa de quem não vem (cancelado, perdido, em espera…)';
    case 'desistiu':
      return 'o paciente escreveu que não vem';
    case 'ja_confirmou':
      return f.confirmadaNaFranquia ?? 'já confirmou';
    case 'confirmou_no_whatsapp':
      return 'já confirmou no WhatsApp (reforço de 2 dias)';
    case 'lembrete_de_outro':
      return `outro lembrete desta consulta saiu há ${f.lembreteDeOutro?.haHoras ?? '?'} h (robô do Kommo ou equipe)`;
  }
}
