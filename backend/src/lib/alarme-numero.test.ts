/**
 * Alarme de número caído: sinal forte (saúde/lista do Kapso) e fraco (silêncio anormal) valem 24 h; uma queda = um aviso, lembrete a cada 12 h, um «voltou» com prova;
 * seco não manda nem grava; grupo só com chave + destino + texto; a caixa COM lista (o 0153) é vigiada; replay com as mensagens reais de 22/10 a 21/12/2026.
 */
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

process.env.KOMMO_SUBDOMAIN ??= 'teste';
process.env.KOMMO_ACCESS_TOKEN ??= 'token-de-teste-123';
process.env.OPENAI_API_KEY ??= 'sk-teste-1234567890';

const A = await import('./alarme-numero.js');
const { _esquecerOBancoParaTeste } = await import('./automacoes-estado.js');
const { automacaoPorId, verificarCatalogo } = await import('./automacoes.js');
const { aplicarConfigs, caixasOficiaisDePaciente, SEMENTE_PARAUAPEBAS } = await import('./chatwoot-unidades.js');
const V = await import('./caixa-vigia.js');

const HORA = 3_600_000;
const TZ = 'America/Sao_Paulo';
type Estado = 'ligado' | 'seco' | 'desligado';

beforeEach(() => {
  _esquecerOBancoParaTeste();
  A.esquecerAsCegueiras();
});

/** Quarta-feira 16/12/2026, 10:30 em São Paulo. */
const AGORA = Date.UTC(2026, 11, 16, 13, 30);
const ate = (agora: number) => Math.floor(agora / HORA) * HORA;

/** `valor` por hora em TODA hora (com balde, inclusive zero) dos 29 dias até `agora`, e o que `ajusta` mandar por cima. */
function serie(agora: number, valor: number, ajusta: (h: number, atual: number) => number = (_h, a) => a): Map<number, number> {
  const m = new Map<number, number>();
  for (let t = ate(agora) - 29 * 24 * HORA; t <= ate(agora); t += HORA) m.set(t, ajusta(t, valor));
  return m;
}
const zeroDesde = (inicio: number) => (h: number, a: number) => (h >= inicio ? 0 : a);

// ── o sinal forte: a saúde do Kapso ───────────────────────────────────────────────────────────────────────────────

test('saúde: os 3 testes conhecidos, qualquer OUTRO teste reprovado, e a saúde geral sem detalhe contam; o de ENVIO não', () => {
  assert.deepEqual(A.problemasDoNumero({ checks: { phone_number_connection: { passed: true }, webhook_subscription: { passed: true }, webhook_verified: { passed: true } } }, { status: 'CONNECTED', recebimentoLigado: true }), []);
  assert.deepEqual(A.problemasDoNumero({ checks: { webhook_subscription: { passed: false } } }), ['inscrição do webhook na Meta falhando']);
  // a queda do 0153: «unhealthy, missing permissions», sem o nome de nenhum dos 3 testes conhecidos
  const permissoes = A.problemasDoNumero({ status: 'unhealthy', checks: { phone_number_connection: { passed: true }, business_permissions: { passed: false, message: 'missing permissions whatsapp_business_management' } } });
  assert.equal(permissoes.length, 1);
  assert.match(permissoes[0]!, /business_permissions.*missing permissions/);
  // o nome de exibição em análise (Timbó) não impede de receber, nem com a saúde geral «unhealthy»
  assert.deepEqual(A.problemasDoNumero({ status: 'unhealthy', checks: { phone_number_connection: { passed: true }, messaging_health: { passed: false, overall_status: 'BLOCKED' } } }), []);
  // teste desconhecido que fala de ENVIO/cadastro (qualidade, nome de exibição, limite): não é queda
  assert.deepEqual(A.problemasDoNumero({ status: 'unhealthy', checks: { phone_number_connection: { passed: true }, display_name_status: { passed: false }, quality_rating: { passed: false } } }), []);
  // sem teste nenhum e «unhealthy» geral: conta (não dá para ver o motivo, mas o Kapso diz que não está bem)
  assert.deepEqual(A.problemasDoNumero({ status: 'unhealthy' }), ['saúde geral do número «unhealthy» no Kapso']);
  assert.deepEqual(A.problemasDoNumero({ status: 'healthy' }), []);
  assert.deepEqual(A.problemasDoNumero(null, { status: 'DISCONNECTED', recebimentoLigado: false }), ['número DISCONNECTED', 'recebimento desligado no Kapso']);
  assert.deepEqual(A.problemasDoNumero(null), [], 'sem leitura nenhuma não é queda');
});

// ── o sinal fraco: o silêncio, 24 h ───────────────────────────────────────────────────────────────────────────────

test('silêncio: zero nas 6 h cheias contra um normal alto avisa A QUALQUER HORA (madrugada, domingo), contando a noite com a noite', () => {
  const domingo3h = Date.UTC(2026, 11, 20, 6, 10); // domingo 20/12, 03:10 BRT
  const d = A.decidirSilencio({ serie: serie(domingo3h, 8, zeroDesde(ate(domingo3h) - 6 * HORA)), agora: domingo3h, tz: TZ });
  assert.equal(d.veredito, 'silencio');
  assert.equal(d.semanas, 4);
  assert.equal(d.esperado, 48);
  // a mesma série com o normal baixo da madrugada (0,5/h = 3 na janela): é a noite sendo a noite, não avisa
  assert.equal(A.decidirSilencio({ serie: serie(domingo3h, 0.5, zeroDesde(ate(domingo3h) - 6 * HORA)), agora: domingo3h, tz: TZ }).veredito, 'pouco-esperado');
  // entrou 1 mensagem: ok
  assert.equal(A.decidirSilencio({ serie: serie(AGORA, 8, (h, a) => (h === ate(AGORA) - 2 * HORA ? 1 : h >= ate(AGORA) - 6 * HORA ? 0 : a)), agora: AGORA, tz: TZ }).veredito, 'ok');
});

