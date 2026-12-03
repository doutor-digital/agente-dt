import test from 'node:test';
import assert from 'node:assert/strict';

// confirmacao-analise.ts importa regras do disparo (que carregam o .env): valores falsos de tamanho válido
for (const [k, v] of Object.entries({
  DATABASE_URL: 'postgresql://x:y@localhost:1/z',
  KOMMO_SUBDOMAIN: 'xxxxxxxxxx',
  KOMMO_ACCESS_TOKEN: 'xxxxxxxxxxxx',
  OPENAI_API_KEY: 'xxxxxxxxxxxx',
  SESSION_JWT_SECRET: 'x'.repeat(40),
})) process.env[k] ??= v;

const A = await import('./confirmacao-analise.js');
const { compararComAMeta } = await import('./disparo/modelo.js');

const CFG = A.CONFIG_POR_UNIDADE['magalhaes-advocacia']!;
const AGORA = new Date('2026-11-30T12:00:00-03:00');

// ── título ─────────────────────────────────────────────────────────────────────────────────────────────────────────

test('título: os formatos reais da agenda', () => {
  assert.deepEqual(A.lerTitulo('Atendimento - Cícero de Souza (Dra Amanda)'), { nome: 'Cícero de Souza', doutor: 'Dra Amanda', modalidade: null, modalidadeIncerta: false });
  assert.deepEqual(A.lerTitulo('Atendimento - Luzilene Mendes Silva ( Dra Amanda)'), { nome: 'Luzilene Mendes Silva', doutor: 'Dra Amanda', modalidade: null, modalidadeIncerta: false });
  assert.deepEqual(A.lerTitulo('Atendimento - Alcides Vieira ( Dr Victor)'), { nome: 'Alcides Vieira', doutor: 'Dr Victor', modalidade: null, modalidadeIncerta: false });
  // "Dr." com ponto e espaço antes do parêntese de fechamento
  assert.deepEqual(A.lerTitulo('Atendimento Nayane Batista dos Santos (Dr. Victor )'), { nome: 'Nayane Batista dos Santos', doutor: 'Dr Victor', modalidade: null, modalidadeIncerta: false });
  // modalidade no título, com e sem espaço depois do hífen
  assert.deepEqual(A.lerTitulo('Atendimento Marcelo - remoto (Dr Victor)'), { nome: 'Marcelo', doutor: 'Dr Victor', modalidade: 'online', modalidadeIncerta: false });
  assert.deepEqual(A.lerTitulo('Atendimento Luiz Carlos -remoto (Dra Amanda)'), { nome: 'Luiz Carlos', doutor: 'Dra Amanda', modalidade: 'online', modalidadeIncerta: false });
  assert.deepEqual(A.lerTitulo('Atendimento André Duarte - presencial (Dra Amanda)'), { nome: 'André Duarte', doutor: 'Dra Amanda', modalidade: 'presencial', modalidadeIncerta: false });
  assert.equal(A.lerTitulo('Atendimento Ana - virtual (Dr Victor)')?.modalidade, 'online');
  assert.equal(A.lerTitulo('Atendimento Ana - online (Dr Victor)')?.modalidade, 'online');
  // dúvida NO TÍTULO: não vale como modalidade
  for (const t of ['Atendimento Maria - presencial ou remoto (Dra Amanda)', 'Atendimento Maria - remoto? (Dra Amanda)', 'Atendimento Maria remoto (Dra Amanda)', 'Atendimento Maria - remoto - confirmar (Dra Amanda)', 'Atendimento Maria - remoto - presencial (Dra Amanda)']) {
    const l = A.lerTitulo(t)!;
    assert.equal(l.modalidade, null, t);
    assert.equal(l.modalidadeIncerta, true, t);
  }
  // sem Dr/Dra: nome e nada mais
  assert.equal(A.lerTitulo('Atendimento - Edinaldo')?.doutor, null);
});

test('título que não começa com "Atendimento" não é análise', () => {
  assert.equal(A.lerTitulo('MARIA CARMÉM CÉLIA VIEIRA BARBOSA (Dr. Victor )'), null);
  assert.equal(A.lerTitulo('Agenda Dra Amanda fechada - Congresso Jurídico'), null);
  assert.equal(A.lerTitulo('Laercio Martins ( Dr. Victor)'), null);
  assert.equal(A.lerTitulo('Parabéns!'), null);
  assert.equal(A.lerTitulo(null), null);
});

// ── telefone ───────────────────────────────────────────────────────────────────────────────────────────────────────

