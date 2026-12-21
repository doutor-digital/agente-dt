/**
 * A régua sabe que as conversas dos dois números são a MESMA pessoa (`chatwoot-regua-por-pessoa`), um teste por item pedido:
 *  1. o que chegou por CÓPIA do cartão único nunca dispara sequência; só mudança de origem dispara;
 *  2. cada mensagem sai UMA vez por pessoa, nunca pelos dois números;
 *  3. mensagem do paciente em qualquer das duas caixas zera a espera («sem resposta → Perdido»);
 *  4. com o cartão único desligado, a régua não muda nada (nem uma leitura a mais).
 * Mais: a trava `regua-ligada` do cartão único se libera sozinha com a régua por pessoa ligada.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { automacaoPorId, verificarCatalogo } from './automacoes.js';
import { aplicarConfigs, SEMENTE_PARAUAPEBAS, type CaixaConfig } from './chatwoot-unidades.js';
import { ATRIBUTO_CARIMBO, ATRIBUTO_COPIOU, atributosDepois, bloqueioDoCartaoUnico, cicloCartaoUnico, ID_CARTAO_UNICO, lerCopiados, type ConversaCrua, type PortasCartaoUnico } from './chatwoot-cartao-unico.js';
import { camposDeCopia } from './chatwoot-cartao-unico-copia.js';
import { ATRIBUTO_CARIMBO_DA_JUNCAO, ehConversaJunta, ID_REGUA_POR_PESSOA, maisTarde, reguaPorPessoa, ultimaDaPessoa } from './chatwoot-regua-pessoa.js';
import { atualizarVistos, conversaDoChatwoot, type DadosDaUnidade, type MensagemResumo, type Mudanca } from './chatwoot-regua.js';
import { cicloDaCaixa, type Armazem, type Chat, type DepsDoCiclo, type LinhaVista } from './chatwoot-regua-worker.js';

const U: DadosDaUnidade = { nome: 'Doutor Hérnia Parauapebas', pixKey: 'pix@parau.com', valorAntecipado: 250 };
const SLUG = 'doutor-hernia-parauapebas';
const unix = (s: string) => Math.floor(new Date(s).getTime() / 1000);
const PESSOA = 7;

/** A conversa como o Chatwoot a lista; `junta` = o cartão único já a juntou (tem o carimbo). */
function bruta(id: number, attrs: Record<string, unknown>, o: { ultima?: { tipo: number; quando: string }; junta?: boolean } = {}) {
  return {
    id,
    created_at: unix('2026-10-01T12:00:00Z'),
    labels: [],
    custom_attributes: { ...attrs, ...(o.junta === false ? {} : { [ATRIBUTO_CARIMBO]: 'abc123def456' }) },
    meta: { sender: { id: PESSOA, name: 'Maria da Silva', phone_number: '+5594999990000' }, assignee: { name: 'Ana' } },
    last_non_activity_message: o.ultima ? { message_type: o.ultima.tipo, private: false, created_at: unix(o.ultima.quando), sender: { id: o.ultima.tipo === 0 ? 55 : 2, type: o.ultima.tipo === 0 ? 'contact' : 'user' } } : null,
  };
}

type Disparo = { caixa: number; conversationId: number; regra: string; chave: string; modo: string; texto: string };
function armazemFalso() {
  const vistos = new Map<number, LinhaVista[]>(); // por caixa
  const disparos: Disparo[] = [];
  const armazem: Armazem = {
    async vistos(caixa) {
      return (vistos.get(caixa) ?? []).map((v) => ({ ...v }));
    },
    async salvar(caixa, mudancas: Array<Mudanca & { conversationId: number }>) {
      const l = vistos.get(caixa) ?? [];
      vistos.set(caixa, l);
      for (const m of mudancas) {
        const i = l.findIndex((v) => v.conversationId === m.conversationId && v.campo === m.campo);
        if (m.tipo === 'remover') { if (i >= 0) l.splice(i, 1); }
        else if (m.tipo === 'atualizar') { if (i >= 0) l[i] = { ...l[i]!, valor: m.valor, desde: m.desde, inicial: m.inicial === true }; }
        else if (i < 0) l.push({ conversationId: m.conversationId, campo: m.campo, valor: m.valor, desde: m.desde, inicial: m.inicial });
      }
    },
    async feitos(caixa) {
      return disparos.filter((d) => d.caixa === caixa).map((d) => ({ conversationId: d.conversationId, regra: d.regra, chave: d.chave, modo: d.modo }));
    },
    async registrar(l) {
      if (disparos.some((d) => d.caixa === l.caixa && d.conversationId === l.conversationId && d.regra === l.regra && d.chave === l.chave)) return false;
      disparos.push(l);
      return true;
    },
    async enviadasDesde() { return 0; },
    async desfazer(conversationId, regra, chave, caixa) {
      const i = disparos.findIndex((d) => d.caixa === caixa && d.conversationId === conversationId && d.regra === regra && d.chave === chave);
      if (i >= 0) disparos.splice(i, 1);
    },
  };
  return { armazem, vistos, disparos };
}

