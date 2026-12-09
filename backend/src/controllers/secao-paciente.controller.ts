/**
 * `GET /api/public/paciente/conversa?conversa=<n>&conta=<id>` — a seção «Paciente» da tela de dados do contato do CRM «Doutor Digital Atende»
 * (`lib/chatwoot-secao-paciente-ui.ts`). Regras em `lib/chatwoot-secao-paciente.ts`. SÓ LEITURA: não grava nada, não cria mensagem, não envia nada a ninguém.
 *
 * É dado de saúde e de dinheiro, então o acesso é o MESMO do botão «Pausar a Sofia» e do histórico antigo (X-CW-Token/Client/Uid, o login do Chatwoot da própria pessoa):
 *  1. o login é conferido no `/profile` do Chatwoot e a pessoa tem de ser MEMBRO da conta pedida (senão 401/403);
 *  2. a conversa é lida COM O LOGIN DELA: se o Chatwoot não a mostra para ela (outra caixa, outra conta, não existe), 404;
 *  3. o telefone vem da conversa lida (nunca do pedido) e a clínica é a DONA DA CAIXA da conversa: nunca se chega a paciente de outra clínica.
 * Desligada por padrão: só responde nas contas de `CHATWOOT_SECAO_PACIENTE_CONTAS` (ids separados por vírgula); fora delas, 404 «desligado».
 * A resposta traz o texto já pronto (uma informação por linha); não leva telefone, CPF nem id da franquia.
 */
import type { Request, Response } from 'express';
import { logger } from '../lib/logger.js';
import { prisma } from '../lib/prisma.js';
import { unidadeDaCaixa } from '../lib/chatwoot-unidades.js';
import { fusoDaUnidade } from '../lib/fuso.js';
import { comTimeout } from '../lib/com-timeout.js';
import { chaveDoTelefone, consultarIndice } from '../lib/franquia-indice-telefones.js';
import { entradaDoIndice } from '../lib/paciente-em-tratamento.js';
import { SpineService, searchClients } from '../services/spine.service.js';
import { LIMITE_DA_BUSCA_POR_NOME, causaDoErro, montarSecaoPaciente, type PortaDaFranquia, type RegistroDaSecao, type SecaoPaciente } from '../lib/chatwoot-secao-paciente.js';
import { contasDaSecaoPaciente } from '../lib/chatwoot-secao-paciente-ui.js';
import { caixaDoRh, consultaDoRhDoPainel } from '../lib/chatwoot-secao-paciente-rh.js';
import { leituraComLogin } from './assistente.controller.js';
import { sessaoDaAtendente } from './funil.controller.js';

/** As contas do Chatwoot com a seção ligada (a MESMA lista que a tela leva dentro do script). Vazio/ausente (padrão) = desligada em todas. */
export { contasDaSecaoPaciente };

const CANAIS_COM_TELEFONE = new Set(['Channel::Whatsapp', 'Channel::Api']);
/** Teto de tempo de cada leitura da franquia (o índice é do nosso banco; a ficha leva ~0,2 s). */
const TETO_MS = 6_000;
/** A mesma conversa aberta de novo em até 60 s reaproveita a resposta (a tela troca de conversa o tempo todo). Falha nunca é guardada. */
const VALE_MS = 60_000;
/** Estados que não provam nada: valem para este pedido e não ficam no cache (como um erro). */
const NAO_FICAM_GUARDADOS: ReadonlySet<SecaoPaciente['estado']> = new Set(['indisponivel', 'nao_conferido']);
const guardadas = new Map<string, { ate: number; r: SecaoPaciente }>();
const emVoo = new Map<string, Promise<SecaoPaciente>>();
/** Por que cada resposta saiu como saiu (estado + motivo, sem dado de ninguém): preenchido por `lerSecao`, lido pelo handler para a linha de log. */
const registros = new WeakMap<object, RegistroDaSecao>();
/** A mensagem de log (fixa): uma linha por resposta da seção, com `estado` e `motivo`, para contar em produção. NUNCA telefone, nome nem id de paciente. */
export const LOG_RESPOSTA = 'secao paciente: resposta';

/** Só para teste. */
export function _esquecerSecoes(): void {
  guardadas.clear();
  emVoo.clear();
}

