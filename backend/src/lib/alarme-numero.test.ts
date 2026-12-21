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
process.env.KAPSO_SAUDE_ESPACO_MS = '0'; // o espaço entre leituras de saúde (limite do Kapso) só vale em produção; um teste dele liga de propósito

const A = await import('./alarme-numero.js');
const { _esquecerOBancoParaTeste } = await import('./automacoes-estado.js');
const { automacaoPorId, verificarCatalogo } = await import('./automacoes.js');
const { aplicarConfigs, caixasOficiaisDePaciente, SEMENTE_PARAUAPEBAS } = await import('./chatwoot-unidades.js');
const V = await import('./caixa-vigia.js');
const R = await import('./kapso-saude-ritmo.js');

const HORA = 3_600_000;
const TZ = 'America/Sao_Paulo';
type Estado = 'ligado' | 'seco' | 'desligado';

beforeEach(() => {
  _esquecerOBancoParaTeste();
  A.esquecerAsCegueiras();
  R.esquecerORitmo();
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
  const base = { ativo: true, forte: true, sinal: true, viva: true, comprovaVolta: false, agora: AGORA };
  assert.equal(A.decidirEpisodio({ ...base, estado: null }), 'novo');
  assert.equal(A.decidirEpisodio({ ...base, estado: est({ agora: AGORA, resolvidoEm: AGORA - 1000 }) }), 'novo', 'fechado + problema de novo = outra queda');
  assert.equal(A.decidirEpisodio({ ...base, estado: est({ agora: AGORA, avisoEm: null }) }), 'novo', 'abriu e o aviso não saiu: tenta de novo (o sinal continua)');
  assert.equal(A.decidirEpisodio({ ...base, sinal: false, forte: false, estado: est({ agora: AGORA, avisoEm: null }) }), 'fechar-calado', 'abriu, o aviso não saiu e o sinal sumiu: o João nunca soube, não há «CAIU» vazio para mandar');
  assert.equal(A.decidirEpisodio({ ...base, sinal: false, forte: false, estado: est({ agora: AGORA, avisoEm: AGORA - 30 * HORA, visto: AGORA - 4 * HORA }) }), 'atualizar', 'sumiu há mais de 3 h mas o sinal de agora é só persistência: não avisa «outra queda» sem sinal');
  assert.equal(A.decidirEpisodio({ ...base, estado: est({ agora: AGORA, avisoEm: AGORA - 11 * HORA }) }), 'atualizar', 'menos de 12 h: não repete');
  assert.equal(A.decidirEpisodio({ ...base, estado: est({ agora: AGORA, avisoEm: AGORA - 12 * HORA }) }), 'lembrete');
  assert.equal(A.decidirEpisodio({ ...base, forte: false, estado: est({ agora: AGORA, avisoEm: AGORA - 20 * HORA }) }), 'atualizar', 'silêncio sozinho não repete lembrete');
  assert.equal(A.decidirEpisodio({ ...base, viva: false, estado: est({ agora: AGORA, avisoEm: AGORA - 20 * HORA }) }), 'atualizar', 'caixa sem tráfego recente (a 3): um aviso e pronto');
  const noite = Date.UTC(2026, 11, 17, 2, 30); // 23:30 BRT
  assert.equal(A.decidirEpisodio({ ...base, agora: noite, estado: est({ agora: noite, avisoEm: noite - 13 * HORA }) }), 'atualizar', 'lembrete não toca de 22h às 7h');
  assert.equal(A.decidirEpisodio({ ...base, estado: est({ agora: AGORA, avisoEm: AGORA - 30 * HORA, visto: AGORA - 4 * HORA }) }), 'novo', 'sumiu por mais de 3 h e voltou: é outra queda');
  const volta = { ...base, ativo: false, forte: false, sinal: false, comprovaVolta: true };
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

function mundo(o: { modo?: Estado; agora?: number; saude?: unknown | null; numeros?: Map<string, import('./caixa-vigia.js').NumeroDoKapso>; completa?: boolean; vez?: boolean; serie?: Map<number, number> | Error; kapso?: boolean; envia?: boolean; ignorada?: boolean } = {}) {
  const c = { enviados: [] as Array<{ texto: string; grupo: string | null }>, agora: o.agora ?? AGORA, cegueiras: [] as string[], leituras: 0, leiturasDeSaude: 0, completa: o.completa ?? true, vez: o.vez ?? true, saude: o.saude === undefined ? SAUDAVEL : o.saude, numeros: o.numeros ?? new Map([[CAIXA.numero, { id: CAIXA.numero, status: 'CONNECTED', recebimentoLigado: true, telefone: '94 8442-0153' }]]), serie: (o.serie ?? null) as Map<number, number> | Error | null, envia: o.envia ?? true };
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
    kapso: o.kapso === false ? null : ({ lista: async () => ({ numeros: c.numeros, completa: c.completa }), saude: async () => { c.leiturasDeSaude++; return c.saude; } } as import('./alarme-numero.js').PortaDoKapsoDoAlarme),
    get numerosDoKapso() {
      return c.numeros;
    },
    get listaCompleta() {
      return c.completa;
    },
    deveLerASaude: () => c.vez,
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
  const sumiu = mundo({ numeros: new Map([['outro', { id: 'outro', status: 'CONNECTED', recebimentoLigado: true }]]), saude: A.NUMERO_INEXISTENTE }); // lista completa sem o número E a saúde dele diz 404
  await primeiraVarredura(sumiu);
  assert.equal(await A.cicloDoAlarme(sumiu.deps, CAIXA), 'avisou');
  // lista INCOMPLETA (faltou página): «não está na lista» não prova nada, mesmo com a saúde sem responder
  const cortada = mundo({ numeros: new Map([['outro', { id: 'outro', status: 'CONNECTED', recebimentoLigado: true }]]), completa: false, saude: null });
  await primeiraVarredura(cortada);
  assert.equal(await A.cicloDoAlarme(cortada.deps, CAIXA), 'ok');
  assert.equal(cortada.c.enviados.length, 0);
  // lista completa SEM o número e a saúde que NÃO LEU (429, pausa, timeout, 5xx): «não leu» não é «sumiu» — nunca «não lista mais» sem o 404 explícito
  const naoLeu429 = mundo({ numeros: new Map([['outro', { id: 'outro', status: 'CONNECTED', recebimentoLigado: true }]]), saude: null });
  for (let i = 0; i < 4; i++) {
    assert.equal(await A.cicloDoAlarme(naoLeu429.deps, CAIXA), 'ok');
    naoLeu429.c.agora += 5 * 60_000;
  }
  assert.equal(naoLeu429.c.enviados.length, 0);
  // lista completa SEM o número, mas a saúde dele responde (200): o número existe — nunca «não lista mais»
  const saudeOk = mundo({ numeros: new Map([['outro', { id: 'outro', status: 'CONNECTED', recebimentoLigado: true }]]) });
  await primeiraVarredura(saudeOk);
  assert.equal(await A.cicloDoAlarme(saudeOk.deps, CAIXA), 'ok', 'a saúde respondeu 200: o número não sumiu');
  assert.equal(saudeOk.c.enviados.length, 0);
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
  const dep = { telegram: async () => true, whatsapp: async () => true, store: A.criarStoreEmMemoria(), grupo: (async (x: { numero: string; texto: string }) => { enviadas.push({ numero: x.numero, texto: x.texto }); return 'ok'; }) as never };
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
  const dep = { telegram: async () => true, whatsapp: async () => true, store: A.criarStoreEmMemoria(), grupo: (async (x: { texto: string }) => { enviadas.push(x.texto); return resposta; }) as never };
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

/** Um Kapso falso com a lista por PÁGINA (`page`, `per_page`, `meta.total_pages`) como a doc dele: `ids` repartidos em páginas de `porPagina`. */
function kapsoPaginado(ids: string[], porPagina: number, o: { semMeta?: boolean; ignoraPage?: boolean; falhaNaPagina?: number } = {}) {
  const pedidos: string[] = [];
  const f = (async (url: string) => {
    pedidos.push(url);
    const u = new URL(url);
    const pagina = Number(u.searchParams.get('page') ?? '1');
    if (o.falhaNaPagina === pagina) return { ok: false, status: 502, json: async () => ({}) } as Response;
    const fatia = ids.slice(((o.ignoraPage ? 1 : pagina) - 1) * porPagina, (o.ignoraPage ? 1 : pagina) * porPagina);
    const meta = o.semMeta ? undefined : { page: pagina, per_page: porPagina, total_pages: Math.ceil(ids.length / porPagina), total_count: ids.length };
    return { ok: true, status: 200, json: async () => ({ data: fatia.map((id) => ({ phone_number_id: id, status: 'CONNECTED', inbound_processing_enabled: true })), meta }) } as Response;
  }) as unknown as typeof fetch;
  return { f, pedidos };
}

test('ACHADO 1 — a lista de números do Kapso é por PÁGINA (page/per_page/meta.total_pages): lê todas, e só diz «completa» quando provou', async () => {
  const ids = Array.from({ length: 250 }, (_, i) => `n${i}`);
  const k = kapsoPaginado(ids, 100);
  const r = await V.kapsoReal('chave-do-kapso-1234567', k.f).lista();
  assert.equal(r.numeros.size, 250, 'os 250 números, não só os 100 da página 1');
  assert.equal(r.completa, true);
  assert.deepEqual(k.pedidos.map((u) => new URL(u).searchParams.get('page')), ['1', '2', '3']);
  assert.ok(k.pedidos.every((u) => new URL(u).searchParams.get('per_page') === '100' && !new URL(u).searchParams.has('after')));
  // o servidor devolve páginas de 20 mesmo pedindo 100 (o padrão da doc): a leitura segue pelo `total_pages` dele
  const k20 = kapsoPaginado(ids, 20);
  const r20 = await V.kapsoReal('chave-do-kapso-1234567', k20.f).lista();
  assert.equal(r20.numeros.size, 250);
  assert.equal(r20.completa, true);
  assert.equal((await V.kapsoReal('chave-do-kapso-1234567', kapsoPaginado(ids, 100).f).numeros()).size, 250, '`numeros()` (a tela «Números» e o vigia) lê o mesmo');
  // uma página no meio falha: lista pela metade vale menos que nenhuma (vazia + incompleta)
  const quebrada = await V.kapsoReal('chave-do-kapso-1234567', kapsoPaginado(ids, 100, { falhaNaPagina: 2 }).f).lista();
  assert.equal(quebrada.numeros.size, 0);
  assert.equal(quebrada.completa, false);
  // sem `meta.total_pages` não há prova de que acabou: incompleta — mas a tela «Números» segue lendo enquanto a página vier cheia
  assert.equal((await V.kapsoReal('chave-do-kapso-1234567', kapsoPaginado(ids.slice(0, 5), 100, { semMeta: true }).f).lista()).completa, false);
  const semMeta = await V.kapsoReal('chave-do-kapso-1234567', kapsoPaginado(ids, 100, { semMeta: true }).f).lista();
  assert.equal(semMeta.completa, false);
  assert.equal(semMeta.numeros.size, 250, 'sem meta: segue pelas páginas cheias (a página curta encerra)');
  // meta sem `total_count` (a doc o exige): sem a contagem não há como conferir que nenhum faltou — incompleta
  const semContagem = (async (url: string) => ({ ok: true, status: 200, json: async () => ({ data: [{ phone_number_id: 'a', status: 'CONNECTED' }], meta: { page: Number(new URL(url).searchParams.get('page')), per_page: 100, total_pages: 1 } }) }) as Response) as unknown as typeof fetch;
  assert.equal((await V.kapsoReal('chave-do-kapso-1234567', semContagem).lista()).completa, false);
  // o servidor ignora `page` e repete a página 1: a contagem (`total_count`) não bate, incompleta
  const repetida = await V.kapsoReal('chave-do-kapso-1234567', kapsoPaginado(ids, 100, { ignoraPage: true }).f).lista();
  assert.equal(repetida.completa, false);
});

test('ACHADO 1 — com MAIS números que a página 1, o número que funciona NÃO vira «CAIU» (a lista inteira o tem); lista que não veio inteira nunca prova «não lista»', async () => {
  const ids = ['x1', ...Array.from({ length: 150 }, (_, i) => `n${i}`), CAIXA.numero]; // o nosso está na página 2
  const lista = await V.kapsoReal('chave-do-kapso-1234567', kapsoPaginado(ids, 100).f).lista();
  const funcionando = mundo({ numeros: lista.numeros, completa: lista.completa, saude: null }); // até com a saúde sem responder
  await primeiraVarredura(funcionando);
  assert.equal(await A.cicloDoAlarme(funcionando.deps, CAIXA), 'ok');
  assert.equal(funcionando.c.enviados.length, 0);
  // só a página 1 lida (o bug antigo): a lista está cortada → sem veredito, nada de «CAIU» falso
  const so1 = await V.kapsoReal('chave-do-kapso-1234567', kapsoPaginado(ids, 100, { falhaNaPagina: 2 }).f).lista();
  assert.equal(so1.completa, false);
  const m = mundo({ numeros: new Map([['x1', { id: 'x1', status: 'CONNECTED', recebimentoLigado: true }]]), completa: false, saude: null });
  await primeiraVarredura(m);
  assert.equal(await A.cicloDoAlarme(m.deps, CAIXA), 'ok');
});

test('o ciclo marca o pulso quando LEU o Kapso — e NÃO o marca com o Kapso cego (o vigia de caixa voltaria a ficar mudo sem ninguém ler)', async () => {
  const P = await import('./alarme-numero-pulso.js');
  P.esquecerOsPulsos();
  const lendo = mundo({});
  await A.cicloDoAlarme(lendo.deps, CAIXA);
  assert.equal(P.alarmeVivo(CAIXA.slug, lendo.c.agora), true);
  P.esquecerOsPulsos();
  const cego = mundo({ saude: null, numeros: new Map() }); // saúde sem responder E lista vazia: o alarme não leu nada
  await A.cicloDoAlarme(cego.deps, CAIXA);
  assert.deepEqual(cego.c.cegueiras, ['10:kapso']);
  assert.equal(P.alarmeVivo(CAIXA.slug, cego.c.agora), false, 'Kapso cego: sem pulso, o vigia de caixa segue falando da saúde');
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
      kapso: { numeros: async () => new Map(), lista: async () => ({ numeros: new Map(), completa: false }), saude: async () => ['inscrição do webhook na Meta falhando'], entregasComErro: async () => null, entradas: async () => 0 },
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

// ── o conserto da revisão do sênior (#849 → r2) ─────────────────────────────────────────────────────────────────────

const ENV_GRUPO = { ALARME_NUMERO_GRUPO: '1', CAIXA_VIGIA_EVOLUTION_URL: 'https://evo.test/x', CAIXA_VIGIA_EVOLUTION_HEADER: 'apikey', CAIXA_VIGIA_EVOLUTION_VALUE: 'k', ALARME_NUMERO_GRUPO_TEXTO: 'caiu', ALARME_NUMERO_GRUPO_TEXTO_VOLTOU: 'voltou' };

test('ACHADO 2 — sem ALARME_NUMERO_GRUPOS o grupo NÃO recebe, mesmo com CAIXA_VIGIA_DESTINOS (o grupo do vigia antigo) preenchido; com o destino do alarme, vai ao DELE', async () => {
  const salvo = process.env.CAIXA_VIGIA_DESTINOS;
  process.env.CAIXA_VIGIA_DESTINOS = '{"doutor-hernia-parauapebas":"GRUPO-DO-VIGIA@g.us"}';
  try {
    const enviadas: string[] = [];
    const dep = { telegram: async () => true, whatsapp: async () => true, store: A.criarStoreEmMemoria(), grupo: (async (x: { numero: string }) => { enviadas.push(x.numero); return 'ok'; }) as never };
    const a = { slug: 'doutor-hernia-parauapebas', caixa: 10, texto: 'x', grupo: 'caiu' as const, nomeDaUnidade: 'Doutor Hérnia Parauapebas' };
    assert.equal(await A.enviarOAlarme(a, { ...ENV_GRUPO }, dep), true);
    assert.deepEqual(enviadas, [], 'o grupo do alarme não foi configurado: o aviso não pode cair no grupo do vigia');
    await A.enviarOAlarme(a, { ...ENV_GRUPO, ALARME_NUMERO_GRUPOS: '{"doutor-hernia-parauapebas":"GRUPO-DO-ALARME@g.us"}' }, dep);
    assert.deepEqual(enviadas, ['GRUPO-DO-ALARME@g.us']);
  } finally {
    if (salvo === undefined) delete process.env.CAIXA_VIGIA_DESTINOS;
    else process.env.CAIXA_VIGIA_DESTINOS = salvo;
  }
});

test('ACHADO 3 — a lista de ignoradas vale ANTES de juntar caixas do mesmo número: a caixa aposentada não «ganha» o número e deixa a nova sem vigia', () => {
  const todas = [
    { caixa: 3, slug: 'clinica-a', numero: 'N1' },
    { caixa: 10, slug: 'clinica-a', numero: 'N1' }, // a nova, no MESMO número
    { caixa: 11, slug: 'clinica-b', numero: 'N2' },
    { caixa: 12, slug: 'clinica-c', numero: 'N3' },
  ];
  const lig = { CHATWOOT_ALARME_NUMERO_SLUGS: 'clinica-a,clinica-b' };
  assert.deepEqual(A.escolherCaixas(todas, { ...lig, CAIXA_VIGIA_IGNORAR: '3' }).vigiar.map((c) => c.caixa), [10, 11], 'a 3 aposentada e ignorada: a 10 fica vigiada (antes a 3 ocupava o número e a 10 sumia)');
  assert.deepEqual(A.escolherCaixas(todas, lig).vigiar.map((c) => c.caixa), [3, 11], 'sem ignorar: a primeira do número; a outra é a mesma queda');
  const r = A.escolherCaixas(todas, { ...lig, CAIXA_VIGIA_IGNORAR: 'clinica-b' });
  assert.deepEqual(r.vigiar.map((c) => c.caixa), [3], 'unidade ignorada sai');
  assert.deepEqual(r.esquecer.sort((a, b) => a - b), [10, 11, 12], 'as que ficaram de fora têm a contagem do sinal forte esquecida (a 12 é de unidade desligada)');
});

test('ACHADO 4 — o 1º aviso não saiu e o Kapso voltou: NÃO sai «CAIU… Motivo: .» vazio; o episódio fecha calado (o João nunca soube)', async () => {
  const m = mundo({ saude: DESCONECTADO, envia: false });
  await primeiraVarredura(m);
  assert.equal(await A.cicloDoAlarme(m.deps, CAIXA), 'nao-saiu');
  m.c.saude = SAUDAVEL;
  m.c.envia = true;
  const resultados: string[] = [];
  for (let i = 0; i < 4; i++) {
    m.c.agora += 5 * 60_000;
    resultados.push(await A.cicloDoAlarme(m.deps, CAIXA));
  }
  assert.equal(m.c.enviados.length, 1, 'só a tentativa que não saiu, com o motivo; nada depois que o Kapso voltou');
  assert.match(m.c.enviados[0]!.texto, /Motivo: conexão do número falhando\./);
  assert.ok(m.c.enviados.every((e) => !/Motivo: \./.test(e.texto) && !/~0\)/.test(e.texto)), 'nenhum aviso sem motivo');
  assert.ok(resultados.includes('fechou-calado'), `fechou calado (${resultados.join(',')})`);
  assert.notEqual((await m.memoria.listar())[0]!.resolvidoEm, null);
});

test('ACHADO 1 — a saúde do número com 404 é «o Kapso não conhece este número» (≠ «não leu»); 5xx e timeout são «não leu»', async () => {
  const resp = (status: number, corpo: unknown = {}) => (async () => ({ ok: status >= 200 && status < 300, status, headers: { get: () => null }, json: async () => corpo }) as unknown as Response) as unknown as typeof fetch;
  assert.equal(await A.kapsoDoAlarme('chave-do-kapso-1234567', resp(404)).saude('111'), A.NUMERO_INEXISTENTE);
  assert.equal(await A.kapsoDoAlarme('chave-do-kapso-1234567', resp(502)).saude('111'), null);
  assert.deepEqual(await A.kapsoDoAlarme('chave-do-kapso-1234567', resp(200, { status: 'healthy' })).saude('111'), { status: 'healthy' });
  const estourou = (async () => { throw new Error('timeout'); }) as unknown as typeof fetch;
  assert.equal(await A.kapsoDoAlarme('chave-do-kapso-1234567', estourou).saude('111'), null);
});

test('ACHADO 5 — chave desligada (ou caixa ignorada, ou unidade sumida) e religada recomeça a confirmação: UMA leitura ruim de antes da pausa não vira «CAIU»', async () => {
  const m = mundo({ saude: DESCONECTADO });
  assert.equal(await A.cicloDoAlarme(m.deps, CAIXA), 'ok', '1ª leitura ruim: só anota');
  for (const desliga of [{ estado: () => 'desligado' }, { ignorada: () => true }, { unidade: async () => null }]) {
    m.c.agora += 5 * 60_000;
    await A.cicloDoAlarme({ ...m.deps, ...desliga } as never, CAIXA); // a pausa
    m.c.agora += 5 * 60_000;
    assert.equal(await A.cicloDoAlarme(m.deps, CAIXA), 'ok', 'religou: é a 1ª leitura de novo, não a 2ª seguida');
  }
  assert.equal(m.c.enviados.length, 0);
  m.c.agora += 5 * 60_000;
  assert.equal(await A.cicloDoAlarme(m.deps, CAIXA), 'avisou', 'a 2ª seguida de verdade avisa');
});

test('ACHADO 5 — e a leitura ruim que ficou para trás (a caixa nem entrou na varredura por 1 h) também não conta como «a anterior»', async () => {
  const m = mundo({ saude: DESCONECTADO });
  await A.cicloDoAlarme(m.deps, CAIXA);
  m.c.agora += 60 * 60_000; // o processo não varreu esta caixa por 1 h
  assert.equal(await A.cicloDoAlarme(m.deps, CAIXA), 'ok');
  m.c.agora += 5 * 60_000;
  assert.equal(await A.cicloDoAlarme(m.deps, CAIXA), 'avisou');
});

test('ACHADO 6 — caixa SEM tráfego, queda já avisada, Kapso ilegível por 4 h e a queda continua: é a MESMA queda, não um aviso novo', async () => {
  const morta = serie(AGORA, 0, (h, _a) => (h === ate(AGORA) - 20 * 24 * HORA ? 30 : 0));
  const m = mundo({ saude: DESCONECTADO, serie: morta });
  const lista = m.c.numeros;
  await primeiraVarredura(m);
  assert.equal(await A.cicloDoAlarme(m.deps, CAIXA), 'avisou');
  m.c.saude = null;
  m.c.numeros = new Map(); // o Kapso inteiro ilegível (chave revogada, API fora)
  for (let i = 0; i < 4 * 12; i++) {
    m.c.agora += 5 * 60_000;
    await A.cicloDoAlarme(m.deps, CAIXA);
  }
  m.c.saude = DESCONECTADO;
  m.c.numeros = lista;
  for (let i = 0; i < 3; i++) {
    m.c.agora += 5 * 60_000;
    await A.cicloDoAlarme(m.deps, CAIXA);
  }
  assert.equal(m.c.enviados.length, 1, 'um aviso só: o Kapso ilegível não faz a queda parecer «outra»');
});

test('ACHADO 7 — o alarme cobre o JOÃO, nunca o grupo da clínica: a linha da saúde some só para o João e segue ao grupo (sem grupo, some)', async () => {
  const AG = Date.UTC(2026, 10, 23, 18, 5);
  const U = { name: 'Doutor Hérnia Teste', spineEnabled: true, spineAgendaDays: [1, 2, 3, 4, 5], spineAgendaStart: '08:00', spineAgendaEnd: '18:00', businessHoursTimezone: TZ };
  const ciclo = async (o: { cobre: boolean; grupo?: boolean; entregas?: boolean }) => {
    const enviados: Array<{ grupo: string; joao: string | null | undefined }> = [];
    const deps = {
      estado: () => 'ligado' as const,
      unidade: async () => U,
      serie: async () => { throw new Error('sem serie'); },
      numeroKapso: () => '111',
      kapso: { numeros: async () => new Map(), lista: async () => ({ numeros: new Map(), completa: false }), saude: async () => ['inscrição do webhook na Meta falhando'], entregasComErro: async () => null, entradas: async () => 0 },
      cicloKapso: { numeros: new Map([['111', { id: '111', status: 'CONNECTED', recebimentoLigado: true }]]), entregas: new Map<string, number[]>(o.entregas ? [['111', [AG - 60 * 60_000]]] : []) },
      jaAvisou: async () => false,
      ultimoAviso: async () => null,
      semAgenda: async () => undefined,
      enviar: async (_s: string, t: string, joao?: string | null) => { enviados.push({ grupo: t, joao }); return true; },
      marcar: async () => undefined,
      secoRecente: () => false,
      anotarSeco: () => undefined,
      ignorada: () => false,
      cegueira: async () => undefined,
      agora: () => AG,
      alarmeCobreASaude: () => o.cobre,
      grupoDaUnidade: () => o.grupo ?? false,
    };
    return { r: await V.cicloDaCaixa(deps as never, 3, 'doutor-hernia-parauapebas'), enviados };
  };
  const semAlarme = await ciclo({ cobre: false, grupo: true });
  assert.equal(semAlarme.r, 'avisou');
  assert.equal(semAlarme.enviados[0]!.joao, undefined, 'sem o alarme: o mesmo texto ao João e ao grupo, como sempre');
  const cobreComGrupo = await ciclo({ cobre: true, grupo: true });
  assert.equal(cobreComGrupo.r, 'avisou', 'o grupo continua sabendo');
  assert.match(cobreComGrupo.enviados[0]!.grupo, /inscrição do webhook na Meta falhando/);
  assert.equal(cobreComGrupo.enviados[0]!.joao, null, 'o João NÃO recebe: o alarme já o avisa');
  const cobreSemGrupo = await ciclo({ cobre: true, grupo: false });
  assert.equal(cobreSemGrupo.r, 'ok', 'sem grupo não há a quem dizer');
  assert.equal(cobreSemGrupo.enviados.length, 0);
  // linha da saúde (só grupo) + entrega com erro (de todos): o João recebe só a entrega; o grupo, as duas
  const misto = await ciclo({ cobre: true, grupo: true, entregas: true });
  assert.match(misto.enviados[0]!.grupo, /inscrição do webhook/);
  assert.match(misto.enviados[0]!.grupo, /não foram entregues ao CRM/);
  assert.match(String(misto.enviados[0]!.joao), /não foram entregues ao CRM/);
  assert.doesNotMatch(String(misto.enviados[0]!.joao), /inscrição do webhook/);
});

test('ACHADO 7 — enviarOAviso: `textoDoJoao` null manda só ao grupo; texto próprio manda um texto a cada destino', async () => {
  const ENV = { EVOLUTION_ALERT_URL: 'https://evo.test/message/sendText/x', EVOLUTION_ALERT_HEADER: 'apikey', EVOLUTION_ALERT_VALUE: 'segredo', ALERTA_WHATSAPP_NUMERO: '5594999990000', CAIXA_VIGIA_DESTINOS: '{"doutor-hernia-x":"1203630000@g.us"}', CAIXA_VIGIA_EVOLUTION_URL: 'https://evo.test/message/sendText/grupos' } as NodeJS.ProcessEnv;
  const salvo = { ...process.env };
  Object.assign(process.env, ENV);
  try {
    const chamadas: Array<{ numero: string; texto: string }> = [];
    const enviar = (async (a: { numero: string; texto: string }) => { chamadas.push({ numero: a.numero, texto: a.texto }); return 'ok'; }) as never;
    assert.equal(await V.enviarOAviso('doutor-hernia-x', 'para o grupo', ENV, enviar, null), true);
    assert.deepEqual(chamadas, [{ numero: '1203630000@g.us', texto: 'para o grupo' }]);
    chamadas.length = 0;
    await V.enviarOAviso('doutor-hernia-x', 'completo', ENV, enviar, 'só o que o João não recebe de outro jeito');
    assert.deepEqual(chamadas, [{ numero: '5594999990000', texto: 'só o que o João não recebe de outro jeito' }, { numero: '1203630000@g.us', texto: 'completo' }]);
  } finally {
    for (const k of Object.keys(ENV)) { if (salvo[k] === undefined) delete process.env[k]; else process.env[k] = salvo[k]; }
  }
});

test('ACHADO 8 — o grupo que soube do «caiu» recebe o «voltou» DEPOIS de reiniciar o processo (o registro está em vigia_alertas); o que nunca soube, não; e só um «voltou» por queda', async () => {
  const env = { ...ENV_GRUPO, ALARME_NUMERO_GRUPOS: '{"doutor-hernia-parauapebas":"120363@g.us"}' };
  const banco = A.criarStoreEmMemoria(); // faz o papel de `vigia_alertas`, que sobrevive ao reinício
  const enviadas: string[] = [];
  const dep = (store: ReturnType<typeof A.criarStoreEmMemoria>) => ({ telegram: async () => true, whatsapp: async () => true, store, grupo: (async (x: { texto: string }) => { enviadas.push(x.texto); return 'ok'; }) as never });
  const base = { slug: 'doutor-hernia-parauapebas', caixa: 10, texto: 'x', nomeDaUnidade: 'Doutor Hérnia Parauapebas' };
  await A.enviarOAlarme({ ...base, grupo: 'caiu' }, env, dep(banco));
  assert.equal((await banco.listar())[0]!.chave, 'numero-caido-grupo:doutor-hernia-parauapebas:10');
  A.esquecerAsCegueiras(); // «reiniciou»: a memória do processo some
  await A.enviarOAlarme({ ...base, grupo: 'voltou' }, env, dep(banco));
  assert.deepEqual(enviadas, ['caiu', 'voltou'], 'o grupo soube do «caiu» antes do reinício: recebe o «voltou»');
  A.esquecerAsCegueiras();
  await A.enviarOAlarme({ ...base, grupo: 'voltou' }, env, dep(banco));
  assert.equal(enviadas.length, 2, 'um «voltou» só por queda, também depois de reiniciar');
  await A.enviarOAlarme({ ...base, grupo: 'voltou' }, env, dep(A.criarStoreEmMemoria()));
  assert.equal(enviadas.length, 2, 'grupo que nunca viu o «caiu» não recebe «voltou» solto');
  // o banco fora na hora de anotar: o «caiu» sai e o aviso vale pela memória; o banco fora na hora de ler: sem «voltou» solto
  A.esquecerAsCegueiras();
  const quebrado = { ...A.criarStoreEmMemoria(), abrir: async () => { throw new Error('banco fora'); }, listar: async () => { throw new Error('banco fora'); } };
  await A.enviarOAlarme({ ...base, grupo: 'caiu' }, env, dep(quebrado));
  await A.enviarOAlarme({ ...base, grupo: 'voltou' }, env, dep(quebrado));
  assert.deepEqual(enviadas.slice(2), ['caiu', 'voltou'], 'a memória cobre quando o banco falha');
});

test('ACHADO 8 — o registro de uma queda antiga (sem «voltou») NÃO vale para a queda nova: se o «caiu» novo não chega ao grupo, o «voltou» também não', async () => {
  const env = { ...ENV_GRUPO, ALARME_NUMERO_GRUPOS: '{"doutor-hernia-parauapebas":"120363@g.us"}' };
  const banco = A.criarStoreEmMemoria();
  const enviadas: string[] = [];
  let resposta: 'ok' | 'recusado' = 'ok';
  const dep = { telegram: async () => true, whatsapp: async () => true, store: banco, grupo: (async (x: { texto: string }) => { enviadas.push(x.texto); return resposta; }) as never };
  const base = { slug: 'doutor-hernia-parauapebas', caixa: 10, texto: 'x', nomeDaUnidade: 'Doutor Hérnia Parauapebas' };
  await A.enviarOAlarme({ ...base, grupo: 'caiu' }, env, dep); // queda 1: o grupo soube
  resposta = 'recusado'; // e o «voltou» da queda 1 nunca chegou ao grupo (registro ficou aberto)
  await A.enviarOAlarme({ ...base, grupo: 'caiu' }, env, dep); // queda 2: o «caiu» é recusado pela Evolution
  resposta = 'ok';
  await A.enviarOAlarme({ ...base, grupo: 'voltou' }, env, dep);
  assert.deepEqual(enviadas, ['caiu', 'caiu'], 'o grupo não viu a queda 2: nenhum «voltou» solto');
});

test('ACHADO 9 — «só no papel» NUNCA toca o banco (o estado do seco é memória); o ligado toca', async () => {
  const { prisma } = await import('./prisma.js');
  const alvo = (prisma as unknown as { vigiaAlerta: Record<string, unknown> }).vigiaAlerta;
  const nomes = ['findMany', 'upsert', 'update', 'updateMany'];
  const originais = Object.fromEntries(nomes.map((n) => [n, alvo[n]]));
  const tocou: string[] = [];
  for (const n of nomes) alvo[n] = async () => { tocou.push(n); return n === 'findMany' ? [] : {}; };
  try {
    const deps = A.depsReais({ conta: null } as never, null, { numeros: new Map(), completa: false }, {} as NodeJS.ProcessEnv);
    const seco = deps.store('seco');
    const t = new Date();
    await seco.listar();
    await seco.abrir('numero-caido:10:forte', t, t);
    await seco.visto('numero-caido:10:forte', t);
    await seco.avisou('numero-caido:10:forte', t, false);
    await seco.fechar('numero-caido:10:forte', t);
    assert.equal(tocou.length, 0, 'o seco não pode tocar vigia_alertas');
    const ligado = deps.store('ligado');
    await ligado.listar();
    await ligado.abrir('numero-caido:10:forte', t, t);
    assert.ok(tocou.includes('findMany') && tocou.includes('upsert'), 'a sonda funciona: o ligado usa o banco');
  } finally {
    for (const n of nomes) alvo[n] = originais[n];
  }
});

test('VÉSPERA — a noite de 24/12 e de 31/12 não dispara silêncio (nem entra na média dos outros dias); o dia 23/12 à noite, sim', () => {
  const noite = (dia: number, hora: number) => Date.UTC(2026, 11, dia, hora + 3, 10); // hora BRT
  const comZero = (agora: number) => serie(agora, 8, zeroDesde(ate(agora) - 6 * HORA));
  for (const [dia, hora] of [[24, 22], [24, 19], [31, 21], [25, 0]] as const) {
    const agora = noite(dia, hora);
    const v = A.decidirSilencio({ serie: comZero(agora), agora, tz: TZ }).veredito;
    assert.ok(v === 'vespera' || v === 'feriado', `${dia}/12 ${hora}h BRT: ${v}`);
  }
  assert.equal(A.decidirSilencio({ serie: comZero(noite(24, 22)), agora: noite(24, 22), tz: TZ }).veredito, 'vespera');
  assert.equal(A.decidirSilencio({ serie: comZero(noite(23, 22)), agora: noite(23, 22), tz: TZ }).veredito, 'silencio', '23/12 à noite com zero e normal alto segue avisando');
  assert.equal(A.decidirSilencio({ serie: comZero(noite(24, 12)), agora: noite(24, 12), tz: TZ }).veredito, 'silencio', 'a manhã de 24/12 (janela até 11h) é dia normal');
  // a véspera sai da média: 31/12 menos 1 semana = 24/12 à noite; só a véspera como base não vale
  assert.equal(A.ehVesperaAgora(new Date(noite(24, 17)), TZ), true);
  assert.equal(A.ehVesperaAgora(new Date(noite(24, 16)), TZ), false);
  assert.equal(A.ehVesperaAgora(new Date(noite(30, 20)), TZ), false);
});

test('CARGA — a vez de ler a saúde: no máximo N por varredura em fila circular (toda caixa é lida), suspeitas sempre; com N ≥ caixas, todas', () => {
  const todas = Array.from({ length: 10 }, (_, i) => i + 1);
  const vistas = new Set<number>();
  let cursor = 0;
  for (let i = 0; i < 3; i++) {
    const r = A.escolherLeituras(todas, 4, cursor, new Set());
    assert.equal(r.ler.size, 4, 'nunca mais que 4 por varredura');
    cursor = r.cursor;
    r.ler.forEach((c) => vistas.add(c));
  }
  assert.equal(vistas.size, 10, 'em 3 varreduras todas as 10 foram lidas');
  const comSuspeita = A.escolherLeituras(todas, 4, 0, new Set([9]));
  assert.ok(comSuspeita.ler.has(9) && comSuspeita.ler.size === 4, 'a suspeita entra sempre, dentro do teto');
  assert.equal(A.escolherLeituras(todas, 100, 0).ler.size, 10);
  // mais suspeitas que vagas: elas também rodam (antes, as primeiras ocupavam tudo e a última nunca era lida de novo)
  const todasSuspeitas = new Set(todas);
  const lidas = new Set<number>();
  let depois = 0;
  for (let i = 0; i < 6; i++) {
    const r = A.escolherLeituras(todas, 4, depois, todasSuspeitas);
    assert.equal(r.ler.size, 4);
    depois = r.cursor;
    r.ler.forEach((c) => lidas.add(c));
  }
  assert.equal(lidas.size, 10, 'com as 10 suspeitas e 4 vagas, todas acabam lidas');
  // o cursor é a última caixa LIDA: se uma suspeita entra e sai da fila, ninguém é pulado nem lido em dobro
  const a = A.escolherLeituras(todas, 4, 0);
  assert.deepEqual([...a.ler], [1, 2, 3, 4]);
  const b = A.escolherLeituras(todas, 4, a.cursor, new Set([2]));
  assert.deepEqual([...b.ler].sort((x, y) => x - y), [2, 5, 6, 7], 'a suspeita (2) entra; o resto continua de onde parou');
  const c = A.escolherLeituras(todas, 4, b.cursor, new Set());
  assert.deepEqual([...c.ler].sort((x, y) => x - y), [1, 8, 9, 10], 'a fila segue do 8, volta ao 1; ninguém pulado');
  assert.equal(A.leiturasPorVarredura({}), A.LEITURAS_POR_VARREDURA);
  assert.equal(A.leiturasPorVarredura({ ALARME_NUMERO_LEITURAS: '25' }), 25);
});

test('CARGA — a caixa que não teve a vez de ler a saúde NÃO é cega, não limpa a confirmação e não abre queda', async () => {
  const m = mundo({ saude: DESCONECTADO });
  assert.equal(await A.cicloDoAlarme(m.deps, CAIXA), 'ok', '1ª leitura ruim');
  m.c.vez = false;
  m.c.agora += 5 * 60_000;
  assert.equal(await A.cicloDoAlarme(m.deps, CAIXA), 'ok', 'sem a vez: não lê a saúde');
  assert.equal(m.c.leiturasDeSaude, 1);
  assert.deepEqual(m.c.cegueiras, [], 'a lista foi lida: não é cegueira');
  m.c.vez = true;
  m.c.agora += 5 * 60_000;
  assert.equal(await A.cicloDoAlarme(m.deps, CAIXA), 'avisou', 'a leitura seguinte confirma (a sequência não foi perdida)');
  // fora da lista (completa): a saúde dele é lida FORA da vez
  const suspeito = mundo({ numeros: new Map([['outro', { id: 'outro', status: 'CONNECTED', recebimentoLigado: true }]]), saude: null, vez: false });
  await A.cicloDoAlarme(suspeito.deps, CAIXA);
  assert.equal(suspeito.c.leiturasDeSaude, 1);
});

test('CARGA — 429 do Kapso na saúde é «não leu»: pausa a leitura de TODOS (alarme e vigia, o limite é um só) e nunca abre queda', async () => {
  let chamadas = 0;
  const f = (async () => {
    chamadas++;
    return { ok: false, status: 429, headers: { get: (k: string) => (k === 'Retry-After' ? '30' : null) }, json: async () => ({}) } as unknown as Response;
  }) as unknown as typeof fetch;
  assert.equal(await A.kapsoDoAlarme('chave-do-kapso-1234567', f).saude('111'), null);
  assert.equal(R.emPausaPor429(), true);
  assert.equal(await A.kapsoDoAlarme('chave-do-kapso-1234567', f).saude('222'), null, 'em pausa: nem chama o Kapso');
  assert.equal(await V.kapsoReal('chave-do-kapso-1234567', f).saude('333'), null, 'o vigia de caixa respeita a MESMA pausa');
  assert.equal(chamadas, 1);
  assert.equal(R.emPausaPor429(Date.now() + 31_000), false, 'passado o Retry-After, volta a ler');
  // e na direção contrária: o 429 que o VIGIA recebe pausa o ALARME
  R.esquecerORitmo();
  chamadas = 0;
  assert.equal(await V.kapsoReal('chave-do-kapso-1234567', f).saude('111'), null);
  assert.equal(R.emPausaPor429(), true, 'o 429 do vigia de caixa também pausa');
  assert.equal(await A.kapsoDoAlarme('chave-do-kapso-1234567', f).saude('222'), null);
  assert.equal(chamadas, 1);
  R.esquecerORitmo();
  // o alarme com a saúde sem responder (429) e a lista dizendo CONNECTED: nenhuma queda, em varredura nenhuma
  const m = mundo({ saude: null });
  for (let i = 0; i < 6; i++) {
    assert.equal(await A.cicloDoAlarme(m.deps, CAIXA), 'ok');
    m.c.agora += 5 * 60_000;
  }
  assert.equal(m.c.enviados.length, 0);
});

test('CARGA — o espaço entre leituras de saúde: uma depois da outra, nunca em rajada (o limite é 5/s e 60/min por projeto)', async () => {
  process.env.KAPSO_SAUDE_ESPACO_MS = '40';
  try {
    const t0 = Date.now();
    for (let i = 0; i < 4; i++) assert.equal(await R.pedirVagaDaSaude(), true);
    assert.ok(Date.now() - t0 >= 100, `4 leituras com 40 ms entre elas levam ≥ 120 ms (levou ${Date.now() - t0})`);
  } finally {
    process.env.KAPSO_SAUDE_ESPACO_MS = '0';
  }
  assert.equal(R.espacoEntreLeituras({}), R.ESPACO_PADRAO_MS);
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

// ── o conserto de 21/12 (aviso falso de silêncio logo depois do «voltou») e as pendências da revisão do #852 ───────────

/** 21/12/2026 (segunda), 16:46:54 BRT = 19:46:54 UTC: a hora em que o aviso falso saiu. */
const SEG_16H46 = Date.UTC(2026, 11, 21, 19, 46, 54);
const H16_BRT = Date.UTC(2026, 11, 21, 19, 0); // o balde das 16h BRT
const SEM_MSG_DESDE = Date.UTC(2026, 11, 18, 21, 0); // a última mensagem entrou 18/12 18:41 BRT: a partir das 19h BRT, zero
/** A série da caixa 10 como o Chatwoot a devolveu em 21/12: 8/h até 18/12, ZERO de lá até as 15h BRT de 21/12 (inclui 10h–16h), 10 mensagens no balde das 16h BRT e o resto normal. */
const serieDe21 = (agora: number) => serie(agora, 8, (h, a) => (h >= SEM_MSG_DESDE && h < H16_BRT ? 0 : h === H16_BRT ? 10 : h > H16_BRT ? 6 : a));

test('21/12 — decidirSilencio: entrou mensagem na hora CORRENTE (depois da janela das 6 h cheias): não há silêncio, veredito ok', () => {
  const s = serieDe21(SEG_16H46);
  // as 6 h cheias (10h–16h BRT) estão zeradas, mas o balde das 16h BRT (a hora corrente) tem 10
  const d = A.decidirSilencio({ serie: s, agora: SEG_16H46, tz: TZ });
  assert.equal(d.ate, H16_BRT);
  assert.equal(d.veredito, 'ok');
  assert.equal(A.silencioConfirmado({ serie: s, agora: SEG_16H46, tz: TZ }).veredito, 'ok');
  // controle: sem a mensagem da hora corrente é o silêncio de verdade (e ele também estava de pé 1 h antes)
  const sem = serie(SEG_16H46, 8, (h, a) => (h >= SEM_MSG_DESDE ? 0 : a));
  assert.equal(A.decidirSilencio({ serie: sem, agora: SEG_16H46, tz: TZ }).veredito, 'silencio');
  assert.equal(A.silencioConfirmado({ serie: sem, agora: SEG_16H46, tz: TZ }).veredito, 'silencio');
  // a mensagem NO FIM da janela (a última hora cheia) já era ok; e uma hora futura do balde não vale para um «agora» mais antigo (a confirmação olha 1 h atrás sem enxergar o futuro)
  const naUltima = serie(SEG_16H46, 8, (h, a) => (h === H16_BRT - HORA ? 1 : h >= SEM_MSG_DESDE ? 0 : a));
  assert.equal(A.decidirSilencio({ serie: naUltima, agora: SEG_16H46, tz: TZ }).veredito, 'ok');
  const so1hAntes = serie(SEG_16H46, 8, (h, a) => (h === H16_BRT ? 3 : h >= SEM_MSG_DESDE ? 0 : a));
  assert.equal(A.decidirSilencio({ serie: so1hAntes, agora: SEG_16H46 - HORA, tz: TZ }).veredito, 'silencio', 'olhando de 1 h antes, o balde das 16h ainda não existia');
});

test('21/12 — REPRODUÇÃO no ciclo (caixa 10): queda forte avisada às 10:36 BRT, o número volta às 16:33 e entram 10 mensagens; sai UM «voltou» e NENHUM «Silêncio incomum»', async () => {
  const m = mundo({ agora: Date.UTC(2026, 11, 21, 19, 36, 54), serie: serieDe21(Date.UTC(2026, 11, 21, 19, 36, 54)) }); // 16:36:54
  const chave = A.chaveDoEpisodio(10, 'forte');
  const caiuEm = new Date(Date.UTC(2026, 11, 21, 13, 36));
  await m.memoria.abrir(chave, caiuEm, new Date(Date.UTC(2026, 11, 21, 19, 31)));
  await m.memoria.avisou(chave, caiuEm, false);
  const resultados: string[] = [];
  for (let i = 0; i < 12; i++) {
    m.c.serie = serieDe21(m.c.agora);
    resultados.push(await A.cicloDoAlarme(m.deps, CAIXA));
    m.c.agora += 5 * 60_000;
  }
  const textos = m.c.enviados.map((e) => e.texto);
  assert.equal(textos.filter((t) => /Silêncio incomum/.test(t)).length, 0, `nenhum aviso falso de silêncio (saíram: ${textos.map((t) => t.split('\n')[1]).join(' | ')})`);
  assert.equal(textos.filter((t) => /Voltou ao normal/.test(t)).length, 1, 'o «voltou» da queda sai uma vez');
  assert.equal(m.c.enviados.length, 1);
  assert.ok((await m.memoria.listar()).every((e) => e.chave !== A.chaveDoEpisodio(10, 'fraco')), 'nenhum episódio fraco foi aberto');
  assert.ok(resultados.includes('voltou'));
});

test('21/12 — silêncio explicado pela queda: só o episódio FORTE ABERTO e avisado não deixa abrir o fraco; fechado (qualquer hora) ou nunca avisado, abre', async () => {
  const agora = SEG_16H46;
  const silencioPuro = (a: number) => serie(a, 8, (h, v) => (h >= SEM_MSG_DESDE ? 0 : v)); // sem mensagem na hora corrente: o ajuste (a) não ajuda
  const rodar = async (forte: { aberto: number; aviso: number | null; resolvido: number | null } | null, kapsoIlegivel = false) => {
    const m = mundo({ agora, serie: silencioPuro(agora), ...(kapsoIlegivel ? { saude: null, numeros: new Map() } : {}) });
    if (forte) {
      const chave = A.chaveDoEpisodio(10, 'forte');
      await m.memoria.abrir(chave, new Date(forte.aberto), new Date(forte.resolvido ?? agora));
      if (forte.aviso !== null) await m.memoria.avisou(chave, new Date(forte.aviso), false);
      if (forte.resolvido !== null) await m.memoria.fechar(chave, new Date(forte.resolvido));
    }
    const r = await A.cicloDoAlarme(m.deps, CAIXA);
    return { r, silencios: m.c.enviados.filter((e) => /Silêncio incomum/.test(e.texto)).length };
  };
  assert.equal((await rodar(null)).silencios, 1, 'controle: sem queda nenhuma, o silêncio de verdade avisa');
  const fechadoHa2h = await rodar({ aberto: agora - 30 * HORA, aviso: agora - 30 * HORA, resolvido: agora - 2 * HORA });
  assert.equal(fechadoHa2h.silencios, 1, 'queda FECHADA não explica o silêncio: depois do «voltou» o silêncio é novo e avisa');
  const fechadoHa5h = await rodar({ aberto: agora - 30 * HORA, aviso: agora - 30 * HORA, resolvido: agora - 5 * HORA });
  assert.equal(fechadoHa5h.silencios, 1, 'idem, fechada há 5 h');
  const aberto = await rodar({ aberto: agora - 30 * HORA, aviso: agora - 30 * HORA, resolvido: null });
  assert.equal(aberto.silencios, 0, 'queda aberta (não é novidade, já bloqueava)');
  const fechadoHa8h = await rodar({ aberto: agora - 30 * HORA, aviso: agora - 30 * HORA, resolvido: agora - 8 * HORA });
  assert.equal(fechadoHa8h.silencios, 1, 'fechada há mais que a janela: o silêncio de agora não é dela');
  const nuncaAvisada = await rodar({ aberto: agora - 30 * HORA, aviso: null, resolvido: agora - 2 * HORA });
  assert.equal(nuncaAvisada.silencios, 1, 'queda que o João nunca soube (fechou calada) não explica nada para ele');
  const abertaSemAviso = await rodar({ aberto: agora - 3 * HORA, aviso: null, resolvido: null });
  assert.equal(abertaSemAviso.silencios, 1, 'queda ABERTA que o João nunca soube (o aviso não saiu, a fonte não foi lida) também não cala o silêncio');
  // com o Kapso ILEGÍVEL o episódio aberto e nunca avisado fica como está (não fecha calado), e mesmo assim não cala o silêncio que o João ainda não soube
  const abertaSemAvisoKapsoCego = await rodar({ aberto: agora - 3 * HORA, aviso: null, resolvido: null }, true);
  assert.equal(abertaSemAvisoKapsoCego.silencios, 1, 'o episódio aberto sem aviso segue aberto (fonte ilegível) e o silêncio real avisa mesmo assim');
});

test('#852 — falha de leitura NÃO fecha o episódio calado: o Kapso não leu a saúde (429, vez de outra caixa) e o 1º aviso ainda não saiu → o episódio segue aberto e o aviso sai quando a leitura voltar', async () => {
  // 1ª e 2ª varreduras: sinal forte visto, mas o envio falha (o 1º aviso não saiu: episódio aberto sem aviso)
  const m = mundo({ saude: DESCONECTADO, envia: false });
  await primeiraVarredura(m);
  assert.equal(await A.cicloDoAlarme(m.deps, CAIXA), 'nao-saiu');
  const chave = A.chaveDoEpisodio(10, 'forte');
  const lido = async () => (await m.memoria.listar()).find((e) => e.chave === chave)!;
  assert.equal((await lido()).resolvidoEm, null);
  assert.equal((await lido()).ultimoAvisoEm, null);
  // a saúde não é lida nas varreduras seguintes (429/pausa/vez de outra caixa): sem sinal e sem prova
  m.c.saude = null;
  m.c.numeros = new Map();
  for (let i = 0; i < 3; i++) {
    m.c.agora += 5 * 60_000;
    const r = await A.cicloDoAlarme(m.deps, CAIXA);
    assert.notEqual(r, 'fechou-calado', 'leitura que falhou não fecha nada');
  }
  assert.equal((await lido()).resolvidoEm, null, 'o episódio continua aberto');
  // a leitura volta, o número ainda está caído e o envio funciona: o João é avisado (o episódio não foi fechado nem perdido)
  m.c.saude = DESCONECTADO;
  m.c.numeros = new Map([[CAIXA.numero, { id: CAIXA.numero, status: 'CONNECTED', recebimentoLigado: true, telefone: '94 8442-0153' }]]);
  m.c.envia = true;
  m.c.agora += 5 * 60_000;
  assert.equal(await A.cicloDoAlarme(m.deps, CAIXA), 'avisou');
  assert.equal(m.c.enviados.filter((e) => /CAIU/.test(e.texto) && e.texto.includes('Motivo: conexão')).length, 2, 'tentativas: 1 que falhou + a que saiu (nas varreduras sem leitura nada foi dito)');
});

test('#852 — decidirEpisodio: sem leitura da fonte, o episódio que nunca foi avisado NÃO fecha calado (e com leitura boa e o sinal sumido, fecha)', () => {
  const base = { ativo: true, forte: false, sinal: false, viva: true, comprovaVolta: false, agora: AGORA };
  const semAviso = est({ agora: AGORA, avisoEm: null });
  assert.equal(A.decidirEpisodio({ ...base, leu: false, estado: semAviso }), 'nada', 'a fonte não foi lida: nada de «fechar calado»');
  assert.equal(A.decidirEpisodio({ ...base, leu: true, estado: semAviso }), 'fechar-calado', 'a fonte foi lida e o sinal sumiu: o João nunca soube, fecha calado');
  assert.equal(A.decidirEpisodio({ ...base, estado: semAviso }), 'fechar-calado', 'sem informar `leu` vale como lida (o comportamento de sempre)');
  assert.equal(A.decidirEpisodio({ ...base, leu: false, sinal: true, forte: true, estado: semAviso }), 'novo', 'com o sinal visto agora, tenta o aviso de novo');
});

test('#852 — lista INCOMPLETA + 404 na saúde: «o Kapso não lista mais este número» NÃO vale (só com a lista completa); nada avisa e um episódio aberto não ganha «voltou»', async () => {
  const outro = new Map([['999', { id: '999', status: 'CONNECTED', recebimentoLigado: true, telefone: '94 0000-0000' }]]);
  // controle: lista COMPLETA sem o número + 404 = o Kapso perdeu o número (queda)
  const completa = mundo({ saude: A.NUMERO_INEXISTENTE, numeros: outro, completa: true });
  await primeiraVarredura(completa);
  assert.equal(await A.cicloDoAlarme(completa.deps, CAIXA), 'avisou');
  assert.match(completa.c.enviados[0]!.texto, /não lista mais este número/);
  // lista que veio CORTADA (uma página só) + 404 da saúde: não prova nada
  const incompleta = mundo({ saude: A.NUMERO_INEXISTENTE, numeros: outro, completa: false });
  for (let i = 0; i < 4; i++) {
    assert.equal(await A.cicloDoAlarme(incompleta.deps, CAIXA), 'ok');
    incompleta.c.agora += 5 * 60_000;
  }
  assert.equal(incompleta.c.enviados.length, 0, 'lista incompleta + 404 não é queda');
  // com um episódio de queda aberto, a mesma leitura não é «prova de volta» (nem a lista incompleta nem o 404 contam) e nada fecha
  const aberta = mundo({ saude: A.NUMERO_INEXISTENTE, numeros: outro, completa: false });
  const chave = A.chaveDoEpisodio(10, 'forte');
  const antes = aberta.c.agora - 3 * HORA;
  await aberta.memoria.abrir(chave, new Date(antes), new Date(aberta.c.agora - 20 * 60_000));
  await aberta.memoria.avisou(chave, new Date(antes), false);
  for (let i = 0; i < 6; i++) {
    aberta.c.agora += 5 * 60_000;
    aberta.c.serie = serie(aberta.c.agora, 8); // entra mensagem (a outra metade da prova de volta existe)
    assert.notEqual(await A.cicloDoAlarme(aberta.deps, CAIXA), 'voltou');
  }
  const e = (await aberta.memoria.listar()).find((x) => x.chave === chave)!;
  assert.equal(e.resolvidoEm, null, 'leitura que não provou nada não fecha o episódio');
  assert.equal(aberta.c.enviados.filter((x) => /Voltou/.test(x.texto)).length, 0);
});

test('#852 (caixa-vigia) — o aviso que vai SÓ ao grupo NÃO segura o aviso do João: trava de 3 h própria; a entrega com erro que aparece depois chega ao João e o grupo não repete a mesma linha', async () => {
  const AG = Date.UTC(2026, 10, 23, 18, 5);
  const U = { name: 'Doutor Hérnia Teste', spineEnabled: true, spineAgendaDays: [1, 2, 3, 4, 5], spineAgendaStart: '08:00', spineAgendaEnd: '18:00', businessHoursTimezone: TZ };
  const w = { agora: AG, entregasComErro: false, enviados: [] as Array<{ grupo: string; joao: string | null | undefined }>, marcas: [] as Array<{ resumo: string; soGrupo: boolean }>, ultJoao: 0, ultGrupo: 0, seco: { joao: 0, grupo: 0 } };
  const deps = (modo: 'ligado' | 'seco') => ({
    estado: () => modo,
    unidade: async () => U,
    serie: async () => { throw new Error('sem serie'); },
    numeroKapso: () => '111',
    kapso: { numeros: async () => new Map(), lista: async () => ({ numeros: new Map(), completa: false }), saude: async () => ['inscrição do webhook na Meta falhando'], entregasComErro: async () => null, entradas: async () => 0 },
    get cicloKapso() { return { numeros: new Map([['111', { id: '111', status: 'CONNECTED', recebimentoLigado: true }]]), entregas: new Map<string, number[]>(w.entregasComErro ? [['111', [w.agora - 30 * 60_000]]] : []) }; },
    jaAvisou: async (_c: number, ag: number, soGrupo?: boolean) => ag - (soGrupo ? w.ultGrupo : w.ultJoao) < 3 * HORA,
    ultimoAviso: async () => (w.ultJoao || null),
    semAgenda: async () => undefined,
    enviar: async (_s: string, t: string, joao?: string | null) => { w.enviados.push({ grupo: t, joao }); return true; },
    marcar: async (_c: number, ag: number, resumo: string, soGrupo?: boolean) => { w.marcas.push({ resumo, soGrupo: !!soGrupo }); if (soGrupo) w.ultGrupo = ag; else w.ultJoao = ag; },
    secoRecente: (_c: number, ag: number, soGrupo?: boolean) => ag - (soGrupo ? w.seco.grupo : w.seco.joao) < 3 * HORA,
    anotarSeco: (_c: number, ag: number, soGrupo?: boolean) => { if (soGrupo) w.seco.grupo = ag; else w.seco.joao = ag; },
    ignorada: () => false,
    cegueira: async () => undefined,
    agora: () => w.agora,
    alarmeCobreASaude: () => true,
    grupoDaUnidade: () => true,
  });
  const ciclo = (modo: 'ligado' | 'seco' = 'ligado') => V.cicloDaCaixa(deps(modo) as never, 3, 'doutor-hernia-parauapebas');
  // 1. só a linha da saúde (que o alarme já dá ao João): vai ao grupo, e a marca é a do GRUPO
  assert.equal(await ciclo(), 'avisou');
  assert.equal(w.enviados[0]!.joao, null);
  assert.deepEqual(w.marcas, [{ resumo: w.marcas[0]!.resumo, soGrupo: true }]);
  assert.equal(w.ultJoao, 0, 'a trava do JOÃO não foi gasta');
  // 2. a mesma linha 15 min depois: o grupo não recebe de novo (trava de 3 h do grupo)
  w.agora += 15 * 60_000;
  assert.equal(await ciclo(), 'ja-avisou');
  assert.equal(w.enviados.length, 1);
  // 3. aparece uma entrega com erro (isso o João NÃO recebe de outro lugar): chega ao João, apesar do aviso do grupo de 15 min atrás
  w.entregasComErro = true;
  assert.equal(await ciclo(), 'avisou');
  assert.equal(w.enviados.length, 2);
  assert.match(String(w.enviados[1]!.joao), /não foram entregues ao CRM/);
  assert.equal(w.marcas[1]!.soGrupo, false, 'este foi ao João: a marca é a dele');
  // 4. «só no papel»: o aviso só do grupo também tem a trava dele, e não gasta a do João
  w.entregasComErro = false;
  w.ultJoao = 0;
  w.ultGrupo = 0;
  w.seco = { joao: 0, grupo: 0 };
  assert.equal(await ciclo('seco'), 'seco');
  assert.equal(w.seco.joao, 0, 'o seco do grupo não gasta a trava seca do João');
  w.agora += 15 * 60_000;
  assert.equal(await ciclo('seco'), 'ja-avisou');
});

test('21/12 — sem queda nenhuma no banco (o Kapso nunca viu): silêncio nas 6 h cheias + mensagem na hora corrente = nenhum aviso de silêncio', async () => {
  const m = mundo({ agora: SEG_16H46, serie: serieDe21(SEG_16H46) });
  for (let i = 0; i < 4; i++) {
    m.c.serie = serieDe21(m.c.agora);
    assert.equal(await A.cicloDoAlarme(m.deps, CAIXA), 'ok');
    m.c.agora += 5 * 60_000;
  }
  assert.equal(m.c.enviados.length, 0);
});

test('21/12 — a série em CACHE (até 10 min) não decide sozinha o silêncio: antes de avisar, relê fresca; se a fresca tem mensagem, não avisa; se a releitura falha, não avisa', async () => {
  const velha = serie(SEG_16H46, 8, (h, a) => (h >= SEM_MSG_DESDE ? 0 : a)); // lida antes da 1ª mensagem da hora corrente
  const fresca = serieDe21(SEG_16H46);
  const ciclo = async (relida: Map<number, number> | Error) => {
    const m = mundo({ agora: SEG_16H46 });
    const pedidos: boolean[] = [];
    (m.deps as unknown as { serie: (c: number, a: number, t: string, f?: boolean) => Promise<Map<number, number>> }).serie = async (_c, _a, _t, f) => {
      pedidos.push(!!f);
      if (!f) return velha;
      if (relida instanceof Error) throw relida;
      return relida;
    };
    const r = await A.cicloDoAlarme(m.deps, CAIXA);
    return { r, pedidos, enviados: m.c.enviados.length };
  };
  const comMensagem = await ciclo(fresca);
  assert.deepEqual({ r: comMensagem.r, e: comMensagem.enviados }, { r: 'ok', e: 0 }, 'a releitura trouxe a mensagem da hora corrente: nada de silêncio');
  assert.deepEqual(comMensagem.pedidos, [false, true], 'leu do cache e releu fresca antes de decidir');
  assert.equal((await ciclo(velha)).r, 'avisou', 'controle: a releitura também é silêncio, o aviso sai');
  const falhou = await ciclo(new Error('relatório 500'));
  assert.deepEqual({ r: falhou.r, e: falhou.enviados }, { r: 'ok', e: 0 }, 'não conseguiu confirmar com a série fresca: sem aviso');
});

test('revisão do sênior — queda avisada 08h, 1 mensagem às 09:05, Kapso de pé às 14h, «voltou» às 14h, depois nada: o silêncio avisa às 17:00 (a queda FECHADA não cala o silêncio por mais 4 h)', async () => {
  const brtU = (h: number, min = 0) => Date.UTC(2026, 11, 21, h + 3, min); // 21/12 em BRT → UTC
  const oitoH = brtU(8);
  // 8/h até as 08h; a partir daí zero, menos 1 mensagem no balde das 09h
  const dia = (agora: number) => serie(agora, 8, (h, a) => (h < oitoH ? a : h === brtU(9) ? 1 : 0));
  const m = mundo({ agora: brtU(13, 50), serie: dia(brtU(13, 50)), saude: DESCONECTADO });
  const chave = A.chaveDoEpisodio(10, 'forte');
  await m.memoria.abrir(chave, new Date(oitoH), new Date(brtU(13, 45)));
  await m.memoria.avisou(chave, new Date(oitoH), false);
  const eventos: Array<{ quando: number; tipo: string }> = [];
  let vistos = 0;
  for (; m.c.agora <= brtU(18, 0); m.c.agora += 5 * 60_000) {
    m.c.saude = m.c.agora < brtU(14, 0) ? DESCONECTADO : SAUDAVEL;
    m.c.serie = dia(m.c.agora);
    await A.cicloDoAlarme(m.deps, CAIXA);
    for (; vistos < m.c.enviados.length; vistos++) eventos.push({ quando: m.c.agora, tipo: /Silêncio incomum/.test(m.c.enviados[vistos]!.texto) ? 'silencio' : /Voltou ao normal/.test(m.c.enviados[vistos]!.texto) ? 'voltou' : 'outro' });
  }
  const voltou = eventos.find((e) => e.tipo === 'voltou');
  const silencio = eventos.find((e) => e.tipo === 'silencio');
  assert.ok(voltou && voltou.quando >= brtU(14, 0) && voltou.quando <= brtU(14, 15), `o «voltou» sai logo depois das 14h (saiu ${voltou ? brt(voltou.quando) : 'nunca'})`);
  assert.equal(silencio?.quando, brtU(17, 0), `o silêncio avisa às 17:00 BRT, não 4 h depois (avisou ${silencio ? brt(silencio.quando) : 'nunca'})`);
  assert.deepEqual(eventos.map((e) => e.tipo), ['voltou', 'silencio']);
});

test('revisão do sênior — a lista do Kapso está presente mas a saúde não teve a vez (vez = false): o episódio aberto e nunca avisado NÃO fecha calado (o `leu` da queda é a SAÚDE, não «a lista veio»)', async () => {
  const m = mundo({ saude: DESCONECTADO, envia: false });
  await primeiraVarredura(m);
  assert.equal(await A.cicloDoAlarme(m.deps, CAIXA), 'nao-saiu');
  const chave = A.chaveDoEpisodio(10, 'forte');
  m.c.vez = false; // não é a vez desta caixa ler a saúde; a lista (com o número CONNECTED) veio
  for (let i = 0; i < 3; i++) {
    m.c.agora += 5 * 60_000;
    assert.notEqual(await A.cicloDoAlarme(m.deps, CAIXA), 'fechou-calado');
  }
  assert.equal(m.c.leiturasDeSaude, 2, 'a saúde não foi lida nas varreduras sem a vez');
  assert.equal((await m.memoria.listar()).find((e) => e.chave === chave)!.resolvidoEm, null);
});

test('revisão do sênior — o aviso da queda SAIU mas o banco falhou ao marcar: a memória do processo diz que o João soube, e a queda aberta continua explicando o silêncio', async () => {
  const m = mundo({ saude: DESCONECTADO, serie: serie(AGORA, 8, zeroDesde(ate(AGORA) - 8 * HORA)) });
  const base = m.memoria;
  (m.deps as unknown as { store: () => unknown }).store = () => ({ ...base, listar: () => base.listar(), abrir: base.abrir, visto: base.visto, fechar: base.fechar, avisou: async () => { throw new Error('banco fora'); } });
  await A.cicloDoAlarme(m.deps, CAIXA); // 1ª leitura ruim: só anota
  m.c.agora += 5 * 60_000;
  await assert.rejects(A.cicloDoAlarme(m.deps, CAIXA)); // o «CAIU» sai, o banco falha ao marcar
  assert.equal(m.c.enviados.filter((e) => /CAIU/.test(e.texto)).length, 1);
  assert.equal((await base.listar()).find((e) => e.chave === A.chaveDoEpisodio(10, 'forte'))!.ultimoAvisoEm, null, 'o banco não guardou o aviso');
  // a saúde some (sem a vez): sem sinal forte agora, o silêncio de 8 h está de pé — mas a queda ABERTA, que o João soube, o explica
  m.c.vez = false;
  m.c.saude = null;
  for (let i = 0; i < 3; i++) {
    m.c.agora += 5 * 60_000;
    await A.cicloDoAlarme(m.deps, CAIXA).catch(() => undefined);
  }
  assert.equal(m.c.enviados.filter((e) => /Silêncio incomum/.test(e.texto)).length, 0);
});
