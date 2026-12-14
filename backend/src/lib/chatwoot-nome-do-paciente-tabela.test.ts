/**
 * A tabela do sênior (40 conversas) como teste: cada linha é uma conversa e o nome que a rede de segurança deve achar (null = não grava).
 * Só nomes fictícios. Na dúvida, não grava.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { nomeProvisorio, nomeQueOPacienteDisse } from './chatwoot-nome-do-paciente.js';

type Fala = { role: 'user' | 'assistant'; content: string };
const u = (content: string): Fala => ({ role: 'user', content });
const a = (content: string): Fala => ({ role: 'assistant', content });
const Q = a('Oi! Sou a Sofia. Como posso te chamar?');
const QN = a('Me passa seu nome completo, por favor?');
const QG = a('Qual o nome completo?');

type Linha = [string, string | null, Fala[]];
const L: Linha[] = [
  // os 4 pontos de antes
  ['mãe → «qual o nome dela?»', null, [u('é para a minha mãe'), a('Qual o nome dela?'), u('Maria Souza'), a('Prazer, Maria!')]],
  ['quem vai se consultar', null, [a('Qual o nome completo de quem vai se consultar?'), u('José Pereira'), a('Perfeito, José!')]],
  ...['Ana, minha irmã', 'Joana Lima, minha avó', 'João Silva, meu esposo', 'Carla, minha sobrinha', 'Pedro. é pra ele'].map((s): Linha => [s, null, [Q, u(s)]]),
  ...['meu nome é complicado de escrever', 'o que me chamo atenção foi o preço', 'não me chamo Maria', 'pode me chamar de Gordinho', 'pode me chamar de Nega'].map((s): Linha => [s, null, [u(s)]]),
  // «Me chamo X» sem pergunta e nome fora da lista: não grava; com a pergunta e o nome na lista, grava
  ['normal, na lista', 'Francisca', [Q, u('Francisca')]],
  ['«me chamo X Y» sem pergunta e fora da lista (decisão: na dúvida não grava)', null, [u('me chamo Belarmino Quintela')]],
  // trio: casos bons
  ['nome raro, só o nome', 'Wanderklebson', [Q, u('Wanderklebson'), a('Prazer, Wanderklebson! Onde dói?')]],
  ['nome raro, «me chamo»', 'Jucicleide', [Q, u('me chamo Jucicleide'), a('Prazer, Jucicleide!')]],
  ['raro sem a Sofia chamar pelo nome', null, [Q, u('Wanderklebson'), a('Certo! Onde dói?')]],
  // parente sem «minha/meu» ou sem «é»
  ['pra uma amiga; nome completo', null, [u('quero marcar pra uma amiga'), QG, u('Maria Souza'), a('Prazer, Maria!')]],
  ['para o seu José', null, [u('queria agendar para o seu José'), QG, u('José Pereira'), a('Perfeito, José!')]],
  ['marcar pro papai', null, [u('quero marcar pro papai'), QG, u('José Pereira'), a('Perfeito, José!')]],
  ['consulta pra mãe', null, [u('consulta pra mãe'), QG, u('Maria Souza'), a('Prazer, Maria!')]],
  ['não é pra mim, é pra minha esposa', null, [u('não é pra mim, é pra minha esposa'), QN, u('Maria Souza'), a('Prazer, Maria!')]],
  ['nome do paciente?', null, [a('Qual o nome do paciente?'), u('Maria Souza'), a('Prazer, Maria!')]],
  ['nome da pessoa que será atendida', null, [a('Qual o nome completo da pessoa que será atendida?'), u('Maria Souza'), a('Prazer, Maria!')]],
  ['nome de quem será atendido', null, [a('Me passa o nome completo de quem será atendido?'), u('Maria Souza'), a('Anotado, Maria!')]],
  ['«nome completo?» sozinho não conta', null, [QG, u('Wanderklebson Pereira'), a('Prazer, Wanderklebson!')]],
  ['sou o filho da Maria', null, [Q, u('sou o filho da Maria'), a('Prazer, Maria!')]],
  ['filho da…, depois só o nome raro', null, [Q, u('sou filho da Deuzuíta'), a('Como posso te chamar?'), u('Deuzuíta'), a('Prazer, Deuzuíta!')]],
  ['parente DEPOIS do nome (decisão: na dúvida não grava)', null, [Q, u('Carlos'), a('Prazer, Carlos!'), u('é pra minha mãe')]],
  ['«esse é o nome da minha mãe»', null, [Q, u('Deuzuíta'), a('Prazer, Deuzuíta!'), u('esse é o nome da minha mãe')]],
  ['«p/ mãe»', null, [u('consulta p/ mãe'), QG, u('Maria Souza'), a('Prazer, Maria!')]],
  ['«do meu bisavô»', null, [u('o nome do meu bisavô é Belarmino'), a('Como posso te chamar?'), u('Belarmino'), a('Prazer, Belarmino!')]],
  ['«Certo, X» não é tratamento direto', null, [Q, u('Wanderklebson'), a('Certo, Wanderklebson! Onde dói?')]],
  ['«Perfeito, X» não é tratamento direto', null, [Q, u('Wanderklebson'), a('Perfeito, Wanderklebson!')]],
  ['«Show, X» não é tratamento direto', null, [Q, u('Wanderklebson'), a('Show, Wanderklebson!')]],
  // duas pessoas
  ['dois nomes', null, [Q, u('Ana'), a('Prazer, Ana!'), u('meu nome é Carlos')]],
  ['Ana e Pedro', null, [Q, u('Ana e Pedro'), a('Prazer, Ana e Pedro!')]],
  // trio: palavra comum que a Sofia repete (nenhuma é tratamento direto por nome, e todas estão na lista de bloqueio)
  ...(
    [
      ['Parauapebas', 'Parauapebas, ótimo! A clínica fica no centro.'],
      ['Unimed', 'A Unimed nós não atendemos, mas temos particular.'],
      ['Instagram', 'Que bom que veio pelo Instagram!'],
      ['Pilates', 'O Pilates faz parte do tratamento.'],
      ['Amanhã cedo', 'Amanhã cedo temos 8h e 9h.'],
      ['Urgente', 'Entendi que é urgente, vou te ajudar.'],
      ['Escoliose', 'Escoliose tem tratamento sim.'],
      ['Informações', 'Claro, informações sobre a consulta:'],
      ['Endereço', 'O endereço é Rua X.'],
      ['Valores', 'Os valores são a partir de...'],
      ['Agendamento', 'Para o agendamento preciso do seu nome.'],
      ['Horários', 'Temos estes horários:'],
      ['Segunda', 'Segunda temos 9h.'],
      ['Gordinho', 'Prazer, Gordinho!'],
      ['Nega', 'Prazer, Nega!'],
      ['Doutor Hérnia', 'Aqui é da Doutor Hérnia!'],
      ['Dra Michele', 'A Dra. Michele atende às 9h.'],
      ['Fisioterapeuta', 'A fisioterapeuta atende às 9h.'],
      ['Ciático', 'O ciático costuma...'],
      ['Prefeitura', 'Da prefeitura, certo!'],
    ] as const
  ).map(([x, r]): Linha => [`«${x}» / «${r}»`, null, [Q, u(x), a(r)]]),
  // tratamento direto e «Dra./Dr. X» nunca valem
  ['«Olá, Dra. Wanderklebson»', null, [Q, u('Wanderklebson'), a('Olá, Dra. Wanderklebson! Como posso ajudar?')]],
  ['«X,» solto no começo', null, [Q, u('Wanderklebson'), a('Wanderklebson, tudo bem? Como posso ajudar?')]],
  ['«Oi, X» vale', 'Wanderklebson', [Q, u('Wanderklebson'), a('Oi, Wanderklebson! Como posso ajudar?')]],
  ['«Obrigada, X» vale', 'Jucicleide', [Q, u('Jucicleide'), a('Obrigada, Jucicleide! Onde dói?')]],
  ['«Bem-vinda, X» vale', 'Jucicleide', [Q, u('meu nome é Jucicleide'), a('Bem-vinda, Jucicleide!')]],
];

for (const [nome, esperado, falas] of L) {
  test(`tabela do sênior: ${nome}`, () => assert.equal(nomeQueOPacienteDisse(falas), esperado));
}

test('tabela do sênior: nome com telefone junto nunca é provisório; «.» e emoji são', () => {
  for (const n of ['Maria 94999990000', 'João Silva (94) 99999-0000', 'Ana 99990000']) assert.equal(nomeProvisorio(n, '+5594999990000'), false, n);
  for (const n of ['.', '🙂', '']) assert.equal(nomeProvisorio(n, ''), true, n);
});