function chatFalso(
  conversas: () => unknown[],
  o: {
    irmas?: Array<{ id: number; caixa: number; junta: boolean }>;
    ultimaPublica?: (id: number) => MensagemResumo | null;
    /** o envio da irmã FALHOU de forma explícita (status failed)? (ausente = a porta não existe) */
    falhou?: Record<number, boolean>;
    ultimaDoPaciente?: (id: number) => Date | null;
    aprovados?: string[];
  } = {},
) {
  const mensagens: Array<{ id: number; texto: string; privada: boolean; template?: unknown }> = [];
  const leiturasDaPessoa: number[] = [];
  const buscasDaUltima: number[] = [];
  const chat: Chat = {
    async atribuir() {}, async atributos() {}, async prioridade() {},
    async ultimaPublica(id) { buscasDaUltima.push(id); return o.ultimaPublica ? o.ultimaPublica(id) : null; },
    async pagina(_c, pagina) { return conversas().slice((pagina - 1) * 25, pagina * 25); },
    async mensagem(id, texto, privada, template) { mensagens.push({ id, texto, privada, template }); },
    async ultimaDoPaciente(id) { return o.ultimaDoPaciente ? o.ultimaDoPaciente(id) : null; },
    async templatesAprovados() { return new Map<string, number | null>((o.aprovados ?? []).map((n) => [n, null] as const)); },
    async etiquetas() {}, async mudarEtiquetas() {},
    ...(o.irmas ? { async conversasDaPessoa(contato: number) { leiturasDaPessoa.push(contato); return o.irmas!; } } : {}),
    ...(o.falhou ? { async envioFalhou(id: number) { return o.falhou![id] ?? false; } } : {}),
  };
  return { chat, mensagens, leiturasDaPessoa, buscasDaUltima };
}

/** o GRUPO do cartão único é só a caixa 2 e a 10 (a 3, o 5883 antigo, fica de fora) */
const comPessoa = (armazem: Armazem, chat: Chat, estado: 'ligado' | 'seco' | 'desligado'): DepsDoCiclo => ({ armazem, chat, pausa: async () => undefined, estadoDaPessoa: () => estado, caixasDoGrupo: () => [2, 10] });
/** caixa 2 (régua) e caixa 10 (outro número) na unidade; ambas com régua, como a caixa 3 antiga e a 2 */
async function comCaixas(corpo: () => Promise<void>, caixas: CaixaConfig[] = [{ id: 2, tipo: 'cloud' }, { id: 10, tipo: 'cloud' }]) {
  aplicarConfigs([{ ...SEMENTE_PARAUAPEBAS, caixas }]);
  try { await corpo(); } finally { aplicarConfigs([SEMENTE_PARAUAPEBAS]); }
}

const T0 = new Date('2026-11-16T12:00:00Z');
const MAIS_48H = new Date('2026-11-18T12:10:00Z');

test('catálogo: a automação existe, tem seco, nasce desligada e o id bate com o que o código usa', () => {
  assert.deepEqual(verificarCatalogo(), []);
  const a = automacaoPorId(ID_REGUA_POR_PESSOA)!;
  assert.equal(a.temSeco, true);
  assert.equal(a.quandoVazio, 'desligado');
  assert.equal(ID_CARTAO_UNICO, 'chatwoot-cartao-unico'); // reguaPorPessoa lê esse id por literal (o arquivo não pode importar o do cartão único)
  assert.equal(ATRIBUTO_CARIMBO_DA_JUNCAO, ATRIBUTO_CARIMBO);
});

