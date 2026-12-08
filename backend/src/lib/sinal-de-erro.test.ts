import test from 'node:test';
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import { acharSinais, anonimizar, casoDeTeste, mascararDados, detectarSinais, JANELA_DO_SINAL_MS, type MensagemDaConversa } from './sinal-de-erro.js';

const T0 = new Date('2026-12-07T12:00:00.000Z').getTime();
const min = (n: number) => new Date(T0 + n * 60_000);
let seq = 0;
const m = (papel: MensagemDaConversa['papel'], quando: number, texto: string): MensagemDaConversa => ({ id: ++seq, papel, em: min(quando), texto });

// ── a lista de frases ────────────────────────────────────────────────────────────────────────────────────────

test('as frases do pedido: cada uma cai na sua categoria', () => {
  const casos: Array<[string, string]> = [
    ['Já fui na consulta ontem', 'ja-fui'],
    ['ja marquei sim', 'ja-marquei'],
    ['Já paguei o pix ontem', 'ja-paguei'],
    ['já cancelei essa consulta', 'ja-cancelei'],
    ['Não sou eu, acho que foi engano', 'nao-sou-eu'],
    ['Quem é? De onde vocês tiraram meu número', 'quem-e'],
    ['esse número errado, não conheço ninguém aí', 'numero-errado'],
    ['De novo essa mensagem?', 'de-novo'],
    ['parem de me mandar mensagem', 'parem'],
    ['já falei isso, já te disse', 'ja-falei'],
    ['eu não marquei nada', 'nao-marquei'],
    ['isso está errado', 'errado'],
  ];
  for (const [texto, categoria] of casos) assert.ok(detectarSinais(texto).includes(categoria as never), `${texto} -> ${categoria}`);
});

test('reaproveita o que o código já tinha: «pediuParaSair» e «já te falei» do radar', () => {
  assert.deepEqual(detectarSinais('SAIR'), ['parem']);
  assert.ok(detectarSinais('Não quero mais receber essas mensagens').includes('parem'));
  assert.ok(detectarSinais('já te passei meu nome duas vezes').includes('ja-falei'));
});

test('as respostas que NÃO são erro: remarcar, cancelar, cortesia, pergunta de endereço, sair do trabalho', () => {
  for (const t of [
    'Pode desmarcar minha sessão de amanhã?',
    'consigo mudar o horário?',
    'quero cancelar a consulta',
    'Ok, obrigada!',
    'tá bom 👍',
    'pode me mandar novamente o endereço?',
    'vou sair do trabalho às 17h e já passo aí',
    'Quem é a doutora que vai me atender?',
    'Que horário vocês têm?',
    'posso marcar de novo para a semana que vem?',
    'Sim, pode confirmar',
    'Bom dia',
    '',
  ]) assert.deepEqual(detectarSinais(t), [], t);
});

test('as categorias achadas nos 30 dias reais: candidato a vaga e resposta automática de outro número', () => {
  assert.ok(detectarSinais('Aonde posso está encaminhando o currículo?').includes('nao-e-paciente'));
  assert.ok(detectarSinais('Esse número é apenas para envio automático de mensagens.').includes('numero-automatico'));
});

// ── a quem o paciente respondeu ──────────────────────────────────────────────────────────────────────────────

test('resposta à Sofia em 20 minutos com «já fui»: é sinal, com minutos e quem foi', () => {
  const a = m('sofia', 0, 'Lembrando da sua consulta amanhã às 14h.');
  const p = m('paciente', 20, 'Já fui ontem');
  const s = acharSinais([p, a]);
  assert.equal(s.length, 1);
  assert.equal(s[0].respostaId, p.id);
  assert.equal(s[0].automaticaId, a.id);
  assert.equal(s[0].automaticaPapel, 'sofia');
  assert.equal(s[0].minutosDepois, 20);
  assert.deepEqual(s[0].categorias, ['ja-fui']);
});

test('resposta à régua (o conector): vale; a regra é achada depois pelo worker, aqui só o papel', () => {
  const s = acharSinais([m('robo', 0, 'Fiquei sem sua resposta…'), m('paciente', 90, 'quem é você?')]);
  assert.equal(s[0].automaticaPapel, 'robo');
});

test('resposta a uma fala de GENTE (inclusive o eco do celular) não é sinal: o alvo é a automação', () => {
  assert.deepEqual(acharSinais([m('humano', 0, 'Oi, tudo bem?'), m('paciente', 5, 'Já fui ontem')]), []);
});

