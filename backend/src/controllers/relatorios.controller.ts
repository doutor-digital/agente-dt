/**
 * Tela «Relatórios» do CRM (Doutor Digital Atende) — a API e a moldura da tela.
 *
 *  - GET /api/public/relatorios/leads?conta=N&de=AAAA-MM-DD&ate=AAAA-MM-DD — as linhas (uma conversa que nasceu no período) no formato da tela.
 *  - GET /funil/relatorios — a moldura (iframe do item «Relatórios» do menu.js); não traz dado nenhum.
 *
 * QUEM PODE: só o ADMINISTRADOR da conta, e só nas contas listadas em `CHATWOOT_RELATORIOS_CONTAS` (vazia = a tela inteira desligada). O papel vem do perfil
 * do PRÓPRIO Chatwoot (nunca do que o navegador diz) — o mesmo login que o Funil e a assistente usam. Atendente (agent) recebe 403 aqui, mesmo chamando a
 * URL direto; o item do menu.js também nem aparece para ela, mas é este arquivo que garante.
 *
 * SÓ LEITURA, no Postgres do Chatwoot, pela função `relatorio_leads` (ops/sql/2026-12-08-relatorio-leads-funcoes.sql) com o usuário `agente_metricas_leitura`. Nada é
 * gravado, nada é enviado, nenhuma mensagem é criada. Sem `CHATWOOT_DB_LEITURA_URL` ou sem a função aplicada no banco: 503 com o motivo (a tela mostra o aviso).
 */
import type { Request, Response } from 'express';
import { logger } from '../lib/logger.js';
import { contaChatwootDoAmbiente, unidadesDaContaDoChatwoot } from '../mcp-remoto/chatwoot.js';
import { configDaUnidade } from '../lib/chatwoot-unidades.js';
import { LOGO_DD_BASE64 } from '../lib/chatwoot-aparencia-wa.js';
import { leitorDoCrmDoAmbiente, type LeitorDoCrm } from '../lib/instagram-credencial.js';
import { MAX_LINHAS, contasDosRelatorios, hojeEmBelem, montarLinha, relatoriosLigadosNaConta, resolverPeriodo, type LinhaDoRelatorio } from '../lib/relatorio-leads.js';
import { paginaDosRelatorios } from '../lib/relatorios-pagina.js';
import { sessaoDaAtendente } from './funil.controller.js';

/** O mesmo pedido repetido (outra aba, outra pessoa da gestão) dentro deste prazo não volta ao banco. */
const VALE_MS = 60_000;
/** Respostas guardadas (cada uma pode ter até 20 mil linhas): poucas, e as vencidas saem a cada escrita. */
const MAX_GUARDADOS = 12;
/** Leituras ao mesmo tempo no Postgres do CRM (que também atende a recepção): passou disto, 429 e a tela tenta de novo. */
const MAX_LENDO = 3;
let lendo = 0;

interface Resposta {
  conta: number;
  de: string;
  ate: string;
  hoje: string;
  /** o dia (Belém) da conversa mais antiga das caixas que contam: a tela não compara com período anterior que começa antes disto */
  primeira: string | null;
  /** o nome da clínica, quando a conta tem uma só (senão null) */
  unidade: string | null;
  truncado: boolean;
  linhas: LinhaDoRelatorio[];
}

const guardado = new Map<string, { ate: number; v: Promise<Resposta>; lendo: boolean }>();

let leitorForcado: LeitorDoCrm | null | undefined;
let agoraForcado: (() => number) | undefined;
/** Só para teste: troca o leitor do banco (`null` = leitura desligada; `undefined` = volta ao do ambiente), o relógio, e esquece o que estava guardado. */
export function _usarNoRelatorio(opcoes: { leitor?: LeitorDoCrm | null; agora?: () => number }): void {
  leitorForcado = opcoes.leitor;
  agoraForcado = opcoes.agora;
  guardado.clear();
}
const agora = (): number => (agoraForcado ?? Date.now)();
const leitor = (): LeitorDoCrm | null => (leitorForcado !== undefined ? leitorForcado : leitorDoCrmDoAmbiente());

/** O nome da clínica quando a conta tem UMA só (a tela mostra «Doutor Hérnia Parauapebas · ontem, 07/12»); com várias, ela só diz «Relatórios». */
function unidadeDaConta(conta: number): string | null {
  const slugs = unidadesDaContaDoChatwoot(conta);
  const nome = slugs.length === 1 ? configDaUnidade(slugs[0]!)?.dadosModelos?.nome : null;
  return typeof nome === 'string' && nome.trim() ? nome.trim().slice(0, 80) : null;
}