test('telefone: o que a equipe digita (DDD + 8 dígitos, sem o nono) vira celular de 13 dígitos', () => {
  assert.deepEqual(A.lerTelefone('remoto \ncontato 63 9274-2179'), { telefone: '5563992742179', recusa: null });
  assert.deepEqual(A.lerTelefone('cliente deseja ver a viabilidade\nremoto \ncontato 63 9236-9493'), { telefone: '5563992369493', recusa: null });
  assert.deepEqual(A.lerTelefone('contato 94 8102-7487\nComo servidor 19/01/1982 até os dias atuais.'), { telefone: '5594981027487', recusa: null });
});

test('telefone: com e sem espaço, parêntese, nono dígito, 55 e linha só com o número', () => {
  for (const t of ['contato (63) 99274-2179', 'contato: 63992742179', 'Contato 63 99274 2179', 'telefone +55 63 99274-2179', 'WhatsApp 5563992742179', '63 9274-2179', '(63) 9274-2179', 'conato 63 9274-2179']) {
    assert.equal(A.lerTelefone(`remoto\n${t}\nnotas`).telefone, '5563992742179', t);
  }
});

test('telefone: sem número, fixo, curto e dois telefones diferentes = recusa, nunca palpite', () => {
  assert.equal(A.lerTelefone('remoto').recusa, 'sem-telefone');
  assert.equal(A.lerTelefone(null).recusa, 'sem-telefone');
  assert.equal(A.lerTelefone('contato 63 3421-1234').recusa, 'telefone-invalido'); // fixo
  assert.equal(A.lerTelefone('contato 63 99274').recusa, 'telefone-invalido'); // curto demais para ser telefone
  assert.equal(A.lerTelefone('contato 99 9274-217').recusa, 'telefone-invalido');
  assert.equal(A.lerTelefone('contato 63 9274-2179\ncontato 63 9111-2222').recusa, 'telefones-diferentes');
  // o mesmo número escrito duas vezes (com e sem nono dígito) é um só
  assert.equal(A.lerTelefone('contato 63 9274-2179\nwhatsapp 63 99274-2179').telefone, '5563992742179');
  // dois números na MESMA linha não passam em silêncio com o primeiro
  assert.equal(A.lerTelefone('Contato: 63 9274-2179 / 63 98888-0000').recusa, 'telefones-diferentes');
  // CPF solto numa linha não vira telefone
  assert.equal(A.lerTelefone('639.123.456-78').recusa, 'sem-telefone');
  assert.equal(A.lerTelefone('contato 639.123.456-78').recusa, 'sem-telefone');
  // telefone da esposa, escrito depois do número: não é "o contato" reconhecível, não arrisca
  assert.equal(A.lerTelefone('63 99274-2179 - contato da esposa').recusa, 'telefone-de-outra-pessoa');
  assert.equal(A.lerTelefone('contato 63 99274-2179 esposa').recusa, 'telefone-de-outra-pessoa');
  for (const t of ['contato 63 9274-2179 (mãe)', 'recado 63 9274-2179', 'contato do filho 63 99274-2179', 'tel do marido: (63) 99274-2179', 'contato 63 99274-2179 vizinha']) assert.equal(A.lerTelefone(t).recusa, 'telefone-de-outra-pessoa', t);
  // "Filho", "Neto", "Júnior", "Sobrinho" logo depois de um nome próprio é SOBRENOME, não parente
  for (const t of ['contato João Pereira Filho 63 99274-2179', 'contato Carlos Neto 63 99274-2179', 'contato Pedro Sobrinho 63 99274-2179', 'telefone José Júnior 63 9274-2179']) assert.equal(A.lerTelefone(t).telefone, '5563992742179', t);
  // rótulo seguido de frase inteira, ou de outro assunto, não é o telefone do cliente
  for (const t of ['Telefone da empresa onde o cliente trabalha 63 99274-2179', 'Contato do advogado anterior 63 99274-2179', 'Fone Filho 63 99274-2179', 'Ligar Filho 63 99274-2179', 'contato do escritório 63 99274-2179']) assert.notEqual(A.lerTelefone(t).telefone, '5563992742179', t);
  for (const t of ['contato Filho 63 99274-2179', 'Filho do Sr. João 63 99274-2179', 'contato do filho 63 99274-2179', 'sobrinha 63 99274-2179']) assert.equal(A.lerTelefone(t).recusa, 'telefone-de-outra-pessoa', t);
  // possessivo antes de Filho/Neto é parentesco, não sobrenome (sênior 3ª rodada)
  for (const t of ['Contato Seu Filho 63 99274-2179', 'contato Meu Neto 63 99274-2179', 'contato Sua Filha 63 99274-2179', 'ligar Para Filho 63 99274-2179']) assert.notEqual(A.lerTelefone(t).telefone, '5563992742179', t);
  // mas o telefone dele numa linha e o da esposa em outra: usa o dele
  assert.equal(A.lerTelefone('contato 63 99274-2179\ncontato 63 98888-0000 esposa').telefone, '5563992742179');
  // "contato" no meio de uma frase não é rótulo
  assert.equal(A.lerTelefone('Manter contato com o cliente sobre o laudo').recusa, 'sem-telefone');
});