// ── 4. com o cartão único desligado, a régua não muda nada ─────────────────────────────────────────

test('4 — estado: cartão único desligado = régua por pessoa desligada, qualquer que seja a chave dela; ligada só com o cartão único no ar ou no papel', () => {
  const e = (o: Record<string, string>) => o as unknown as NodeJS.ProcessEnv;
  assert.equal(reguaPorPessoa(SLUG, e({ CHATWOOT_REGUA_POR_PESSOA_SLUGS: SLUG })), 'desligado', 'cartão único desligado');
  assert.equal(reguaPorPessoa(SLUG, e({ CHATWOOT_REGUA_POR_PESSOA_SLUGS: SLUG, CHATWOOT_CARTAO_UNICO_SLUGS: SLUG })), 'ligado');
  assert.equal(reguaPorPessoa(SLUG, e({ CHATWOOT_CARTAO_UNICO_SLUGS: SLUG })), 'desligado', 'a chave dela desligada');
});

test('4 — régua por pessoa DESLIGADA: nenhuma leitura a mais, a cópia dispara como sempre e a mensagem sai pelos dois números (a régua de sempre)', async () => {
  await comCaixas(async () => {
    const { armazem } = armazemFalso();
    let etapa = '';
    const a = chatFalso(() => [bruta(1, etapa ? { etapa, [ATRIBUTO_COPIOU]: JSON.stringify({ etapa }) } : {})], { irmas: [{ id: 1, caixa: 2, junta: true }, { id: 2, caixa: 10, junta: true }] });
    await cicloDaCaixa(comPessoa(armazem, a.chat, 'desligado'), 2, SLUG, 'seco', U, T0);
    etapa = 'Perdido';
    await cicloDaCaixa(comPessoa(armazem, a.chat, 'desligado'), 2, SLUG, 'seco', U, new Date('2026-11-16T12:10:00Z'));
    await cicloDaCaixa(comPessoa(armazem, a.chat, 'desligado'), 2, SLUG, 'seco', U, MAIS_48H);
    assert.equal(a.mensagens.length, 1, 'a régua de sempre dispara o 48h mesmo com a marca de cópia (a marca não vale desligada)');
    assert.match(a.mensagens[0]!.texto, /«followup-48h»/);
    assert.deepEqual(a.leiturasDaPessoa, [], 'não leu as conversas da pessoa nenhuma vez');
    assert.deepEqual(a.buscasDaUltima, [], 'nem a última mensagem de outra conversa');
  });
});

// ── 1. o que chegou por cópia nunca dispara ─────────────────────────────────────────────────────

async function perdidoPor(origem: 'copia' | 'menina' | 'marca-velha', estado: 'ligado' | 'seco' | 'desligado') {
  const { armazem } = armazemFalso();
  let attrs: Record<string, unknown> = {};
  const { chat, mensagens } = chatFalso(() => [bruta(1, attrs)], { irmas: [{ id: 1, caixa: 2, junta: true }, { id: 2, caixa: 10, junta: true }] });
  await cicloDaCaixa(comPessoa(armazem, chat, estado), 2, SLUG, 'seco', U, T0);
  const perdido = { etapa: 'Perdido', motivo_nao_agendamento: 'Não deu continuidade' /* motivo que NÃO encerra o contato (os encerrados nem entram no Perdido 48/96/120 h, F3 #863) */ };
  attrs = origem === 'copia' ? { ...perdido, [ATRIBUTO_COPIOU]: JSON.stringify(perdido) } : origem === 'marca-velha' ? { ...perdido, [ATRIBUTO_COPIOU]: JSON.stringify({ etapa: 'Novo lead' }) } : perdido;
  await cicloDaCaixa(comPessoa(armazem, chat, estado), 2, SLUG, 'seco', U, new Date('2026-11-16T12:10:00Z'));
  await cicloDaCaixa(comPessoa(armazem, chat, estado), 2, SLUG, 'seco', U, MAIS_48H);
  await cicloDaCaixa(comPessoa(armazem, chat, estado), 2, SLUG, 'seco', U, new Date('2026-11-20T12:00:00Z'));
  return mensagens.filter((m) => /«followup-48h»/.test(m.texto)).length;
}

