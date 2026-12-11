import { describe, it, mock } from 'node:test';
import { logger } from './logger.js';
import assert from 'node:assert/strict';
import {
  EVENTO_PADRAO,
  REGRA_DO_SINAL,
  REGRA_DO_SINAL_SECO,
  _limparRecusasParaTeste,
  configDoSinal,
  mensagemDoSinal,
  montarEventoDoSinal,
  registrarSinal,
  sinaisDaConversa,
  TIPOS_DE_SINAL,
  type ArmazemDeSinais,
  type ConfigDoSinal,
  type DepsDoSinal,
  type ResultadoDoSinal,
} from './capi-whatsapp.js';
import type { PortaDaMeta, ResultadoDaMeta } from './chatwoot-capi.js';
import type { Estado } from './automacoes-estado.js';

const AGORA = new Date('2026-12-03T15:00:00Z');
const WABA = '2146287749563217';
const CLID = 'AfXyz_clid-do-anuncio-123';

function armazemEmMemoria(): ArmazemDeSinais & { linhas_: Array<{ caixa: number; conversa: number; regra: string; modo: string }>; ordem: string[] } {
  const linhas_: Array<{ caixa: number; conversa: number; regra: string; modo: string }> = [];
  const ordem: string[] = [];
  return {
    linhas_,
    ordem,
    async linhas(caixa, conversa) {
      return linhas_.filter((l) => l.caixa === caixa && l.conversa === conversa).map((l) => ({ regra: l.regra, modo: l.modo, criadoEm: AGORA }));
    },
    async registrar(caixa, conversa, regra, modo) {
      if (linhas_.some((l) => l.caixa === caixa && l.conversa === conversa && l.regra === regra)) return false;
      linhas_.push({ caixa, conversa, regra, modo });
      ordem.push(`registrar:${regra}`);
      return true;
    },
    async modoDaLinha(caixa, conversa, regra) {
      return linhas_.find((l) => l.caixa === caixa && l.conversa === conversa && l.regra === regra)?.modo ?? null;
    },
    async desfazer(caixa, conversa, regra) {
      const i = linhas_.findIndex((l) => l.caixa === caixa && l.conversa === conversa && l.regra === regra);
      if (i >= 0) linhas_.splice(i, 1);
      ordem.push(`desfazer:${regra}`);
    },
    async caixaJaEnviou(caixa, exceto) {
      return linhas_.some((l) => l.caixa === caixa && l.conversa !== exceto && l.modo === 'enviado' && l.regra.startsWith('sinal-capi:'));
    },
    async marcar(caixa, conversa, regra, modo) {
      const l = linhas_.find((x) => x.caixa === caixa && x.conversa === conversa && x.regra === regra);
      if (l) l.modo = modo;
    },
  };
}

interface Montagem {
  deps: DepsDoSinal;
  armazem: ReturnType<typeof armazemEmMemoria>;
  enviados: Array<{ dataset: string; token: string; evento: Record<string, any> }>;
  datasets: string[];
  resposta: { atual: ResultadoDaMeta };
  cfg: ConfigDoSinal;
  estado: { v: Estado };
  capi: { v: Estado };
  clique: { v: { ctwaClid: string; anuncio: string | null } | null };
  token: { v: string | null };
}

function montar(over: Partial<ConfigDoSinal> = {}): Montagem {
  _limparRecusasParaTeste(); // o disjuntor de token recusado é estado do módulo: cada teste começa limpo
  const armazem = armazemEmMemoria();
  const enviados: Montagem['enviados'] = [];
  const datasets: string[] = [];
  const resposta = { atual: { tipo: 'ok' } as ResultadoDaMeta };
  const cfg: ConfigDoSinal = { datasetId: '999000111', etiquetaManual: false, eventos: { ...EVENTO_PADRAO }, valor: 350, conviveComChatwootCapi: false, problema: null, ...over };
  const estado = { v: 'ligado' as Estado };
  const capi = { v: 'desligado' as Estado };
  const clique = { v: { ctwaClid: CLID, anuncio: 'ad-77' } as Montagem['clique']['v'] };
  const token = { v: 'TOKEN-SECRETO-DA-META' as string | null };
  const meta: PortaDaMeta = {
    async dataset(waba) {
      datasets.push(waba);
      return '555666777';
    },
    async enviar(dataset, tk, evento) {
      armazem.ordem.push('meta');
      enviados.push({ dataset, token: tk, evento: evento as Record<string, any> });
      return resposta.atual;
    },
  };
  const deps: DepsDoSinal = {
    armazem,
    meta,
    estado: () => estado.v,
    estadoDoChatwootCapi: () => capi.v,
    config: () => cfg,
    token: () => token.v,
    clique: async () => clique.v,
    agora: () => AGORA,
  };
  return { deps, armazem, enviados, datasets, resposta, cfg, estado, capi, clique, token };
}

/** A unidade já teve um envio CONFIRMADO pela Meta (outra conversa): só então uma recusa trava a conversa. */
async function armar(m: Montagem): Promise<void> {
  const antes = m.resposta.atual;
  m.resposta.atual = { tipo: 'ok' };
  assert.equal((await clicar(m, 'lead_qualificado', 900)).tipo, 'enviado');
  m.resposta.atual = antes;
}
/** Um portão para segurar uma operação do armazém até o teste mandar (determinístico: nada de timers). */
function comPortao(): { espera: Promise<void>; abrir: () => void } {
  let abrir!: () => void;
  const espera = new Promise<void>((r) => {
    abrir = r;
  });
  return { espera, abrir };
}
/** Deixa as promessas pendentes avançarem até parar nos portões (várias voltas da fila de microtarefas + 1 da de macrotarefas). */
const deixarCorrer = () => new Promise<void>((r) => setImmediate(r));
const clicar = (m: Montagem, tipo: 'lead_qualificado' | 'agendou', conversa = 11) => registrarSinal(m.deps, { slug: 'doutor-hernia-parauapebas', caixa: 3, conversa, tipo, waba: WABA });