test('silêncio: caixa NOVA não tem normal (o relatório traz balde com zero do passado e ele não conta); 1 semana de base exige 30, não 20; feriado nacional não avisa', () => {
  // caixa com 10 dias de vida: antes disso, zeros que o Chatwoot devolve — não podem diluir o normal em 1/4
  const comeco = ate(AGORA) - 10 * 24 * HORA;
  const nova = serie(AGORA, 8, (h, a) => (h < comeco ? 0 : h >= ate(AGORA) - 6 * HORA ? 0 : a));
  const d = A.decidirSilencio({ serie: nova, agora: AGORA, tz: TZ });
  assert.equal(d.semanas, 1);
  assert.equal(d.esperado, 48, 'o normal é o da única semana com dado (6 h × 8), não 48/4');
  assert.equal(d.veredito, 'silencio', '48 >= 30');
  // 1 semana de base e esperado 24 (4/h): abaixo de 30, não avisa — com 2+ semanas, 24 >= 20 avisaria
  const fraca = serie(AGORA, 4, (h, a) => (h < comeco ? 0 : h >= ate(AGORA) - 6 * HORA ? 0 : a));
  assert.equal(A.decidirSilencio({ serie: fraca, agora: AGORA, tz: TZ }).veredito, 'pouco-esperado');
  assert.equal(A.decidirSilencio({ serie: serie(AGORA, 4, zeroDesde(ate(AGORA) - 6 * HORA)), agora: AGORA, tz: TZ }).veredito, 'silencio');
  // sexta-feira 25/12 (Natal) 10:30 BRT
  const natal = Date.UTC(2026, 11, 25, 13, 30);
  assert.equal(A.decidirSilencio({ serie: serie(natal, 8, zeroDesde(ate(natal) - 6 * HORA)), agora: natal, tz: TZ }).veredito, 'feriado');
  // série sem nenhuma mensagem: sem histórico
  assert.equal(A.decidirSilencio({ serie: serie(AGORA, 0), agora: AGORA, tz: TZ }).veredito, 'sem-historico');
});

test('silêncio confirmado: só vale se continuar verdadeiro 1 h depois (um balde isolado não avisa)', () => {
  const zeros = serie(AGORA, 8, zeroDesde(ate(AGORA) - 7 * HORA));
  assert.equal(A.silencioConfirmado({ serie: zeros, agora: AGORA, tz: TZ }).veredito, 'silencio');
  // há 1 h a janela tinha uma mensagem: o silêncio ainda é novo demais
  const recente = serie(AGORA, 8, (h, a) => (h === ate(AGORA) - 7 * HORA ? 1 : h >= ate(AGORA) - 6 * HORA ? 0 : a));
  assert.equal(A.decidirSilencio({ serie: recente, agora: AGORA, tz: TZ }).veredito, 'silencio');
  assert.equal(A.silencioConfirmado({ serie: recente, agora: AGORA, tz: TZ }).veredito, 'pouco-esperado');
});

test('tráfego dos últimos 14 dias e última entrada', () => {
  const s = serie(AGORA, 0, (h, _a) => (h === ate(AGORA) - 20 * HORA ? 7 : 0));
  assert.equal(A.entradasNosUltimosDias(s, AGORA), 7);
  assert.equal(A.ultimaEntradaDaSerie(s), ate(AGORA) - 20 * HORA + HORA);
  assert.equal(A.ultimaEntradaDaSerie(serie(AGORA, 0)), null);
  assert.equal(A.entradasNosUltimosDias(serie(AGORA, 0, (h, _a) => (h === ate(AGORA) - 15 * 24 * HORA ? 9 : 0)), AGORA), 0, 'há 15 dias não conta: caixa morta');
});

// ── uma queda, um aviso ───────────────────────────────────────────────────────────────────────────────────────────

const est = (o: Partial<{ abertoEm: number; visto: number; avisoEm: number | null; resolvidoEm: number | null }> & { agora: number }) => ({
  chave: 'numero-caido:10',
  abertoEm: new Date(o.abertoEm ?? o.agora - HORA),
  ultimoVistoEm: new Date(o.visto ?? o.agora - 5 * 60_000),
  ultimoAvisoEm: o.avisoEm === undefined ? new Date(o.agora - HORA) : o.avisoEm === null ? null : new Date(o.avisoEm),
  lembretes: 0,
  resolvidoEm: o.resolvidoEm === undefined || o.resolvidoEm === null ? null : new Date(o.resolvidoEm),
});

test('decisão do episódio: novo, tentar de novo, lembrete 12 h (forte, viva, fora da madrugada), voltou com prova e firme, fechar calado, queda nova', () => {
  const base = { ativo: true, forte: true, viva: true, comprovaVolta: false, agora: AGORA };
  assert.equal(A.decidirEpisodio({ ...base, estado: null }), 'novo');
  assert.equal(A.decidirEpisodio({ ...base, estado: est({ agora: AGORA, resolvidoEm: AGORA - 1000 }) }), 'novo', 'fechado + problema de novo = outra queda');
  assert.equal(A.decidirEpisodio({ ...base, estado: est({ agora: AGORA, avisoEm: null }) }), 'novo', 'abriu e o aviso não saiu: tenta de novo');
  assert.equal(A.decidirEpisodio({ ...base, estado: est({ agora: AGORA, avisoEm: AGORA - 11 * HORA }) }), 'atualizar', 'menos de 12 h: não repete');
  assert.equal(A.decidirEpisodio({ ...base, estado: est({ agora: AGORA, avisoEm: AGORA - 12 * HORA }) }), 'lembrete');
  assert.equal(A.decidirEpisodio({ ...base, forte: false, estado: est({ agora: AGORA, avisoEm: AGORA - 20 * HORA }) }), 'atualizar', 'silêncio sozinho não repete lembrete');
  assert.equal(A.decidirEpisodio({ ...base, viva: false, estado: est({ agora: AGORA, avisoEm: AGORA - 20 * HORA }) }), 'atualizar', 'caixa sem tráfego recente (a 3): um aviso e pronto');
  const noite = Date.UTC(2026, 11, 17, 2, 30); // 23:30 BRT
  assert.equal(A.decidirEpisodio({ ...base, agora: noite, estado: est({ agora: noite, avisoEm: noite - 13 * HORA }) }), 'atualizar', 'lembrete não toca de 22h às 7h');
  assert.equal(A.decidirEpisodio({ ...base, estado: est({ agora: AGORA, avisoEm: AGORA - 30 * HORA, visto: AGORA - 4 * HORA }) }), 'novo', 'sumiu por mais de 3 h e voltou: é outra queda');
  const volta = { ...base, ativo: false, forte: false, comprovaVolta: true };
  const firme = AGORA - 11 * 60_000;
  assert.equal(A.decidirEpisodio({ ...volta, estado: est({ agora: AGORA, visto: firme }) }), 'voltou');
  assert.equal(A.decidirEpisodio({ ...volta, estado: est({ agora: AGORA, visto: AGORA - 5 * 60_000 }) }), 'nada', 'visto há 5 min: a saúde pode estar piscando, espera firmar 10 min');
  assert.equal(A.decidirEpisodio({ ...volta, estado: est({ agora: AGORA, visto: AGORA - 2 * 60_000 }) }), 'nada', 'piscou há 2 min: ainda não é «voltou»');
  assert.equal(A.decidirEpisodio({ ...volta, comprovaVolta: false, estado: est({ agora: AGORA, visto: firme }) }), 'nada', 'sem prova não diz «voltou»');
  assert.equal(A.decidirEpisodio({ ...volta, estado: est({ agora: AGORA, avisoEm: null, visto: firme }) }), 'fechar-calado', 'o João nunca soube: não diz «voltou»');
  assert.equal(A.decidirEpisodio({ ...volta, estado: null }), 'nada');
});

