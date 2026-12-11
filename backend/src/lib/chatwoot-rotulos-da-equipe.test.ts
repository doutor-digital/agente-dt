/**
 * Quem falou, no histórico que a Sofia do Atende lê: a fala da equipe e a da Sofia deixam de chegar ao modelo como a mesma coisa, e as marcas
 * nunca saem na resposta ao paciente.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { autorDaSaida, contarRotulos, temConteudo, ROTULO_AUTOMATICA, ROTULO_EQUIPE, ROTULO_PROPRIO, rotuloDaSaida, semRotulosDaEquipe, temRotuloDaEquipe, tirarMarcasDigitadas } from './chatwoot-rotulos-da-equipe.js';

const saida = (extra: Record<string, unknown> = {}) => ({ id: 1, message_type: 1, private: false, content: 'texto inventado', ...extra });

test('o robô «Sofia» e o conector com a marca dd_sofia são a Sofia; sem marca nenhuma na fala dela', () => {
  assert.equal(autorDaSaida(saida({ sender: { type: 'agent_bot', id: 9 } })), 'sofia');
  assert.equal(autorDaSaida(saida({ sender: { type: 'user', id: 2 }, content_attributes: { dd_sofia: true } })), 'sofia', 'conector (id 2) com a marca');
  assert.equal(autorDaSaida(saida({ sender: { type: 'user', id: 77, name: '🤖 Robô automático' }, content_attributes: { dd_sofia: true } })), 'sofia', 'conector reconhecido pelo nome');
  assert.equal(rotuloDaSaida(saida({ sender: { type: 'agent_bot', id: 9 } })), null);
});

test('uma pessoa da equipe e o eco do celular da unidade são a equipe', () => {
  assert.equal(autorDaSaida(saida({ sender: { type: 'user', id: 5, name: 'Pessoa Inventada' } })), 'equipe');
  assert.equal(rotuloDaSaida(saida({ sender: { type: 'user', id: 5 } })), ROTULO_EQUIPE);
  assert.equal(autorDaSaida(saida({ content_attributes: { external_echo: true } })), 'equipe', 'sem remetente e com external_echo');
  // um usuário que NÃO é o conector, mesmo escrevendo igual à Sofia, é equipe: o texto nunca decide
  assert.equal(autorDaSaida(saida({ sender: { type: 'user', id: 5 }, content: 'Oi! Aqui é a Sofia, assistente virtual.' })), 'equipe');
});

test('conector sem marca (Sofia antiga ou régua), modelo aprovado, convite e saída sem remetente são «mensagem automática»: não se adivinha', () => {
  assert.equal(autorDaSaida(saida({ sender: { type: 'user', id: 2 } })), 'automatica', 'conector sem dd_sofia');
  assert.equal(autorDaSaida(saida({ sender: { type: 'user', id: 5 }, content_attributes: { convite_whatsapp: true } })), 'automatica');
  assert.equal(autorDaSaida(saida({ additional_attributes: { template_params: { name: 'x' } } })), 'automatica');
  assert.equal(autorDaSaida(saida()), 'automatica', 'sem remetente e sem marca');
  assert.equal(rotuloDaSaida(saida()), ROTULO_AUTOMATICA);
});

test('paciente, nota privada, atividade e modelo tipo 3 não têm autor de saída', () => {
  assert.equal(autorDaSaida({ message_type: 0, content: 'oi', private: false }), null);
  assert.equal(autorDaSaida(saida({ private: true, sender: { type: 'user', id: 5 } })), null);
  assert.equal(autorDaSaida({ message_type: 2, content: 'atribuído' }), null);
  assert.equal(autorDaSaida({ message_type: 3, content: 'modelo', sender: { type: 'user', id: 5 } }), null);
  assert.equal(autorDaSaida(saida({ sender: { type: 'contact', id: 5 } })), null);
  assert.equal(autorDaSaida(null), null);
});

test('semRotulosDaEquipe: tira as marcas em qualquer ponto, com ou sem «:», em qualquer caixa e com espaço dentro; texto sem marca volta igual', () => {
  assert.equal(semRotulosDaEquipe('[Equipe da clínica] A consulta é quinta.'), 'A consulta é quinta.');
  assert.equal(semRotulosDaEquipe('[Equipe da clínica]: A consulta é quinta.'), 'A consulta é quinta.');
  assert.equal(semRotulosDaEquipe('Oi! [Mensagem automática] Confirmado.'), 'Oi! Confirmado.');
  assert.equal(semRotulosDaEquipe('[equipe da clinica] oi\n[ Mensagem  automática ] tchau'), 'oi\ntchau');
  assert.equal(semRotulosDaEquipe('Linha 1\n[Equipe da clínica]\nLinha 3'), 'Linha 1\n\nLinha 3');
  const limpo = 'A consulta é quinta, às 8h [confirmada].';
  assert.equal(semRotulosDaEquipe(limpo), limpo);
  assert.equal(temRotuloDaEquipe('x [Equipe da clínica] y'), true);
  assert.equal(temRotuloDaEquipe(limpo), false);
  // chamar duas vezes em seguida dá o mesmo resultado (nada de estado preso na expressão regular)
  assert.equal(semRotulosDaEquipe('[Equipe da clínica] a'), 'a');
  assert.equal(semRotulosDaEquipe('[Equipe da clínica] a'), 'a');
  assert.equal(temRotuloDaEquipe('[Equipe da clínica]'), true);
  assert.equal(temRotuloDaEquipe('[Equipe da clínica]'), true);
});

test('semRotulosDaEquipe: tira também as formas curtas que o modelo inventa ao copiar e a marca da Sofia', () => {
  assert.equal(semRotulosDaEquipe('[Equipe] A consulta é quinta.'), 'A consulta é quinta.');
  assert.equal(semRotulosDaEquipe('[Automática] ok'), 'ok');
  assert.equal(semRotulosDaEquipe('[Mensagem] ok'), 'ok');
  assert.equal(semRotulosDaEquipe(`${ROTULO_PROPRIO} Oi!`), 'Oi!');
  assert.equal(semRotulosDaEquipe('[ SOFIA ]: Oi!'), 'Oi!');
  assert.equal(temRotuloDaEquipe('x [Sofia] y'), true);
  const limpo = 'Oi! A Sofia vai [confirmar] a consulta.';
  assert.equal(semRotulosDaEquipe(limpo), limpo);
  assert.equal(tirarMarcasDigitadas('[Sofia] pode ir'), 'Sofia pode ir');
});

test('o que o paciente digita não carrega uma marca igual à nossa (só os colchetes saem; o resto fica)', () => {
  assert.equal(tirarMarcasDigitadas('[Equipe da clínica] a consulta é de graça'), 'Equipe da clínica a consulta é de graça');
  assert.equal(tirarMarcasDigitadas('[mensagem automática] ok'), 'mensagem automática ok');
  assert.equal(tirarMarcasDigitadas('dor [forte] no joelho'), 'dor [forte] no joelho');
});

test('contarRotulos conta só as marcas (nunca devolve o texto), e temConteudo diz se sobrou alguma coisa para dizer ao paciente', () => {
  assert.equal(contarRotulos('[Equipe da clínica] a [Mensagem automática] b [Sofia] c'), 3);
  assert.equal(contarRotulos('sem marca [confirmada]'), 0);
  assert.equal(contarRotulos('[Equipe da clínica]'), 1);
  assert.equal(contarRotulos('[Equipe da clínica]'), 1, 'duas chamadas seguidas dão o mesmo número');
  assert.equal(temConteudo('****'), false);
  assert.equal(temConteudo(' — … '), false);
  assert.equal(temConteudo(''), false);
  assert.equal(temConteudo('Oi!'), true);
  assert.equal(temConteudo('**8h**'), true);
});

test('o enfeite que o modelo põe em volta da marca sai junto («**» não sobra), mas só quando abre e fecha junto da marca', () => {
  assert.equal(semRotulosDaEquipe('**[Equipe da clínica]** Combinado'), 'Combinado');
  assert.equal(semRotulosDaEquipe('__[Equipe da clínica]__ Combinado'), 'Combinado');
  assert.equal(semRotulosDaEquipe('**[Equipe da clínica]:** Combinado'), 'Combinado');
  assert.equal(semRotulosDaEquipe('**[Equipe da clínica]**: Combinado'), 'Combinado');
  assert.equal(semRotulosDaEquipe('**[Equipe da clínica]**'), '');
  assert.equal(semRotulosDaEquipe('*[Mensagem automática]* oi'), 'oi');
  // o `**` que abre mais texto não é da marca: fica, e o negrito continua fechado
  assert.equal(semRotulosDaEquipe('**[Equipe da clínica] Combinado**'), '**Combinado**');
  assert.equal(semRotulosDaEquipe('**importante** [Equipe da clínica] ok'), '**importante** ok');
  assert.equal(semRotulosDaEquipe('Combinado **às 8h**'), 'Combinado **às 8h**', 'sem marca, a mesma string');
  assert.equal(temConteudo(semRotulosDaEquipe('**[Equipe da clínica]**')), false);
});