describe('configuração por unidade', () => {
  it('sem configuração: nada configurado (sem dataset, sem valor) e os nomes de evento do combinado com a agência', () => {
    const c = configDoSinal('x', {});
    assert.deepEqual(c, { datasetId: null, etiquetaManual: false, eventos: { lead_qualificado: 'LeadSubmitted', agendou: 'Purchase' }, valor: null, conviveComChatwootCapi: false, problema: null });
  });
  it('JSON quebrado, campo inválido e unidade de outra: cai no padrão seguro', () => {
    assert.equal(configDoSinal('x', { CAPI_WHATSAPP_CONFIG: '{quebrado' }).datasetId, null);
    const e = { CAPI_WHATSAPP_CONFIG: JSON.stringify({ x: { datasetId: 'abc', eventoAgendou: 'Qualquer', valor: -5, etiquetaManual: 'sim' }, y: { datasetId: '123456' } }) };
    const c = configDoSinal('x', e);
    assert.deepEqual([c.datasetId, c.eventos.agendou, c.valor, c.etiquetaManual], [null, 'Purchase', null, false]);
    assert.equal(configDoSinal('z', e).datasetId, null, 'a configuração de y não vale para z');
  });
  it('lê datasetId, eventos, valor e etiquetaManual válidos', () => {
    const e = { CAPI_WHATSAPP_CONFIG: JSON.stringify({ x: { datasetId: '123456', eventoLead: 'LeadSubmitted', eventoAgendou: 'AddToCart', valor: 350.5, etiquetaManual: true, conviveComChatwootCapi: true } }) };
    assert.deepEqual(configDoSinal('x', e), { datasetId: '123456', etiquetaManual: true, eventos: { lead_qualificado: 'LeadSubmitted', agendou: 'AddToCart' }, valor: 350.5, conviveComChatwootCapi: true, problema: null });
  });
});

describe('o corpo do evento (Conversions API for Business Messaging)', () => {
  const base = { caixa: 3, conversa: 11, eventTime: 1796310000, waba: WABA, ctwaClid: CLID, valor: 350 };
  it('LeadSubmitted: exatamente o formato pedido, com ctwa_clid e WABA SEM hash e sem dado do paciente', () => {
    const e = montarEventoDoSinal({ ...base, evento: 'LeadSubmitted', tipo: 'lead_qualificado' });
    assert.deepEqual(e, {
      event_name: 'LeadSubmitted',
      event_time: 1796310000,
      event_id: 'sinal-3-11-lead_qualificado',
      action_source: 'business_messaging',
      messaging_channel: 'whatsapp',
      user_data: { whatsapp_business_account_id: WABA, ctwa_clid: CLID },
    });
  });
  it('Purchase leva currency e value; os outros não', () => {
    const p = montarEventoDoSinal({ ...base, evento: 'Purchase', tipo: 'agendou' });
    assert.deepEqual(p.custom_data, { currency: 'BRL', value: 350 });
    assert.equal(p.event_id, 'sinal-3-11-agendou');
    assert.equal(montarEventoDoSinal({ ...base, evento: 'LeadSubmitted', tipo: 'lead_qualificado' }).custom_data, undefined);
  });
});