// ── o ciclo ───────────────────────────────────────────────────────────────────────────────────────────────────────

const CAIXA = { caixa: 10, slug: 'doutor-hernia-parauapebas', numero: '1143581958837087' };
const SAUDAVEL = { checks: { phone_number_connection: { passed: true }, webhook_subscription: { passed: true }, webhook_verified: { passed: true } } };
const DESCONECTADO = { checks: { phone_number_connection: { passed: false } } };

/** O sinal forte só abre a queda na 2ª varredura seguida (a saúde do Kapso pisca): a 1ª só anota. */
async function primeiraVarredura(m: { c: { agora: number }; deps: import('./alarme-numero.js').DepsDoAlarme }): Promise<string> {
  const r = await A.cicloDoAlarme(m.deps, CAIXA);
  m.c.agora += 5 * 60_000;
  return r;
}

function mundo(o: { modo?: Estado; agora?: number; saude?: unknown | null; numeros?: Map<string, import('./caixa-vigia.js').NumeroDoKapso>; serie?: Map<number, number> | Error; kapso?: boolean; envia?: boolean; ignorada?: boolean } = {}) {
  const c = { enviados: [] as Array<{ texto: string; grupo: string | null }>, agora: o.agora ?? AGORA, cegueiras: [] as string[], leituras: 0, saude: o.saude === undefined ? SAUDAVEL : o.saude, numeros: o.numeros ?? new Map([[CAIXA.numero, { id: CAIXA.numero, status: 'CONNECTED', recebimentoLigado: true, telefone: '94 8442-0153' }]]), serie: (o.serie ?? null) as Map<number, number> | Error | null, envia: o.envia ?? true };
  const memoria = A.criarStoreEmMemoria();
  const deps = {
    estado: () => o.modo ?? 'ligado',
    ignorada: () => o.ignorada ?? false,
    unidade: async () => ({ nome: 'Doutor Hérnia Parauapebas', fuso: TZ }),
    serie: async () => {
      c.leituras++;
      if (c.serie instanceof Error) throw c.serie;
      return c.serie ?? serie(c.agora, 8); // sem série dada: caixa saudável, 8 por hora até agora
    },
    kapso: o.kapso === false ? null : ({ numeros: async () => c.numeros, saude: async () => c.saude } as import('./alarme-numero.js').PortaDoKapsoDoAlarme),
    get numerosDoKapso() {
      return c.numeros;
    },
    store: () => memoria,
    enviar: async (a: { texto: string; grupo: 'caiu' | 'voltou' | null }) => {
      c.enviados.push({ texto: a.texto, grupo: a.grupo });
      return c.envia;
    },
    cegueira: async (caixa: number, fonte: string, cega: boolean) => {
      if (cega) c.cegueiras.push(`${caixa}:${fonte}`);
    },
    agora: () => c.agora,
  };
  return { c, deps: deps as unknown as import('./alarme-numero.js').DepsDoAlarme, memoria };
}

test('QUEDA FORTE: o Kapso reprova a conexão em 2 varreduras seguidas → UM aviso (de madrugada também), com o número da clínica e o motivo; 5 min depois não repete', async () => {
  const madrugada = Date.UTC(2026, 11, 19, 6, 10); // sábado 03:10 BRT, clínica fechada
  const m = mundo({ agora: madrugada, saude: DESCONECTADO, serie: serie(madrugada, 8) });
  assert.equal(await primeiraVarredura(m), 'ok', 'a 1ª varredura só anota: a saúde pisca');
  assert.equal(await A.cicloDoAlarme(m.deps, CAIXA), 'avisou');
  assert.equal(m.c.enviados.length, 1);
  assert.equal(m.c.enviados[0]!.grupo, 'caiu');
  assert.match(m.c.enviados[0]!.texto, /Parauapebas · caixa 10 \(94 8442-0153\)/);
  assert.match(m.c.enviados[0]!.texto, /WhatsApp CAIU/);
  assert.match(m.c.enviados[0]!.texto, /conexão do número falhando/);
  m.c.agora += 5 * 60_000;
  assert.equal(await A.cicloDoAlarme(m.deps, CAIXA), 'ok');
  m.c.agora += 5 * 60_000;
  assert.equal(await A.cicloDoAlarme(m.deps, CAIXA), 'ok');
  assert.equal(m.c.enviados.length, 1, 'uma queda, um aviso');
});

test('a caixa COM lista de automações (o 0153) entra no alarme; histórico, Evolution e caixa sem número do Kapso não', () => {
  const lista = ['chatwoot-ia', 'chatwoot-origem'];
  aplicarConfigs([
    {
      ...SEMENTE_PARAUAPEBAS,
      caixas: [
        { id: 2, tipo: 'evolution', instanciaEvolution: 'x' },
        { id: 3, tipo: 'cloud' },
        { id: 4, tipo: 'historico' },
        { id: 10, tipo: 'cloud', kapsoPhoneNumberId: '1143581958837087', wabaId: '3564213513728686', automacoes: lista },
      ],
    },
    { ...SEMENTE_PARAUAPEBAS, slug: 'clinica-demo', contaId: 2, kapsoPhoneNumberId: null, wabaId: null, subdominio: null, prefixoModelos: 'demo_', caixas: [{ id: 6, tipo: 'cloud' }] },
  ]);
  try {
    assert.deepEqual(caixasOficiaisDePaciente().map((c) => c.caixa), [3, 10], 'a 10 (com lista) entra; a 6 (sem número) não; 2 e 4 não');
    assert.equal(caixasOficiaisDePaciente().find((c) => c.caixa === 10)!.numero, '1143581958837087');
    assert.equal(caixasOficiaisDePaciente().find((c) => c.caixa === 3)!.numero, '1212928641906230', 'sem número próprio vale o da unidade');
  } finally {
    aplicarConfigs([SEMENTE_PARAUAPEBAS]);
  }
});

