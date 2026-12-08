/**
 * «Não é paciente» no CRM novo (Chatwoot): o que a marcação escreve, na ordem, e o que ela RECUSA (paciente de verdade nunca é marcado).
 * Tudo com porta falsa e vínculo trocado: sem banco, sem rede. Nenhum dado real.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ETAPAS_DE_PACIENTE, marcarNaoPacienteNoChatwoot, porQueEPaciente, recusaDeNaoPacienteNoChatwoot } from './chatwoot-nao-paciente.js';
import { ETAPAS_PROTEGIDAS } from './chatwoot-sofia.js';
import { ETIQUETA_NAO_PACIENTE } from './nao-paciente-tipos.js';
import type { PortaDoChatwoot } from './chatwoot-porta.js';

const nenhum = async () => 'nenhum' as const;

function porta(o: { etapas?: string[]; motivos?: string[]; falha?: Partial<Record<'etiquetas' | 'attrs' | 'nota' | 'valores', boolean>>; destino?: { id: number; nome: string } | null } = {}) {
  const ordem: string[] = [];
  const etiquetas: string[][] = [];
  const attrs: Array<Record<string, unknown>> = [];
  const notas: string[] = [];
  const p = {
    adicionarEtiquetas: async (_c: number, e: string[]) => {
      if (o.falha?.etiquetas) throw new Error('etiqueta 500');
      ordem.push('etiquetas');
      etiquetas.push(e);
    },
    gravarAtributos: async (_c: number, a: Record<string, unknown>) => {
      if (o.falha?.attrs) throw new Error('atributo 500');
      ordem.push('attrs');
      attrs.push(a);
    },
    nota: async (_c: number, t: string) => {
      if (o.falha?.nota) throw new Error('nota 500');
      ordem.push('nota');
      notas.push(t);
    },
    valoresDoAtributo: async (k: string) => {
      if (o.falha?.valores) throw new Error('definição 500');
      return k === 'etapa' ? (o.etapas ?? ['Novo lead', 'Agendado', 'Perdido']) : (o.motivos ?? ['Preço', 'Currículo', 'Fornecedor/propaganda']);
    },
    destinoDaPassagem: async () => (o.destino === undefined ? { id: 7, nome: 'Gestora Teste' } : o.destino),
  } as unknown as PortaDoChatwoot;
  return { p, ordem, etiquetas, attrs, notas };
}
const lida = (attrs: Record<string, unknown> = {}, etiquetas: string[] = []) => ({ attrs, etiquetas });
const base = { unitId: 'u1', conversa: 55 };

test('as etapas de paciente aqui são as MESMAS de ETAPAS_PROTEGIDAS da Sofia (a cópia existe só para não importar a Sofia)', () => {
  assert.deepEqual([...ETAPAS_DE_PACIENTE].sort(), [...ETAPAS_PROTEGIDAS].sort());
});

test('quem já é paciente: etapa de consulta, funil Tratamento, consulta marcada, tratamento fechado', () => {
  for (const etapa of ETAPAS_DE_PACIENTE) assert.ok(porQueEPaciente({ attrs: { etapa } }), etapa);
  assert.ok(porQueEPaciente({ attrs: { funil: 'Tratamento' } }));
  assert.ok(porQueEPaciente({ attrs: { etapa_tratamento: 'Sessão 3' } }));
  assert.ok(porQueEPaciente({ attrs: { data_consulta: '2026-12-10' } }));
  assert.ok(porQueEPaciente({ attrs: { fechou_tratamento: 'sim' } }));
  assert.equal(porQueEPaciente({ attrs: { etapa: 'Novo lead' } }), null);
  assert.equal(porQueEPaciente({ attrs: {} }), null);
});

test('fornecedor: etiquetas ANTES da etapa, etapa «Perdido» com o motivo da conta, e nota que MENCIONA a gestão', async () => {
  const a = porta();
  const r = await marcarNaoPacienteNoChatwoot(a.p, { ...base, tipo: 'fornecedor', lida: lida({ etapa: 'Novo lead' }), vinculo: nenhum });
  assert.equal(r.desfecho, 'feito');
  assert.deepEqual(a.ordem, ['etiquetas', 'attrs', 'nota'], 'a régua nunca vê «Perdido» sem as etiquetas');
  assert.deepEqual(a.etiquetas[0], [ETIQUETA_NAO_PACIENTE, 'fornecedor']);
  assert.deepEqual(a.attrs[0], { etapa: 'Perdido', motivo_nao_agendamento: 'Fornecedor/propaganda' });
  assert.match(a.notas[0]!, /^🔔 \[@Gestora\]\(mention:\/\/user\/7\//, 'a Sofia prometeu «passar para a gestão»: quem está com a conversa é avisado');
  assert.match(a.notas[0]!, /Se for engano: tire a etiqueta nao-paciente/);
});

test('candidato a vaga: motivo «Currículo» e a etiqueta «curriculo», SEM mencionar ninguém', async () => {
  const a = porta();
  const r = await marcarNaoPacienteNoChatwoot(a.p, { ...base, tipo: 'curriculo', lida: lida(), vinculo: nenhum });
  assert.equal(r.desfecho, 'feito');
  assert.deepEqual(a.etiquetas[0], [ETIQUETA_NAO_PACIENTE, 'curriculo']);
  assert.equal(a.attrs[0]!.motivo_nao_agendamento, 'Currículo');
  assert.ok(!a.notas[0]!.startsWith('🔔'));
});

test('equipe: a conta ainda não tem o motivo «Equipe» → vai a «Perdido» SEM motivo (nada inventado)', async () => {
  const a = porta();
  const r = await marcarNaoPacienteNoChatwoot(a.p, { ...base, tipo: 'equipe', lida: lida(), vinculo: nenhum });
  assert.equal(r.desfecho, 'feito');
  assert.equal(r.motivo, null);
  assert.deepEqual(a.attrs[0], { etapa: 'Perdido' });
  assert.deepEqual(a.etiquetas[0], [ETIQUETA_NAO_PACIENTE, 'equipe']);
  assert.match(a.notas[0]!, /A Sofia não respondeu e parou/);
});

test('o motivo que a equipe já escolheu não é trocado', async () => {
  const a = porta();
  const r = await marcarNaoPacienteNoChatwoot(a.p, { ...base, tipo: 'curriculo', lida: lida({ motivo_nao_agendamento: 'Preço' }), vinculo: nenhum });
  assert.equal(r.desfecho, 'feito');
  assert.deepEqual(a.attrs[0], { etapa: 'Perdido' });
  assert.equal(r.motivo, 'Preço');
});

test('RECUSA: quem tem consulta marcada NUNCA é marcado, e nada é escrito', async () => {
  for (const attrs of [{ etapa: 'Agendado' }, { etapa: 'Fechou' }, { funil: 'Tratamento' }, { data_consulta: '2026-12-10' }]) {
    const a = porta();
    const r = await marcarNaoPacienteNoChatwoot(a.p, { ...base, tipo: 'fornecedor', lida: lida(attrs), vinculo: nenhum });
    assert.equal(r.desfecho, 'recusado', JSON.stringify(attrs));
    assert.match(r.recusa!, /É paciente/);
    assert.deepEqual(a.ordem, [], 'nenhuma escrita');
  }
});

test('RECUSA: vínculo de paciente na franquia, ou sem conseguir conferir, não marca nada', async () => {
  const comVinculo = porta();
  const r1 = await marcarNaoPacienteNoChatwoot(comVinculo.p, { ...base, tipo: 'equipe', lida: lida(), vinculo: async () => 'paciente' });
  assert.equal(r1.desfecho, 'recusado');
  assert.deepEqual(comVinculo.ordem, []);
  const semConferir = porta();
  const r2 = await marcarNaoPacienteNoChatwoot(semConferir.p, { ...base, tipo: 'equipe', lida: lida(), vinculo: async () => 'erro' });
  assert.equal(r2.desfecho, 'recusado');
  assert.match(r2.recusa!, /NADA foi marcado/);
  assert.deepEqual(semConferir.ordem, []);
  assert.equal(await recusaDeNaoPacienteNoChatwoot({ unitId: 'u1', conversa: 1, tipo: 'equipe', lida: lida(), vinculo: nenhum }), null);
});

test('falha nas etiquetas: a ETAPA não anda (Perdido sem etiqueta dispararia a régua) e o resultado é PARCIAL com a nota avisando', async () => {
  const a = porta({ falha: { etiquetas: true } });
  const r = await marcarNaoPacienteNoChatwoot(a.p, { ...base, tipo: 'fornecedor', lida: lida(), vinculo: nenhum });
  assert.equal(r.desfecho, 'parcial');
  assert.equal(r.etiquetas, false);
  assert.equal(r.etapa, false);
  assert.deepEqual(a.attrs, [], 'a etapa não foi mexida');
  assert.match(a.notas[0]!, /NÃO entraram/);
  assert.match(a.notas[0]!, /etapa NÃO mudou/);
});

test('falha na etapa: as etiquetas ficam (a Sofia cala) e o resultado é PARCIAL', async () => {
  const a = porta({ falha: { attrs: true } });
  const r = await marcarNaoPacienteNoChatwoot(a.p, { ...base, tipo: 'curriculo', lida: lida(), vinculo: nenhum });
  assert.equal(r.desfecho, 'parcial');
  assert.equal(r.etiquetas, true);
  assert.equal(r.etapa, false);
  assert.equal(a.etiquetas.length, 1);
});

test('conta sem a etapa «Perdido»: etiqueta sim, etapa não, e avisa — nunca inventa etapa', async () => {
  const a = porta({ etapas: ['Novo lead', 'Agendado'] });
  const r = await marcarNaoPacienteNoChatwoot(a.p, { ...base, tipo: 'equipe', lida: lida(), vinculo: nenhum });
  assert.equal(r.desfecho, 'parcial');
  assert.equal(r.etapa, false);
  assert.ok(r.falhas.some((f) => f.includes('Perdido')));
  assert.deepEqual(a.attrs, []);
});

test('já estava marcada: devolve «ja_estava» e não menciona a gestão de novo', async () => {
  const a = porta();
  const r = await marcarNaoPacienteNoChatwoot(a.p, { ...base, tipo: 'fornecedor', lida: lida({ etapa: 'Perdido' }, [ETIQUETA_NAO_PACIENTE, 'fornecedor']), vinculo: nenhum });
  assert.equal(r.desfecho, 'ja_estava');
  assert.ok(!a.notas[0]!.startsWith('🔔'));
});

test('falha ao ler a definição dos motivos não derruba a marcação', async () => {
  const a = porta({ falha: { valores: true } });
  const r = await marcarNaoPacienteNoChatwoot(a.p, { ...base, tipo: 'curriculo', lida: lida(), vinculo: nenhum });
  assert.equal(r.desfecho, 'parcial', 'sem poder ler as etapas não mexe na etapa, mas as etiquetas entraram');
  assert.equal(r.etiquetas, true);
});

test('recusa «só se paciente» (a conferência ANTES de mandar a frase): erro ao conferir o vínculo NÃO recusa; com prova de paciente, recusa', async () => {
  const base = { unitId: 'u1', conversa: 1, tipo: 'fornecedor' as const, lida: lida(), soSePaciente: true };
  assert.equal(await recusaDeNaoPacienteNoChatwoot({ ...base, vinculo: async () => 'erro' }), null, 'não sei = segue o fluxo de antes');
  assert.match((await recusaDeNaoPacienteNoChatwoot({ ...base, vinculo: async () => 'paciente' })) ?? '', /vínculo de paciente/);
  assert.match((await recusaDeNaoPacienteNoChatwoot({ ...base, lida: lida({ etapa: 'Agendado' }), vinculo: async () => 'erro' })) ?? '', /Agendado/);
  // sem a opção (a marcação, na hora de gravar), o erro continua recusando: nada é escrito sem conferir
  assert.match((await recusaDeNaoPacienteNoChatwoot({ ...base, soSePaciente: false, vinculo: async () => 'erro' })) ?? '', /NADA foi marcado/);
});

test('a nota diz a verdade sobre a resposta: nada saiu = «não respondeu»; saiu = «respondeu uma vez»; não se sabe = «no máximo uma vez»', async () => {
  const dizer = async (respondeu?: boolean) => {
    const a = porta();
    await marcarNacoes(a, respondeu);
    return a.notas[0]!;
  };
  async function marcarNacoes(a: ReturnType<typeof porta>, respondeu?: boolean) {
    return marcarNaoPacienteNoChatwoot(a.p, { ...base, tipo: 'fornecedor', lida: lida({ etapa: 'Novo lead' }), vinculo: nenhum, respondeu });
  }
  assert.match(await dizer(false), /A Sofia não respondeu e parou/);
  assert.match(await dizer(true), /A Sofia respondeu uma vez e parou/);
  assert.match(await dizer(undefined), /responde no máximo uma vez e para/);
});