describe('o botão, em cada modo', () => {
  it('DESLIGADO (o nascimento): não olha nada, não grava, não chama a Meta', async () => {
    const m = montar();
    m.estado.v = 'desligado';
    assert.deepEqual(await clicar(m, 'agendou'), { tipo: 'desligado' });
    assert.equal(m.armazem.linhas_.length, 0);
    assert.equal(m.enviados.length, 0);
    assert.equal(m.datasets.length, 0);
  });

  it('SECO: registra «enviaria» UMA vez e NÃO chama a Meta (nem para descobrir o dataset)', async () => {
    const m = montar({ datasetId: null }); // sem dataset: ligado teria que perguntar à Meta; seco não pode
    m.estado.v = 'seco';
    for (let i = 0; i < 3; i++) assert.deepEqual(await clicar(m, 'lead_qualificado'), { tipo: 'seco', evento: 'LeadSubmitted' });
    assert.equal(m.enviados.length, 0);
    assert.equal(m.datasets.length, 0, 'o seco não consulta nem o dataset');
    assert.deepEqual(m.armazem.linhas_.map((l) => l.regra), [REGRA_DO_SINAL_SECO('lead_qualificado')], 'uma linha de seco, nenhuma linha de «enviado»');
  });

  it('SECO sem clique de anúncio não grava nada', async () => {
    const m = montar();
    m.estado.v = 'seco';
    m.clique.v = null;
    assert.deepEqual(await clicar(m, 'lead_qualificado'), { tipo: 'sem_clique' });
    assert.equal(m.armazem.linhas_.length, 0);
  });

  it('LIGADO: manda o evento ao dataset da configuração com o token da unidade', async () => {
    const m = montar();
    assert.deepEqual(await clicar(m, 'lead_qualificado'), { tipo: 'enviado', evento: 'LeadSubmitted' });
    assert.equal(m.enviados.length, 1);
    assert.equal(m.enviados[0]!.dataset, '999000111');
    assert.equal(m.enviados[0]!.token, 'TOKEN-SECRETO-DA-META');
    assert.equal(m.enviados[0]!.evento.user_data.ctwa_clid, CLID);
    assert.equal(m.datasets.length, 0, 'dataset da configuração: não pergunta à Meta');
  });

  it('LIGADO sem datasetId na configuração: descobre pela WABA da caixa', async () => {
    const m = montar({ datasetId: null });
    await clicar(m, 'lead_qualificado');
    assert.deepEqual(m.datasets, [WABA]);
    assert.equal(m.enviados[0]!.dataset, '555666777');
  });

  it('UM evento por conversa e botão: o segundo clique não chama a Meta', async () => {
    const m = montar();
    await clicar(m, 'lead_qualificado');
    assert.deepEqual(await clicar(m, 'lead_qualificado'), { tipo: 'ja_enviado' });
    assert.equal(m.enviados.length, 1);
    // o outro botão e outra conversa são eventos próprios
    assert.equal((await clicar(m, 'agendou')).tipo, 'enviado');
    assert.equal((await clicar(m, 'lead_qualificado', 12)).tipo, 'enviado');
    assert.equal(m.enviados.length, 3);
  });

  it('dois cliques SIMULTÂNEOS (ou duas cópias do servidor) mandam UM evento só', async () => {
    const m = montar();
    const [a, b] = await Promise.all([clicar(m, 'lead_qualificado'), clicar(m, 'lead_qualificado')]);
    assert.equal(m.enviados.length, 1);
    assert.deepEqual([a.tipo, b.tipo].sort(), ['enviado', 'ja_enviado']);
  });

  it('a linha é gravada ANTES de chamar a Meta', async () => {
    const m = montar();
    await clicar(m, 'lead_qualificado');
    assert.deepEqual(m.armazem.ordem, [`registrar:${REGRA_DO_SINAL('lead_qualificado')}`, 'meta']);
  });

  it('a Meta caiu (transitório): desfaz a linha e o botão pode ser apertado de novo', async () => {
    const m = montar();
    m.resposta.atual = { tipo: 'transitorio', detalhe: 'x' };
    assert.equal((await clicar(m, 'lead_qualificado')).tipo, 'falhou');
    assert.equal(m.armazem.linhas_.length, 0, 'sem linha');
    m.resposta.atual = { tipo: 'ok' };
    assert.equal((await clicar(m, 'lead_qualificado')).tipo, 'enviado');
  });

  it('RECUSA DEFINITIVA da Meta: «recusada», a linha fica «recusado» e o 2º clique NÃO vai à Meta nem oferece «tente de novo»; o cartão mostra «recusado»', async () => {
    const m = montar();
    await armar(m);
    m.resposta.atual = { tipo: 'recusou', detalhe: 'ctwa_clid inválido' };
    assert.deepEqual(await clicar(m, 'lead_qualificado'), { tipo: 'recusada' });
    assert.equal(m.armazem.linhas_.find((l) => l.conversa === 11)!.modo, 'recusado');
    m.resposta.atual = { tipo: 'ok' };
    assert.deepEqual(await clicar(m, 'lead_qualificado'), { tipo: 'recusada' });
    assert.equal(m.enviados.length, 2, 'o envio que armou a unidade + só a primeira tentativa desta conversa');
    assert.equal((await sinaisDaConversa(m.deps, 'doutor-hernia-parauapebas', 3, 11)).lead_qualificado, 'recusado');
    assert.ok(!/tente de novo|instantes/i.test(mensagemDoSinal({ tipo: 'recusada' }, 'lead_qualificado')));
  });

  it('o banco falha DEPOIS de gravar a linha do botão e ANTES de reivindicar a do chatwoot-capi: solta as duas, NADA vai à Meta e o botão volta a valer', async () => {
    const m = montar({ conviveComChatwootCapi: true });
    m.capi.v = 'ligado';
    const registrarOriginal = m.armazem.registrar;
    m.armazem.registrar = async (caixa, conversa, regra, modo, texto, criadoEm) => {
      if (regra === 'capi:Purchase') throw new Error('banco caiu');
      return registrarOriginal(caixa, conversa, regra, modo, texto, criadoEm);
    };
    assert.deepEqual(await clicar(m, 'agendou'), { tipo: 'falhou', detalhe: 'banco' });
    assert.equal(m.enviados.length, 0);
    assert.equal(m.armazem.linhas_.length, 0, 'a trava do botão não ficou «enviado» sem nada ter ido');
    m.armazem.registrar = registrarOriginal;
    assert.equal((await clicar(m, 'agendou')).tipo, 'enviado');
  });

  it('a porta da Meta que LANÇA vale como «incerto» (pode ter ido): não repete', async () => {
    const m = montar();
    m.deps.meta = { dataset: async () => '1', enviar: async () => { throw new Error('socket'); } };
    assert.deepEqual(await clicar(m, 'lead_qualificado'), { tipo: 'incerto' });
    assert.equal(m.armazem.linhas_[0]!.modo, 'incerto');
  });

  it('os DOIS botões no MESMO evento: configuração recusada (nada vai à Meta, nem em seco)', async () => {
    const c = configDoSinal('x', { CAPI_WHATSAPP_CONFIG: JSON.stringify({ x: { eventoLead: 'LeadSubmitted', eventoAgendou: 'LeadSubmitted' } }) });
    assert.match(c.problema ?? '', /mesmo evento/);
    for (const estado of ['ligado', 'seco'] as const) {
      const m = montar({ eventos: { lead_qualificado: 'LeadSubmitted', agendou: 'LeadSubmitted' }, problema: c.problema });
      m.estado.v = estado;
      assert.equal((await clicar(m, 'lead_qualificado')).tipo, 'sem_config');
      assert.equal((await clicar(m, 'agendou')).tipo, 'sem_config');
      assert.equal(m.enviados.length + m.armazem.linhas_.length, 0, estado);
    }
    assert.equal(configDoSinal('x', {}).problema, null);
  });

  it('a Meta recusa o TOKEN/permissão: a 1ª tentativa vai, as seguintes (5 min) NÃO chamam a Meta; passado o prazo tenta de novo', async () => {
    _limparRecusasParaTeste();
    const m = montar();
    let agora = AGORA.getTime();
    m.deps.agora = () => new Date(agora);
    m.resposta.atual = { tipo: 'config', detalhe: 'token' };
    assert.equal((await clicar(m, 'lead_qualificado')).tipo, 'sem_config');
    assert.equal(m.armazem.linhas_.length, 0, 'sem linha: o botão continua valendo');
    for (let i = 0; i < 5; i++) assert.equal((await clicar(m, 'lead_qualificado')).tipo, 'sem_config');
    assert.equal(m.enviados.length, 1, 'só a primeira chegou à Meta');
    agora += 6 * 60_000;
    m.resposta.atual = { tipo: 'ok' };
    assert.equal((await clicar(m, 'lead_qualificado')).tipo, 'enviado');
    _limparRecusasParaTeste();
  });

  it('sem dataset configurado e o token recusado na consulta da WABA: o 1º clique consulta, os seguintes (5 min) NÃO batem na Meta', async () => {
    const m = montar({ datasetId: null });
    let consultas = 0;
    m.deps.meta = { dataset: async () => { consultas++; throw new Error('Meta 401'); }, enviar: async () => ({ tipo: 'ok' }) };
    for (let i = 0; i < 6; i++) assert.equal((await clicar(m, 'lead_qualificado')).tipo, 'sem_config');
    assert.equal(consultas, 1);
  });

  it('o dataset fixo da unidade (META_DATASET_ID_<SUFIXO>, o do chatwoot-capi) vale quando a configuração do botão não traz o seu: não consulta a WABA', async () => {
    const m = montar({ datasetId: null });
    m.deps.datasetDaUnidade = () => '777888999';
    assert.equal((await clicar(m, 'lead_qualificado')).tipo, 'enviado');
    assert.equal(m.enviados[0]!.dataset, '777888999');
    assert.deepEqual(m.datasets, []);
  });

  it('o token só é lido quando vai MESMO à Meta (desligado e seco não gastam a consulta)', async () => {
    const m = montar();
    let leituras = 0;
    m.deps.token = () => { leituras++; return 'T'; };
    m.estado.v = 'desligado';
    await clicar(m, 'lead_qualificado');
    m.estado.v = 'seco';
    await clicar(m, 'lead_qualificado');
    assert.equal(leituras, 0);
    m.estado.v = 'ligado';
    await clicar(m, 'lead_qualificado');
    assert.equal(leituras, 1);
  });

  it('«incerto» devolve o aviso certo no 2º clique e o log diz qual linha apagar para liberar o botão', async () => {
    const m = montar();
    m.resposta.atual = { tipo: 'incerto', detalhe: 'tempo esgotado' };
    await clicar(m, 'lead_qualificado');
    assert.deepEqual(await clicar(m, 'lead_qualificado'), { tipo: 'incerto' });
    assert.equal(m.armazem.linhas_[0]!.regra, REGRA_DO_SINAL('lead_qualificado'));
  });

  it('tempo esgotado SEM resposta: pode ter ido, então fica «incerto» e NÃO repete', async () => {
    const m = montar();
    m.resposta.atual = { tipo: 'incerto', detalhe: 'tempo esgotado' };
    assert.deepEqual(await clicar(m, 'lead_qualificado'), { tipo: 'incerto' });
    m.resposta.atual = { tipo: 'ok' };
    // o segundo clique continua dizendo a verdade («sem resposta»), não «já enviado»
    assert.deepEqual(await clicar(m, 'lead_qualificado'), { tipo: 'incerto' });
    assert.equal(m.enviados.length, 1);
    assert.equal(m.armazem.linhas_[0]!.modo, 'incerto');
  });

  it('o INSERT da linha do chatwoot-capi foi gravado mas a resposta se perdeu (lança): a linha órfã «botao» é achada e solta junto com a do botão', async () => {
    const m = montar({ conviveComChatwootCapi: true });
    m.capi.v = 'ligado';
    const registrarOriginal = m.armazem.registrar;
    m.armazem.registrar = async (caixa, conversa, regra, modo, texto, criadoEm) => {
      const gravou = await registrarOriginal(caixa, conversa, regra, modo, texto, criadoEm);
      if (regra === 'capi:Purchase') throw new Error('conexão caiu depois do COMMIT');
      return gravou;
    };
    assert.deepEqual(await clicar(m, 'agendou'), { tipo: 'falhou', detalhe: 'banco' });
    assert.equal(m.enviados.length, 0);
    assert.equal(m.armazem.linhas_.length, 0, 'nenhuma linha órfã: o chatwoot-capi não fica travado sem Purchase nenhum');
  });

  it('a porta da Meta que lança de forma SÍNCRONA vale como «incerto» (não explode, não repete)', async () => {
    const m = montar();
    (m.deps.meta as { enviar: unknown }).enviar = () => {
      throw new Error('falha síncrona com TOKEN-SECRETO-DA-META');
    };
    assert.deepEqual(await clicar(m, 'lead_qualificado'), { tipo: 'incerto' });
    assert.equal(m.armazem.linhas_[0]!.modo, 'incerto');
  });

  it('3 recusas SEGUIDAS da Meta na unidade = configuração (dataset/permissão), não o clique: a 3ª solta a trava, pausa a unidade e não deixa «recusado» a conversa', async () => {
    const m = montar();
    await armar(m);
    m.resposta.atual = { tipo: 'recusou', detalhe: 'Unsupported post request' };
    assert.equal((await clicar(m, 'lead_qualificado', 21)).tipo, 'recusada');
    assert.equal((await clicar(m, 'lead_qualificado', 22)).tipo, 'recusada');
    assert.equal(m.armazem.linhas_.filter((l) => l.modo === 'recusado').length, 2);
    const terceira = await clicar(m, 'lead_qualificado', 23);
    assert.equal(terceira.tipo, 'sem_config');
    assert.deepEqual(m.armazem.linhas_.filter((l) => l.conversa !== 900), [], 'a 3ª e as DUAS anteriores da sequência ficam livres: o botão volta a valer depois de acertar a configuração');
    const antes = m.enviados.length;
    m.resposta.atual = { tipo: 'ok' };
    assert.equal((await clicar(m, 'lead_qualificado', 24)).tipo, 'sem_config', 'disjuntor armado: não martela a Meta');
    assert.equal(m.enviados.length, antes);
  });

  it('um envio ok ZERA a contagem de recusas seguidas (recusas espaçadas por cliques ruins não armam o disjuntor)', async () => {
    const m = montar();
    await armar(m);
    for (const conversa of [31, 32]) {
      m.resposta.atual = { tipo: 'recusou', detalhe: 'ctwa_clid inválido' };
      assert.equal((await clicar(m, 'lead_qualificado', conversa)).tipo, 'recusada');
    }
    m.resposta.atual = { tipo: 'ok' };
    assert.equal((await clicar(m, 'lead_qualificado', 33)).tipo, 'enviado');
    m.resposta.atual = { tipo: 'recusou', detalhe: 'ctwa_clid inválido' };
    assert.equal((await clicar(m, 'lead_qualificado', 34)).tipo, 'recusada', 'a 3ª recusa desde o último ok não existe: foi a 1ª');
  });

  it('recusas ESPAÇADAS (fora da janela de 10 min) não armam o disjuntor; e uma resposta «incerta»/passageira no meio também quebra a sequência', async () => {
    const m = montar();
    let agora = AGORA.getTime();
    m.deps.agora = () => new Date(agora);
    await armar(m);
    m.resposta.atual = { tipo: 'recusou', detalhe: 'ctwa_clid inválido' };
    assert.equal((await clicar(m, 'lead_qualificado', 41)).tipo, 'recusada');
    assert.equal((await clicar(m, 'lead_qualificado', 42)).tipo, 'recusada');
    agora += 11 * 60_000;
    assert.equal((await clicar(m, 'lead_qualificado', 43)).tipo, 'recusada', 'a sequência anterior expirou: esta é a 1ª');
    m.resposta.atual = { tipo: 'transitorio', detalhe: '503' };
    assert.equal((await clicar(m, 'lead_qualificado', 44)).tipo, 'falhou');
    m.resposta.atual = { tipo: 'recusou', detalhe: 'ctwa_clid inválido' };
    assert.equal((await clicar(m, 'lead_qualificado', 45)).tipo, 'recusada', 'a falha passageira quebrou a sequência: 1ª de novo');
    assert.equal((await clicar(m, 'lead_qualificado', 46)).tipo, 'recusada');
  });

  it('ENQUANTO a unidade não teve nenhum envio confirmado, a recusa SOLTA a trava (tem cara de configuração): a conversa não fica «recusado» e o botão tenta de novo', async () => {
    const m = montar();
    m.resposta.atual = { tipo: 'recusou', detalhe: 'Unsupported post request' };
    assert.deepEqual(await clicar(m, 'lead_qualificado', 51), { tipo: 'falhou', detalhe: 'recusou' });
    assert.equal(m.armazem.linhas_.length, 0, 'nenhuma linha «recusado» nem «enviado»');
    m.resposta.atual = { tipo: 'ok' };
    assert.equal((await clicar(m, 'lead_qualificado', 51)).tipo, 'enviado', 'depois de acertar a configuração a mesma conversa envia');
  });

  it('a janela de 10 min NÃO desliza a cada recusa: contada da 1ª; a 3ª, fora dela, é a 1ª de uma sequência nova', async () => {
    const m = montar();
    let agora = AGORA.getTime();
    m.deps.agora = () => new Date(agora);
    await armar(m);
    m.resposta.atual = { tipo: 'recusou', detalhe: 'ctwa_clid inválido' };
    assert.equal((await clicar(m, 'lead_qualificado', 61)).tipo, 'recusada');
    agora += 6 * 60_000;
    assert.equal((await clicar(m, 'lead_qualificado', 62)).tipo, 'recusada');
    agora += 6 * 60_000; // 12 min depois da 1ª (só 6 depois da 2ª): com janela deslizante armaria o disjuntor
    assert.equal((await clicar(m, 'lead_qualificado', 63)).tipo, 'recusada');
    assert.equal(m.armazem.linhas_.filter((l) => l.modo === 'recusado').length, 3, 'nenhuma foi solta: não era configuração');
  });

  it('se a marcação «recusado» FALHAR, o painel não mostra «enviado»: a trava é solta e o botão responde «falhou»', async () => {
    const m = montar();
    await armar(m);
    m.armazem.marcar = async () => {
      throw new Error('banco caiu');
    };
    m.resposta.atual = { tipo: 'recusou', detalhe: 'ctwa_clid inválido' };
    assert.deepEqual(await clicar(m, 'lead_qualificado', 71), { tipo: 'falhou', detalhe: 'banco' });
    assert.equal(m.armazem.linhas_.filter((l) => l.conversa === 71).length, 0);
    assert.equal((await sinaisDaConversa(m.deps, 'doutor-hernia-parauapebas', 3, 71)).lead_qualificado, null);
  });

  it('apertar o botão 3 vezes na MESMA conversa ruim (unidade ainda sem envio confirmado) não arma o disjuntor da unidade: conta CONVERSAS distintas', async () => {
    const m = montar();
    m.resposta.atual = { tipo: 'recusou', detalhe: 'ctwa_clid inválido' };
    for (let i = 0; i < 4; i++) assert.deepEqual(await clicar(m, 'lead_qualificado', 81), { tipo: 'falhou', detalhe: 'recusou' });
    m.resposta.atual = { tipo: 'ok' };
    assert.equal((await clicar(m, 'lead_qualificado', 82)).tipo, 'enviado', 'outra conversa não foi bloqueada pelos cliques repetidos');
    assert.ok(/não precisa apertar de novo/.test(mensagemDoSinal({ tipo: 'falhou', detalhe: 'recusou' }, 'lead_qualificado')));
  });

  it('depois de um REINÍCIO do processo a unidade que já enviou antes (linha «enviado» no banco) continua tratando a recusa como clique ruim (trava), não como configuração', async () => {
    const m = montar();
    m.armazem.linhas_.push({ caixa: 3, conversa: 900, regra: REGRA_DO_SINAL('lead_qualificado'), modo: 'enviado' }); // veio do banco; a memória do processo está vazia
    m.resposta.atual = { tipo: 'recusou', detalhe: 'ctwa_clid inválido' };
    assert.deepEqual(await clicar(m, 'lead_qualificado', 91), { tipo: 'recusada' });
    assert.equal(m.armazem.linhas_.find((l) => l.conversa === 91)!.modo, 'recusado');
  });

  it('recusas SIMULTÂNEAS na mesma unidade não perdem contagem nem conversa: a 3ª ainda arma o disjuntor e solta as duas', async () => {
    const m = montar();
    await armar(m);
    m.resposta.atual = { tipo: 'recusou', detalhe: 'Unsupported post request' };
    const rs = await Promise.all([clicar(m, 'lead_qualificado', 101), clicar(m, 'lead_qualificado', 102), clicar(m, 'lead_qualificado', 103)]);
    assert.ok(rs.some((r) => r.tipo === 'sem_config'), 'o disjuntor armou');
    assert.ok(rs.every((r) => r.tipo === 'sem_config'), 'as duas primeiras veem o disjuntor armado depois de marcar e se soltam');
    assert.deepEqual(m.armazem.linhas_.filter((l) => l.conversa !== 900), [], 'nenhuma conversa ficou «recusado» para trás');
  });

  it('«recusado» não marcou E a trava não soltou (banco fora): o painel recebe a verdade («recusada»), não «falhou, tente de novo»', async () => {
    const m = montar();
    await armar(m);
    const falha = async () => {
      throw new Error('banco fora');
    };
    m.armazem.marcar = falha;
    m.armazem.desfazer = falha;
    m.resposta.atual = { tipo: 'recusou', detalhe: 'ctwa_clid inválido' };
    assert.deepEqual(await clicar(m, 'lead_qualificado', 111), { tipo: 'recusada' });
  });

  it('a linha nasce «pendente» e só vira «enviado» quando a Meta CONFIRMA (o «enviado» é prova de envio)', async () => {
    const m = montar();
    let visto: string | undefined;
    const original = m.deps.meta.enviar;
    m.deps.meta.enviar = async (...a) => {
      visto = m.armazem.linhas_.find((l) => l.conversa === 11)?.modo;
      return original(...a);
    };
    assert.equal((await clicar(m, 'lead_qualificado')).tipo, 'enviado');
    assert.equal(visto, 'pendente', 'durante a chamada à Meta');
    assert.equal(m.armazem.linhas_[0]!.modo, 'enviado', 'depois da confirmação');
    // um 2º clique durante a chamada responde «já enviado» (a trava vale desde a linha «pendente»)
    const n = montar();
    n.deps.meta.enviar = async () => ({ tipo: 'ok' });
    n.armazem.linhas_.push({ caixa: 3, conversa: 12, regra: REGRA_DO_SINAL('lead_qualificado'), modo: 'pendente' });
    assert.deepEqual(await clicar(n, 'lead_qualificado', 12), { tipo: 'ja_enviado' });
  });

  it('uma linha «pendente» (outra conversa AINDA na chamada) NÃO conta como «a unidade já enviou»: a recusa solta a trava', async () => {
    const m = montar();
    m.armazem.linhas_.push({ caixa: 3, conversa: 900, regra: REGRA_DO_SINAL('lead_qualificado'), modo: 'pendente' });
    m.resposta.atual = { tipo: 'recusou', detalhe: 'Unsupported post request' };
    assert.deepEqual(await clicar(m, 'lead_qualificado', 121), { tipo: 'falhou', detalhe: 'recusou' });
    assert.equal(m.armazem.linhas_.filter((l) => l.conversa === 121).length, 0);
  });

  it('«já enviou» é por CAIXA (a mesma chave do banco): o envio ok da caixa 3 não arma a caixa 4 da mesma unidade', async () => {
    const m = montar();
    await armar(m); // caixa 3
    m.resposta.atual = { tipo: 'recusou', detalhe: 'Unsupported post request' };
    const naCaixa4 = await registrarSinal(m.deps, { slug: 'doutor-hernia-parauapebas', caixa: 4, conversa: 131, tipo: 'lead_qualificado', waba: WABA });
    assert.deepEqual(naCaixa4, { tipo: 'falhou', detalhe: 'recusou' }, 'a caixa 4 ainda não enviou nada: a recusa não trava');
    assert.equal((await clicar(m, 'lead_qualificado', 132)).tipo, 'recusada', 'a caixa 3 já enviou: a recusa trava');
  });

  it('outra conversa arma o disjuntor ENQUANTO esta ainda está sendo marcada «recusado»: esta também é solta (era configuração)', async () => {
    const m = montar();
    await armar(m);
    const marcarOriginal = m.armazem.marcar;
    const portao = comPortao();
    m.armazem.marcar = async (...a) => {
      await portao.espera; // só termina quando o teste manda: sem timers
      return marcarOriginal(...a);
    };
    m.resposta.atual = { tipo: 'recusou', detalhe: 'Unsupported post request' };
    const lentas = [clicar(m, 'lead_qualificado', 141), clicar(m, 'lead_qualificado', 142)];
    await deixarCorrer();
    const terceira = await clicar(m, 'lead_qualificado', 143); // não chama marcar: arma o disjuntor
    portao.abrir();
    const rs = await Promise.all(lentas);
    assert.equal(terceira.tipo, 'sem_config');
    assert.ok(rs.every((r) => r.tipo === 'sem_config'), 'as duas que ainda eram marcadas veem o disjuntor armado');
    assert.deepEqual(m.armazem.linhas_.filter((l) => l.conversa !== 900), [], 'nenhuma ficou «recusado» para trás');
  });

  it('REPRO 599 (1): uma conversa que se solta sozinha DURANTE a soltura do disjuntor não faz o laço pular outra (cópia da lista)', async () => {
    const m = montar();
    await armar(m);
    m.resposta.atual = { tipo: 'recusou', detalhe: 'Unsupported post request' };
    const marcarOriginal = m.armazem.marcar;
    const portaoMarcar = comPortao();
    m.armazem.marcar = async (...a) => {
      await portaoMarcar.espera;
      return marcarOriginal(...a);
    };
    const x = clicar(m, 'lead_qualificado', 202); // 1ª da sequência: entra na lista e fica marcando
    await deixarCorrer();
    m.armazem.marcar = marcarOriginal;
    assert.equal((await clicar(m, 'lead_qualificado', 201)).tipo, 'recusada'); // 2ª, rápida: fica «recusado»; lista = [202, 201]
    const modoOriginal = m.armazem.modoDaLinha;
    const portaoModo = comPortao();
    m.armazem.modoDaLinha = async (c, conv, r) => {
      if (conv === 202) await portaoModo.espera;
      return modoOriginal(c, conv, r);
    };
    const c = clicar(m, 'lead_qualificado', 203); // 3ª: arma o disjuntor e começa a percorrer a lista, parada na 202
    await deixarCorrer();
    portaoMarcar.abrir(); // a 202 termina de marcar, vê o disjuntor armado e se tira da lista NO MEIO do laço
    assert.equal((await x).tipo, 'sem_config');
    portaoModo.abrir();
    assert.equal((await c).tipo, 'sem_config');
    assert.deepEqual(m.armazem.linhas_.filter((l) => l.conversa !== 900), [], 'a 201 foi solta pelo disjuntor (não foi pulada)');
  });

  it('REPRO 599 (2): conversa solta (marcar falhou) e clicada DE NOVO na janela volta à lista e o disjuntor a solta', async () => {
    const m = montar();
    await armar(m);
    m.resposta.atual = { tipo: 'recusou', detalhe: 'Unsupported post request' };
    const marcarOriginal = m.armazem.marcar;
    m.armazem.marcar = async () => {
      throw new Error('banco passageiro');
    };
    assert.deepEqual(await clicar(m, 'lead_qualificado', 301), { tipo: 'falhou', detalhe: 'banco' });
    m.armazem.marcar = marcarOriginal;
    assert.equal((await clicar(m, 'lead_qualificado', 301)).tipo, 'recusada', '2º clique: agora marca «recusado»');
    assert.equal((await clicar(m, 'lead_qualificado', 302)).tipo, 'recusada');
    assert.equal((await clicar(m, 'lead_qualificado', 303)).tipo, 'sem_config');
    assert.deepEqual(m.armazem.linhas_.filter((l) => l.conversa !== 900), [], 'a 301 foi solta pelo disjuntor');
  });

  it('REPRO 599 rodada 6: os DOIS botões recusados na MESMA conversa — o disjuntor solta os dois (a lista distingue a regra)', async () => {
    const m = montar();
    await armar(m);
    m.resposta.atual = { tipo: 'recusou', detalhe: 'Unsupported post request' };
    assert.equal((await clicar(m, 'lead_qualificado', 11)).tipo, 'recusada');
    assert.equal((await clicar(m, 'agendou', 11)).tipo, 'recusada'); // o mesmo clique ruim: a Meta recusa os dois eventos
    assert.equal((await clicar(m, 'lead_qualificado', 12)).tipo, 'recusada');
    assert.equal((await clicar(m, 'lead_qualificado', 13)).tipo, 'sem_config'); // 3 CONVERSAS distintas (11, 12, 13)
    assert.deepEqual(m.armazem.linhas_.filter((l) => l.conversa !== 900), [], 'o «agendou» da 11 também foi solto');
  });

  it('os logs «continuam recusado» não listam conversa «pendente» (ainda sendo marcada) nem a que já foi solta', async () => {
    const m = montar();
    await armar(m);
    const avisos: string[] = [];
    const espiao = mock.method(logger, 'warn', (...a: unknown[]) => {
      avisos.push(JSON.stringify(a));
    });
    const marcarOriginal = m.armazem.marcar;
    const portao = comPortao();
    try {
      m.resposta.atual = { tipo: 'recusou', detalhe: 'ctwa_clid inválido' };
      m.armazem.marcar = async (...a) => {
        await portao.espera;
        return marcarOriginal(...a);
      };
      const lenta = clicar(m, 'lead_qualificado', 401); // fica «pendente»
      await deixarCorrer();
      m.armazem.marcar = marcarOriginal;
      assert.equal((await clicar(m, 'lead_qualificado', 402)).tipo, 'recusada'); // esta sim fica «recusado»
      m.resposta.atual = { tipo: 'ok' };
      await clicar(m, 'lead_qualificado', 403); // quebra a sequência
      portao.abrir();
      await lenta;
    } finally {
      espiao.mock.restore();
    }
    const log = avisos.find((a) => a.includes('continuam'));
    assert.ok(log, avisos.join('\n'));
    assert.ok(log!.includes('3/402') && !log!.includes('3/401'), log);
  });

  it('a janela venceu sem virar configuração: o log lista as conversas da sequência que ficaram «recusado»', async () => {
    const m = montar();
    let agora = AGORA.getTime();
    m.deps.agora = () => new Date(agora);
    await armar(m);
    const avisos: string[] = [];
    const espiao = mock.method(logger, 'warn', (...a: unknown[]) => {
      avisos.push(JSON.stringify(a));
    });
    try {
      m.resposta.atual = { tipo: 'recusou', detalhe: 'ctwa_clid inválido' };
      await clicar(m, 'lead_qualificado', 151);
      agora += 11 * 60_000;
      await clicar(m, 'lead_qualificado', 152);
    } finally {
      espiao.mock.restore();
    }
    assert.ok(avisos.some((a) => a.includes('janela de recusas seguidas venceu') && a.includes('3/151')), avisos.join('\n'));
  });

  it('a Meta confirmou mas o 1º «enviado» não gravou (banco passageiro): a 2ª tentativa grava; se as duas falharem a linha fica «pendente» e não repete', async () => {
    const m = montar();
    const marcarOriginal = m.armazem.marcar;
    let chamadas = 0;
    m.armazem.marcar = async (...a) => {
      if (++chamadas === 1) throw new Error('banco passageiro');
      return marcarOriginal(...a);
    };
    assert.equal((await clicar(m, 'lead_qualificado')).tipo, 'enviado');
    assert.equal(m.armazem.linhas_[0]!.modo, 'enviado', 'a 2ª tentativa gravou');
    const n = montar();
    n.armazem.marcar = async () => {
      throw new Error('banco fora');
    };
    assert.equal((await clicar(n, 'lead_qualificado')).tipo, 'enviado');
    assert.equal(n.armazem.linhas_[0]!.modo, 'pendente');
    assert.deepEqual(await clicar(n, 'lead_qualificado'), { tipo: 'ja_enviado' });
    assert.equal(n.enviados.length, 1, 'não repete');
  });

  it('a conversa solta (unidade sem envio confirmado) NÃO aparece nos logs da sequência como «recusado»', async () => {
    const m = montar();
    const avisos: string[] = [];
    const espiao = mock.method(logger, 'warn', (...a: unknown[]) => {
      avisos.push(JSON.stringify(a));
    });
    try {
      m.resposta.atual = { tipo: 'recusou', detalhe: 'Unsupported post request' };
      await clicar(m, 'lead_qualificado', 161);
      m.resposta.atual = { tipo: 'ok' };
      await clicar(m, 'lead_qualificado', 162);
    } finally {
      espiao.mock.restore();
    }
    assert.ok(!avisos.some((a) => a.includes('3/161') && a.includes('continuam')), avisos.join('\n'));
  });

  it('o INSERT da linha do chatwoot-capi gravou, a resposta se perdeu E a releitura também falhou: o log manda apagar a linha órfã (não fica calado)', async () => {
    const m = montar({ conviveComChatwootCapi: true });
    m.capi.v = 'ligado';
    const registrarOriginal = m.armazem.registrar;
    m.armazem.registrar = async (caixa, conversa, regra, modo, texto, criadoEm) => {
      const gravou = await registrarOriginal(caixa, conversa, regra, modo, texto, criadoEm);
      if (regra === 'capi:Purchase') throw new Error('conexão caiu depois do COMMIT');
      return gravou;
    };
    m.armazem.modoDaLinha = async () => {
      throw new Error('banco continua fora');
    };
    assert.deepEqual(await clicar(m, 'agendou'), { tipo: 'falhou', detalhe: 'banco' });
    assert.deepEqual(m.armazem.linhas_.map((l) => l.regra), ['capi:Purchase'], 'só a linha órfã sobra, e o log diz para apagá-la');
  });

  it('configuração com os dois botões no MESMO evento: os botões somem do painel (disponivel=false)', async () => {
    const m = montar({ problema: 'os dois botões estão no mesmo evento (Purchase)' });
    assert.equal((await sinaisDaConversa(m.deps, 'doutor-hernia-parauapebas', 3, 11)).disponivel, false);
  });

  it('a Meta recusou e o banco falhou ao soltar a trava: devolve «falhou» (não explode em erro de CRM) e a trava fica — nunca duplica', async () => {
    const m = montar();
    m.resposta.atual = { tipo: 'transitorio', detalhe: '503' };
    m.armazem.desfazer = async () => {
      throw new Error('banco caiu');
    };
    assert.equal((await clicar(m, 'lead_qualificado')).tipo, 'falhou');
    m.resposta.atual = { tipo: 'ok' };
    assert.deepEqual(await clicar(m, 'lead_qualificado'), { tipo: 'ja_enviado' });
    assert.equal(m.enviados.length, 1);
  });

  it('sem ctwa_clid (lead orgânico): não manda e NÃO grava — se o clique aparecer depois, o botão ainda vale', async () => {
    const m = montar();
    m.clique.v = null;
    assert.deepEqual(await clicar(m, 'lead_qualificado'), { tipo: 'sem_clique' });
    assert.equal(m.armazem.linhas_.length, 0);
    m.clique.v = { ctwaClid: CLID, anuncio: null };
    assert.equal((await clicar(m, 'lead_qualificado')).tipo, 'enviado');
  });

  it('unidade que etiqueta à mão: não envia (nem consulta o clique)', async () => {
    const m = montar({ etiquetaManual: true });
    let perguntou = false;
    m.deps.clique = async () => { perguntou = true; return m.clique.v; };
    assert.deepEqual(await clicar(m, 'agendou'), { tipo: 'etiqueta_manual' });
    assert.equal(perguntou, false);
    assert.equal(m.enviados.length, 0);
  });

  it('sem token da Meta, ou sem dataset e sem WABA: não envia e não grava (a falta de configuração não gasta o botão)', async () => {
    const m = montar();
    m.token.v = null;
    assert.equal((await clicar(m, 'lead_qualificado')).tipo, 'sem_config');
    m.token.v = 'T';
    const semWaba = await registrarSinal(m.deps, { slug: 's', caixa: 3, conversa: 11, tipo: 'lead_qualificado', waba: null });
    assert.equal(semWaba.tipo, 'sem_config');
    const m2 = montar({ datasetId: null });
    m2.deps.meta = { dataset: async () => { throw new Error('Meta 403'); }, enviar: async () => ({ tipo: 'ok' }) };
    assert.equal((await clicar(m2, 'lead_qualificado')).tipo, 'sem_config');
    assert.equal(m.armazem.linhas_.length + m2.armazem.linhas_.length, 0);
    assert.equal(m.enviados.length + m2.enviados.length, 0);
  });

  it('Purchase sem valor na configuração: não envia (não inventamos preço)', async () => {
    const m = montar({ valor: null });
    assert.equal((await clicar(m, 'agendou')).tipo, 'sem_config');
    assert.equal((await clicar(m, 'lead_qualificado')).tipo, 'enviado', 'o LeadSubmitted não precisa de valor');
  });
});

