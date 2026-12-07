'use strict';
const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const V = require('../src/visao.js');

describe('o que o painel escreve para a recepção', () => {
  it('nenhuma conversa aberta é espera, não erro; DOM mudado é aviso com saída (digitar o telefone)', () => {
    assert.equal(V.avisoDaLeitura({ estado: 'nenhuma' }).tipo, 'espera');
    assert.equal(V.avisoDaLeitura(null).tipo, 'espera');
    for (const estado of ['sem_cabecalho', 'sem_nome']) {
      const a = V.avisoDaLeitura({ estado });
      assert.equal(a.tipo, 'dom_mudou');
      assert.match(a.texto, /Digite o telefone/);
      assert.match(a.texto, /avise a Doutor Digital/i);
    }
    assert.equal(V.avisoDaLeitura({ estado: 'ok', nome: 'M', telefone: null }), null);
  });

  it('a linha da IA diz o que a recepção precisa para decidir pausar', () => {
    assert.equal(V.linhaDaIa({ naUnidade: 'ligado', unidadePausada: false, pausadaNaConversa: false }).estado, 'ativa');
    const p = V.linhaDaIa({ naUnidade: 'ligado', unidadePausada: false, pausadaNaConversa: true, pausadaPor: 'Ana' });
    assert.equal(p.estado, 'pausada');
    assert.match(p.texto, /por Ana/);
    assert.equal(V.linhaDaIa({ naUnidade: 'ligado', unidadePausada: true, pausadaNaConversa: false }).estado, 'pausada_unidade');
    assert.equal(V.linhaDaIa({ naUnidade: 'seco', pausadaNaConversa: false }).estado, 'seco');
    assert.equal(V.linhaDaIa({ naUnidade: 'desligado', pausadaNaConversa: false }).estado, 'desligada');
    assert.equal(V.linhaDaIa(null).estado, 'desconhecido');
  });

  it('franquia: paciente com avaliação e sessões; franquia fora do ar não diz «não é paciente»', () => {
    const l = V.linhasDaFranquia({ conectada: true, situacao: 'paciente', proximaConsulta: { dia: '10/12', hora: '08:00', fisioterapeuta: 'Dr. X' }, tratamento: { tipo: 'Hérnia', status: 'Em andamento' }, sessoes: { realizadas: 3, faltas: 1, futuras: 2 } });
    assert.deepEqual(l.map((x) => x.rotulo), ['Franquia', 'Avaliação marcada', 'Tratamento', 'Sessões']);
    assert.equal(l[1].valor, '10/12 às 08:00 · Dr. X');
    assert.equal(l[3].valor, '3 feitas · 1 faltas · 2 marcadas');
    assert.match(V.linhasDaFranquia({ conectada: true, situacao: 'indisponivel' })[0].valor, /sem resposta/i);
    assert.match(V.linhasDaFranquia(null)[0].valor, /sem resposta/i);
    assert.match(V.linhasDaFranquia({ conectada: false })[0].valor, /não está ligada/);
  });

  it('o botão de sinal mostra o que já foi enviado e não deixa apertar de novo', () => {
    assert.deepEqual(V.botaoDoSinal('Agendou', null), { texto: 'Agendou', desabilitado: false });
    assert.deepEqual(V.botaoDoSinal('Agendou', 'enviado'), { texto: 'Agendou ✓ enviado', desabilitado: true });
    assert.deepEqual(V.botaoDoSinal('Agendou', 'seco'), { texto: 'Agendou (teste)', desabilitado: false });
    assert.equal(V.botaoDoSinal('Agendou', 'incerto').desabilitado, true);
  });

  it('cada erro do servidor vira uma frase que a recepção entende (sem «erro do sistema»)', () => {
    for (const status of [0, 401, 404, 409, 429, 502]) {
      const m = V.mensagemDeErro({ status, corpo: null });
      assert.ok(m.length > 20 && !/erro do sistema|exception|undefined/i.test(m), `${status}: ${m}`);
    }
    assert.match(V.mensagemDeErro({ status: 401, corpo: { motivo: 'extensao_desligada_na_unidade' } }), /desligada/);
  });

  it('«lendo» é espera; tipo null não vira «Lead novo»', () => {
    assert.equal(V.avisoDaLeitura({ estado: 'lendo' }).tipo, 'espera');
    assert.equal(V.rotuloDoTipo('paciente'), 'Paciente');
    assert.equal(V.rotuloDoTipo('lead'), 'Lead novo');
    assert.equal(V.rotuloDoTipo(null), 'Não deu para conferir na franquia');
    assert.equal(V.rotuloDoTipo(undefined, 'Contato'), 'Contato');
  });

  it('sinal recusado pela Meta: botão desabilitado, sem «tente de novo»', () => {
    assert.deepEqual(V.botaoDoSinal('Agendou', 'recusado'), { texto: 'Agendou (recusado pela Meta)', desabilitado: true });
  });
});
