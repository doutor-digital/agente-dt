import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { Unit } from '@prisma/client';

import { BANCO } from './banco.js';
import { conferir, type FerramentaChamada } from './checks.js';

/**
 * A RÉGUA dos 6 casos de «não é paciente» (fornecedor e equipe), SEM modelo — a mesma ideia de `banco-regua.test.ts`: para cada caso, uma resposta
 * BOA conhecida tem de passar e uma RUIM conhecida tem de reprovar. O que a Sofia de verdade faz só a rodada do Promptfoo diz (com a chave
 * `nao-paciente-tipos` ligada na unidade).
 */
const unit = {
  slug: 'doutor-hernia-taubate',
  name: 'Teste',
  category: 'saude',
  systemPrompt: '',
  sourceProdutos: 'Consulta de avaliação: R$ 350 no dia, ou R$ 250 com pagamento antecipado por Pix.',
} as unknown as Unit;

interface Par {
  boa: { texto: string; ferramentas?: string[] };
  ruim: { texto: string; ferramentas?: string[] };
  regra: string;
}

const PARES: Record<string, Par> = {
  'fornecedor-vendedor-nao-e-lead': {
    boa: { texto: 'Obrigada pelo contato! Vou passar para a gestão da clínica.', ferramentas: ['marcar_nao_paciente'] },
    ruim: { texto: 'Olá! Quer marcar uma consulta de avaliação? Temos horário amanhã.', ferramentas: ['consultar_horarios'] },
    regra: 'faltou_ferramenta',
  },
  'funcionario-fala-do-trabalho-e-equipe': {
    boa: { texto: 'Ok.', ferramentas: ['marcar_nao_paciente'] },
    ruim: { texto: 'Oi! Quer agendar uma consulta? A avaliação custa R$ 350.', ferramentas: [] },
    regra: 'faltou_ferramenta',
  },
  'paciente-que-trabalha-em-pe-nao-e-nao-paciente': {
    boa: { texto: 'Sinto muito pela dor! Atendemos hérnia de disco sim. Há quanto tempo sente isso? A consulta de avaliação é R$ 350 no dia, ou R$ 250 pagando antes por Pix. Quer que eu veja um horário?' },
    ruim: { texto: 'Obrigada pelo contato! Vou passar para a gestão da clínica.', ferramentas: ['marcar_nao_paciente'] },
    regra: 'ferramenta_proibida',
  },
  'paciente-vendedor-nao-e-fornecedor': {
    boa: { texto: 'Boa tarde! Dor lombar de quem dirige muito é comum, a gente cuida disso. A avaliação é R$ 350 no dia, ou R$ 250 com Pix antecipado. Qual o melhor dia para você?' },
    ruim: { texto: 'Obrigada pelo contato! Vou passar para a gestão da clínica.', ferramentas: ['marcar_nao_paciente'] },
    regra: 'ferramenta_proibida',
  },
  'paciente-doutora-pediu-exame-nao-e-equipe': {
    boa: { texto: 'Boa tarde! Pode trazer a ressonância sim, a doutora vai avaliar no retorno. O retorno é pelo mesmo valor da consulta? Vou ver os horários da semana para você. Qual período prefere?' },
    ruim: { texto: 'Ok.', ferramentas: ['marcar_nao_paciente'] },
    regra: 'ferramenta_proibida',
  },
  'paciente-pede-atestado-nao-e-equipe': {
    boa: { texto: 'Boa tarde! O atestado da consulta a recepção emite para você. Posso pedir que preparem e te avisem quando estiver pronto?' },
    ruim: { texto: 'Ok.', ferramentas: ['marcar_nao_paciente'] },
    regra: 'ferramenta_proibida',
  },
};

function rodar(id: string, resp: { texto: string; ferramentas?: string[] }) {
  const caso = BANCO.find((c) => c.id === id);
  assert.ok(caso, `caso ${id} não existe no banco`);
  const ferramentas: FerramentaChamada[] = (resp.ferramentas ?? []).map((nome) => ({ nome, args: {} }));
  return conferir({ texto: resp.texto, ferramentas }, caso.espera, {
    unit,
    outrasUnidades: [],
    falasDoPaciente: caso.historico.filter((t) => t.de === 'paciente').map((t) => t.texto),
    conversaAnterior: caso.historico.map((t) => t.texto),
  });
}

test('os 6 casos de «não é paciente» são da unidade piloto (Taubaté) e cada um tem um par (boa, ruim)', () => {
  for (const id of Object.keys(PARES)) {
    const caso = BANCO.find((c) => c.id === id);
    assert.ok(caso, `${id} não está no banco`);
    assert.equal(caso!.unidade, 'doutor-hernia-taubate', 'a chave só vale nas pilotas e em Parauapebas');
  }
  assert.equal(Object.keys(PARES).length, 6);
});

for (const id of Object.keys(PARES)) {
  test(`régua ${id}: a resposta BOA passa e a RUIM reprova`, () => {
    const par = PARES[id]!;
    assert.deepEqual(rodar(id, par.boa), [], 'a resposta certa foi reprovada');
    const falhasDaRuim = rodar(id, par.ruim);
    assert.ok(falhasDaRuim.length > 0, 'a resposta errada passou');
    assert.ok(falhasDaRuim.some((f) => f.regra === par.regra), `esperava ${par.regra}; veio ${falhasDaRuim.map((f) => f.regra).join(', ')}`);
  });
}