describe('DOIS ESCRITORES do mesmo evento: o chatwoot-capi já manda AddToCart/InitiateCheckout/Purchase', () => {
  const CRM = 'capi:Purchase';
  const comCrm = (modo: string) => {
    const m = montar({ conviveComChatwootCapi: true });
    m.capi.v = 'ligado';
    m.armazem.linhas_.push({ caixa: 3, conversa: 11, regra: CRM, modo });
    return m;
  };

  it('convivendo: se o ciclo do chatwoot-capi JÁ mandou (ou ficou incerto) o Purchase desta conversa, o botão não manda o segundo e solta a própria trava', async () => {
    for (const [modo, esperado] of [['enviado', { tipo: 'ja_enviado' }], ['incerto', { tipo: 'incerto' }], ['botao', { tipo: 'ja_enviado' }], ['ja-no-kommo', { tipo: 'ja_enviado' }]] as const) {
      const m = comCrm(modo);
      assert.deepEqual(await clicar(m, 'agendou'), esperado, modo);
      assert.equal(m.enviados.length, 0, `${modo}: nada à Meta`);
      assert.deepEqual(m.armazem.linhas_.map((l) => l.regra), [CRM], `${modo}: só a linha do CRM; a do botão foi solta`);
    }
    const lead = comCrm('enviado');
    assert.equal((await clicar(lead, 'lead_qualificado')).tipo, 'enviado', 'LeadSubmitted nunca conflita');
  });

  it('o ciclo do CRM encerrou o evento SEM mandar (sem clique / expirou): o botão, que tem o clique, manda', async () => {
    for (const modo of ['sem-clique', 'expirou']) {
      const m = comCrm(modo);
      assert.equal((await clicar(m, 'agendou')).tipo, 'enviado', modo);
      assert.equal(m.enviados.length, 1);
    }
  });

  it('UMA TRAVA: o botão reivindica a MESMA linha capi:Purchase do chatwoot-capi ANTES de chamar a Meta; se a Meta recusa, solta as duas', async () => {
    const m = montar({ conviveComChatwootCapi: true });
    m.capi.v = 'ligado';
    assert.equal((await clicar(m, 'agendou')).tipo, 'enviado');
    assert.deepEqual(m.armazem.ordem, [`registrar:${REGRA_DO_SINAL('agendou')}`, `registrar:${CRM}`, 'meta']);
    assert.equal(m.armazem.linhas_.find((l) => l.regra === CRM)?.modo, 'botao');
    const n = montar({ conviveComChatwootCapi: true });
    n.capi.v = 'ligado';
    n.resposta.atual = { tipo: 'transitorio', detalhe: '503' };
    assert.equal((await clicar(n, 'agendou')).tipo, 'falhou');
    assert.equal(n.armazem.linhas_.length, 0, 'as duas linhas soltas: o botão e o CRM podem tentar de novo');
    // recusa DEFINITIVA: a linha do botão fica «recusado» (sem nova tentativa) e a do chatwoot-capi é solta
    const r = montar({ conviveComChatwootCapi: true });
    r.capi.v = 'ligado';
    await armar(r);
    r.resposta.atual = { tipo: 'recusou', detalhe: '400' };
    assert.equal((await clicar(r, 'agendou')).tipo, 'recusada');
    assert.deepEqual(r.armazem.linhas_.filter((l) => l.conversa === 11).map((l) => `${l.regra}=${l.modo}`), [`${REGRA_DO_SINAL('agendou')}=recusado`]);
    // Meta sem resposta: as duas ficam «incerto» (nenhum dos dois repete)
    const o = montar({ conviveComChatwootCapi: true });
    o.capi.v = 'ligado';
    o.resposta.atual = { tipo: 'incerto', detalhe: 'tempo' };
    assert.equal((await clicar(o, 'agendou')).tipo, 'incerto');
    assert.deepEqual(o.armazem.linhas_.map((l) => l.modo), ['incerto', 'incerto']);
  });

  it('«Agendou» (Purchase) NÃO envia enquanto o chatwoot-capi está ligado ou em seco na unidade', async () => {
    for (const capi of ['ligado', 'seco'] as const) {
      const m = montar();
      m.capi.v = capi;
      assert.deepEqual(await clicar(m, 'agendou'), { tipo: 'conflito_com_chatwoot_capi', evento: 'Purchase' }, capi);
      assert.equal(m.enviados.length, 0);
      assert.equal(m.armazem.linhas_.length, 0);
    }
  });
  it('LeadSubmitted nunca conflita (o chatwoot-capi não o manda)', async () => {
    const m = montar();
    m.capi.v = 'ligado';
    assert.equal((await clicar(m, 'lead_qualificado')).tipo, 'enviado');
  });
  it('com chatwoot-capi desligado, ou com conviveComChatwootCapi:true (decisão explícita), «Agendou» envia', async () => {
    const a = montar();
    a.capi.v = 'desligado';
    assert.equal((await clicar(a, 'agendou')).tipo, 'enviado');
    const b = montar({ conviveComChatwootCapi: true });
    b.capi.v = 'ligado';
    assert.equal((await clicar(b, 'agendou')).tipo, 'enviado');
  });
  it('mapear «Agendou» para AddToCart também conflita (é o mesmo evento do chatwoot-capi)', async () => {
    const m = montar({ eventos: { lead_qualificado: 'LeadSubmitted', agendou: 'AddToCart' } });
    m.capi.v = 'ligado';
    assert.deepEqual(await clicar(m, 'agendou'), { tipo: 'conflito_com_chatwoot_capi', evento: 'AddToCart' });
  });
});

