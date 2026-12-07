import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { ehDeBastidor, producaoAceitaria, resultadoSimulado, type ContextoDaVolta } from './volta-bastidor.js';

const ctx: ContextoDaVolta = {
  nomesDeCampo: new Set(['registra_queixa', 'registra_regiao_dor', 'salvar_cidade']),
  falasDoPaciente: ['Oi, meu nome é Maria Aparecida', 'onde fica a clínica de vcs?'],
};

describe('volta-bastidor — o que é bastidor e o que a produção aceitaria (o laço está em volta-completa.test.ts)', () => {
  it('registrar_campo (captura unificada) e as ferramentas por regra de campo da UNIDADE são bastidor; não vale prefixo', () => {
    assert.equal(ehDeBastidor('registrar_campo'), true);
    assert.equal(ehDeBastidor('salvar_cidade', ctx.nomesDeCampo), true);
    assert.equal(ehDeBastidor('registra_queixa', ctx.nomesDeCampo), true);
    assert.equal(ehDeBastidor('registra_inventada'), false);
  });

  it('título que a produção RECUSARIA não ganha "OK" (não parece nome, ou nome que o paciente não disse); o que o paciente disse, sim', () => {
    assert.equal(producaoAceitaria({ name: 'atualizar_titulo_lead', args: { nome: 'Ocupado' } }, ctx), false);
    assert.equal(producaoAceitaria({ name: 'atualizar_titulo_lead', args: { nome: 'Joana' } }, ctx), false);
    assert.equal(producaoAceitaria({ name: 'atualizar_titulo_lead', args: {} }, ctx), false);
    assert.equal(producaoAceitaria({ name: 'atualizar_titulo_lead', args: { nome: 'Maria' } }, ctx), true);
  });

  it('mover para ganho/perdido (142/143) a produção recusa; etapa de verdade passa', () => {
    for (const statusId of [142, 143]) assert.equal(producaoAceitaria({ name: 'mover_etapa', args: { statusId } }, ctx), false);
    assert.equal(producaoAceitaria({ name: 'mover_etapa', args: {} }, ctx), false);
    assert.equal(producaoAceitaria({ name: 'mover_etapa', args: { statusId: 110676935 } }, ctx), true);
  });

  it('ferramenta cujo resultado muda a fala NÃO é bastidor', () => {
    for (const nome of ['consultar_horarios', 'agendar_consulta', 'remarcar_consulta', 'cancelar_consulta', 'pausar_ia']) {
      assert.equal(ehDeBastidor(nome, ctx.nomesDeCampo), false, nome);
    }
  });

  it('o resultado simulado nunca fala em teste, eval ou simulação, e o resumo tem o texto do resumo', () => {
    for (const nome of ['aplicar_tag', 'mover_etapa', 'atualizar_titulo_lead', 'registrar_campo', 'salvar_cidade', 'resumir_lead_para_sdr']) {
      assert.doesNotMatch(resultadoSimulado({ name: nome }), /teste|eval|simula|nada foi gravado/i, nome);
    }
    assert.match(resultadoSimulado({ name: 'resumir_lead_para_sdr' }), /resumo postado/);
  });
});
