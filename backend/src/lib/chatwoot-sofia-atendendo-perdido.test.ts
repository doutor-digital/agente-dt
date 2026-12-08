/**
 * Correção única «Perdido com Sofia atendendo»: seco por padrão, só tira a nossa etiqueta, relê a conversa antes de gravar. Dados fictícios.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';

process.env.KOMMO_SUBDOMAIN ??= 'teste';
process.env.KOMMO_ACCESS_TOKEN ??= 'token-de-teste-123';
process.env.OPENAI_API_KEY ??= 'sk-teste-1234567890';

const P = await import('./chatwoot-sofia-atendendo-perdido.js');
const { ETIQUETA_SOFIA_ATENDENDO: ETQ } = await import('./chatwoot-sofia-atendendo.js');

type Conv = { status: string; etapa: string; labels: string[]; motivo?: string };

function mundo(conversas: Record<number, Conv>, aoLerFresca?: (id: number) => void) {
  const gravou: string[] = [];
  const portas: import('./chatwoot-sofia-atendendo-perdido.js').PortasDoPerdido = {
    async listar() {
      return { itens: Object.entries(conversas).map(([id, c]) => ({ id: Number(id), etapa: c.etapa, motivo: c.motivo ?? 'Não interagiu', etiquetas: [...c.labels] })), truncado: false };
    },
    atendimento: {
      async conversa(id) {
        aoLerFresca?.(id);
        const c = conversas[id];
        if (!c) return null;
        return { status: c.status, lida: { id, nome: 'X', telefone: null, attrs: { etapa: c.etapa, motivo_nao_agendamento: c.motivo ?? 'Não interagiu' }, etiquetas: [...c.labels], grupo: false, interno: false } };
      },
      async etiquetas(id, lista) {
        gravou.push(`lista ${id} ${lista.join(',')}`);
        conversas[id]!.labels = lista;
      },
      async tirarEtiqueta(id, etiqueta) {
        gravou.push(`tirar ${id} ${etiqueta}`);
        conversas[id]!.labels = conversas[id]!.labels.filter((e) => e !== etiqueta);
      },
      async abrir(id) {
        gravou.push(`abrir ${id}`);
      },
      async garantirEtiqueta() {
        gravou.push('criar-etiqueta');
      },
    },
  };
  return { portas, gravou };
}

test('argumentos: seco por padrão; --aplicar e --caixa; opção estranha recusada', () => {
  assert.deepEqual(P.lerArgumentosDoPerdido([]), { aplicar: false, caixa: null });
  assert.deepEqual(P.lerArgumentosDoPerdido(['--aplicar', '--caixa=3']), { aplicar: true, caixa: 3 });
  assert.throws(() => P.lerArgumentosDoPerdido(['--tudo']), /opção inválida/);
  assert.throws(() => P.lerArgumentosDoPerdido(['--caixa=0']), /maior que zero/);
});

test('seco: conta e lista o que tiraria e NÃO grava nada', async () => {
  const m = mundo({
    1: { status: 'open', etapa: 'Perdido', labels: ['sem-resposta', ETQ] },
    2: { status: 'pending', etapa: 'Perdido', labels: ['sem-resposta', ETQ] },
    3: { status: 'open', etapa: 'Perdido', labels: ['sem-resposta'] }, // já sem a etiqueta
    4: { status: 'open', etapa: 'Sofia qualifica', labels: [ETQ] }, // a Sofia atende de verdade
    5: { status: 'open', etapa: 'Perdido', motivo: 'Sem interesse', labels: ['sem-resposta', ETQ] }, // Perdido por outro motivo: não é da régua
    6: { status: 'open', etapa: 'Perdido', labels: [ETQ] }, // sem a etiqueta `sem-resposta`: não é da régua
  });
  const linhas: string[] = [];
  const r = await P.corrigirPerdidosComSofia({ aplicar: false, caixa: null }, m.portas, (l) => linhas.push(l));
  assert.deepEqual(m.gravou, []);
  assert.deepEqual(r, { lidas: 6, comOsDois: 2, confirmadas: 2, tiradas: 0, jaNaoEra: 0, falhou: 0, truncado: false });
  assert.match(linhas[0]!, /conversa 1: tiraria/);
});

test('--aplicar: tira SÓ a sofia-atendendo dos Perdidos; as outras etiquetas e as outras conversas ficam', async () => {
  const c = {
    1: { status: 'open', etapa: 'Perdido', labels: ['sem-resposta', ETQ, 'morno'] },
    2: { status: 'pending', etapa: 'Perdido', labels: ['sem-resposta', ETQ] },
    4: { status: 'open', etapa: 'Sofia qualifica', labels: [ETQ] },
    5: { status: 'open', etapa: 'Perdido', motivo: 'Sem interesse', labels: ['sem-resposta', ETQ] },
  };
  const m = mundo(c);
  const r = await P.corrigirPerdidosComSofia({ aplicar: true, caixa: null }, m.portas);
  assert.deepEqual(m.gravou, [`tirar 1 ${ETQ}`, `tirar 2 ${ETQ}`]);
  assert.deepEqual(c[1].labels, ['sem-resposta', 'morno']);
  assert.deepEqual(c[4].labels, [ETQ]);
  assert.deepEqual(c[5].labels, ['sem-resposta', ETQ], 'Perdido por outro motivo fica como está');
  assert.deepEqual([r.confirmadas, r.tiradas], [2, 2]);
  // repetir não faz nada (idempotente)
  const de_novo = await P.corrigirPerdidosComSofia({ aplicar: true, caixa: null }, m.portas);
  assert.equal(de_novo.comOsDois, 0);
  assert.equal(m.gravou.length, 2);
});

test('a leitura fresca manda: conversa que saiu de Perdido (ou foi resolvida) entre a listagem e a gravação não é tocada', async () => {
  const c: Record<number, Conv> = {
    1: { status: 'open', etapa: 'Perdido', labels: ['sem-resposta', ETQ] },
    2: { status: 'open', etapa: 'Perdido', labels: ['sem-resposta', ETQ] },
  };
  const m = mundo(c, (id) => {
    if (id === 1) c[1]!.etapa = 'Resgate'; // a Sofia/equipe moveu a etapa depois da listagem
    if (id === 2) c[2]!.status = 'resolved';
  });
  const r = await P.corrigirPerdidosComSofia({ aplicar: true, caixa: null }, m.portas);
  assert.deepEqual(m.gravou, []);
  assert.deepEqual({ tiradas: r.tiradas, jaNaoEra: r.jaNaoEra }, { tiradas: 0, jaNaoEra: 2 });
});

test('uma falha não para as outras; conta em `falhou`', async () => {
  const c = { 1: { status: 'open', etapa: 'Perdido', labels: ['sem-resposta', ETQ] }, 2: { status: 'open', etapa: 'Perdido', labels: ['sem-resposta', ETQ] } };
  const m = mundo(c);
  const original = m.portas.atendimento.tirarEtiqueta!;
  m.portas.atendimento.tirarEtiqueta = async (id, e) => {
    if (id === 1) throw new Error('Chatwoot fora');
    return original(id, e);
  };
  const r = await P.corrigirPerdidosComSofia({ aplicar: true, caixa: null }, m.portas);
  assert.equal(r.falhou, 1);
  assert.equal(r.tiradas, 1);
  assert.deepEqual(c[2].labels, ['sem-resposta']);
});