type UnidadeLida = NonNullable<Awaited<ReturnType<typeof prisma.unit.findUnique>>>;

/** A franquia da unidade, pelas portas que já existem (índice de telefones no nosso banco + ficha + busca por nome). */
export function franquiaDaUnidade(unit: UnidadeLida): PortaDaFranquia {
  return {
    conectada: () => !!unit.spineEnabled && !!unit.spineToken,
    async porTelefone(telefone) {
      const chave = chaveDoTelefone(telefone);
      if (!chave) return { tipo: 'indisponivel', motivo: 'telefone_sem_chave' };
      try {
        const r = await comTimeout(consultarIndice(unit.id, chave), TETO_MS);
        const i = entradaDoIndice(r.entradas);
        if (i.tipo === 'paciente') return i;
        if (i.tipo === 'indisponivel') return { tipo: 'indisponivel', motivo: 'paciente_sem_id' };
        // «não é paciente» só vale com o índice FRESCO: vazio ou vencido não prova nada
        return r.fresco ? { tipo: 'nao_paciente' } : { tipo: 'indisponivel', motivo: 'velho_ou_vazio' };
      } catch (err) {
        return { tipo: 'indisponivel', motivo: causaDoErro(err) };
      }
    },
    async ficha(idClient) {
      const r = await comTimeout(SpineService.getClient(unit, idClient), TETO_MS);
      const c = r.ok ? (r.data?.client ?? null) : null;
      return c && c.idClient ? { idClient: c.idClient, name: c.name, whatsapp: c.whatsapp, schedules: c.schedules, treatments: c.treatments } : null;
    },
    async porNome(nome) {
      const r = await comTimeout(searchClients(unit, nome, LIMITE_DA_BUSCA_POR_NOME), TETO_MS);
      if (!r.ok) return null;
      return (r.data?.clients ?? []).filter((c) => c.idClient).map((c) => ({ idClient: Number(c.idClient), nome: c.name, whatsapp: c.whatsapp }));
    },
  };
}

export async function lerSecao(unit: UnidadeLida, telefone: string | null, nomeDoContato: string | null): Promise<SecaoPaciente> {
  let registro: RegistroDaSecao | undefined;
  const r = await montarSecaoPaciente(
    { franquia: franquiaDaUnidade(unit), caixa: caixaDoRh(consultaDoRhDoPainel, unit.slug), registrar: (x) => { registro = x; } },
    { telefone, nomeDoContato, fuso: fusoDaUnidade(unit) },
  );
  if (registro) registros.set(r, registro);
  return r;
}

/** Uma linha de log por resposta: estado + motivo (+ de onde veio). Sem telefone, nome nem id de paciente; `unidade` é o slug da clínica. */
function registrarResposta(unidade: string, estado: SecaoPaciente['estado'], motivo: string, origem: 'leitura' | 'junto' | 'cache', extra: Partial<RegistroDaSecao> = {}): void {
  try {
    logger.info({ unidade, estado, motivo, origem, ...(extra.conferido === undefined ? {} : { conferido: extra.conferido }), ...(extra.caixaLeitura ? { caixa: extra.caixaLeitura } : {}) }, LOG_RESPOSTA);
  } catch {
    // o log nunca derruba a resposta
  }
}

/** Onde a rota busca o mundo (um objeto para o teste trocar). */
export const portaDaSecao = {
  unidadeDaCaixa(caixa: number): string | undefined {
    return Number.isInteger(caixa) ? unidadeDaCaixa(caixa) : undefined;
  },
  /** Lê a seção da clínica `slug` (null = clínica inexistente ou desativada). */
  async ler(slug: string, telefone: string, nomeDoContato: string | null): Promise<SecaoPaciente | null> {
    const unit = await prisma.unit.findUnique({ where: { slug } });
    if (!unit || !unit.isActive) return null;
    return lerSecao(unit, telefone, nomeDoContato);
  },
};