test('a lista do Kapso responde e NÃO tem o número: queda; lista vazia (não leu) e saúde que não respondeu não são queda', async () => {
  const sumiu = mundo({ numeros: new Map([['outro', { id: 'outro', status: 'CONNECTED', recebimentoLigado: true }]]) });
  await primeiraVarredura(sumiu);
  assert.equal(await A.cicloDoAlarme(sumiu.deps, CAIXA), 'avisou');
  // lista no teto de páginas (pode estar cortada): «não está na lista» não prova nada
  const cheia = mundo({ numeros: new Map(Array.from({ length: A.LISTA_COMPLETA_ATE }, (_, i) => [`n${i}`, { id: `n${i}`, status: 'CONNECTED', recebimentoLigado: true }] as const)) });
  await primeiraVarredura(cheia);
  assert.equal(await A.cicloDoAlarme(cheia.deps, CAIXA), 'ok');
  assert.match(sumiu.c.enviados[0]!.texto, /o Kapso não lista mais este número/);
  const naoLeu = mundo({ numeros: new Map(), saude: null });
  assert.equal(await A.cicloDoAlarme(naoLeu.deps, CAIXA), 'ok', 'o Kapso cego não diz que caiu (a cegueira avisa por outro caminho); o Chatwoot saudável');
  assert.deepEqual(naoLeu.c.cegueiras, ['10:kapso']);
  const statusRuim = mundo({ saude: null, numeros: new Map([[CAIXA.numero, { id: CAIXA.numero, status: 'DISCONNECTED', recebimentoLigado: false }]]) });
  await primeiraVarredura(statusRuim);
  assert.equal(await A.cicloDoAlarme(statusRuim.deps, CAIXA), 'avisou', 'a saúde não respondeu mas a lista diz DISCONNECTED');
});

test('Kapso e Chatwoot ilegíveis: sem-leitura (nada de aviso falso, nada de «voltou» falso)', async () => {
  const m = mundo({ saude: null, numeros: new Map(), serie: new Error('chatwoot fora') });
  assert.equal(await A.cicloDoAlarme(m.deps, CAIXA), 'sem-leitura');
  assert.equal(m.c.enviados.length, 0);
});

test('SILÊNCIO sozinho (Kapso de pé): avisa fraco, sem prometer queda, e NÃO repete lembrete; ignorada/desligada/sem unidade não rodam', async () => {
  const m = mundo({ serie: serie(AGORA, 8, zeroDesde(ate(AGORA) - 8 * HORA)) });
  assert.equal(await A.cicloDoAlarme(m.deps, CAIXA), 'avisou');
  assert.equal(m.c.enviados[0]!.grupo, null, 'silêncio é sinal fraco: nunca vai ao grupo da clínica');
  assert.match(m.c.enviados[0]!.texto, /Silêncio incomum/);
  assert.match(m.c.enviados[0]!.texto, /NÃO mostra o número caído/);
  assert.doesNotMatch(m.c.enviados[0]!.texto, /CAIU/);
  // 13 h depois (varrendo de 5 em 5 min; o silêncio some do veredito de madrugada, quando o normal é baixo, e VOLTA de manhã): continua a MESMA queda, sem lembrete e sem aviso novo
  for (let i = 0; i < 13 * 12; i++) {
    m.c.agora += 5 * 60_000;
    m.c.serie = serie(m.c.agora, 8, zeroDesde(ate(AGORA) - 8 * HORA));
    await A.cicloDoAlarme(m.deps, CAIXA);
  }
  assert.equal(m.c.enviados.length, 1, '13 h depois, sem sinal forte: sem lembrete e sem aviso repetido');
  assert.equal(await A.cicloDoAlarme(mundo({ modo: 'desligado' }).deps, CAIXA), 'desligado');
  assert.equal(await A.cicloDoAlarme(mundo({ ignorada: true, saude: DESCONECTADO }).deps, CAIXA), 'desligado');
});

test('caixa SEM tráfego nos 14 dias (a 3, morta): cai o Kapso → UM aviso; nunca silêncio, nunca lembrete', async () => {
  const morta = serie(AGORA, 0, (h, _a) => (h === ate(AGORA) - 20 * 24 * HORA ? 30 : 0));
  const m = mundo({ saude: DESCONECTADO, serie: morta });
  await primeiraVarredura(m);
  assert.equal(await A.cicloDoAlarme(m.deps, CAIXA), 'avisou');
  for (let i = 0; i < 24 * 12; i++) {
    m.c.agora += 5 * 60_000;
    await A.cicloDoAlarme(m.deps, CAIXA);
  }
  assert.equal(m.c.enviados.length, 1, 'um dia inteiro depois, de dia e de noite: continua UM aviso (nem lembrete, nem 43)');
  // Kapso de pé: sem tráfego nenhum e sem queda → silêncio não se aplica
  const calmo = mundo({ serie: morta });
  assert.equal(await A.cicloDoAlarme(calmo.deps, CAIXA), 'ok');
});

test('lembrete a cada 12 h só com sinal forte e caixa viva; nunca de madrugada; depois o «voltou» com prova (Kapso de pé E mensagem entrando)', async () => {
  const m = mundo({ saude: DESCONECTADO });
  await primeiraVarredura(m);
  assert.equal(await A.cicloDoAlarme(m.deps, CAIXA), 'avisou');
  // 11 h depois: nada
  for (let i = 0; i < 11 * 12; i++) {
    m.c.agora += 5 * 60_000;
    await A.cicloDoAlarme(m.deps, CAIXA);
  }
  assert.equal(m.c.enviados.length, 1, 'menos de 12 h: nada repetido');
  // a partir das 12 h: quando passa das 7h da manhã seguinte... aqui são 10:30 + 12 h = 22:30 (madrugada para lembrete): espera até as 7h
  for (let i = 0; i < 12 * 12; i++) {
    m.c.agora += 5 * 60_000;
    await A.cicloDoAlarme(m.deps, CAIXA);
  }
  const lembretes = m.c.enviados.filter((e) => /Continua FORA/.test(e.texto));
  assert.equal(lembretes.length, 1, 'um lembrete só, e só depois das 7h');
  assert.match(lembretes[0]!.texto, /há (2\d|1[2-9]) h/);
  assert.equal(lembretes[0]!.grupo, null, 'lembrete nunca vai ao grupo');
  // o Kapso volta SEM mensagem entrando: não diz «voltou» ainda
  m.c.saude = SAUDAVEL;
  m.c.serie = serie(m.c.agora, 8, zeroDesde(ate(AGORA)));
  for (let i = 0; i < 3; i++) {
    m.c.agora += 5 * 60_000;
    await A.cicloDoAlarme(m.deps, CAIXA);
  }
  assert.equal(m.c.enviados.filter((e) => /Voltou ao normal/.test(e.texto)).length, 0, 'saudável mas nada entrou: sem prova');
  // entra mensagem depois do começo da queda: «voltou», uma vez, e o grupo recebe o «voltou» (se ligado)
  m.c.serie = null;
  let r = 'ok';
  for (let i = 0; i < 4 && r !== 'voltou'; i++) {
    m.c.agora += 5 * 60_000;
    r = await A.cicloDoAlarme(m.deps, CAIXA);
  }
  assert.equal(r, 'voltou');
  const voltou = m.c.enviados.at(-1)!;
  assert.match(voltou.texto, /Voltou ao normal/);
  assert.match(voltou.texto, /Ficou fora/);
  assert.equal(voltou.grupo, 'voltou');
  m.c.agora += 5 * 60_000;
  assert.equal(await A.cicloDoAlarme(m.deps, CAIXA), 'ok');
  assert.equal(m.c.enviados.filter((e) => /Voltou ao normal/.test(e.texto)).length, 1, 'um só «voltou»');
});