// ── modalidade ─────────────────────────────────────────────────────────────────────────────────────────────────────

test('modalidade: linhas soltas "remoto " e "presencial " com espaço e quebra de linha', () => {
  assert.deepEqual(A.lerModalidade('remoto \ncontato 63 9274-2179'), { modalidade: 'online', recusa: null });
  assert.deepEqual(A.lerModalidade('presencial \ncliente com doença\ncontato 63 9205-5295'), { modalidade: 'presencial', recusa: null });
  assert.deepEqual(A.lerModalidade('cliente busca auxílio\r\nRemoto\r\ncontato 63 9273-8744'), { modalidade: 'online', recusa: null });
  assert.equal(A.lerModalidade('Modalidade: presencial').modalidade, 'presencial');
  assert.equal(A.lerModalidade('online').modalidade, 'online');
});

test('modalidade: no meio de frase, pergunta ou alternativa NÃO vale', () => {
  const real = 'filha cadeirante recebia bpc\ncontato 63 9267-4666\nconfirmar com o DR se ele terá disponibilidade de ser remoto\n';
  assert.equal(A.lerModalidade(real).recusa, 'modalidade-incerta');
  assert.equal(A.lerModalidade('presencial ou remoto').recusa, 'modalidade-incerta');
  assert.equal(A.lerModalidade('remoto?').recusa, 'modalidade-incerta');
  assert.equal(A.lerModalidade('remoto - confirmar com o Dr').recusa, 'modalidade-incerta');
  assert.equal(A.lerModalidade('cliente prefere presencial').recusa, 'modalidade-incerta');
  // a linha começa por uma modalidade mas a ressalva ou a outra modalidade vem depois
  assert.equal(A.lerModalidade('remoto, mas pode ser presencial').recusa, 'modalidade-incerta');
  assert.equal(A.lerModalidade('presencial. cliente pediu online').recusa, 'modalidade-incerta');
  assert.equal(A.lerModalidade('remoto - cliente remarcou').recusa, 'modalidade-incerta');
});

test('modalidade: nenhuma = sem-modalidade; as duas em linhas diferentes = ambígua', () => {
  assert.equal(A.lerModalidade('cliente deseja benefício\ncontato 63 9274-2179').recusa, 'sem-modalidade');
  assert.equal(A.lerModalidade('').recusa, 'sem-modalidade');
  assert.equal(A.lerModalidade('remoto\npresencial').recusa, 'modalidade-ambigua');
});

// ── a atividade inteira ────────────────────────────────────────────────────────────────────────────────────────────

function atividade(over: Partial<import('./confirmacao-analise.js').AtividadeBruta> = {}) {
  return {
    id: 1642,
    type: 'Event',
    title: 'Atendimento - Luzilene Mendes Silva ( Dra Amanda)',
    description: 'cliente deseja ver a viabilidade de um benefício devido hérnia de disco\nremoto \ncontato 63 9236-9493',
    completed: false,
    all_day: false,
    start: '2026-12-02T14:00:00.000-03:00',
    created_at: '2026-11-30T10:00:00.000-03:00',
    updated_at: '2026-11-30T10:00:00.000-03:00',
    ...over,
  };
}

test('atividade real: Event marcado pela equipe vira análise pronta para confirmar', () => {
  const l = A.lerAtividade(atividade(), AGORA);
  assert.equal(l.tipo, 'analise');
  if (l.tipo !== 'analise') return;
  assert.deepEqual(l.analise.recusas, []);
  assert.equal(l.analise.telefone, '5563992369493');
  assert.equal(l.analise.chave, '6392369493');
  assert.equal(l.analise.modalidade, 'online');
  assert.equal(l.analise.doutor, 'Dra Amanda');
  assert.equal(l.analise.epoch, Date.parse('2026-12-02T14:00:00-03:00') / 1000);
});

test('atividade: Task também vale (a equipe passou a marcar assim); modalidade vinda do título', () => {
  const l = A.lerAtividade(atividade({ type: 'Task', title: 'Atendimento Marcelo - remoto (Dr Victor)', description: '63 9274-2179\nCliente de Nova Olinda.' }), AGORA);
  assert.equal(l.tipo === 'analise' && l.analise.recusas.length, 0);
  assert.equal(l.tipo === 'analise' && l.analise.modalidade, 'online');
  // título e descrição que se contradizem: não envia
  const c = A.lerAtividade(atividade({ title: 'Atendimento Ana - presencial (Dr Victor)', description: 'remoto\ncontato 63 9274-2179' }), AGORA);
  assert.deepEqual(c.tipo === 'analise' && c.analise.recusas, ['modalidade-ambigua']);
  assert.equal(c.tipo === 'analise' && c.analise.modalidade, null);
});