export async function secaoDaConversaHandler(req: Request, res: Response): Promise<void> {
  res.setHeader('Cache-Control', 'private, no-store');
  // sem nenhuma conta na chave: 404 antes de gastar a conferência do login (a tela nem existe no menu.js nesse caso)
  if (contasDaSecaoPaciente().length === 0) {
    res.status(404).json({ error: 'desligado' });
    return;
  }
  const a = await sessaoDaAtendente(req, res);
  if (!a) return;
  const conta = a.c.conta?.conta;
  if (!conta || !contasDaSecaoPaciente().includes(conta)) {
    res.status(404).json({ error: 'desligado' });
    return;
  }
  const conversa = Number(req.query.conversa);
  if (!Number.isInteger(conversa) || conversa <= 0) {
    res.status(400).json({ error: 'conversa inválida' });
    return;
  }
  // a conversa, lida com o login de quem pediu: se o Chatwoot não a mostra para ela, o paciente também não
  let bruta: { inbox_id?: unknown; meta?: { channel?: unknown; sender?: { phone_number?: unknown; name?: unknown } } } | null;
  try {
    bruta = (await leituraComLogin(a.c, a.sessao).conversa(conversa)).bruta as typeof bruta;
  } catch (e) {
    const status = (e as { status?: number })?.status;
    res.status(status === 401 || status === 403 || status === 404 ? 404 : 502).json({ error: 'não consegui abrir esta conversa' });
    return;
  }
  const telefone = CANAIS_COM_TELEFONE.has(String(bruta?.meta?.channel ?? '')) && typeof bruta?.meta?.sender?.phone_number === 'string' ? bruta.meta.sender.phone_number : null;
  const nome = typeof bruta?.meta?.sender?.name === 'string' ? bruta.meta.sender.name : null;
  const slug = portaDaSecao.unidadeDaCaixa(Number(bruta?.inbox_id));
  if (!telefone) {
    registrarResposta(slug ?? 'sem_clinica', 'sem_telefone', 'canal_sem_telefone', 'leitura');
    res.json({ estado: 'sem_telefone' } satisfies SecaoPaciente); // Instagram, Messenger, contato sem telefone
    return;
  }
  if (!slug) {
    registrarResposta('sem_clinica', 'sem_franquia', 'caixa_sem_clinica', 'leitura');
    res.json({ estado: 'sem_franquia' } satisfies SecaoPaciente); // caixa de nenhuma clínica (ex.: Treinamento)
    return;
  }
  const chave = `${conta}/${conversa}/${telefone.replace(/\D/g, '')}`;
  const g = guardadas.get(chave);
  if (g && g.ate > Date.now()) {
    const reg = registros.get(g.r);
    registrarResposta(slug, g.r.estado, reg?.motivo ?? 'sem_registro', 'cache', reg);
    res.json(g.r);
    return;
  }
  try {
    let p = emVoo.get(chave);
    // quem chega com a leitura da mesma conversa já em andamento espera por ela (e a linha de log diz «junto», para a leitura não contar duas vezes)
    const criador = !p;
    if (!p) {
      p = portaDaSecao
        .ler(slug, telefone, nome)
        .then((r) => {
          if (r) return r;
          const fora = { estado: 'sem_franquia' } satisfies SecaoPaciente;
          registros.set(fora, { estado: 'sem_franquia', motivo: 'unidade_inativa_ou_inexistente' });
          return fora as SecaoPaciente;
        })
        .finally(() => emVoo.delete(chave));
      emVoo.set(chave, p);
    }
    const r = await p;
    const reg = registros.get(r);
    registrarResposta(slug, r.estado, reg?.motivo ?? 'sem_registro', criador ? 'leitura' : 'junto', reg);
    // só o que deu certo fica guardado: «não consegui ler» e «não deu para conferir» (cadastro sem DDD, que a clínica pode corrigir a qualquer hora) são tentados de novo no próximo pedido
    if (!NAO_FICAM_GUARDADOS.has(r.estado)) {
      if (guardadas.size > 500) guardadas.clear();
      guardadas.set(chave, { ate: Date.now() + VALE_MS, r });
    }
    res.json(r);
  } catch (e) {
    // só a classe do erro: a mensagem pode trazer a URL da franquia com nome de paciente
    logger.warn({ unidade: slug, estado: 'indisponivel', motivo: `erro_inesperado_${causaDoErro(e)}`, origem: 'leitura' }, LOG_RESPOSTA);
    res.json({ estado: 'indisponivel' } satisfies SecaoPaciente);
  }
}
