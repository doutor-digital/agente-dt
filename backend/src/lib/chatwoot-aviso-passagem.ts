/**
 * AVISOS DA PASSAGEM À EQUIPE (Sofia do CRM). Caso real, domingo 13/12/2026: a Sofia passou o seu Raimundo à equipe às 11:40 e ninguém respondeu até a
 * noite — o paciente não sabia que a clínica estava fechada, e a clínica não soube que havia alguém esperando. Dois avisos, cada um com a sua chave, as DUAS
 * nascendo DESLIGADAS em toda unidade (`NASCEM_DESLIGADOS_EM_TODA_UNIDADE`):
 *
 *  - `chatwoot-passagem-aviso-paciente`: com a clínica FECHADA (noite, fim de semana, feriado), UMA frase ao paciente dizendo quando a equipe volta a responder.
 *  - `chatwoot-passagem-aviso-grupo`: a cada passagem, um aviso no grupo de WhatsApp da unidade (nome, pedido em uma linha e o link da conversa no Atende).
 *
 * O ÚNICO gancho é `passarParaEquipeNoChatwoot` (chatwoot-sofia.ts), por onde passam TODAS as passagens (pausar_ia, avisos da agenda e do Pix, a porta
 * `passarParaEquipe` do chatwoot-ia — horário divergente, valor fora da tabela, paciente em tratamento…): quem chama só entrega `aoPassar: avisosDaPassagem(unit)`.
 * Passagem de conversa que JÁ estava passada (etiqueta no lugar) não avisa de novo, como a menção da nota. Nada aqui impede a passagem: falha é log.
 *
 * HORÁRIO: só o `business_hours_expediente` da unidade (o horário da EQUIPE, cadastrado de propósito, com `business_hours_enabled`) é fonte. A agenda
 * (`spine_agenda_*`) tem valor padrão — não dá para distinguir «cadastrado» de «padrão» — e a janela antiga é a da IA, não a da clínica. Sem expediente confiável a
 * frase ao paciente NÃO sai (nunca se inventa horário). Feriado nacional fecha (`feriados.ts`), no fuso da unidade.
 *
 * A mensagem ao paciente leva a marca `demora_espera` (a mesma da mensagem de espera): o CRM a rotula «mensagem automática» e a demora, a Sofia, a régua e
 * a tela Hoje NÃO a tomam por resposta da equipe — o alerta de «ninguém respondeu» continua valendo.
 *
 * DESTINO do grupo: o que a Sofia «parou» já usa (`envioDoSofiaParou`: `AVISO_CLINICA_AGENDAMENTO_DESTINOS` e, sem ele, o grupo da demora). Nenhuma variável nova
 * de destino. Sem grupo (ou sem a instância) nada sai.
 */
import type { Unit } from '@prisma/client';
import { logger } from './logger.js';
import { estadoDaAutomacao, type Estado } from './automacoes-estado.js';
import { enviarPelaEvolutionComResultado } from './alerta-whatsapp.js';
import { registrarSimulacao } from './so-no-papel.js';
import { nomeDeGente } from './aviso-clinica-agendamento.js';
import { leadDaConversaChatwoot } from './chatwoot-lead.js';
import { dentroDoExpediente, lerExpediente } from './expediente.js';
import { dataLocalISO, diaDaSemana, feriadoNacional } from './feriados.js';
import { fusoDaUnidade, partesNoFuso } from './fuso.js';
import type { ConversaLida, PortaDoChatwoot } from './chatwoot-porta.js';

export const ID_AVISO_PASSAGEM_PACIENTE = 'chatwoot-passagem-aviso-paciente';
export const ID_AVISO_PASSAGEM_GRUPO = 'chatwoot-passagem-aviso-grupo';

/** O que o gancho recebe de `passarParaEquipeNoChatwoot` quando a nota da passagem já saiu. */
export interface DadosDaPassagem {
  conversa: number;
  /** a conversa como estava AGORA (null = o Chatwoot falhou na leitura) */
  lida: ConversaLida | null;
  /** a conversa já tinha a etiqueta de passada: é a mesma passagem, não avisa de novo */
  jaPassada: boolean;
  motivo: string;
  /** o link da conversa no Atende (null = a porta não sabe) */
  link: string | null;
  /** mensagem PÚBLICA, ao paciente */
  publica: (texto: string, marca: Record<string, unknown>) => Promise<unknown>;
}
export type AoPassar = (d: DadosDaPassagem) => Promise<void>;

/**
 * O único sítio que liga a passagem ao envio público: quem monta `DadosDaPassagem` (chatwoot-sofia.ts, que importa módulos de modelo) pega o `publica` daqui e não
 * chama `.publica(` ele mesmo. Assim o detector de saída (`saida-so-pela-porta.test.ts`) vê o envio só neste arquivo, de texto FIXO de código (nunca de modelo).
 */