test('modalidade: título e descrição — a dúvida vale nos dois e o título só entra quando a descrição não diz nenhuma', () => {
  const rec = (title: string, description: string) => {
    const l = A.lerAtividade(atividade({ title, description }), AGORA);
    assert.equal(l.tipo, 'analise');
    return l.tipo === 'analise' ? { recusas: l.analise.recusas, modalidade: l.analise.modalidade } : { recusas: [] as string[], modalidade: null };
  };
  const tel = 'contato 63 9274-2179';
  // dúvida no título, descrição muda ou clara: recusa (o endereço errado custa um cliente)
  assert.deepEqual(rec('Atendimento Maria - presencial ou remoto (Dra Amanda)', tel).recusas, ['modalidade-incerta']);
  assert.deepEqual(rec('Atendimento Maria - remoto? (Dra Amanda)', tel).recusas, ['modalidade-incerta']);
  assert.deepEqual(rec('Atendimento Maria - remoto? (Dra Amanda)', `remoto\n${tel}`).recusas, ['modalidade-incerta']);
  // título claro + descrição em dúvida: a descrição fala e não decide, o título não resolve
  assert.deepEqual(rec('Atendimento Maria - presencial (Dra Amanda)', `remoto?\n${tel}`).recusas, ['modalidade-incerta']);
  assert.deepEqual(rec('Atendimento Maria - presencial (Dra Amanda)', `confirmar se prefere remoto\n${tel}`).recusas, ['modalidade-incerta']);
  // título claro + descrição que não fala de modalidade: vale o título
  assert.deepEqual(rec('Atendimento Maria - presencial (Dra Amanda)', tel), { recusas: [], modalidade: 'presencial' });
  // os dois dizendo a mesma coisa: ok; dizendo coisas diferentes: recusa
  assert.deepEqual(rec('Atendimento Maria - remoto (Dra Amanda)', `remoto\n${tel}`), { recusas: [], modalidade: 'online' });
  assert.deepEqual(rec('Atendimento Maria - presencial (Dra Amanda)', `remoto\n${tel}`), { recusas: ['modalidade-ambigua'], modalidade: null });
});

test('título cancelado: ignorado em silêncio (só log)', () => {
  for (const c of [{ title: 'CANCELADO - Atendimento - Maria (Dra Amanda)' }, { title: 'Atendimento Maria (Dra Amanda) cancelada' }]) {
    const l = A.lerAtividade(atividade(c), AGORA);
    assert.equal(l.tipo, 'ignorar', JSON.stringify(c));
    assert.equal(l.tipo === 'ignorar' && l.registrar, true);
  }
});

test('descrição que fala em cancelamento/falta: NÃO envia e vira aviso (nada de silêncio)', () => {
  for (const d of [
    'NÃO COMPARECEU\nremoto\ncontato 63 9274-2179',
    'cliente cancelou\nremoto\ncontato 63 9274-2179',
    'cliente desmarcou\nremoto\ncontato 63 9274-2179',
    'teve o BPC cancelado pelo INSS\nremoto\ncontato 63 9274-2179',
    'remoto\ncontato 63 9274-2179\nDesmarcado a pedido',
  ]) {
    const l = A.lerAtividade(atividade({ description: d }), AGORA);
    assert.equal(l.tipo, 'analise', d);
    assert.deepEqual(l.tipo === 'analise' && l.analise.recusas, ['cancelamento-na-descricao'], d);
    assert.equal(l.tipo === 'analise' && l.analise.telefone, null);
  }
  // negado não é cancelamento
  for (const d of ['cliente confirmou, não cancelou\nremoto\ncontato 63 9274-2179', 'nao desmarcou\nremoto\ncontato 63 9274-2179']) assert.deepEqual(A.lerAtividade(atividade({ description: d }), AGORA).tipo === 'analise' && (A.lerAtividade(atividade({ description: d }), AGORA) as { analise: { recusas: string[] } }).analise.recusas, [], d);
});