test('1 — a etapa que chegou por CÓPIA do cartão único (marca batendo) NÃO dispara a sequência de Perdido', async () => {
  await comCaixas(async () => {
    assert.equal(await perdidoPor('copia', 'ligado'), 0);
  });
});

test('1 — mudança de ORIGEM (a menina, a Sofia, a agenda) dispara como sempre; marca de cópia velha (o cartão mudou depois) também', async () => {
  await comCaixas(async () => {
    assert.equal(await perdidoPor('menina', 'ligado'), 1);
    assert.equal(await perdidoPor('marca-velha', 'ligado'), 1);
  });
});

test('1 — no «só no papel» a régua é a de sempre (a cópia ainda dispara) e só loga', async () => {
  await comCaixas(async () => {
    assert.equal(await perdidoPor('copia', 'seco'), 1);
  });
});

test('1 — atualizarVistos: o campo copiado entra como «inicial» (criar e atualizar), só ele; sem o aviso de cópia, nada muda', () => {
  const c = conversaDoChatwoot(bruta(1, { etapa: 'Agendado' }))!;
  const antes = new Map([['etapa', { valor: 'Novo lead', desde: new Date('2026-11-01T00:00:00Z'), inicial: false }], ['_visto', { valor: '1', desde: new Date('2026-11-01T00:00:00Z'), inicial: false }]]);
  const partida = { primeiraVez: false, desde: new Date('2026-10-01T00:00:00Z') };
  const comCopia = atualizarVistos(c, antes, T0, partida, { camposDeCopia: ['etapa'] });
  assert.equal(comCopia.vistos.get('etapa')!.inicial, true);
  assert.deepEqual(comCopia.mudancas.find((m) => m.tipo === 'atualizar' && m.campo === 'etapa'), { tipo: 'atualizar', campo: 'etapa', valor: 'Agendado', desde: T0, inicial: true });
  const sem = atualizarVistos(c, antes, T0, partida);
  assert.equal(sem.vistos.get('etapa')!.inicial, false);
  assert.ok(!('inicial' in (sem.mudancas.find((m) => m.tipo === 'atualizar')!)), 'sem cópia o objeto da mudança é o de sempre');
});

test('1 — a marca de cópia vale POR CAMPO e só enquanto o campo tem o valor copiado', () => {
  const cartao = { etapa: 'Agendado', data_consulta: '2026-12-20' };
  const marca = { [ATRIBUTO_COPIOU]: JSON.stringify(cartao) };
  assert.deepEqual(camposDeCopia({ ...cartao, ...marca }).sort(), ['data_consulta', 'etapa']);
  assert.deepEqual(camposDeCopia({ ...cartao, etapa: 'Perdido', ...marca }), ['data_consulta'], 'a menina mexeu na etapa depois: ela volta a ser de origem');
  assert.deepEqual(camposDeCopia(cartao), []);
  assert.deepEqual(conversaDoChatwoot(bruta(1, { ...cartao, ...marca }))!.camposDeCopiaDoCartaoUnico?.sort(), ['data_consulta', 'etapa']);
  assert.equal(conversaDoChatwoot(bruta(1, cartao))!.camposDeCopiaDoCartaoUnico, undefined);
});

test('1 — o cartão único grava a marca SÓ em quem recebe a cópia (não em quem só leva o carimbo), campo a campo', async () => {
  const convs: ConversaCrua[] = [
    { id: 1, contato: PESSOA, caixa: 2, atividade: 300, attrs: { etapa: 'Agendado', [ATRIBUTO_CARIMBO]: 'velho0000000' } },
    { id: 2, contato: PESSOA, caixa: 10, atividade: 200, attrs: {} },
  ];
  const p: PortasCartaoUnico = {
    listar: async () => convs.map((c) => ({ ...c, attrs: { ...c.attrs } })),
    daPessoa: async () => [],
    viva: async (id) => { const c = convs.find((x) => x.id === id)!; return { ...c, attrs: { ...c.attrs } }; },
    gravar: async (id, a) => { convs.find((x) => x.id === id)!.attrs = a; },
  };
  await cicloCartaoUnico(p, [2, 10], 'ligado');
  assert.deepEqual(lerCopiados(convs[1]!.attrs), { etapa: 'Agendado' }, 'a que recebeu leva a marca');
  assert.deepEqual(camposDeCopia(convs[1]!.attrs), ['etapa']);
  assert.equal(convs[0]!.attrs[ATRIBUTO_COPIOU], undefined, 'a de origem não leva');
  // e quem passa a ser origem depois (mudou o cartão) deixa a marca velha para trás: ela deixa de valer
  convs[1]!.attrs = { ...convs[1]!.attrs, etapa: 'Perdido' };
  assert.deepEqual(camposDeCopia(convs[1]!.attrs), []);
  // gravar só o carimbo (quem não recebe cartão) não mexe na marca que já existe
  const so = atributosDepois({ x: 1, [ATRIBUTO_COPIOU]: JSON.stringify({ etapa: 'A' }) }, { etapa: 'A' });
  assert.equal(so[ATRIBUTO_COPIOU], JSON.stringify({ etapa: 'A' }));
});