export const publicaNaConversa = (chat: Pick<PortaDoChatwoot, 'publica'>, conversa: number): DadosDaPassagem['publica'] => (texto, marca) => chat.publica(conversa, texto, marca);

export interface DepsDoAvisoDaPassagem {
  agora: () => Date;
  env: Partial<NodeJS.ProcessEnv>;
  estado: (slug: string, id: string) => Estado;
  enviar: typeof enviarPelaEvolutionComResultado;
  simular: typeof registrarSimulacao;
  /** destino e instância do grupo da unidade (padrão: o da Sofia «parou») */
  envioDoGrupo: (slug: string, env: Partial<NodeJS.ProcessEnv>) => Promise<{ destino: string | null; cfg: { url: string; header: string; valor: string } | null }>;
}

const DEPS_REAIS: DepsDoAvisoDaPassagem = {
  agora: () => new Date(),
  env: process.env,
  estado: (slug, id) => estadoDaAutomacao(slug, id, id === ID_AVISO_PASSAGEM_PACIENTE ? process.env.AVISO_PASSAGEM_PACIENTE_SLUGS : process.env.AVISO_PASSAGEM_GRUPO_SLUGS),
  enviar: enviarPelaEvolutionComResultado,
  simular: registrarSimulacao,
  // import dinâmico: chatwoot-sofia-parou importa chatwoot-sofia, que importa este arquivo — estático seria um ciclo
  envioDoGrupo: async (slug, env) => {
    const { envioDoSofiaParou } = await import('./chatwoot-sofia-parou.js');
    const { destino, cfg } = envioDoSofiaParou(slug, env);
    return { destino, cfg };
  },
};

// ── quando a equipe volta ─────────────────────────────────────────────────────────────────────────────────────────

const DIA_DA_SEMANA = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];

