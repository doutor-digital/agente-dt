/**
 * O gerador dos «20 exemplos» (ops/organizacao-ia/exemplos.mjs): variedade antes de quantidade, um cartão por exemplo, nome só mascarado,
 * a frase do paciente junto de cada mudança.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';

type Linha = Record<string, unknown>;
const caminho = resolve(fileURLToPath(new URL('.', import.meta.url)), '../../../ops/organizacao-ia/exemplos.mjs');
const carregar = async () => (await import(caminho)) as { escolher: (l: Linha[], n: number) => Linha[]; formatar: (r: Linha, i: number) => string; tipoDoExemplo: (r: Linha) => string };

const linha = (lead: number, mudancas: unknown[], extra: Linha = {}): Linha => ({
  slug: 'doutor-hernia-salto', kommo_lead_id: lead, modo: 'seco', rodada: 'durante', criado_em: '2026-12-22T18:00:00Z', etapa_antes: 'EM QUALIFICAÇÃO', etapa_depois: null, resultado: 'planejou',
  fatos: { nome: 'Maria S.', fatos: { cidade: 'Salto', dorTratada: 'sim', querAvaliar: 'sim', marcou: 'nao_sei', situacao: 'nenhuma' }, recusas: [] },
  plano: { mudancas, pulos: [], temperatura: { temperatura: 'Quente', porque: 'mora na região, tem a dor que a clínica trata e quer marcar a avaliação', faltou: [] } }, ...extra,
});
const quente = { tipo: 'campo', campo: 'qualificacao', antes: null, depois: 'Quente', porque: 'mora na região…', trecho: 'Moro em Salto, tem horário amanhã?' };
const morno = { ...quente, depois: 'Morno' };
const espera = { tipo: 'etapa', antes: 'EM QUALIFICAÇÃO', depois: 'EM ESPERA', alvo: 'ESPERA', porque: 'o paciente disse que vai pensar', trecho: 'Vou pensar', motivoDaEspera: 'Vai decidir', retomarEm: '2026-12-29', origemDaData: 'padrao' };
const perdido = { tipo: 'etapa', antes: 'EM QUALIFICAÇÃO', depois: 'PERDIDO', alvo: 'PERDIDO', porque: 'só o anúncio', motivoDePerda: 'Não interagiu' };

test('escolher: um cartão por exemplo e variedade — um de cada tipo antes de repetir o mais comum', async () => {
  const { escolher, tipoDoExemplo } = await carregar();
  const todas = [...Array.from({ length: 30 }, (_, i) => linha(100 + i, [quente])), linha(1, [morno]), linha(2, [espera]), linha(3, [perdido]), linha(100, [quente])];
  const sel = escolher(todas, 6);
  assert.equal(sel.length, 6);
  const tipos = sel.map(tipoDoExemplo);
  assert.ok(tipos.includes('qualificacao:Morno') && tipos.includes('etapa:ESPERA') && tipos.includes('etapa:PERDIDO:Não interagiu'), tipos.join(','));
  assert.equal(new Set(sel.map((r) => r.kommo_lead_id)).size, sel.length, 'nenhum cartão repetido');
});

test('formatar: nome mascarado, antes → depois, frase do paciente, data do Retomar em em português e o aviso de que seco não grava', async () => {
  const { formatar } = await carregar();
  const t = formatar(linha(7, [quente, espera]), 0);
  assert.match(t, /Maria S\./);
  assert.match(t, /SECO \(nada foi gravado\)/);
  assert.match(t, /★ Qualificação: \(vazio\) → \*\*Quente\*\*/);
  assert.match(t, /paciente: «Moro em Salto, tem horário amanhã\?»/);
  assert.match(t, /EM QUALIFICAÇÃO → \*\*EM ESPERA\*\*/);
  assert.match(t, /Retomar em 29\/12\/2026 \(padrão da unidade\)/);
  assert.doesNotMatch(t, /\b\d{10,}\b/, 'nada que pareça telefone');
});