test('a saúde pisca (ruim 1 varredura, boa, ruim 1 varredura): não acorda ninguém; ruim em 2 varreduras seguidas, sim; e depois de aberta, piscar não diz «voltou»', async () => {
  const m = mundo({ saude: DESCONECTADO });
  assert.equal(await primeiraVarredura(m), 'ok');
  m.c.saude = SAUDAVEL;
  assert.equal(await primeiraVarredura(m), 'ok');
  m.c.saude = DESCONECTADO;
  assert.equal(await primeiraVarredura(m), 'ok');
  assert.equal(m.c.enviados.length, 0, 'piscou 2 vezes, nunca 2 seguidas: nenhum aviso');
  assert.equal(await A.cicloDoAlarme(m.deps, CAIXA), 'avisou');
  m.c.agora += 5 * 60_000;
  m.c.saude = SAUDAVEL;
  assert.equal(await A.cicloDoAlarme(m.deps, CAIXA), 'ok');
  m.c.agora += 5 * 60_000;
  m.c.saude = DESCONECTADO;
  assert.equal(await A.cicloDoAlarme(m.deps, CAIXA), 'ok');
  assert.equal(m.c.enviados.length, 1, 'aberta a queda, a saúde piscando não repete aviso nem diz «voltou»');
});

test('aviso que não saiu (Telegram e WhatsApp fora): não marca, e tenta de novo a cada varredura até sair — sem duplicar quando sai', async () => {
  const m = mundo({ saude: DESCONECTADO, envia: false });
  await primeiraVarredura(m);
  assert.equal(await A.cicloDoAlarme(m.deps, CAIXA), 'nao-saiu');
  m.c.agora += 5 * 60_000;
  assert.equal(await A.cicloDoAlarme(m.deps, CAIXA), 'nao-saiu');
  m.c.envia = true;
  m.c.agora += 5 * 60_000;
  assert.equal(await A.cicloDoAlarme(m.deps, CAIXA), 'avisou');
  m.c.agora += 5 * 60_000;
  assert.equal(await A.cicloDoAlarme(m.deps, CAIXA), 'ok');
  assert.equal(m.c.enviados.filter((e) => e.texto.includes('WhatsApp CAIU') && true).length, 3, '2 tentativas que não saíram + 1 que saiu');
});

test('o aviso SAIU mas o banco falhou ao marcar: não repete a cada varredura (vale a memória do processo)', async () => {
  const m = mundo({ saude: DESCONECTADO });
  let falhas = 0;
  const memoria = m.memoria;
  const quebrado = { ...memoria, avisou: async () => { falhas++; throw new Error('banco fora'); } };
  const deps = { ...m.deps, store: () => quebrado } as never as import('./alarme-numero.js').DepsDoAlarme;
  await A.cicloDoAlarme(deps, CAIXA);
  m.c.agora += 5 * 60_000;
  await assert.rejects(() => A.cicloDoAlarme(deps, CAIXA), /banco fora/);
  for (let i = 0; i < 3; i++) {
    m.c.agora += 5 * 60_000;
    await A.cicloDoAlarme(deps, CAIXA).catch(() => undefined);
  }
  assert.equal(m.c.enviados.length, 1, 'um aviso só, mesmo com o banco fora');
  assert.ok(falhas >= 1);
});

test('SECO: decide, loga e NÃO manda nada (enviar nunca é chamado) e não usa o banco; o aviso é um só por queda', async () => {
  const m = mundo({ modo: 'seco', saude: DESCONECTADO });
  await primeiraVarredura(m);
  assert.equal(await A.cicloDoAlarme(m.deps, CAIXA), 'seco');
  assert.equal(m.c.enviados.length, 0);
  m.c.agora += 5 * 60_000;
  assert.equal(await A.cicloDoAlarme(m.deps, CAIXA), 'ok', 'o seco também é uma vez por queda');
  assert.equal((await m.memoria.listar()).length, 1);
});

test('uma queda NOVA depois de uma resolvida abre episódio novo e avisa de novo', async () => {
  const m = mundo({ saude: DESCONECTADO });
  await primeiraVarredura(m);
  await A.cicloDoAlarme(m.deps, CAIXA);
  m.c.saude = SAUDAVEL;
  for (let i = 0; i < 8; i++) {
    m.c.agora += 5 * 60_000;
    await A.cicloDoAlarme(m.deps, CAIXA);
  }
  assert.equal(m.c.enviados.filter((e) => /Voltou ao normal/.test(e.texto)).length, 1);
  m.c.saude = DESCONECTADO;
  m.c.agora += 5 * 60_000;
  await primeiraVarredura(m);
  assert.equal(await A.cicloDoAlarme(m.deps, CAIXA), 'avisou');
});

// ── os destinos ───────────────────────────────────────────────────────────────────────────────────────────────────

test('envio: o João recebe pelo Telegram E pelo WhatsApp; basta um; nenhum = false e NADA de grupo', async () => {
  const chamadas: string[] = [];
  const dep = (tg: boolean, wa: boolean) => ({
    telegram: async () => { chamadas.push('tg'); return tg; },
    whatsapp: async () => { chamadas.push('wa'); return wa; },
    grupo: async () => { chamadas.push('grupo'); return 'ok' as const; },
  });
  const a = { slug: 'doutor-hernia-parauapebas', caixa: 10, texto: 'x', grupo: 'caiu' as const };
  assert.equal(await A.enviarOAlarme(a, {}, dep(true, true)), true);
  assert.deepEqual(chamadas.sort(), ['tg', 'wa']);
  chamadas.length = 0;
  assert.equal(await A.enviarOAlarme(a, {}, dep(false, true)), true);
  assert.equal(await A.enviarOAlarme(a, {}, dep(true, false)), true);
  chamadas.length = 0;
  assert.equal(await A.enviarOAlarme(a, { ALARME_NUMERO_GRUPO: '1', ALARME_NUMERO_GRUPOS: '{"doutor-hernia-parauapebas":"1203@g.us"}', ALARME_NUMERO_GRUPO_TEXTO: 'oi' }, dep(false, false)), false);
  assert.ok(!chamadas.includes('grupo'), 'o João não recebeu por canal nenhum: o aviso inteiro é tentado de novo e o grupo não é tocado');
});