test('nome: o primeiro nome do título tem de bater com o do cartão ou do contato', () => {
  assert.equal(A.nomeBate('Luzilene Mendes Silva', ['Luzilene Mendes']), true);
  assert.equal(A.nomeBate('Luzilene Mendes Silva', ['Lead #123', 'luzilene']), true, 'basta o contato bater');
  assert.equal(A.nomeBate('Maria de Jesus', ['Ana Maria Souza']), false, 'só o PRIMEIRO nome de cada lado: nome do meio não conta');
  assert.equal(A.nomeBate('Ana Souza', ['Ana Maria Souza']), true);
  assert.equal(A.nomeBate('Luzilene Silva', ['Lead #1', 'Maria Luzilene']), false);
  assert.equal(A.nomeBate('Maria Souza', ['Mariana Souza']), false, 'a filha no telefone da mãe: prefixo NÃO vale');
  assert.equal(A.nomeBate('Daniel', ['Daniela']), false);
  assert.equal(A.nomeBate('Dani Costa', ['Daniela Costa']), false, 'apelido cai no aviso do grupo, onde a equipe resolve');
  assert.equal(A.nomeBate('Ângela Reis', ['Angela']), true, 'sem acento');
  assert.equal(A.nomeBate('Yasmim Barbosa', ['Maria Carmen Célia Vieira Barbosa']), false, 'filha no telefone da mãe');
  assert.equal(A.nomeBate('Maria Silva', ['Lead #123']), false);
  assert.equal(A.nomeBate('Maria Silva', []), false);
  assert.equal(A.nomeBate('', ['Maria']), false);
  assert.equal(A.nomeBate('Jo Silva', ['Joana']), false);
});

test('atividade: o que NÃO é análise ou não vale mais é ignorado em silêncio', () => {
  const ignorada = (over: Parameters<typeof atividade>[0], opc?: Parameters<typeof A.lerAtividade>[2]) => A.lerAtividade(atividade(over), AGORA, opc).tipo === 'ignorar';
  assert.ok(ignorada({ type: 'Meeting' }));
  assert.ok(ignorada({ title: 'MARIA CARMÉM CÉLIA VIEIRA BARBOSA (Dr. Victor )' }));
  assert.ok(ignorada({ completed: true }));
  assert.ok(ignorada({ archived_at: '2026-11-30T10:00:00.000-03:00' }));
  assert.ok(ignorada({ all_day: true }));
  assert.ok(ignorada({ start: null }));
  assert.ok(ignorada({ start: 'lixo' }));
  assert.ok(ignorada({ start: '2026-11-30T11:59:59.000-03:00' }), 'já passou');
  assert.ok(ignorada({ start: '2026-11-30T12:00:00.000-03:00' }), 'começa agora = já passou');
  assert.ok(!ignorada({ start: '2026-11-30T12:00:01.000-03:00' }));
  // criada e mexida antes da janela de 72 h: não vira rajada quando a automação liga
  assert.ok(ignorada({ created_at: '2026-11-20T10:00:00.000-03:00', updated_at: '2026-11-26T10:00:00.000-03:00' }));
  assert.ok(!ignorada({ created_at: '2026-11-20T10:00:00.000-03:00', updated_at: '2026-11-29T10:00:00.000-03:00' }), 'alterada há menos de 72 h');
  assert.ok(!ignorada({ created_at: '2026-11-20T10:00:00.000-03:00', updated_at: '2026-11-26T10:00:00.000-03:00' }, { janelaHoras: 200 }));
});

test('atividade: sem telefone ou sem modalidade volta com o motivo, não é ignorada', () => {
  const l = A.lerAtividade(atividade({ description: 'cliente deseja benefício' }), AGORA);
  assert.equal(l.tipo, 'analise');
  assert.deepEqual(l.tipo === 'analise' && l.analise.recusas, ['sem-telefone', 'sem-modalidade']);
  assert.equal(l.tipo === 'analise' && l.analise.telefone, null);
});

// ── data, hora, janela ─────────────────────────────────────────────────────────────────────────────────────────────

test('data e hora no formato do modelo', () => {
  assert.deepEqual(A.dataEHora(new Date('2026-12-05T10:00:00-03:00'), CFG.fuso), { data: '05/12 (sábado)', hora: '10h00' });
  assert.deepEqual(A.dataEHora(new Date('2026-12-04T09:30:00-03:00'), CFG.fuso), { data: '04/12 (sexta-feira)', hora: '9h30' });
  // o mesmo instante dito em UTC cai no dia certo do fuso da unidade
  assert.deepEqual(A.dataEHora(new Date('2026-12-02T01:30:00Z'), CFG.fuso), { data: '01/12 (terça-feira)', hora: '22h30' });
});

test('variáveis do modelo: online e presencial com endereço', () => {
  const on = A.lerAtividade(atividade(), AGORA);
  const pres = A.lerAtividade(atividade({ description: 'presencial\ncontato 63 9205-5295' }), AGORA);
  assert.ok(on.tipo === 'analise' && pres.tipo === 'analise');
  if (on.tipo !== 'analise' || pres.tipo !== 'analise') return;
  assert.deepEqual(A.variaveisDoModelo(on.analise, CFG), ['02/12 (quarta-feira)', '14h00', 'Online — a equipe envia o link por aqui']);
  assert.deepEqual(A.variaveisDoModelo(pres.analise, CFG), ['02/12 (quarta-feira)', '14h00', 'Presencial — Rua Ademar Vicente Ferreira, 540, Setor Noroeste, Araguaína-TO']);
  assert.throws(() => A.variaveisDoModelo({ inicio: new Date(), modalidade: null }, CFG));
});