// ── 2. cada mensagem sai uma vez por pessoa ─────────────────────────────────────────────────────

const CONSULTA = { etapa: 'Agendado', situacao_consulta: 'Agendado', data_consulta: '2026-11-17', hora_consulta: '14:30' };
const ANTES_DA_VESPERA = new Date('2026-11-16T17:20:00Z');
const VESPERA = new Date('2026-11-16T17:30:00Z');

async function veperaNosDoisNumeros(estado: 'ligado' | 'seco' | 'desligado') {
  const { armazem } = armazemFalso();
  const irmas = [{ id: 1, caixa: 2, junta: true }, { id: 2, caixa: 10, junta: true }];
  const n2 = chatFalso(() => [bruta(1, CONSULTA)], { irmas });
  const n10 = chatFalso(() => [{ ...bruta(2, CONSULTA), meta: { sender: { id: PESSOA, name: 'Maria da Silva', phone_number: '+5594999990000' }, assignee: { name: 'Ana' } } }], { irmas });
  await cicloDaCaixa(comPessoa(armazem, n2.chat, estado), 2, SLUG, 'seco', U, ANTES_DA_VESPERA);
  await cicloDaCaixa(comPessoa(armazem, n10.chat, estado), 10, SLUG, 'seco', U, ANTES_DA_VESPERA);
  await cicloDaCaixa(comPessoa(armazem, n2.chat, estado), 2, SLUG, 'seco', U, VESPERA);
  await cicloDaCaixa(comPessoa(armazem, n10.chat, estado), 10, SLUG, 'seco', U, VESPERA);
  return { n2: n2.mensagens.filter((m) => /consulta-vespera/.test(m.texto)).length, n10: n10.mensagens.filter((m) => /consulta-vespera/.test(m.texto)).length };
}

test('2 — a véspera da consulta sai UMA vez para a pessoa: pelo 5883, e o outro número (com régua também) não repete', async () => {
  await comCaixas(async () => {
    const r = await veperaNosDoisNumeros('ligado');
    assert.deepEqual(r, { n2: 1, n10: 0 });
  });
});

test('2 — controle: sem a régua por pessoa a mesma véspera sai pelos DOIS números', async () => {
  await comCaixas(async () => {
    assert.deepEqual(await veperaNosDoisNumeros('desligado'), { n2: 1, n10: 1 });
  });
});

test('2 — não conseguir ler o que a outra caixa já mandou = não manda (tenta no próximo ciclo)', async () => {
  await comCaixas(async () => {
    const { armazem } = armazemFalso();
    const irmas = [{ id: 1, caixa: 2, junta: true }, { id: 2, caixa: 10, junta: true }];
    const n2 = chatFalso(() => [bruta(1, CONSULTA)], { irmas });
    const quebrado: Armazem = { ...armazem, feitos: async (caixa) => { if (caixa === 10) throw new Error('banco fora'); return armazem.feitos(caixa, new Date(0)); } };
    await cicloDaCaixa(comPessoa(quebrado, n2.chat, 'ligado'), 2, SLUG, 'seco', U, ANTES_DA_VESPERA);
    await cicloDaCaixa(comPessoa(quebrado, n2.chat, 'ligado'), 2, SLUG, 'seco', U, VESPERA);
    assert.equal(n2.mensagens.length, 0);
  });
});

// ── 3. mensagem do paciente em qualquer caixa zera a espera ───────────────────────────────────────