test('GRUPO da clínica: nasce desligado; só com chave + destino + evolução + TEXTO (sem texto padrão); só «caiu»/«voltou» (nunca silêncio nem lembrete)', async () => {
  const env = { ALARME_NUMERO_GRUPO: '1', ALARME_NUMERO_GRUPOS: '{"doutor-hernia-parauapebas":"120363@g.us"}', CAIXA_VIGIA_EVOLUTION_URL: 'https://evo.test/message/sendText/x', CAIXA_VIGIA_EVOLUTION_HEADER: 'apikey', CAIXA_VIGIA_EVOLUTION_VALUE: 'k' };
  const enviadas: Array<{ numero: string; texto: string }> = [];
  const dep = { telegram: async () => true, whatsapp: async () => true, grupo: (async (x: { numero: string; texto: string }) => { enviadas.push({ numero: x.numero, texto: x.texto }); return 'ok'; }) as never };
  const base = { slug: 'doutor-hernia-parauapebas', caixa: 10, texto: 'para o João', nomeDaUnidade: 'Doutor Hérnia Parauapebas' };
  // sem nada ligado
  await A.enviarOAlarme({ ...base, grupo: 'caiu' }, {}, dep);
  // chave ligada mas SEM texto: nada (o texto do grupo é do João)
  await A.enviarOAlarme({ ...base, grupo: 'caiu' }, env, dep);
  assert.equal(enviadas.length, 0);
  assert.equal(A.textoDoGrupo('caiu', { unidade: 'U', cidade: 'C', caixa: 1 }, env), null);
  // sem a chave: nada, mesmo com texto
  await A.enviarOAlarme({ ...base, grupo: 'caiu' }, { ...env, ALARME_NUMERO_GRUPO: '0', ALARME_NUMERO_GRUPO_TEXTO: 'oi' }, dep);
  assert.equal(enviadas.length, 0);
  // tudo junto: manda o TEXTO DO GRUPO (nunca o do João), no grupo da unidade
  await A.enviarOAlarme({ ...base, grupo: 'caiu' }, { ...env, ALARME_NUMERO_GRUPO_TEXTO: 'Aviso de {cidade}, caixa {caixa}' }, dep);
  assert.deepEqual(enviadas, [{ numero: '120363@g.us', texto: 'Aviso de Parauapebas, caixa 10' }]);
  // outra unidade sem grupo cadastrado: nada
  await A.enviarOAlarme({ ...base, slug: 'doutor-hernia-serra', grupo: 'caiu' }, { ...env, ALARME_NUMERO_GRUPO_TEXTO: 'oi' }, dep);
  assert.equal(enviadas.length, 1);
  // sinal fraco/lembrete (grupo null): nunca
  await A.enviarOAlarme({ ...base, grupo: null }, { ...env, ALARME_NUMERO_GRUPO_TEXTO: 'oi' }, dep);
  assert.equal(enviadas.length, 1);
  // «voltou» usa o próprio texto (sem ele, calado)
  await A.enviarOAlarme({ ...base, grupo: 'voltou' }, { ...env, ALARME_NUMERO_GRUPO_TEXTO: 'oi' }, dep);
  assert.equal(enviadas.length, 1);
  await A.enviarOAlarme({ ...base, grupo: 'voltou' }, { ...env, ALARME_NUMERO_GRUPO_TEXTO_VOLTOU: 'voltou' }, dep);
  assert.equal(enviadas.length, 2);
});

test('GRUPO: o «voltou» só vai ao grupo que recebeu o «caiu»; e o grupo que recusou não é tratado como avisado', async () => {
  const env = { ALARME_NUMERO_GRUPO: '1', ALARME_NUMERO_GRUPOS: '{"doutor-hernia-parauapebas":"120363@g.us"}', CAIXA_VIGIA_EVOLUTION_URL: 'https://evo.test/x', CAIXA_VIGIA_EVOLUTION_HEADER: 'apikey', CAIXA_VIGIA_EVOLUTION_VALUE: 'k', ALARME_NUMERO_GRUPO_TEXTO: 'caiu', ALARME_NUMERO_GRUPO_TEXTO_VOLTOU: 'voltou' };
  const enviadas: string[] = [];
  let resposta: 'ok' | 'recusado' = 'recusado';
  const dep = { telegram: async () => true, whatsapp: async () => true, grupo: (async (x: { texto: string }) => { enviadas.push(x.texto); return resposta; }) as never };
  const base = { slug: 'doutor-hernia-parauapebas', caixa: 10, texto: 'x', nomeDaUnidade: 'Doutor Hérnia Parauapebas' };
  await A.enviarOAlarme({ ...base, grupo: 'caiu' }, env, dep); // a Evolution recusou
  await A.enviarOAlarme({ ...base, grupo: 'voltou' }, env, dep);
  assert.deepEqual(enviadas, ['caiu'], 'o grupo não soube da queda: não recebe um «voltou» solto');
  resposta = 'ok';
  await A.enviarOAlarme({ ...base, grupo: 'caiu' }, env, dep);
  await A.enviarOAlarme({ ...base, grupo: 'voltou' }, env, dep);
  assert.deepEqual(enviadas, ['caiu', 'caiu', 'voltou']);
  await A.enviarOAlarme({ ...base, grupo: 'voltou' }, env, dep);
  assert.equal(enviadas.length, 3, 'um «voltou» só por queda');
});

test('pulso: o vigia de caixa só cala a frase da saúde se o alarme está LIGADO E leu o Kapso nos últimos 15 min', async () => {
  const P = await import('./alarme-numero-pulso.js');
  P.esquecerOsPulsos();
  const env = { CHATWOOT_ALARME_NUMERO_SLUGS: 'doutor-hernia-parauapebas' } as NodeJS.ProcessEnv;
  const deps = V.depsReais({ conta: null } as never, null, env);
  assert.equal(deps.alarmeCobreASaude!('doutor-hernia-parauapebas'), false, 'chave ligada mas o alarme nunca leu nada (ALARME_NUMERO=0, sem KAPSO_API_KEY, worker parado): o vigia segue falando');
  P.marcarPulso('doutor-hernia-parauapebas', Date.now());
  assert.equal(deps.alarmeCobreASaude!('doutor-hernia-parauapebas'), true);
  assert.equal(V.depsReais({ conta: null } as never, null, {} as NodeJS.ProcessEnv).alarmeCobreASaude!('doutor-hernia-parauapebas'), false, 'chave desligada: nunca cala');
  assert.equal(P.alarmeVivo('doutor-hernia-parauapebas', Date.now() + 16 * 60_000), false, 'pulso velho (alarme parou): o vigia volta a falar');
  P.esquecerOsPulsos();
});