test('janela de envio: 8h às 20h no fuso da unidade (20h em ponto já é fora)', () => {
  const em = (iso: string) => A.dentroDaJanelaDeEnvio(new Date(iso), CFG.fuso);
  assert.equal(em('2026-11-30T07:59:00-03:00'), false);
  assert.equal(em('2026-11-30T08:00:00-03:00'), true);
  assert.equal(em('2026-11-30T19:59:00-03:00'), true);
  assert.equal(em('2026-11-30T20:00:00-03:00'), false);
  assert.equal(em('2026-11-30T23:30:00-03:00'), false);
  assert.equal(em('2026-11-30T11:00:00Z'), true, '11h UTC = 8h em Araguaína');
  assert.equal(em('2026-11-30T10:59:00Z'), false);
});

// ── etapa do cartão ────────────────────────────────────────────────────────────────────────────────────────────────

const STATUSES = [
  { id: 108260495, sort: 10 }, // leads de entrada
  { id: 108260499, sort: 20 },
  { id: 108260503, sort: 30 },
  { id: 108260507, sort: 40 },
  { id: 108260511, sort: 50 },
  { id: 108260515, sort: 60 },
  { id: 108260519, sort: 70 },
  { id: 142, sort: 10000 },
  { id: 143, sort: 11000 },
];

test('etapa: só avança quem está ANTES de "4 - Análise agendada"; nunca regride', () => {
  const alvo = CFG.etapaAnaliseId;
  for (const antes of [108260495, 108260499, 108260503, 108260507]) assert.equal(A.etapaPodeAvancar(antes, STATUSES, alvo), true, String(antes));
  assert.equal(A.etapaPodeAvancar(108260511, STATUSES, alvo), false, 'já está nela');
  for (const depois of [108260515, 108260519, 142, 143]) assert.equal(A.etapaPodeAvancar(depois, STATUSES, alvo), false, String(depois));
  assert.equal(A.etapaPodeAvancar(999, STATUSES, alvo), false, 'etapa desconhecida: não mexe');
  assert.equal(A.etapaPodeAvancar(108260499, STATUSES.slice(0, 3), alvo), false, 'destino fora do funil: não mexe');
  // a ordem vem do `sort`, não da posição na lista
  assert.equal(A.etapaPodeAvancar(108260507, [...STATUSES].reverse(), alvo), true);
});

test('etapa: "já passou da análise" = Compareceu e Contrato assinado (e só)', () => {
  const alvo = CFG.etapaAnaliseId;
  assert.equal(A.etapaJaPassou(108260515, STATUSES, alvo), true);
  assert.equal(A.etapaJaPassou(108260519, STATUSES, alvo), true);
  assert.equal(A.etapaJaPassou(108260511, STATUSES, alvo), false, 'remarcação: segue na etapa');
  assert.equal(A.etapaJaPassou(108260503, STATUSES, alvo), false);
  assert.equal(A.etapaJaPassou(142, STATUSES, alvo), false, 'ganho/perdido nem entram: cartão fechado não é "aberto"');
});

// ── textos ─────────────────────────────────────────────────────────────────────────────────────────────────────────

function analise(over: Partial<import('./confirmacao-analise.js').AnaliseLida> = {}): import('./confirmacao-analise.js').AnaliseLida {
  return {
    id: 1642,
    inicio: new Date('2026-12-02T14:00:00-03:00'),
    epoch: 0,
    nome: 'Luzilene Mendes Silva',
    doutor: 'Dra Amanda',
    telefone: '5563992369493',
    chave: '6392369493',
    modalidade: 'online',
    recusas: [],
    atualizadaEm: 0,
    ...over,
  };
}

test('nota do cartão: o texto combinado', () => {
  assert.equal(
    A.notaEnviada(analise(), CFG),
    '📅 Análise agendada (Tramitação #1642): 02/12 (quarta-feira) 14h00, remoto, Dra Amanda. Confirmação enviada pelo WhatsApp.',
  );
  assert.match(A.notaEnviada(analise({ modalidade: 'presencial' }), CFG, { movido: true, cartoes: 2 }), /presencial, Dra Amanda\. Confirmação enviada pelo WhatsApp\. Cartão movido para «4 - Análise agendada»\. Atenção: este telefone tem 2 cartões abertos/);
  assert.match(A.notaEnviada(analise({ doutor: null }), CFG, { remarcada: true }), /^🔁 Análise REMARCADA .*sem Dr\/Dra no título/);
  assert.match(A.notaNaoEnviada(analise(), CFG, ['sem telefone']), /NÃO enviei a confirmação ao cliente: sem telefone\./);
  // a nota enganosa: para recusa da Meta e envio incerto NÃO se pede para completar a descrição
  for (const tipo of ['incerto', 'recusada'] as const) {
    const n = A.notaNaoEnviada(analise(), CFG, ['a Meta recusou o envio'], tipo);
    assert.ok(!/complete a descri|tento de novo/.test(n), n);
  }
  assert.match(A.notaNaoEnviada(analise(), CFG, [], 'incerto'), /NÃO reenviei.*confira com o cliente/);
  assert.match(A.notaNaoEnviada(analise(), CFG, [], 'recusada'), /Avise o cliente à mão/);
});