const DEPOIS_DE_24H = new Date('2026-11-17T11:30:00Z');
const DAQUI = (quem: 'paciente' | 'nota'): MensagemResumo => ({ saida: false, privada: quem === 'nota', autorId: 55, autorTipo: 'contact', criadaEm: new Date('2026-11-16T14:00:00Z') });

async function semResposta(estado: 'ligado' | 'seco' | 'desligado', naOutra: 'paciente' | 'nota' | 'nada') {
  const { armazem } = armazemFalso();
  const outra = naOutra === 'nada' ? null : DAQUI(naOutra);
  const { chat, mensagens } = chatFalso(
    () => [bruta(1, { etapa: 'Sofia qualifica' }, { ultima: { tipo: 1, quando: '2026-11-16T10:00:00Z' } })],
    { irmas: [{ id: 1, caixa: 2, junta: true }, { id: 2, caixa: 10, junta: true }], ultimaPublica: (id) => (id === 2 ? outra : null) },
  );
  await cicloDaCaixa(comPessoa(armazem, chat, estado), 2, SLUG, 'seco', U, new Date('2026-11-16T10:30:00Z'));
  await cicloDaCaixa(comPessoa(armazem, chat, estado), 2, SLUG, 'seco', U, DEPOIS_DE_24H);
  return mensagens.filter((m) => /sem-resposta-24h/.test(m.texto)).length;
}

test('3 — o paciente respondeu pelo OUTRO número: o «sem resposta → Perdido» não dispara', async () => {
  await comCaixas(async () => {
    assert.equal(await semResposta('ligado', 'paciente'), 0);
  });
});

test('3 — controles: sem resposta em nenhum número dispara; nota privada da outra conversa não conta; régua por pessoa desligada é a de sempre', async () => {
  await comCaixas(async () => {
    assert.equal(await semResposta('ligado', 'nada'), 1);
    assert.equal(await semResposta('ligado', 'nota'), 1);
    assert.equal(await semResposta('desligado', 'paciente'), 1, 'sem a régua por pessoa o paciente que respondeu pelo outro número vira «Não interagiu»');
  });
});

test('3 — a última da pessoa: a mais recente pública das duas; nota privada nunca; maisTarde preserva «não li»', () => {
  const a: MensagemResumo = { saida: true, privada: false, autorId: 2, autorTipo: 'user', criadaEm: new Date('2026-11-16T10:00:00Z') };
  const b: MensagemResumo = { saida: false, privada: false, autorId: 55, autorTipo: 'contact', criadaEm: new Date('2026-11-16T12:00:00Z') };
  assert.equal(ultimaDaPessoa(a, b), b);
  assert.equal(ultimaDaPessoa(b, a), b);
  assert.equal(ultimaDaPessoa(a, { ...b, privada: true }), a);
  assert.equal(ultimaDaPessoa(null, null), null);
  assert.equal(maisTarde(undefined, new Date(5)), undefined, '«não li» não vira o valor da irmã');
  assert.equal(maisTarde(new Date(1), null)!.getTime(), 1);
  assert.equal(maisTarde(null, new Date(9))!.getTime(), 9);
  assert.equal(maisTarde(new Date(1), new Date(9))!.getTime(), 9);
});

test('só age quando a PESSOA tem alguma conversa JUNTA pelo cartão único: nenhuma junta = nada muda (mesmo lendo as irmãs); e só lê quando algo vai SAIR', async () => {
  assert.equal(ehConversaJunta({}), false);
  assert.equal(ehConversaJunta({ [ATRIBUTO_CARIMBO]: 'abc' }), true);
  await comCaixas(async () => {
    const { armazem } = armazemFalso();
    const irmas = [{ id: 1, caixa: 2, junta: false }, { id: 2, caixa: 10, junta: false }];
    const n2 = chatFalso(() => [bruta(1, CONSULTA, { junta: false })], { irmas });
    const n10 = chatFalso(() => [bruta(2, CONSULTA, { junta: false })], { irmas });
    await cicloDaCaixa(comPessoa(armazem, n2.chat, 'ligado'), 2, SLUG, 'seco', U, ANTES_DA_VESPERA);
    assert.deepEqual(n2.leiturasDaPessoa, [], 'nada a enviar: nenhuma leitura a mais');
    await cicloDaCaixa(comPessoa(armazem, n2.chat, 'ligado'), 2, SLUG, 'seco', U, VESPERA);
    await cicloDaCaixa(comPessoa(armazem, n10.chat, 'ligado'), 10, SLUG, 'seco', U, VESPERA);
    assert.equal(n2.mensagens.length, 1);
    assert.equal(n10.mensagens.length, 1, 'ninguém junto: a régua é a de sempre');
  });
});