function maisDias(dataISO: string, n: number): string {
  const d = new Date(`${dataISO}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}
const chaveDoDia = (dataISO: string): string => DIA_DA_SEMANA[new Date(`${dataISO}T00:00:00Z`).getUTCDay()]!;

export interface ClinicaFechada {
  /** por que está fechada agora: «Hoje é domingo e a clínica está fechada.» */
  porque: string;
  /** quando a equipe volta: «amanhã (terça-feira, 15/12), a partir das 8h» */
  volta: string;
}

const horaCurta = (min: number): string => (min % 60 === 0 ? `${min / 60}h` : `${Math.floor(min / 60)}h${String(min % 60).padStart(2, '0')}`);

/**
 * A clínica está FECHADA agora e quando abre de novo? null = aberta, OU sem expediente cadastrado/confiável OU sem abertura nos próximos 14 dias — em todos
 * os casos a frase ao paciente não sai (nunca se inventa horário).
 */
export function clinicaFechada(unit: Unit, agora: Date): ClinicaFechada | null {
  if (!unit.businessHoursEnabled) return null;
  const expediente = lerExpediente(unit.businessHoursExpediente, unit.slug);
  if (!expediente) return null;
  const fuso = fusoDaUnidade(unit);
  const hojeISO = dataLocalISO(agora, fuso);
  const p = partesNoFuso(agora, fuso);
  const minuto = p.hora * 60 + p.min;
  const feriadoHoje = feriadoNacional(hojeISO);
  const hoje = expediente[chaveDoDia(hojeISO)];
  if (dentroDoExpediente(expediente, chaveDoDia(hojeISO), minuto, !!feriadoHoje)) return null;

  for (let n = 0; n <= 14; n++) {
    const iso = maisDias(hojeISO, n);
    const j = expediente[chaveDoDia(iso)];
    if (!j || feriadoNacional(iso)) continue;
    if (n === 0 && minuto >= j.inicio) continue; // hoje já fechou
    const [, mes, dia] = iso.split('-');
    const dow = diaDaSemana(iso);
    const quando = n === 0 ? 'hoje' : n === 1 ? `amanhã (${dow}, ${dia}/${mes})` : `${/^(sábado|domingo)$/.test(dow) ? 'no' : 'na'} ${dow} (${dia}/${mes})`;
    const porque = feriadoHoje
      ? `Hoje é feriado (${feriadoHoje}) e a clínica está fechada.`
      : !hoje
        ? `Hoje é ${diaDaSemana(hojeISO)} e a clínica está fechada.`
        : n === 0
          ? 'A clínica ainda não abriu hoje.'
          : 'A clínica já fechou por hoje.';
    return { porque, volta: `${quando}, a partir das ${horaCurta(j.inicio)}` };
  }
  return null;
}

/** A frase ao paciente (uma só). */
export const fraseAoPaciente = (f: ClinicaFechada): string =>
  `Já passei a sua conversa para a nossa equipe. ${f.porque} A equipe volta a responder ${f.volta}. Obrigada pela paciência! 🙏`;

const LIMITE_DO_PEDIDO = 160;

/** O aviso do grupo: quem, o pedido em uma linha e o link; fora do expediente (quando se sabe) diz que fica para a abertura. */
export function textoDoAvisoDoGrupo(d: { nome: string | null; motivo: string; link: string | null; fechada: ClinicaFechada | null }): string {
  const pedido = d.motivo.replace(/\s+/g, ' ').trim();
  const linhas = [
    '🙋 *Sofia passou uma conversa para a equipe*',
    `Paciente: ${d.nome ?? 'paciente (sem nome)'}`,
    `Pedido: ${pedido.length > LIMITE_DO_PEDIDO ? `${pedido.slice(0, LIMITE_DO_PEDIDO - 1)}…` : pedido}`,
  ];
  if (d.link) linhas.push(`Conversa: ${d.link}`);
  if (d.fechada) linhas.push(`🕒 A clínica está fechada agora: fica para quando abrirem (${d.fechada.volta}).`);
  return linhas.join('\n');
}

// ── o gancho ──────────────────────────────────────────────────────────────────────────────────────────────────────

/**
 * O gancho que as passagens entregam a `passarParaEquipeNoChatwoot`. Nunca lança (cada aviso é isolado) e não depende de quem chamou:
 * sem a unidade não há horário nem grupo — não faz nada.
 */
export function avisosDaPassagem(unit: Unit | null | undefined, deps: DepsDoAvisoDaPassagem = DEPS_REAIS): AoPassar | undefined {
  if (!unit) return undefined;
  return async (d) => {
    if (d.jaPassada) return;
    const agora = deps.agora();
    const fechada = (() => {
      try {
        return clinicaFechada(unit, agora);
      } catch (err) {
        logger.warn({ err: String(err), unit: unit.slug }, 'chatwoot-aviso-passagem: não consegui calcular o horário da clínica');
        return null;
      }
    })();
    await Promise.all([
      (async () => {
        const estado = deps.estado(unit.slug, ID_AVISO_PASSAGEM_PACIENTE);
        if (estado === 'desligado' || !fechada) return;
        const frase = fraseAoPaciente(fechada);
        if (estado === 'seco') {
          deps.simular(unit, ID_AVISO_PASSAGEM_PACIENTE, { leadId: leadDaConversaChatwoot(d.conversa), acao: 'mandaria', alvo: 'mensagem', valor: frase, motivo: 'clínica fechada ao passar à equipe' });
          return;
        }
        await d.publica(frase, { demora_espera: true });
      })().catch((err: unknown) => logger.warn({ err: String(err), unit: unit.slug, conversa: d.conversa }, 'chatwoot-aviso-passagem: não consegui avisar o paciente')),
      (async () => {
        const estado = deps.estado(unit.slug, ID_AVISO_PASSAGEM_GRUPO);
        if (estado === 'desligado') return;
        const { destino, cfg } = await deps.envioDoGrupo(unit.slug, deps.env);
        const texto = textoDoAvisoDoGrupo({ nome: nomeDeGente(d.lida?.nome), motivo: d.motivo, link: d.link, fechada });
        if (estado === 'seco') {
          deps.simular(unit, ID_AVISO_PASSAGEM_GRUPO, {
            leadId: leadDaConversaChatwoot(d.conversa),
            acao: 'alertaria',
            alvo: 'passagem-grupo',
            valor: texto,
            motivo: destino ? `para ${destino}` : 'SEM grupo configurado (AVISO_CLINICA_AGENDAMENTO_DESTINOS ou CRM_DEMORA_GRUPOS): ligado, não sairia',
          });
          return;
        }
        if (!destino || !cfg) {
          logger.info({ unit: unit.slug, conversa: d.conversa }, `${ID_AVISO_PASSAGEM_GRUPO}: ligado, mas a unidade não tem grupo (ou instância) — não mando`);
          return;
        }
        const r = await deps.enviar({ ...cfg, numero: destino, texto });
        if (r !== 'ok') logger.warn({ unit: unit.slug, conversa: d.conversa, resultado: r }, `${ID_AVISO_PASSAGEM_GRUPO}: a Evolution não confirmou o aviso`);
      })().catch((err: unknown) => logger.warn({ err: String(err), unit: unit.slug, conversa: d.conversa }, 'chatwoot-aviso-passagem: não consegui avisar o grupo')),
    ]);
  };
}
