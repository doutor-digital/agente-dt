/**
 * A seção «Paciente» do CRM: telefone → paciente, nome repetido, franquia e Caixa fora do ar, textos para a recepção. Dado INVENTADO (nada de paciente real); franquia e Caixa são falsos.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';

process.env.KOMMO_SUBDOMAIN ??= 'teste';
process.env.KOMMO_ACCESS_TOKEN ??= 'token-falso-de-teste';
process.env.OPENAI_API_KEY ??= 'sk-falso-de-teste-123';

const lib = await import('./chatwoot-secao-paciente.js');
const {
  montarSecaoPaciente,
  quandoPorExtenso,
  situacaoEmPalavras,
  tratamentoDaFicha,
  linhasDoCaixa,
  linhasDaFicha,
  reais,
  nomeParaBusca,
  nomeUsavel,
  nomesParecidos,
  mesmoNumero,
  causaDoErro,
  LIMITE_DA_BUSCA_POR_NOME,
} = lib;
type Ficha = import('./chatwoot-secao-paciente.js').FichaDaFranquia;
type Porta = import('./chatwoot-secao-paciente.js').PortaDaFranquia;
type CaixaPorta = import('./chatwoot-secao-paciente.js').PortaDoCaixa;
type Secao = import('./chatwoot-secao-paciente.js').SecaoPaciente;
type Registro1 = import('./chatwoot-secao-paciente.js').RegistroDaSecao;

const FUSO = 'America/Belem';
const AGORA = new Date('2026-12-08T15:00:00Z'); // terça, 12:00 em Belém
const TEL = '+5591988880001';

function agenda(idStatus: number, dia: string, hora: string, extra: Record<string, unknown> = {}) {
  // hora local de Belém = UTC-3
  const utc = new Date(`${dia}T${hora}:00-03:00`).toISOString();
  return {
    idSchedule: Math.floor(Math.random() * 1e6),
    idTreatment: null,
    idStatus,
    statusName: ({ 37: 'AGENDADO', 38: 'CONFIRMADO', 40: 'NÃO COMPARECEU', 41: 'REMARCADO', 42: 'ATENDIDO', 57: 'DESMARCADO' } as Record<number, string>)[idStatus] ?? null,
    modifiedBy: null,
    modifiedUtc: null,
    clientName: 'Fulana Teste',
    categoryName: 'Sessão',
    physicalTherapist: 'Dr. Teste',
    dateAttendanceUtc: utc,
    dateAttendanceLocal: `${dia}T${hora}:00`,
    dayLocal: dia,
    timeLocal: hora,
    ...extra,
  } as unknown as Ficha['schedules'][number];
}

function ficha(extra: Partial<Ficha> = {}): Ficha {
  return {
    idClient: 501,
    name: 'Bia das Flores Cardoso',
    whatsapp: '5591988880001',
    schedules: [agenda(42, '2026-12-01', '08:00'), agenda(42, '2026-12-04', '08:00'), agenda(40, '2026-12-05', '08:00'), agenda(38, '2026-12-10', '08:30')],
    treatments: [{ idTreatment: 9, idStatus: 45, statusName: 'EM ANDAMENTO', typeName: 'PROTOCOLO 03 MESES, LOMBAR' }],
    ...extra,
  };
}

interface Registro {
  telefones: string[];
  fichas: number[];
  nomes: string[];
  caixa: number[];
  log: Registro1[];
}

function portas(o: { achado?: Awaited<ReturnType<Porta['porTelefone']>>; fichas?: Record<number, Ficha | null | 'erro'>; porNome?: Awaited<ReturnType<Porta['porNome']>> | 'erro' | 'tempo'; caixa?: 'erro' | Awaited<ReturnType<CaixaPorta['doPaciente']>>; conectada?: boolean } = {}) {
  const r: Registro = { telefones: [], fichas: [], nomes: [], caixa: [], log: [] };
  const franquia: Porta = {
    conectada: () => o.conectada ?? true,
    porTelefone: async (t) => {
      r.telefones.push(t);
      return o.achado ?? { tipo: 'paciente', idClient: 501 };
    },
    ficha: async (id) => {
      r.fichas.push(id);
      const f = (o.fichas ?? { 501: ficha() })[id];
      if (f === 'erro') throw new Error('franquia fora do ar');
      return f ?? null;
    },
    porNome: async (n) => {
      r.nomes.push(n);
      if (o.porNome === 'erro') throw new Error('500');
      if (o.porNome === 'tempo') throw new Error('timeout de 6000 ms');
      // por padrão a busca por nome traz de volta o cadastro do índice (a checagem de «duas pessoas» foi feita e confirmou)
      return o.porNome === undefined ? [{ idClient: 501, nome: 'Bia das Flores Cardoso', whatsapp: '5591988880001' }] : o.porNome;
    },
  };
  const caixa: CaixaPorta = {
    doPaciente: async (id) => {
      r.caixa.push(id);
      if (o.caixa === 'erro') throw new Error('RH fora do ar');
      return o.caixa ?? { pagamentos: [{ data: '2026-11-20', valor: 150, forma: 'pix', categoria: 'recebimento_tratamento' }], abertos: { quantidade: 0, vencidos: 0, valor: 0 } };
    },
  };
  return { deps: { franquia, caixa, agora: () => AGORA, registrar: (x: Registro1) => r.log.push(x) }, r };
}

const entrada = (extra: Record<string, unknown> = {}) => ({ telefone: TEL, nomeDoContato: 'Bia Cardoso', fuso: FUSO, ...extra });
const achou = (s: Secao) => {
  assert.equal(s.estado, 'achou', JSON.stringify(s));
  return s as Extract<Secao, { estado: 'achou' }>;
};
const textoDe = (s: Extract<Secao, { estado: 'achou' }>, rotulo: string) => s.linhas.find((l) => l.rotulo === rotulo)?.texto;

test('telefone achado: próximo atendimento, último, tratamento, sessões e pagamentos, tudo em palavras da recepção', async () => {
  const { deps } = portas();
  const s = achou(await montarSecaoPaciente(deps, entrada()));
  assert.equal(s.nome, 'Bia das Flores Cardoso');
  assert.equal(s.aviso, null);
  assert.equal(textoDe(s, 'Próximo atendimento'), 'Sessão · qui 10/12 às 08:30 · Confirmado');
  assert.equal(textoDe(s, 'Último atendimento'), 'Sessão · sáb 05/12 às 08:00 · Faltou'); // a falta de 05/12 é o mais recente que passou
  assert.equal(textoDe(s, 'Tratamento'), 'PROTOCOLO 03 MESES, LOMBAR · em andamento');
  assert.equal(textoDe(s, 'Sessões'), '2 feitas · 1 marcada · 1 falta');
  assert.equal(s.pagamentos.estado, 'ok');
  assert.equal(s.pagamentos.linhas[0]!.texto, '20/11 · R$ 150,00 · Pix · Parcela do tratamento');
  assert.equal(s.pagamentos.linhas.at(-1)!.texto, 'Nenhum');
});

test('o último atendimento é o mais recente que PASSOU (a falta mais nova vence a sessão atendida mais antiga)', async () => {
  const { deps } = portas({ fichas: { 501: ficha({ schedules: [agenda(42, '2026-12-01', '08:00'), agenda(40, '2026-12-05', '08:00')] }) } });
  const s = achou(await montarSecaoPaciente(deps, entrada()));
  assert.equal(textoDe(s, 'Último atendimento'), 'Sessão · sáb 05/12 às 08:00 · Faltou');
  assert.equal(textoDe(s, 'Próximo atendimento'), 'Nenhum marcado');
});

test('desmarcado nunca é «o último atendimento» nem entra na conta; remarcado que já passou também não', async () => {
  const { deps } = portas({ fichas: { 501: ficha({ schedules: [agenda(42, '2026-12-01', '08:00'), agenda(57, '2026-12-05', '08:00'), agenda(41, '2026-12-06', '09:00')] }) } });
  const s = achou(await montarSecaoPaciente(deps, entrada()));
  assert.equal(textoDe(s, 'Último atendimento'), 'Sessão · ter 01/12 às 08:00 · Atendido');
  assert.equal(textoDe(s, 'Sessões'), '1 feita · 0 marcadas');
});

test('atendimento que já passou e ainda está «marcado» diz que ninguém deu baixa', () => {
  assert.deepEqual(situacaoEmPalavras({ idStatus: 37, status: 'AGENDADO', futura: false }), { texto: 'Marcado, sem baixa na clínica', tom: 'atencao' });
  assert.deepEqual(situacaoEmPalavras({ idStatus: 37, status: 'AGENDADO', futura: true }), { texto: 'Marcado', tom: 'neutro' });
  assert.deepEqual(situacaoEmPalavras({ idStatus: 40, status: 'NÃO COMPARECEU', futura: false }), { texto: 'Faltou', tom: 'atencao' });
  assert.equal(situacaoEmPalavras({ idStatus: null, status: 'ALGO NOVO', futura: false }).texto, 'Algo novo');
});

test('atendimento sem data (ou data ruim) nunca quebra a ordem do «próximo» e do «último»', () => {
  const { msDe } = lib;
  assert.equal(msDe({ quando: null }, Infinity), Infinity);
  assert.equal(msDe({ quando: 'lixo' }, -Infinity), -Infinity);
  assert.equal(msDe({ quando: '2026-12-10T11:00:00.000Z' }, Infinity), Date.parse('2026-12-10T11:00:00.000Z'));
  const ms = [{ quando: null }, { quando: '2026-12-10T11:00:00.000Z' }, { quando: '2026-12-09T11:00:00.000Z' }, { quando: 'x' }];
  assert.deepEqual([...ms].sort((p, q) => msDe(p, Infinity) - msDe(q, Infinity)).map((x) => x.quando), ['2026-12-09T11:00:00.000Z', '2026-12-10T11:00:00.000Z', null, 'x']);
  assert.deepEqual([...ms].sort((p, q) => msDe(q, -Infinity) - msDe(p, -Infinity)).map((x) => x.quando), ['2026-12-10T11:00:00.000Z', '2026-12-09T11:00:00.000Z', null, 'x']);
  // e a ficha com um atendimento sem data ainda sai em palavras
  const f = ficha({ schedules: [agenda(37, '2026-12-10', '08:30', { dateAttendanceUtc: null }), agenda(37, '2026-12-11', '09:00')], treatments: [] });
  assert.equal(linhasDaFicha(f, AGORA, FUSO).find((l) => l.rotulo === 'Próximo atendimento')?.texto.includes('sex 11/12'), true);
});

test('sem tratamento e sem sessão: diz isso em palavras, não deixa em branco', async () => {
  const { deps } = portas({ fichas: { 501: ficha({ schedules: [], treatments: [] }) } });
  const s = achou(await montarSecaoPaciente(deps, entrada()));
  assert.equal(textoDe(s, 'Próximo atendimento'), 'Nenhum marcado');
  assert.equal(textoDe(s, 'Tratamento'), 'Nenhum tratamento fechado');
  assert.equal(textoDe(s, 'Sessões'), 'Nenhuma sessão ainda');
  assert.equal(s.linhas.find((l) => l.rotulo === 'Último atendimento'), undefined);
});

test('a ficha não separa as sessões por tratamento: com mais de um, o número diz que é de todos juntos', async () => {
  const { deps } = portas({
    fichas: { 501: ficha({ treatments: [{ idTreatment: 1, idStatus: 46, statusName: 'FINALIZADO', typeName: 'PROTOCOLO ANTIGO' }, { idTreatment: 2, idStatus: 45, statusName: 'EM ANDAMENTO', typeName: 'PROTOCOLO NOVO' }] }) },
  });
  const s = achou(await montarSecaoPaciente(deps, entrada()));
  assert.match(textoDe(s, 'Sessões')!, /\(de todos os tratamentos\)$/);
  assert.equal(textoDe(s, 'Tratamento'), 'PROTOCOLO NOVO · em andamento');
});

test('o tratamento mostrado é o em andamento; senão o fechado que não começou; senão o último', () => {
  const t = (idStatus: number, typeName: string) => ({ idTreatment: idStatus, idStatus, statusName: null, typeName });
  assert.equal(tratamentoDaFicha([t(46, 'A'), t(45, 'B'), t(44, 'C')])?.nome, 'B');
  assert.equal(tratamentoDaFicha([t(46, 'A'), t(44, 'C')])?.nome, 'C');
  assert.equal(tratamentoDaFicha([t(46, 'A'), t(46, 'D')])?.nome, 'D');
  assert.equal(tratamentoDaFicha([]), null);
  assert.equal(tratamentoDaFicha([t(44, 'C')])?.situacao, 'fechado, ainda não começou');
});

// ── telefone → paciente ──────────────────────────────────────────────────────────────────

test('sem telefone na conversa: nada é perguntado a ninguém', async () => {
  const { deps, r } = portas();
  assert.deepEqual(await montarSecaoPaciente(deps, entrada({ telefone: null })), { estado: 'sem_telefone' });
  assert.deepEqual(await montarSecaoPaciente(deps, entrada({ telefone: '12345' })), { estado: 'sem_telefone' });
  assert.deepEqual([r.telefones, r.fichas, r.nomes, r.caixa], [[], [], [], []]);
});

test('unidade sem franquia conectada: «sem_franquia» e nenhuma consulta', async () => {
  const { deps, r } = portas({ conectada: false });
  assert.deepEqual(await montarSecaoPaciente(deps, entrada()), { estado: 'sem_franquia' });
  assert.deepEqual(r.telefones, []);
});

test('telefone que não é de paciente: «nao_paciente», sem ler ficha, sem busca por nome e sem Caixa', async () => {
  const { deps, r } = portas({ achado: { tipo: 'nao_paciente' } });
  assert.deepEqual(await montarSecaoPaciente(deps, entrada()), { estado: 'nao_paciente' });
  assert.deepEqual([r.fichas, r.nomes, r.caixa], [[], [], []]);
});

test('o índice acha pelos 8 últimos dígitos, mas o telefone INTEIRO do cadastro tem de bater: DDD diferente = não mostra o dado e NÃO afirma «não é paciente» («nao_conferido»)', async () => {
  const { deps, r } = portas({ fichas: { 501: ficha({ whatsapp: '5511988880001' }) } }); // mesmo final, outro DDD
  assert.deepEqual(await montarSecaoPaciente(deps, entrada({ nomeDoContato: null })), { estado: 'nao_conferido' });
  assert.deepEqual(r.caixa, [], 'dado de outra pessoa nunca vai à tela');
  assert.deepEqual(r.log.map((x) => x.motivo), ['telefone_do_cadastro_difere']);
});

test('mesmos 8 dígitos e só o DDD diferente (provável DDD digitado errado): com o nome do contato igual, vazio ou emoji, sempre «nao_conferido» e sem dado (sonda da 3ª revisão)', async () => {
  for (const nomeDoContato of [null, '', '🙂', 'Bia Cardoso', 'Bia das Flores Cardoso']) {
    for (const whatsapp of ['(94) 98888-0001', '5594988880001', '94988880001']) {
      const { deps, r } = portas({ fichas: { 501: ficha({ whatsapp }) }, porNome: [{ idClient: 501, nome: 'Bia das Flores Cardoso', whatsapp }] });
      const s = await montarSecaoPaciente(deps, entrada({ nomeDoContato }));
      assert.deepEqual(s, { estado: 'nao_conferido' }, `${nomeDoContato} / ${whatsapp}`);
      assert.deepEqual(r.caixa, [], 'nenhum dado do cadastro vai à tela');
      assert.deepEqual(r.log.map((x) => [x.estado, x.motivo]), [['nao_conferido', 'telefone_do_cadastro_difere']]);
    }
  }
});

test('«nao_paciente» só existe com o telefone fora do índice fresco: nenhum caminho de cadastro lido o devolve', async () => {
  const fichas = [ficha({ whatsapp: null }), ficha({ whatsapp: '988880001' }), ficha({ whatsapp: '5511988880001' }), ficha({ whatsapp: 'sem número' })];
  for (const f of fichas) {
    for (const nomeDoContato of [null, 'Bia Cardoso']) {
      const { deps } = portas({ fichas: { 501: f }, porNome: [] });
      assert.notEqual((await montarSecaoPaciente(deps, entrada({ nomeDoContato }))).estado, 'nao_paciente', JSON.stringify([f.whatsapp, nomeDoContato]));
    }
  }
});

test('o cadastro sem telefone não prova nada: não mostra o dado e NÃO afirma «não é paciente» («nao_conferido»)', async () => {
  const { deps, r } = portas({ fichas: { 501: ficha({ whatsapp: null }) } });
  assert.deepEqual(await montarSecaoPaciente(deps, entrada({ nomeDoContato: null })), { estado: 'nao_conferido' });
  assert.deepEqual(r.caixa, [], 'nenhum dado do cadastro vai à tela');
  assert.deepEqual(r.log.map((x) => x.motivo), ['cadastro_sem_telefone']);
});

test('o índice acha pelos 8 dígitos, mas o cadastro está SEM DDD («988880001»): com nome ou sem nome, «nao_conferido» — nunca «nao_paciente» (sonda da 2ª revisão)', async () => {
  for (const nomeDoContato of [null, 'Bia Cardoso', 'Bia das Flores Cardoso']) {
    for (const whatsapp of ['988880001', '88880001', '8888-0001']) {
      const { deps, r } = portas({ fichas: { 501: ficha({ whatsapp }) }, porNome: [{ idClient: 501, nome: 'Bia das Flores Cardoso', whatsapp }] });
      const s = await montarSecaoPaciente(deps, entrada({ nomeDoContato }));
      assert.deepEqual(s, { estado: 'nao_conferido' }, `${nomeDoContato} / ${whatsapp}`);
      assert.deepEqual(r.caixa, [], 'nenhum dado do cadastro vai à tela');
      assert.deepEqual(r.log.map((x) => x.motivo), ['cadastro_sem_ddd']);
      assert.ok(!JSON.stringify(s).includes('Bia'), 'a resposta não leva nome nem dado do cadastro');
    }
  }
});

test('cadastro sem DDD, mas a busca por nome acha OUTRO cadastro com o telefone inteiro igual: mostra esse (com a prova), não «nao_conferido»', async () => {
  const { deps } = portas({
    fichas: { 501: ficha({ whatsapp: '988880001' }), 777: ficha({ idClient: 777, name: 'Lia Cardoso', whatsapp: '5591988880001' }) },
    porNome: [{ idClient: 777, nome: 'Lia Cardoso', whatsapp: '5591988880001' }],
  });
  assert.equal(achou(await montarSecaoPaciente(deps, entrada({ nomeDoContato: 'Lia Cardoso' }))).nome, 'Lia Cardoso');
});

test('o nono dígito não atrapalha: o mesmo celular com e sem o 9 é a mesma pessoa', async () => {
  const { deps } = portas({ fichas: { 501: ficha({ whatsapp: '559188880001' }) } });
  achou(await montarSecaoPaciente(deps, entrada({ telefone: '+55 91 98888-0001' })));
});

test('cadastro salvo SEM o 55 («91988880001», «(91) 98888-0001», «9188880001») é a mesma pessoa; DDD diferente sem o 55 não mostra dado nem afirma «não é paciente»', async () => {
  for (const whatsapp of ['91988880001', '(91) 98888-0001', '9188880001', '+55 (91) 98888-0001', '5591988880001', '559188880001']) {
    const { deps } = portas({ fichas: { 501: ficha({ whatsapp }) }, porNome: [{ idClient: 501, nome: 'Bia das Flores Cardoso', whatsapp }] });
    achou(await montarSecaoPaciente(deps, entrada()));
  }
  // a conversa também pode vir sem o 55
  const { deps } = portas({ fichas: { 501: ficha({ whatsapp: '91988880001' }) }, porNome: [{ idClient: 501, nome: 'Bia das Flores Cardoso', whatsapp: '91988880001' }] });
  achou(await montarSecaoPaciente(deps, entrada({ telefone: '91988880001' })));
  for (const whatsapp of ['11988880001', '(11) 98888-0001', '1188880001']) {
    const { deps: d } = portas({ fichas: { 501: ficha({ whatsapp }) }, porNome: [] });
    assert.deepEqual(await montarSecaoPaciente(d, entrada({ nomeDoContato: 'Bia Cardoso' })), { estado: 'nao_conferido' }, whatsapp);
  }
  assert.equal(mesmoNumero('91988880001', '+5591988880001'), true);
  assert.equal(mesmoNumero('88880001', '+5591988880001'), false, 'sem DDD não prova nada');
});

// ── nome repetido ─────────────────────────────────────────────────────────────────────────

test('dois cadastros com o MESMO telefone (mãe e filha): mostra só os NOMES e nenhum dado', async () => {
  const { deps, r } = portas({ porNome: [{ idClient: 501, nome: 'Bia das Flores Cardoso', whatsapp: '5591988880001' }, { idClient: 777, nome: 'Lia Cardoso', whatsapp: '+55 91 98888-0001' }] });
  const s = await montarSecaoPaciente(deps, entrada());
  assert.deepEqual(s, { estado: 'varios', nomes: ['Bia das Flores Cardoso', 'Lia Cardoso'] });
  assert.deepEqual(r.caixa, [], 'nenhum pagamento de ninguém quando há dúvida');
});

test('homônimo com OUTRO telefone não conta como segundo cadastro', async () => {
  const { deps } = portas({ porNome: [{ idClient: 501, nome: 'Bia das Flores Cardoso', whatsapp: '5591988880001' }, { idClient: 888, nome: 'Bia Cardoso', whatsapp: '5591977770000' }] });
  achou(await montarSecaoPaciente(deps, entrada()));
});

test('o mesmo cadastro vindo do índice e da busca por nome conta UMA vez', async () => {
  const { deps } = portas({ porNome: [{ idClient: 501, nome: 'Bia das Flores Cardoso', whatsapp: '5591988880001' }] });
  achou(await montarSecaoPaciente(deps, entrada()));
});

test('a busca por nome FALHANDO (erro, tempo ou sem resposta) = «não consegui ler»: nunca «não é paciente» e nunca dado sem a checagem de duas pessoas', async () => {
  for (const [porNome, motivo] of [['erro', 'busca_nome_erro'], ['tempo', 'busca_nome_timeout'], [null, 'busca_nome_sem_resposta']] as const) {
    const { deps, r } = portas({ porNome });
    assert.deepEqual(await montarSecaoPaciente(deps, entrada()), { estado: 'indisponivel' }, String(porNome));
    assert.deepEqual(r.caixa, [], 'nenhum pagamento de ninguém sem a checagem');
    assert.deepEqual(r.log, [{ estado: 'indisponivel', motivo }]);
    // o cadastro do índice com OUTRO telefone: antes virava «não é paciente»; com a busca fora do ar não dá para dizer
    const { deps: d2 } = portas({ porNome, fichas: { 501: ficha({ whatsapp: '5511988880001' }) } });
    assert.deepEqual(await montarSecaoPaciente(d2, entrada()), { estado: 'indisponivel' }, `${porNome} (outro telefone)`);
  }
  // sem nome usável a busca nem é tentada: continua achando (com aviso, ver abaixo)
  const { deps: d3, r: r3 } = portas({ porNome: 'erro' });
  achou(await montarSecaoPaciente(d3, entrada({ nomeDoContato: 'Lead 23' })));
  assert.deepEqual(r3.nomes, []);
});

test('a checagem de «duas pessoas» não foi feita (nome inutilizável) ou não confirmou o cadastro: o dado aparece COM AVISO para confirmar o nome; confirmada, sem aviso', async () => {
  for (const nome of ['Lead 23', '🦋', null]) {
    const { deps, r } = portas();
    const s = achou(await montarSecaoPaciente(deps, entrada({ nomeDoContato: nome })));
    assert.match(s.aviso!, /não deu para conferir se este telefone tem mais de um cadastro/, String(nome));
    assert.match(s.aviso!, /Confirme o nome com a pessoa antes de usar estes dados/);
    assert.equal(r.log[0]!.motivo, 'achado_nome_inutilizavel');
    assert.equal(r.log[0]!.conferido, false);
  }
  // nome de verdade, mas a busca não trouxe de volta o cadastro do índice (a franquia não confirma): também avisa
  for (const porNome of [[], [{ idClient: 888, nome: 'Bia Cardoso', whatsapp: '5591977770000' }]]) {
    const { deps, r } = portas({ porNome });
    const s = achou(await montarSecaoPaciente(deps, entrada()));
    assert.match(s.aviso!, /pode estar em mais de um cadastro/);
    assert.equal(r.log[0]!.motivo, 'achado_busca_nao_confirmou');
  }
  // a busca chegou CHEIA (no limite pedido): o segundo cadastro pode ter ficado de fora, então também não confirma
  const cheia = Array.from({ length: LIMITE_DA_BUSCA_POR_NOME }, (_, i) => ({ idClient: i === 0 ? 501 : 9000 + i, nome: i === 0 ? 'Bia das Flores Cardoso' : `Outra ${i}`, whatsapp: i === 0 ? '5591988880001' : '5591900000000' }));
  const { deps: dcheia, r: rcheia } = portas({ porNome: cheia });
  assert.match(achou(await montarSecaoPaciente(dcheia, entrada())).aviso!, /pode estar em mais de um cadastro/);
  assert.equal(rcheia.log[0]!.motivo, 'achado_busca_nao_confirmou');
  const { deps: dquase } = portas({ porNome: cheia.slice(0, LIMITE_DA_BUSCA_POR_NOME - 1) });
  assert.equal(achou(await montarSecaoPaciente(dquase, entrada())).aviso, null);
  // nome diferente do cadastro: os dois avisos juntos
  const { deps: dd } = portas({ porNome: [] });
  const sd = achou(await montarSecaoPaciente(dd, entrada({ nomeDoContato: 'Rita Lopes' })));
  assert.match(sd.aviso!, /nome do cadastro é diferente/);
  assert.match(sd.aviso!, /pode estar em mais de um cadastro/);
  // confirmada pela busca (o cadastro voltou com o telefone inteiro): sem aviso
  const { deps: dc, r: rc } = portas();
  const sc = achou(await montarSecaoPaciente(dc, entrada()));
  assert.equal(sc.aviso, null);
  assert.deepEqual(rc.log, [{ estado: 'achou', motivo: 'achado_conferido', conferido: true, caixaLeitura: 'ok' }]);
});

test('o índice aponta para outro cadastro (mesmo final) mas a busca por nome acha o certo: lê a ficha do certo', async () => {
  const { deps, r } = portas({
    fichas: { 501: ficha({ whatsapp: '5511988880001', name: 'Outra Pessoa' }), 777: ficha({ idClient: 777, name: 'Lia Cardoso' }) },
    porNome: [{ idClient: 777, nome: 'Lia Cardoso', whatsapp: '5591988880001' }],
  });
  const s = achou(await montarSecaoPaciente(deps, entrada({ nomeDoContato: 'Lia Cardoso' })));
  assert.equal(s.nome, 'Lia Cardoso');
  assert.deepEqual(r.fichas, [501, 777]);
  assert.deepEqual(r.caixa, [777]);
});

test('nome da conversa diferente do cadastro: avisa («confira»), mas não esconde o dado', async () => {
  const { deps } = portas();
  const s = achou(await montarSecaoPaciente(deps, entrada({ nomeDoContato: 'Rita Lopes' })));
  assert.match(s.aviso!, /nome do cadastro é diferente/);
  assert.ok(s.linhas.length >= 4);
});

test('nome parecido (uma palavra em comum, com ou sem acento) não gera aviso; nome que não é nome também não', async () => {
  for (const nome of ['Bia', 'bia DAS flores', 'Bía Prado', 'Dona Cardoso']) {
    const { deps } = portas();
    assert.equal(achou(await montarSecaoPaciente(deps, entrada({ nomeDoContato: nome }))).aviso, null, nome);
  }
  for (const nome of ['Lead 23', '🦋', '+55 91 98888-0001', null, '']) {
    const { deps, r } = portas();
    const s = achou(await montarSecaoPaciente(deps, entrada({ nomeDoContato: nome })));
    assert.doesNotMatch(s.aviso ?? '', /nome do cadastro é diferente/, String(nome)); // sem nome de verdade não há «nome diferente» (o aviso de «confirmar o nome» é outro, ver o teste dele)
    assert.deepEqual(r.nomes, [], `«${nome}» não vai para a busca da franquia`);
  }
});

test('o nome vai para a franquia sem acento, emoji nem sinal (a franquia dá erro 500 com caractere fora do ASCII)', async () => {
  assert.equal(nomeParaBusca('Ana 🌻 Teixeira 03/03/26'), 'Ana Teixeira');
  assert.equal(nomeParaBusca("  José   D'Ávila "), 'Jose D Avila');
  const { deps, r } = portas();
  await montarSecaoPaciente(deps, entrada({ nomeDoContato: 'Ana Teixeira 🌻' }));
  assert.deepEqual(r.nomes, ['Ana Teixeira']);
  assert.equal(nomeUsavel('Lead 23'), false);
  assert.equal(nomesParecidos('Dona Bia', 'Bia Cardoso'), true);
  assert.equal(nomesParecidos('Rita', 'Bia Cardoso'), false);
});

// ── franquia e Caixa fora do ar ───────────────────────────────────────────────────────────

test('franquia fora do ar: «indisponivel» (nunca «não é paciente») e nada de Caixa', async () => {
  for (const o of [{ achado: { tipo: 'indisponivel' } as const }, { fichas: { 501: null } }, { fichas: { 501: 'erro' as const } }]) {
    const { deps, r } = portas(o);
    assert.deepEqual(await montarSecaoPaciente(deps, entrada()), { estado: 'indisponivel' }, JSON.stringify(o));
    assert.deepEqual(r.caixa, []);
  }
});

test('Caixa fora do ar: a franquia aparece, só o bloco dos pagamentos diz «não consegui ler agora»', async () => {
  const { deps } = portas({ caixa: 'erro' });
  const s = achou(await montarSecaoPaciente(deps, entrada()));
  assert.equal(textoDe(s, 'Tratamento'), 'PROTOCOLO 03 MESES, LOMBAR · em andamento');
  assert.equal(s.pagamentos.estado, 'indisponivel');
  assert.match(s.pagamentos.linhas[0]!.texto, /Não consegui ler agora/);
});

test('o log leva só estado e motivo (e a causa do Caixa): nunca telefone, nome nem id; uma chamada por leitura', async () => {
  const casos: Array<[Parameters<typeof portas>[0], Partial<Record<string, unknown>>, Registro1]> = [
    [{ conectada: false }, {}, { estado: 'sem_franquia', motivo: 'unidade_sem_franquia' }],
    [{ achado: { tipo: 'nao_paciente' } }, {}, { estado: 'nao_paciente', motivo: 'indice_sem_paciente' }],
    [{ achado: { tipo: 'indisponivel', motivo: 'velho_ou_vazio' } }, {}, { estado: 'indisponivel', motivo: 'indice_velho_ou_vazio' }],
    [{ achado: { tipo: 'indisponivel' } }, {}, { estado: 'indisponivel', motivo: 'indice_indisponivel' }],
    [{ fichas: { 501: null } }, {}, { estado: 'indisponivel', motivo: 'ficha_nao_veio' }],
    [{ fichas: { 501: 'erro' } }, {}, { estado: 'indisponivel', motivo: 'ficha_erro' }],
    [{ fichas: { 501: ficha({ whatsapp: '5511988880001' }) }, porNome: [] }, {}, { estado: 'nao_conferido', motivo: 'telefone_do_cadastro_difere' }],
    [{ fichas: { 501: ficha({ whatsapp: null }) }, porNome: [] }, {}, { estado: 'nao_conferido', motivo: 'cadastro_sem_telefone' }],
    [{ fichas: { 501: ficha({ whatsapp: '988880001' }) }, porNome: [] }, {}, { estado: 'nao_conferido', motivo: 'cadastro_sem_ddd' }],
    [{ porNome: [{ idClient: 501, nome: 'Bia das Flores Cardoso', whatsapp: '5591988880001' }, { idClient: 777, nome: 'Lia Cardoso', whatsapp: '5591988880001' }] }, {}, { estado: 'varios', motivo: 'varios_cadastros' }],
    [{ caixa: 'erro' }, {}, { estado: 'achou', motivo: 'achado_conferido', conferido: true, caixaLeitura: 'erro' }],
  ];
  for (const [o, , esperado] of casos) {
    const { deps, r } = portas(o);
    await montarSecaoPaciente(deps, entrada());
    assert.deepEqual(r.log, [esperado], JSON.stringify(o));
    const texto = JSON.stringify(r.log);
    assert.ok(!/8888|Bia|Cardoso|Lia|501|777/.test(texto), 'o log não leva telefone, nome nem id');
  }
  const { deps, r } = portas();
  await montarSecaoPaciente(deps, entrada({ telefone: null }));
  assert.deepEqual(r.log, [{ estado: 'sem_telefone', motivo: 'telefone_curto_ou_ausente' }]);
  // o registro que falha nunca derruba a resposta
  const { deps: d2 } = portas();
  achou(await montarSecaoPaciente({ ...d2, registrar: () => { throw new Error('log fora do ar'); } }, entrada()));
  assert.equal(causaDoErro(new Error('timeout de 6000 ms')), 'timeout');
  assert.equal(causaDoErro(new Error('GET /clients?name=Fulana deu 500')), 'erro');
});

test('o Caixa é perguntado pelo ID do cadastro da franquia, nunca pelo nome nem pelo telefone', async () => {
  const { deps, r } = portas();
  await montarSecaoPaciente(deps, entrada());
  assert.deepEqual(r.caixa, [501]);
});

// ── textos ────────────────────────────────────────────────────────────────────────────────

test('data por extenso no fuso da clínica (não no do servidor)', () => {
  assert.equal(quandoPorExtenso('2026-12-10T11:30:00Z', 'America/Belem'), 'qui 10/12 às 08:30');
  assert.equal(quandoPorExtenso('2026-12-10T02:30:00Z', 'America/Belem'), 'qua 09/12 às 23:30'); // a virada do dia vale no fuso da clínica
  assert.equal(quandoPorExtenso(null, 'America/Belem'), null);
  assert.equal(quandoPorExtenso('lixo', 'America/Belem'), null);
});

test('dinheiro em reais, com vírgula e milhar', () => {
  assert.equal(reais(1400), 'R$ 1.400,00');
  assert.equal(reais(0.5), 'R$ 0,50');
});

test('pagamentos: até 3, data dd/mm, valor, forma e motivo; só o 1º leva o título; forma e motivo desconhecidos não viram lixo', () => {
  const linhas = linhasDoCaixa({
    pagamentos: [
      { data: '2026-11-10', valor: 1400, forma: 'dinheiro', categoria: 'recebimento_tratamento' },
      { data: '2026-10-01', valor: 100, forma: 'pix', categoria: 'consulta' },
      { data: '2026-03-03', valor: 200, forma: 'cartao_x', categoria: 'outra_sai' },
      { data: '2026-03-01', valor: 1, forma: 'pix', categoria: 'consulta' },
    ],
    abertos: { quantidade: 0, vencidos: 0, valor: 0 },
  });
  assert.deepEqual(linhas.map((l) => l.rotulo), ['Últimos pagamentos', '', '', 'Boletos em aberto']);
  assert.equal(linhas[0]!.texto, '10/11 · R$ 1.400,00 · Dinheiro · Parcela do tratamento');
  assert.equal(linhas[2]!.texto, '03/03 · R$ 200,00 · cartao_x');
});

test('boletos em aberto aparecem em destaque, com os vencidos; sem eles diz «Nenhum»; sem pagamento diz isso em palavras', () => {
  const a = linhasDoCaixa({ pagamentos: [], abertos: { quantidade: 2, vencidos: 1, valor: 800 } });
  assert.equal(a[0]!.texto, 'Nenhum pagamento ligado ao cadastro no Caixa');
  assert.deepEqual(a[1], { rotulo: 'Boletos em aberto', texto: '2 boletos · R$ 800,00 · 1 vencido', tom: 'atencao' });
  assert.equal(linhasDoCaixa({ pagamentos: [], abertos: { quantidade: 0, vencidos: 0, valor: 0 } })[1]!.texto, 'Nenhum');
});

test('a ficha vira linhas sem inventar o que a franquia não diz (nem total de sessões nem data de alta)', () => {
  const l = linhasDaFicha(ficha(), AGORA, FUSO);
  assert.deepEqual(l.map((x) => x.rotulo), ['Próximo atendimento', 'Último atendimento', 'Tratamento', 'Sessões']);
  assert.ok(!l.some((x) => /de \d+ sess/i.test(x.texto)));
});

test('o resultado nunca carrega telefone, CPF nem id da franquia', async () => {
  const { deps } = portas();
  const s = JSON.stringify(await montarSecaoPaciente(deps, entrada()));
  assert.ok(!s.includes('5591988880001'));
  assert.ok(!/idClient|whatsapp|cpf/i.test(s));
});