async function ler(l: LeitorDoCrm, conta: number, de: string, ate: string, hoje: string): Promise<Resposta> {
  const [brutas, primeira] = await Promise.all([l.leadsDaConta!(conta, de, ate), l.inicioDaConta ? l.inicioDaConta(conta) : Promise.resolve(null)]);
  const truncado = brutas.length > MAX_LINHAS;
  return { conta, de, ate, hoje, primeira, unidade: unidadeDaConta(conta), truncado, linhas: brutas.slice(0, MAX_LINHAS).map(montarLinha) };
}

export async function relatoriosLeadsHandler(req: Request, res: Response): Promise<void> {
  // antes da sessão: o 400, o 401 e o 403 também não podem ficar guardados por navegador ou proxy
  res.set('Cache-Control', 'no-store');
  const a = await sessaoDaAtendente(req, res);
  if (!a) return;
  // o papel é o do perfil do Chatwoot NESTA conta; atendente (e qualquer outro papel) nunca passa
  if (a.papel !== 'administrator') {
    res.status(403).json({ error: 'só a administradora da conta vê os relatórios' });
    return;
  }
  const conta = a.c.conta!.conta;
  if (!relatoriosLigadosNaConta(conta)) {
    res.status(404).json({ error: 'os relatórios não estão ligados nesta conta' });
    return;
  }
  const hoje = hojeEmBelem(agora());
  const p = resolverPeriodo(req.query.de, req.query.ate, hoje);
  if (!p.ok) {
    res.status(400).json({ error: p.erro });
    return;
  }
  let l: LeitorDoCrm | null;
  try {
    l = leitor();
  } catch {
    l = null;
  }
  if (!l?.leadsDaConta) {
    res.status(503).json({ error: 'a leitura do CRM não está ligada neste servidor', codigo: 'leitura_do_crm_desligada' });
    return;
  }
  const chave = `${conta}|${p.de}|${p.ate}|${hoje}`;
  const g = guardado.get(chave);
  try {
    let v: Promise<Resposta>;
    if (g && g.ate > agora()) v = g.v;
    else {
      if (lendo >= MAX_LENDO) {
        res.set('Retry-After', '5');
        res.status(429).json({ error: 'muitas leituras ao mesmo tempo — tente de novo em instantes', codigo: 'muitas_leituras' });
        return;
      }
      lendo++;
      const entrada = { ate: agora() + VALE_MS, v: undefined as unknown as Promise<Resposta>, lendo: true };
      v = ler(l, conta, p.de, p.ate, hoje).finally(() => {
        lendo--;
        entrada.lendo = false;
      });
      entrada.v = v;
      // sai o que venceu; passou do teto, sai o mais antigo JÁ PRONTO (leitura em andamento nunca é despejada: o pedido igual ainda a reaproveita)
      for (const [k, x] of guardado) if (!x.lendo && x.ate <= agora()) guardado.delete(k);
      while (guardado.size >= MAX_GUARDADOS) {
        const velha = [...guardado].find(([, x]) => !x.lendo)?.[0];
        if (velha === undefined) break;
        guardado.delete(velha);
      }
      guardado.set(chave, entrada);
      // falha NÃO fica guardada: o próximo pedido tenta de novo
      v.catch(() => {
        if (guardado.get(chave)?.v === v) guardado.delete(chave);
      });
    }
    res.json(await v);
  } catch (e) {
    // o texto do erro do banco nunca vai para a tela (pode trazer nome de função, de usuário…)
    logger.warn({ err: String(e).slice(0, 300), conta }, 'relatorios: leitura do CRM falhou');
    res.status(503).json({ error: 'não consegui ler os relatórios agora — tente de novo em instantes', codigo: 'crm_indisponivel' });
  }
}

/** A moldura da tela. Fora do CRM (sem sessão) ela fica no aviso «abra pelo menu»; quem manda no dado é a API acima. */
export function paginaRelatoriosHandler(_req: Request, res: Response): void {
  const conta = contaChatwootDoAmbiente();
  if (!conta || !contasDosRelatorios().length) {
    res.status(404).type('html').send('<!doctype html><meta charset="utf-8"><p style="font-family:sans-serif;padding:24px">Relatórios desligados.</p>');
    return;
  }
  res.type('html').set('Cache-Control', 'no-store').send(paginaDosRelatorios(new URL(conta.url).origin, `data:image/png;base64,${LOGO_DD_BASE64}`));
}