const COM_TRES = [{ id: 2, tipo: 'cloud' as const }, { id: 3, tipo: 'cloud' as const }, { id: 10, tipo: 'cloud' as const }];

test('«enviado, sem id, há 1 min» CALA: o registro de envio de uma conversa da pessoa (nas caixas do grupo) cala a outra para a mesma mensagem e chave', async () => {
  await comCaixas(async () => {
    const { armazem } = armazemFalso();
    const irmas = [{ id: 1, caixa: 2, junta: true }, { id: 2, caixa: 10, junta: true }];
    const n10 = chatFalso(() => [bruta(2, CONSULTA)], { irmas, falhou: {} }); // a porta existe e ninguém falhou: só o registro conta (sem id do WhatsApp, sem status)
    const n2 = chatFalso(() => [bruta(1, CONSULTA)], { irmas, falhou: {} });
    await cicloDaCaixa(comPessoa(armazem, n10.chat, 'ligado'), 10, SLUG, 'ligado', U, ANTES_DA_VESPERA);
    await cicloDaCaixa(comPessoa(armazem, n10.chat, 'ligado'), 10, SLUG, 'ligado', U, VESPERA);
    await cicloDaCaixa(comPessoa(armazem, n2.chat, 'ligado'), 2, SLUG, 'ligado', U, new Date(VESPERA.getTime() + 60_000)); // 1 min depois
    assert.equal(n10.mensagens.filter((m) => /consulta-vespera|vespera/i.test(m.texto) || !m.privada).length >= 1, true);
    assert.equal(n2.mensagens.length, 0, 'a 2 não repete: o registro da 10 cala, mesmo sem confirmação de entrega');
  });
});

test('só falha EXPLÍCITA libera: se o último envio da irmã tem status failed, a outra manda', async () => {
  await comCaixas(async () => {
    for (const [falhou, esperado] of [[false, 0], [true, 1]] as const) {
      const { armazem } = armazemFalso();
      const irmas = [{ id: 1, caixa: 2, junta: true }, { id: 2, caixa: 10, junta: true }];
      const n10 = chatFalso(() => [bruta(2, CONSULTA)], { irmas, falhou: { 2: falhou, 1: false } });
      const n2 = chatFalso(() => [bruta(1, CONSULTA)], { irmas, falhou: { 2: falhou, 1: false } });
      await cicloDaCaixa(comPessoa(armazem, n10.chat, 'ligado'), 10, SLUG, 'seco', U, ANTES_DA_VESPERA);
      await cicloDaCaixa(comPessoa(armazem, n10.chat, 'ligado'), 10, SLUG, 'seco', U, VESPERA);
      await cicloDaCaixa(comPessoa(armazem, n2.chat, 'ligado'), 2, SLUG, 'seco', U, ANTES_DA_VESPERA);
      await cicloDaCaixa(comPessoa(armazem, n2.chat, 'ligado'), 2, SLUG, 'seco', U, new Date(VESPERA.getTime() + 60_000));
      assert.equal(n2.mensagens.filter((m) => /consulta-vespera/.test(m.texto)).length, esperado, `falhou=${falhou}`);
    }
  });
});

