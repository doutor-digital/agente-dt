/**
 * Chave `pergunta-cidade` (Petrópolis, 14/11–02/12/2026): lead de Centro do Rio, Tijuca e Volta Redonda só descobria que era longe quando recebia o
 * endereço. A cidade só ficou gravada em 5% dos leads de Petrópolis (11 de 244, 14 dias) — a Sofia nunca perguntava.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { montarRede, perguntaCidadeLigada, renderDoutorHernia, renderOndeMora, renderRedeDeUnidades, type LinhaDeUnidade } from './rede-doutor-hernia.js';
import { AUTOMACOES, verificarCatalogo } from '../lib/automacoes.js';
import { _esquecerOBancoParaTeste, _semearParaTeste } from '../lib/automacoes-estado.js';

function linha(slug: string, extra: Partial<LinhaDeUnidade> = {}): LinhaDeUnidade {
  return { id: `id-${slug}`, slug, name: null, isActive: true, kommoSubdomain: null, clinicAddress: null, igWhatsappNumber: null, fbWhatsappNumber: null, crmCompartilhado: null, ...extra };
}
const REDE = montarRede([
  linha('doutor-hernia-araguaina', { id: 'u-aragua', name: 'Doutor Hérnia Araguaína', clinicAddress: 'Rua 7, 100 — Centro, Araguaína/TO', kommoSubdomain: 'doutorherniaaraguaina' }),
  linha('doutor-hernia-maraba', { name: 'Doutor Hérnia Marabá', igWhatsappNumber: '5594991110000', clinicAddress: 'Av. Brasil, 50, Marabá/PA' }),
  linha('doutor-hernia-boa-vista', { name: 'Doutor Hérnia Boa Vista' }),
]);
const ARAGUAINA = { id: 'u-aragua', slug: 'doutor-hernia-araguaina', name: 'Doutor Hérnia Araguaína', personaCompanyName: null, kommoSubdomain: 'doutorherniaaraguaina' } as const;

test('desligada (o padrão): o bloco da rede é o de sempre, sem a pergunta da cidade', () => {
  _esquecerOBancoParaTeste();
  assert.equal(perguntaCidadeLigada('doutor-hernia-araguaina', {} as NodeJS.ProcessEnv), false);
  const bloco = renderRedeDeUnidades(ARAGUAINA, REDE);
  assert.doesNotMatch(bloco, /ONDE O PACIENTE MORA/);
  assert.equal(renderDoutorHernia(ARAGUAINA, REDE).includes('ONDE O PACIENTE MORA'), false);
});

test('ligada: a Sofia PERGUNTA a cidade cedo (uma vez), e se é longe diz onde a clínica fica e oferece seguir aqui ou procurar a mais perto', () => {
  const bloco = renderRedeDeUnidades(ARAGUAINA, REDE, true);
  assert.match(bloco, /ONDE O PACIENTE MORA — complementa as regras acima/);
  assert.match(bloco, /E você mora em qual cidade \(ou bairro\)\?/);
  assert.match(bloco, /Uma vez só/);
  assert.match(bloco, /ANTES de falar de horário, de endereço ou do sinal/);
  assert.match(bloco, /se o roteiro da unidade já pergunta a cidade, vale a ordem dele/);
  assert.match(bloco, /UMA criar_tarefa só/, 'um texto só de tarefa: o bloco antigo manda o dele');
  assert.doesNotMatch(bloco, /registra_cidade/, 'essa ferramenta não existe para o agente');
  // onde a clínica fica: a cidade e o endereço CADASTRADOS da unidade
  assert.match(bloco, /A clínica que você atende fica em Araguaína \(Rua 7, 100 — Centro\)\./);
  assert.match(bloco, /Nossa clínica fica em\s+Araguaína \(Rua 7, 100 — Centro\)\. Dá pra seguir por aqui/);
  assert.doesNotMatch(renderOndeMora(REDE.find((r) => r.id === 'u-aragua')!), /Araguaína\/TO/, 'sem «Araguaína/TO (…Araguaína/TO)»: o paciente não fala assim');
  assert.match(bloco, /Dá pra seguir por aqui, ou, se ficar longe pra você, posso ver uma unidade mais perto/);
  assert.match(bloco, /ANTES de oferecer horário/);
  // a lista da rede continua lá, antes, e a pergunta vem DEPOIS dela
  assert.ok(bloco.indexOf('Outras unidades da rede') < bloco.indexOf('ONDE O PACIENTE MORA'));
});

test('ligada: NÃO deixa inventar endereço, telefone nem distância; cidade fora da lista vira tarefa, nunca «não temos unidade»', () => {
  const bloco = renderOndeMora(REDE.find((r) => r.id === 'u-aragua')!);
  assert.match(bloco, /NÃO invente endereço, telefone, nem distância/);
    assert.doesNotMatch(bloco, /\d+\s*km/i);
});

test('unidade sem endereço cadastrado: o bloco não escreve «— null» nem inventa endereço', () => {
  const sem = montarRede([linha('doutor-hernia-boa-vista', { id: 'bv', name: 'Doutor Hérnia Boa Vista' })]).find((r) => r.id === 'bv');
  const bloco = renderOndeMora(sem!);
  assert.match(bloco, /A clínica que você atende fica em Boa Vista\.\n/);
  assert.doesNotMatch(bloco, /null|undefined/);
});

test('sem a unidade na lista da rede (banco fora, cache vazio): o bloco não entra — nada de «você atende uma única clínica»', () => {
  const bloco = renderRedeDeUnidades(ARAGUAINA, [], true);
  assert.doesNotMatch(bloco, /ONDE O PACIENTE MORA/);
  assert.doesNotMatch(bloco, /única clínica/);
});

test('o renderizador é puro: sem o 3º argumento nunca lê chave nem ambiente; quem decide é o montador do bloco', () => {
  _semearParaTeste([{ slug: 'doutor-hernia-araguaina', automacao: 'pergunta-cidade', estado: 'ligado' }]);
  assert.doesNotMatch(renderRedeDeUnidades(ARAGUAINA, REDE), /ONDE O PACIENTE MORA/);
  assert.match(renderDoutorHernia(ARAGUAINA, REDE), /ONDE O PACIENTE MORA/, 'o montador do bloco consulta a chave');
  _esquecerOBancoParaTeste();
});

test('a chave: liga pela tela/ambiente; Caxias e Petrópolis nunca, nem com linha gravada; catálogo segue sem problema', () => {
  assert.equal(perguntaCidadeLigada('doutor-hernia-araguaina', { PERGUNTA_CIDADE_SLUGS: '*' } as NodeJS.ProcessEnv), true);
  for (const slug of ['doutor-hernia-caxias', 'doutor-hernia-petropolis']) {
    _semearParaTeste([{ slug, automacao: 'pergunta-cidade', estado: 'ligado' }]);
    assert.equal(perguntaCidadeLigada(slug, { PERGUNTA_CIDADE_SLUGS: '*' } as NodeJS.ProcessEnv), false, slug);
  }
  _semearParaTeste([{ slug: 'doutor-hernia-taubate', automacao: 'pergunta-cidade', estado: 'ligado' }]);
  assert.equal(perguntaCidadeLigada('doutor-hernia-taubate', {} as NodeJS.ProcessEnv), true);
  _esquecerOBancoParaTeste();
  const a = AUTOMACOES.find((x) => x.id === 'pergunta-cidade');
  assert.ok(a);
  assert.equal(a.quandoVazio, 'desligado');
  assert.deepEqual([...(a.foraDasUnidades ?? [])].sort(), ['doutor-hernia-caxias', 'doutor-hernia-petropolis']);
  assert.deepEqual(verificarCatalogo(), []);
});