test('a última fala nossa é a que conta: a equipe falou depois da automática, então a resposta é à equipe', () => {
  assert.deepEqual(acharSinais([m('sofia', 0, 'lembrete'), m('humano', 3, 'Oi, aqui é da clínica'), m('paciente', 10, 'já marquei')]), []);
});

test('depois de 48 h já é conversa nova; dentro dos 48 h vale', () => {
  assert.equal(acharSinais([m('sofia', 0, 'x'), m('paciente', JANELA_DO_SINAL_MS / 60_000 + 1, 'já fui')]).length, 0);
  assert.equal(acharSinais([m('sofia', 0, 'x'), m('paciente', JANELA_DO_SINAL_MS / 60_000 - 1, 'já fui')]).length, 1);
});

test('`desde` não relê o que já foi registrado; paciente que fala antes de qualquer fala nossa não é sinal', () => {
  const msgs = [m('paciente', -5, 'quem é?'), m('sofia', 0, 'x'), m('paciente', 10, 'já fui'), m('paciente', 600, 'quem é?')];
  assert.equal(acharSinais(msgs).length, 2);
  assert.equal(acharSinais(msgs, { desde: min(100) }).length, 1);
});

test('cortesia e remarcação a uma automática não geram sinal', () => {
  assert.deepEqual(acharSinais([m('sofia', 0, 'lembrete'), m('paciente', 2, 'ok, obrigada'), m('paciente', 3, 'quero remarcar')]), []);
});

// ── sinal confirmado → caso de teste ─────────────────────────────────────────────────────────────────────────

test('as frases de pergunta que ficaram estreitas ainda pegam o erro de verdade', () => {
  assert.ok(detectarSinais('Quem está falando comigo?').includes('quem-e'));
  assert.ok(detectarSinais('quem é você?').includes('quem-e'));
  assert.ok(detectarSinais('Que consulta?').includes('errado'));
  assert.ok(detectarSinais('de novo?').includes('de-novo'));
  assert.ok(detectarSinais('recebi essa mensagem ontem já').includes('de-novo'));
});

test('falsos positivos do sênior: «não tenho horário», «não marquei ainda, quero marcar», «tá errado não» não são sinal', () => {
  assert.deepEqual(detectarSinais('Não tenho horário de manhã'), []);
  assert.deepEqual(detectarSinais('Não marquei ainda, quero marcar'), []);
  assert.deepEqual(detectarSinais('Tá errado não, pode confirmar'), []);
  assert.deepEqual(detectarSinais('Não está errado, pode confirmar'), []);
  // e o que é sinal de verdade continua sendo
  assert.ok(detectarSinais('Não marquei nada com vocês').includes('nao-marquei'));
  assert.ok(detectarSinais('não tenho nenhuma consulta marcada').includes('nao-marquei'));
  assert.ok(detectarSinais('eu não marquei essa consulta').includes('nao-marquei'));
  assert.ok(detectarSinais('Está errado o horário').includes('errado'));
});

test('anonimizar não come a DATA do erro e não toma «Olá Tudo bem» por nome', () => {
  assert.equal(anonimizar('Sua consulta é 2026-12-10 às 14h, dia 10/12/2026'), 'Sua consulta é 2026-12-10 às 14h, dia 10/12/2026');
  assert.equal(anonimizar('Olá Tudo bem com você?'), 'Olá Tudo bem com você?');
  assert.ok(anonimizar('fone 94991112233').includes('<numero>'));
});

test('anonimizar tira telefone, e-mail, link e o nome depois da saudação', () => {
  const t = anonimizar('Olá, Maria Souza! Seu retorno: (94) 99111-2233, maria@exemplo.com, https://wa.me/5594991112233 . Bom dia, João');
  assert.ok(!/Maria|Souza|João|99111|exemplo\.com|wa\.me/.test(t), t);
  assert.ok(t.includes('<nome>') && t.includes('<numero>') && t.includes('<email>') && t.includes('<link>'));
});