test('Kapso: a lista de números é lida por CURSOR (todas as páginas) e o ciclo marca o pulso', async () => {
  const paginas: Record<string, unknown> = {
    '': { data: [{ phone_number_id: 'a', status: 'CONNECTED' }], paging: { next: 'x', cursors: { after: 'c2' } } },
    c2: { data: [{ phone_number_id: 'b', status: 'DISCONNECTED' }], paging: { next: null } },
  };
  const f = (async (url: string) => {
    const after = new URL(url).searchParams.get('after') ?? '';
    return { ok: true, status: 200, json: async () => paginas[after] } as Response;
  }) as unknown as typeof fetch;
  const m = await V.kapsoReal('chave-do-kapso-1234567', f).numeros();
  assert.deepEqual([...m.keys()], ['a', 'b']);
  // a página seguinte falha: lista pela metade não vale (vazia = «não leu», e o alarme não conclui que o número sumiu)
  const quebrada = (async (url: string) => {
    const after = new URL(url).searchParams.get('after') ?? '';
    return after ? ({ ok: false, status: 502, json: async () => ({}) } as Response) : ({ ok: true, status: 200, json: async () => paginas[''] } as Response);
  }) as unknown as typeof fetch;
  assert.equal((await V.kapsoReal('chave-do-kapso-1234567', quebrada).numeros()).size, 0);
  const P = await import('./alarme-numero-pulso.js');
  P.esquecerOsPulsos();
  const mm = mundo({});
  await A.cicloDoAlarme(mm.deps, CAIXA);
  assert.equal(P.alarmeVivo(CAIXA.slug, mm.c.agora), true);
  P.esquecerOsPulsos();
});

test('textos: sem nome nem telefone de paciente; o telefone é o da clínica', () => {
  const d = { nomeDaUnidade: 'Doutor Hérnia Parauapebas', caixa: 10, telefone: '94 8442-0153', fuso: TZ, agora: AGORA, motivos: ['conexão do número falhando'], ultimaEntrada: AGORA - 20 * HORA, desde: AGORA - 15 * HORA };
  for (const t of [A.textoDaQueda(d, true), A.textoDaQueda(d, false), A.textoDoLembrete(d), A.textoDoVoltou(d, true), A.textoDoVoltou(d, false)]) assert.match(t, /Parauapebas · caixa 10 \(94 8442-0153\)/);
  assert.match(A.textoDaQueda(d, true), /Última mensagem de paciente que entrou: ontem/);
  assert.match(A.textoDoLembrete(d), /Continua FORA há 15 h/);
  assert.match(A.textoDoVoltou(d, true), /Ficou fora 15 h/);
  assert.match(A.textoDoVoltou(d, false), /O silêncio acabou/);
});

// ── a configuração: nasce desligado ──────────────────────────────────────────────────────────────────────────────

test('catálogo: chatwoot-alarme-numero existe, exige «só no papel» antes, NASCE DESLIGADO em toda unidade (inclusive a de conta própria) e o catálogo segue válido', async () => {
  const a = automacaoPorId('chatwoot-alarme-numero');
  assert.ok(a && a.temSeco && a.exigeSecoAntes && a.quandoVazio === 'desligado' && a.chave === 'CHATWOOT_ALARME_NUMERO_SLUGS');
  assert.deepEqual(verificarCatalogo(), []);
  assert.equal(A.estadoDoAlarme('doutor-hernia-parauapebas', {}), 'desligado');
  assert.equal(A.estadoDoAlarme('instituto-trauma', {}), 'desligado');
  assert.equal(A.estadoDoAlarme('doutor-hernia-parauapebas', { CHATWOOT_ALARME_NUMERO_SLUGS: 'doutor-hernia-parauapebas' }), 'ligado');
  assert.equal(A.estadoDoAlarme('instituto-trauma', { CHATWOOT_ALARME_NUMERO_SLUGS: 'doutor-hernia-parauapebas' }), 'desligado');
});

test('vigia de caixa: com o alarme LIGADO na unidade ele cala a frase da saúde do Kapso (o aviso é do alarme); o silêncio e a entrega com erro seguem', async () => {
  const AG = Date.UTC(2026, 10, 23, 18, 5);
  const U = { name: 'Doutor Hérnia Teste', spineEnabled: true, spineAgendaDays: [1, 2, 3, 4, 5], spineAgendaStart: '08:00', spineAgendaEnd: '18:00', businessHoursTimezone: TZ };
  const ciclo = async (cobre: boolean | undefined) => {
    const enviados: string[] = [];
    const deps = {
      estado: () => 'ligado' as const,
      unidade: async () => U,
      serie: async () => { throw new Error('sem serie'); },
      numeroKapso: () => '111',
      kapso: { numeros: async () => new Map(), saude: async () => ['inscrição do webhook na Meta falhando'], entregasComErro: async () => null, entradas: async () => 0 },
      cicloKapso: { numeros: new Map([['111', { id: '111', status: 'CONNECTED', recebimentoLigado: true }]]), entregas: new Map<string, number[]>() },
      jaAvisou: async () => false,
      ultimoAviso: async () => null,
      semAgenda: async () => undefined,
      enviar: async (_s: string, t: string) => { enviados.push(t); return true; },
      marcar: async () => undefined,
      secoRecente: () => false,
      anotarSeco: () => undefined,
      ignorada: () => false,
      cegueira: async () => undefined,
      agora: () => AG,
      ...(cobre === undefined ? {} : { alarmeCobreASaude: () => cobre }),
    };
    const r = await V.cicloDaCaixa(deps as never, 3, 'doutor-hernia-parauapebas');
    return { r, enviados };
  };
  const antes = await ciclo(undefined);
  assert.equal(antes.r, 'avisou');
  assert.match(antes.enviados[0]!, /inscrição do webhook na Meta falhando/);
  const cobre = await ciclo(true);
  assert.equal(cobre.r, 'ok', 'a única coisa que ele dizia era a saúde, e agora ela é do alarme');
  assert.equal((await ciclo(false)).r, 'avisou');
});

// ── REPLAY com as mensagens reais de produção (22/10 a 21/12/2026) ───────────────────────────────────────────────────

