/**
 * A montagem REAL de uma onda (`concluirMontagem`) tira o cartão marcado «número errado», e o outro cartão do mesmo telefone.
 * O PR 615 só testava `triar` direto e o `concluirMontagem` não repassava a lista: a exclusão nunca valia numa onda de verdade.
 */
import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { prisma } from './prisma.js';
import { concluirMontagem } from './disparo/onda.js';
import { chaveDaPessoa } from './disparo/regras.js';
import type { PublicoLido } from './disparo/publico.js';

const originais = new Map<string, PropertyDescriptor | undefined>();
function falso(modelo: string, metodos: Record<string, unknown>): void {
  if (!originais.has(modelo)) originais.set(modelo, Object.getOwnPropertyDescriptor(prisma, modelo));
  Object.defineProperty(prisma, modelo, { value: metodos, configurable: true, writable: true });
}
afterEach(() => {
  for (const [modelo, d] of originais) if (d) Object.defineProperty(prisma, modelo, d);
  originais.clear();
});

test('onda de verdade: o cartão com «número errado» e o outro cartão do mesmo número ficam de fora; quem não tem a marca entra', async () => {
  const onda = { id: 'o1', campanhaId: 'c1', unitId: 'u1', estado: 'montando', origem: 'kommo', etiqueta: 'Coluna · Onda 4', template: 't', idioma: 'pt_BR', textoModelo: 'Oi {{1}}!', variaveis: ['primeiroNome'], cabecalho: null, oferta: null, unit: { id: 'u1', slug: 'magalhaes-advocacia', name: 'Magalhães' } };
  const criadas: Array<Record<string, unknown>> = [];
  const gravacoes: Array<Record<string, unknown>> = [];
  falso('disparoOnda', { findUnique: async () => onda, updateMany: async (a: { data: Record<string, unknown> }) => (gravacoes.push(a.data), { count: 1 }) });
  falso('disparoDestinatario', {
    updateMany: async () => ({ count: 0 }),
    createMany: async (a: { data: Array<Record<string, unknown>> }) => (criadas.push(...a.data), { count: a.data.length }),
    findMany: async () => criadas.map((c) => ({ chave: String(c.chave), nome: String(c.nome) })),
  });
  const lido: PublicoLido = {
    candidatos: [
      { leadId: 1, nome: 'Maria Souza', telefoneBruto: '(63) 99102-1043', numeroErrado: true },
      { leadId: 2, nome: 'Maria Souza', telefoneBruto: '(63) 99102-1043' }, // o outro cartão do MESMO número
      { leadId: 3, nome: 'João Lima', telefoneBruto: '(63) 98888-0002' },
    ],
    foraDoKommoDividido: 0,
    pediramSair: new Set(),
    numerosErrados: new Set([chaveDaPessoa('5563991021043')]),
    jaNaCampanha: new Set(),
    franquia: () => 'livre',
    conferirCartoesRepetidos: false,
  };
  await concluirMontagem('o1', async () => lido);
  assert.deepEqual(criadas.map((c) => c.kommoLeadId), [3], 'só o cartão sem a marca e de número diferente');
  const resumo = gravacoes.find((g) => g.resumo)?.resumo as { fora: Record<string, number> };
  assert.equal(resumo.fora['numero-errado'], 1);
});