test('caixa 3 FORA do grupo: o registro dela não cala a 2, a conversa dela não é conferida e a régua dela é a de sempre (ela sai da régua em outro PR)', async () => {
  await comCaixas(async () => {
    const { armazem, disparos } = armazemFalso();
    const irmas = [{ id: 1, caixa: 2, junta: true }, { id: 3, caixa: 3, junta: false }, { id: 2, caixa: 10, junta: true }];
    const n3 = chatFalso(() => [bruta(3, CONSULTA, { junta: false })], { irmas });
    const n2 = chatFalso(() => [bruta(1, CONSULTA)], { irmas });
    await cicloDaCaixa(comPessoa(armazem, n3.chat, 'ligado'), 3, SLUG, 'seco', U, ANTES_DA_VESPERA);
    await cicloDaCaixa(comPessoa(armazem, n3.chat, 'ligado'), 3, SLUG, 'seco', U, VESPERA);
    assert.equal(n3.leiturasDaPessoa.length, 0, 'a 3 não está no grupo: nenhuma leitura da pessoa');
    assert.equal(n3.mensagens.length, 1, 'a régua da 3 é a de sempre');
    await cicloDaCaixa(comPessoa(armazem, n2.chat, 'ligado'), 2, SLUG, 'seco', U, ANTES_DA_VESPERA);
    await cicloDaCaixa(comPessoa(armazem, n2.chat, 'ligado'), 2, SLUG, 'seco', U, VESPERA);
    assert.equal(n2.mensagens.filter((m) => /consulta-vespera/.test(m.texto)).length, 1, 'o registro da caixa 3 (fora do grupo) não cala a 2');
    assert.ok(disparos.some((d) => d.caixa === 3) && disparos.some((d) => d.caixa === 2));
  }, COM_TRES);
});

test('a janela de 24 h é DESTE número: o paciente que escreveu há minutos pelo OUTRO número não abre a janela da caixa 2 (vai o TEMPLATE)', async () => {
  const VESP = 'parau_consulta_lembrete_vespera';
  await comCaixas(async () => {
    const { armazem } = armazemFalso();
    const irmas = [{ id: 1, caixa: 2, junta: true }, { id: 2, caixa: 10, junta: true }];
    const agoraDoPaciente = new Date(VESPERA.getTime() - 20 * 60_000);
    const doOutroNumero: MensagemResumo = { saida: false, privada: false, autorId: 55, autorTipo: 'contact', criadaEm: agoraDoPaciente };
    const n2 = chatFalso(() => [bruta(1, CONSULTA, { ultima: { tipo: 1, quando: '2026-11-16T10:00:00Z' } })], {
      irmas,
      aprovados: [VESP],
      ultimaPublica: (id) => (id === 2 ? doOutroNumero : null),
      ultimaDoPaciente: (id) => (id === 1 ? new Date('2026-11-14T10:00:00Z') : agoraDoPaciente), // nesta conversa o paciente escreveu há 2 dias
    });
    await cicloDaCaixa(comPessoa(armazem, n2.chat, 'ligado'), 2, SLUG, 'ligado', U, ANTES_DA_VESPERA);
    await cicloDaCaixa(comPessoa(armazem, n2.chat, 'ligado'), 2, SLUG, 'ligado', U, VESPERA);
    const saiu = n2.mensagens.filter((m) => !m.privada);
    assert.equal(saiu.length, 1);
    assert.ok(saiu[0]!.template, 'janela FECHADA neste número: template, não texto livre');
  });
});

test('«só no papel» da régua por pessoa: lê, loga, e a régua segue como sempre (mensagem pelos dois números)', async () => {
  await comCaixas(async () => {
    assert.deepEqual(await veperaNosDoisNumeros('seco'), { n2: 1, n10: 1 });
  });
});

// ── a trava do cartão único se libera sozinha ──────────────────────────────────────────────────────

test('a trava «regua-ligada» do cartão único libera SOZINHA só com a régua por pessoa ligada na unidade', async () => {
  await comCaixas(async () => {
    const e = (o: Record<string, string>) => o as unknown as NodeJS.ProcessEnv;
    const base = { CHATWOOT_REGUA_SLUGS: SLUG, CHATWOOT_CARTAO_UNICO_SLUGS: SLUG };
    assert.equal(bloqueioDoCartaoUnico(SLUG, [2, 10], e(base)), 'regua-ligada', 'sem a régua por pessoa continua travado');
    assert.equal(bloqueioDoCartaoUnico(SLUG, [2, 10], e({ ...base, CHATWOOT_REGUA_POR_PESSOA_SLUGS: SLUG })), null, 'com ela ligada, libera');
    assert.equal(bloqueioDoCartaoUnico(SLUG, [2, 10], e({ ...base, CHATWOOT_REGUA_POR_PESSOA_SLUGS: SLUG, CHATWOOT_CAPI_SLUGS: SLUG })), 'capi-ligado', 'a trava do CAPI não é desta chave');
  }, [{ id: 2, tipo: 'cloud' }, { id: 10, tipo: 'cloud', automacoes: ['chatwoot-ia', 'chatwoot-cartao-unico'] }]);
});