interface Dados { inicio: number; caixas: Record<string, number[]> }
const REAIS = JSON.parse(readFileSync(new URL('./alarme-numero.dados-reais.json', import.meta.url), 'utf8')) as Dados;
const brt = (ms: number) => new Date(ms - 3 * HORA).toISOString().slice(5, 16).replace('T', ' ');

/** A série como o Chatwoot a devolveria no instante `agora`: o que já aconteceu, com balde de zero nas horas sem mensagem (e no passado em que a caixa nem existia). */
function serieReal(caixa: number, agora: number): Map<number, number> {
  const m = new Map<number, number>();
  const cont = REAIS.caixas[String(caixa)]!;
  const fim = ate(agora);
  for (let t = fim - 29 * 24 * HORA; t <= fim; t += HORA) {
    const i = (t - REAIS.inicio) / HORA;
    m.set(t, t < fim && i >= 0 && i < cont.length ? cont[i]! : 0);
  }
  return m;
}

/** Roda o ciclo de 5 em 5 min no intervalo [de, ate] com o Kapso «saudável» (só o silêncio fala) e devolve os avisos (instante e tipo). */
async function reproduzir(caixa: number, de: number, ateMs: number, kapsoRuimDesde: number | null = null) {
  const avisos: Array<{ quando: number; tipo: string }> = [];
  const memoria = A.criarStoreEmMemoria();
  let agora = de;
  const deps = {
    estado: () => 'ligado',
    ignorada: () => false,
    unidade: async () => ({ nome: 'Doutor Hérnia Parauapebas', fuso: TZ }),
    serie: async () => serieReal(caixa, agora),
    kapso: { numeros: async () => new Map(), saude: async () => (kapsoRuimDesde !== null && agora >= kapsoRuimDesde ? DESCONECTADO : SAUDAVEL) },
    numerosDoKapso: new Map([['111', { id: '111', status: 'CONNECTED', recebimentoLigado: true }]]),
    store: () => memoria,
    enviar: async (a: { texto: string }) => {
      avisos.push({ quando: agora, tipo: /CAIU/.test(a.texto) ? 'caiu' : /Silêncio/.test(a.texto) ? 'silencio' : /Voltou/.test(a.texto) ? 'voltou' : 'lembrete' });
      return true;
    },
    cegueira: async () => undefined,
    agora: () => agora,
  };
  for (; agora <= ateMs; agora += 5 * 60_000) await A.cicloDoAlarme(deps as never, { caixa, slug: 'doutor-hernia-parauapebas', numero: '111' });
  return avisos;
}

test('REPLAY real, caixa 10 (o 0153): a última mensagem entrou 18/12 18:41 BRT; só pelo silêncio o alarme teria avisado na madrugada de 19/12, ~16 h antes do e-mail da Meta, e UMA vez só', async () => {
  const sexta = Date.UTC(2026, 11, 18, 11, 0); // 18/12 08:00 BRT
  const avisos = await reproduzir(10, sexta, Date.UTC(2026, 11, 21, 10, 0)); // até 21/12 07:00 BRT
  console.log('   replay caixa 10, só silêncio (Kapso de pé):', avisos.map((a) => `${brt(a.quando)} ${a.tipo}`).join(' | '));
  assert.equal(avisos.length, 1, 'um aviso em 3 dias de queda (não um por dia, não 43)');
  assert.equal(avisos[0]!.tipo, 'silencio');
  assert.ok(avisos[0]!.quando > Date.UTC(2026, 11, 18, 21, 41), 'não antes da última mensagem (nenhum aviso falso enquanto a caixa funcionava)');
  assert.ok(avisos[0]!.quando < Date.UTC(2026, 11, 19, 8, 0), 'na madrugada de 19/12, bem antes do e-mail da Meta das 18:59');
});

test('REPLAY real, caixa 10 + a saúde do Kapso reprovando a partir de 19/12 18:04 BRT: silêncio na madrugada, «CAIU» em até 10 min da saúde ruim, lembrete só depois das 7h, tudo fora do horário comercial também', async () => {
  const desde = Date.UTC(2026, 11, 19, 21, 4);
  const avisos = await reproduzir(10, Date.UTC(2026, 11, 19, 4, 0), Date.UTC(2026, 11, 20, 12, 0), desde);
  console.log('   replay caixa 10 com saúde ruim desde 19/12 18:04:', avisos.map((a) => `${brt(a.quando)} ${a.tipo}`).join(' | '));
  assert.deepEqual(avisos.map((a) => a.tipo), ['silencio', 'caiu', 'lembrete']);
  assert.ok(avisos[1]!.quando - desde <= 10 * 60_000, `CAIU em até 10 min da saúde ruim (2 varreduras; avisou ${brt(avisos[1]!.quando)})`);
  assert.ok(avisos[2]!.quando >= avisos[1]!.quando + 12 * HORA && avisos[2]!.quando < Date.UTC(2026, 11, 20, 11, 0), `lembrete ≥ 12 h depois e logo às 7h (avisou ${brt(avisos[2]!.quando)})`);
});

test('REPLAY real, caixa 3 saudável (29/10 a 07/12, base de 1 a 6 semanas) e caixa 11 (Trauma, 14/12 a 21/12): zero aviso falso; depois da morte da 3, UM aviso e nenhum lembrete', async () => {
  const saudavel3 = await reproduzir(3, Date.UTC(2026, 9, 29, 10, 0), Date.UTC(2026, 11, 7, 20, 0)); // 29/10 → 07/12 17:00 BRT (a caixa 3 funcionou até 07/12 15:06 BRT)
  console.log('   replay caixa 3 saudável (29/10 a 07/12):', saudavel3.length, 'avisos');
  assert.equal(saudavel3.length, 0, 'uma caixa saudável por 5 semanas e meia, com base de 1 a 6 semanas: nenhum aviso falso (inclui o Finados, 02/11)');
  const trauma = await reproduzir(11, Date.UTC(2026, 11, 14, 14, 0), Date.UTC(2026, 11, 21, 10, 0));
  assert.equal(trauma.length, 0, 'Trauma (base de 1 semana, ~30 mensagens/dia): fim de semana quieto não é queda');
  const morta = await reproduzir(3, Date.UTC(2026, 11, 7, 21, 0), Date.UTC(2026, 11, 21, 10, 0));
  console.log('   replay caixa 3 morta (07/12 → 21/12):', morta.map((a) => `${brt(a.quando)} ${a.tipo}`).join(' | '));
  assert.deepEqual(morta.map((a) => a.tipo), ['silencio'], 'a morte da 3 vira UM aviso por silêncio e nada mais: nem lembrete, nem 43 avisos');
});