test('aviso do grupo: confirmação enviada', () => {
  assert.equal(
    A.avisoDoGrupo(analise(), CFG, { enviada: true }),
    '📅 *Análise agendada* — Luzilene Mendes Silva · 02/12 (quarta-feira) às 14h00 · Online · Dra Amanda\n✅ Confirmação enviada ao cliente pelo WhatsApp',
  );
});

test('aviso do grupo: confirmação NÃO enviada diz o motivo; remarcada diz "remarcada"', () => {
  assert.equal(
    A.avisoDoGrupo(analise({ modalidade: null, telefone: null, chave: null, doutor: 'Dr Victor' }), CFG, { enviada: false, motivos: ['sem telefone', 'sem modalidade (remoto ou presencial)'] }),
    '📅 *Análise agendada* — Luzilene Mendes Silva · 02/12 (quarta-feira) às 14h00 · Modalidade não informada · Dr Victor\n⚠️ Confirmação NÃO enviada: sem telefone; sem modalidade (remoto ou presencial)',
  );
  assert.equal(
    A.avisoDoGrupo(analise({ modalidade: 'presencial' }), CFG, { enviada: true }, true).split('\n')[0],
    '📅 *Análise remarcada* — Luzilene Mendes Silva · 02/12 (quarta-feira) às 14h00 · Presencial · Dra Amanda',
  );
  // sem telefone, sem CPF, sem nada que a agenda não mostre; markup do WhatsApp no nome não quebra o negrito
  const txt = A.avisoDoGrupo(analise({ nome: 'Ana *Maria* _Souza_' }), CFG, { enviada: true });
  assert.ok(!txt.includes('5563') && !txt.includes('9236'));
  assert.ok(txt.includes('Ana Maria Souza'));
});

test('o texto do modelo que temos bate com o que a Meta aprovou (e recusa se mudar)', () => {
  const def = { template: A.MODELO.template, idioma: A.MODELO.idioma, textoModelo: A.MODELO.textoModelo, variaveis: [], cabecalho: null };
  const daMeta = (status: string, text: string) => [{ name: A.MODELO.template, language: 'pt_BR', status, components: [{ type: 'BODY', text }, { type: 'BUTTONS', buttons: [{ type: 'QUICK_REPLY' }] }] }];
  // o corpo exatamente como a Graph API devolveu em 30/11/2026 (escapes unicode da resposta)
  const corpoDaMeta =
    'Parabéns pelo primeiro passo. 👏\nSua consulta com a Magalhães Advocacia foi confirmada com sucesso.\n\nMuitas pessoas passam anos sofrendo com problemas de saúde ou dificuldades com o INSS sem saber que podem ter direitos.\nHoje você já deu um passo importante para entender a sua situação.\n\n📅 Data: {{1}}\n⏰ Horário: {{2}}\n📍 Atendimento: {{3}}\n\nNossa equipe irá analisar seu caso com atenção para verificar quais caminhos podem ser seguidos.\n\nPara garantir seu horário na agenda, responda aqui:\n\n✅ CONFIRMADO\n\nEstamos à disposição para qualquer dúvida.';
  assert.deepEqual(compararComAMeta(def, daMeta('APPROVED', corpoDaMeta)), { ok: true });
  const pendente = compararComAMeta(def, daMeta('PENDING', corpoDaMeta));
  assert.equal(pendente.ok, false);
  assert.match(pendente.ok ? '' : pendente.motivo, /PENDING/);
  assert.equal(compararComAMeta(def, daMeta('APPROVED', corpoDaMeta.replace('Parabéns', 'Olá'))).ok, false, 'texto mudou na Meta');
});