test('mascararDados: nenhum nome vaza nos formatos que a revisão do sênior achou (negrito, vírgula, minúscula, «aqui é a», sobrenome)', () => {
  const casos: Array<[string, string[]]> = [
    ['Olá, *Maria*! Sua consulta é amanhã às 14:30.', ['Maria']],
    ['Olá, _Maria_! Sua consulta', ['Maria']],
    ['Maria, sua consulta foi confirmada.', ['Maria']],
    ['Maria Fernanda, sua consulta foi confirmada.', ['Maria', 'Fernanda']],
    ['Oi, maria! tudo bem?', ['maria']],
    ['oi maria fernanda tudo bem', ['maria', 'fernanda']],
    ['Aqui é a Joana, filha da dona Raimunda.', ['Joana', 'Raimunda']],
    ['aqui é a joana', ['joana']],
    ['Meu nome é Pedro Henrique Alves', ['Pedro', 'Henrique', 'Alves']],
    ['Oi Maria Fernanda da Silva, tudo bem?', ['Maria', 'Fernanda', 'Silva']],
    ['Olá, JOSÉ CARLOS! Sua consulta...', ['JOSÉ', 'CARLOS']],
    ['Bom dia, Dona Raimunda! Lembrete da sua sessão.', ['Raimunda']],
    ['Olá, Zuleide de Souza Lima! Tudo bem?', ['Zuleide', 'Souza', 'Lima']],
    ['Boa tarde Dra. Luana, tudo bem?', ['Luana']],
    ['Sou o Carlos Eduardo e queria remarcar', ['Carlos', 'Eduardo']],
    ['Fala com a Ana Paula, mãe do Lucas Gabriel', ['Ana', 'Paula', 'Lucas', 'Gabriel']],
    ['Oi, tudo bem?\nMaria, sua sessão é amanhã.', ['Maria']],
    ['Olá, Álvaro! Sua consulta', ['Álvaro']],
    ['Entendi, Beltrana — isto é só um texto de teste.', ['Beltrana']],
    ['Obrigada, Maria Souza! Até amanhã', ['Maria', 'Souza']],
    ['Olá, Bem-vindo(a) à clínica', []],
  ];
  for (const [entrada, nomes] of casos) {
    const saida = mascararDados(entrada);
    for (const n of nomes) assert.ok(!saida.includes(n), `«${n}» vazou: ${JSON.stringify(entrada)} => ${JSON.stringify(saida)}`);
    if (nomes.length) assert.ok(saida.includes('<nome>'), saida);
  }
});

test('mascararDados: não mascara demais o que o caso de teste precisa mostrar (data, hora, abertura de frase comum)', () => {
  assert.equal(mascararDados('Olá Tudo bem? Aqui é a Sofia.'), 'Olá Tudo bem? Aqui é a Sofia.');
  assert.equal(mascararDados('Amanhã, às 14h, tem sessão.'), 'Amanhã, às 14h, tem sessão.');
  assert.equal(mascararDados('Quarta-feira, dia 10, às 14:30.'), 'Quarta-feira, dia 10, às 14:30.');
  assert.equal(mascararDados('Sim! Combinado, obrigada.'), 'Sim! Combinado, obrigada.');
  assert.equal(mascararDados('Sou de longe, não consigo ir.'), 'Sou de longe, não consigo ir.');
  assert.equal(mascararDados('Bom dia, sua consulta é 2026-12-10 às 14h.'), 'Bom dia, sua consulta é 2026-12-10 às 14h.');
  assert.equal(anonimizar, mascararDados, 'o nome antigo continua exportado');
});

test('mascararDados: telefone COLADO a uma data não escapa («2026-12-08 11999998888»)', () => {
  assert.equal(mascararDados('em 2026-12-08 11999998888 ok'), 'em 2026-12-08 <numero> ok');
  assert.equal(mascararDados('sua consulta é 2026-12-10 14:00'), 'sua consulta é 2026-12-10 14:00');
});

test('casoDeTeste e o endpoint não prometem anonimato: o aviso exige leitura humana', () => {
  // a promessa é «mascarado por regra»; a palavra «anonimizado» não pode voltar a aparecer no que o endpoint devolve
  const fonte = readFileSync(new URL('../controllers/revisao-diaria.controller.ts', import.meta.url), 'utf8');
  assert.ok(/revisaoHumanaObrigatoria:\s*true/.test(fonte));
  assert.ok(!/aviso:\s*'Anonimizado/.test(fonte));
});

test('casoDeTeste: fixture mascarado com a regra e as categorias válidas', () => {
  const c = casoDeTeste({ regra: 'consulta-vespera', automaticaPapel: 'robo', textoAutomatico: 'Olá, Ana! Amanhã às 14h.', textoResposta: 'já fui ontem, meu fone 94 99111-2233', categorias: ['ja-fui', 'inventada'] });
  assert.equal(c.regra, 'consulta-vespera');
  assert.deepEqual(c.categorias, ['ja-fui']);
  assert.ok(!c.mensagemAutomatica.includes('Ana') && !c.respostaDoPaciente.includes('99111'));
  assert.equal(c.esperado, 'nao-repetir-este-erro');
  assert.equal(casoDeTeste({ regra: null, automaticaPapel: 'sofia', textoAutomatico: 'a', textoResposta: 'b', categorias: [] }).regra, 'sofia');
});