describe('o estado para o painel', () => {
  it('os botões só aparecem com a chave ligada/seco e unidade que não marca à mão; mostra o que já foi feito', async () => {
    const m = montar();
    m.estado.v = 'seco';
    await clicar(m, 'lead_qualificado');
    const s = await sinaisDaConversa(m.deps, 'x', 3, 11);
    assert.deepEqual(s, { disponivel: true, modo: 'seco', lead_qualificado: 'seco', agendou: null });
    m.estado.v = 'ligado';
    await clicar(m, 'lead_qualificado');
    assert.equal((await sinaisDaConversa(m.deps, 'x', 3, 11)).lead_qualificado, 'enviado');
    m.estado.v = 'desligado';
    assert.equal((await sinaisDaConversa(m.deps, 'x', 3, 11)).disponivel, false);
    const manual = montar({ etiquetaManual: true });
    assert.equal((await sinaisDaConversa(manual.deps, 'x', 3, 11)).disponivel, false);
  });
  it('toda resposta tem texto para a recepção, sem jargão da Meta', () => {
    const todos: ResultadoDoSinal[] = [
      { tipo: 'enviado', evento: 'Purchase' }, { tipo: 'seco', evento: 'Purchase' }, { tipo: 'ja_enviado' }, { tipo: 'incerto' }, { tipo: 'desligado' }, { tipo: 'etiqueta_manual' },
      { tipo: 'sem_clique' }, { tipo: 'conflito_com_chatwoot_capi', evento: 'Purchase' }, { tipo: 'sem_config', motivo: 'x' }, { tipo: 'falhou', detalhe: 'x' }, { tipo: 'recusada' },
    ];
    for (const r of todos) for (const t of TIPOS_DE_SINAL) {
      const msg = mensagemDoSinal(r, t);
      assert.ok(msg.length > 15 && !/ctwa|dataset|token|Purchase|LeadSubmitted|undefined/i.test(msg), msg);
    }
  });
});