test('01/12 Tramitação 1667: telefone colado do WhatsApp (marcas invisíveis de direção + hífen U+2011) é lido', () => {
  const desc = '‪+55 63 99118‑0930‬\nCaptação Dra Amanda. Bpc do filho indeferido.';
  assert.equal(A.lerTelefone(desc).telefone, '5563991180930');
  assert.equal(A.lerTelefone('contato: (63) 99118–0930').telefone, '5563991180930');
  assert.equal(A.lerTelefone('⁦(63) 99118−0930⁩').telefone, '5563991180930');
  // título com marca invisível na frente continua sendo "Atendimento"
  const t = A.lerTitulo('‪Atendimento- Sheyla Cavalcante Miranda - presencial (Dra Amanda)‬');
  assert.ok(t);
  assert.equal(t!.modalidade, 'presencial');
  // a atividade real de 01/12 inteira: telefone, modalidade e nome
  const l = A.lerAtividade(
    { id: 1667, type: 'Task', title: 'Atendimento- Sheyla Cavalcante Miranda - presencial (Dra Amanda)', description: desc, completed: false, all_day: false, start: '2026-12-01T14:30:00.000-03:00', created_at: '2026-11-30T15:00:00.000-03:00', updated_at: '2026-12-01T08:40:00.000-03:00' },
    new Date('2026-12-01T09:00:00-03:00'),
  );
  assert.equal(l.tipo, 'analise');
  if (l.tipo === 'analise') {
    assert.equal(l.analise.telefone, '5563991180930');
    assert.equal(l.analise.modalidade, 'presencial');
    assert.deepEqual(l.analise.recusas, []);
  }
});

test('aviso do grupo: enviada sem cartão diz que o cliente está sem cartão no Kommo; só cartão perdido diz isso, não «sem cartão»', () => {
  assert.equal(
    A.avisoDoGrupo(analise(), CFG, { enviada: true, semCartao: 'nenhum' }).split('\n')[1],
    '✅ Confirmação enviada ao cliente pelo WhatsApp (cliente sem cartão no Kommo)',
  );
  assert.equal(
    A.avisoDoGrupo(analise(), CFG, { enviada: true, semCartao: 'so-perdido' }).split('\n')[1],
    '✅ Confirmação enviada ao cliente pelo WhatsApp (cliente sem cartão aberto: só tem cartão perdido no Kommo)',
  );
  assert.equal(A.avisoDoGrupo(analise(), CFG, { enviada: true }).split('\n')[1], '✅ Confirmação enviada ao cliente pelo WhatsApp');
});

test('nome claro (confirmar sem cartão): primeiro nome legível, sem número nem "?"', () => {
  assert.equal(A.nomeClaro('Luzilene Mendes Silva'), true);
  assert.equal(A.nomeClaro('Dra Maria'), true);
  for (const duvidoso of ['', '   ', '2ª análise', 'Maria ???', 'Maria 2', null, undefined]) assert.equal(A.nomeClaro(duvidoso), false, String(duvidoso));
});

test('nome claro: título genérico no lugar do nome («Paciente nova», «Retorno») NÃO é nome de ninguém', () => {
  for (const generico of ['Paciente nova', 'paciente Nova', 'Retorno', 'Retorno Maria', 'Cliente', 'Novo cliente', 'Dra Paciente', 'Reunião', 'Análise', 'Consulta Maria', 'Sem nome', 'Lead', 'Esposa do Carlos', 'Filho', 'Mãe', 'Particular', 'Convênio']) {
    assert.equal(A.nomeClaro(generico), false, generico);
  }
  for (const nome of ['Maria Retorno', 'Paula Nova', 'Dra Maria Souza', 'Luzilene Mendes Silva']) assert.equal(A.nomeClaro(nome), true, nome);
  assert.ok(A.NOMES_GENERICOS.has('paciente') && A.NOMES_GENERICOS.has('retorno') && A.NOMES_GENERICOS.has('nova'));
});

test('nome bate: título genérico nunca bate com cartão de mesmo nome genérico (seriam pessoas diferentes)', () => {
  assert.equal(A.nomeBate('Paciente nova', ['Paciente Nova']), false);
  assert.equal(A.nomeBate('Retorno', ['Retorno']), false);
  assert.equal(A.nomeBate('Maria Retorno', ['Maria']), true);
});

test('títulos de tratamento (Dona, Seu, Senhor(a), Doutor(a)) não são o primeiro nome', () => {
  assert.equal(A.nomeBate('Dona Maria Souza', ['Maria']), true);
  assert.equal(A.nomeBate('Seu João', ['João Silva']), true);
  assert.equal(A.nomeBate('Senhora Ana', ['Ana']), true);
  assert.equal(A.nomeBate('Doutor Pedro Lima', ['Pedro']), true);
  assert.equal(A.nomeBate('Doutora Carla', ['Carla Dias']), true);
  assert.equal(A.nomeClaro('Dona Maria'), true);
  assert.equal(A.nomeClaro('Senhor'), false);
  assert.equal(A.nomeClaro('Dona'), false);
});

test('motivo novo: telefone com cartão ganho/de outro funil com outro nome', () => {
  assert.equal(A.motivo('cartao-adiante-outro-nome').texto, 'o telefone tem cartão ganho ou de outro funil com outro nome: confira');
});
