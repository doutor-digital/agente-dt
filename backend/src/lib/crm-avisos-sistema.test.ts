/** Os avisos de sistema do sino: número desconectado (gerência) e sem mensagem há 24 h (só Doutor Digital), a partir da MESMA leitura da tela «Números». Dado inventado. */
import { test } from 'node:test';
import assert from 'node:assert/strict';

process.env.DATABASE_URL ??= 'postgresql://falso:falso@127.0.0.1:1/falso';
process.env.KOMMO_SUBDOMAIN ??= 'teste';
process.env.KOMMO_ACCESS_TOKEN ??= 'token-falso-de-teste';
process.env.OPENAI_API_KEY ??= 'sk-falso-de-teste-123';
process.env.SESSION_JWT_SECRET ??= 'segredo-falso-de-teste-com-tamanho-suficiente-123456';

const { avisosDeSistema } = await import('./crm-avisos-sistema.js');
const AGORA = Date.parse('2026-12-17T15:00:00Z');
const n = (caixa: number, estado: string, extra: Record<string, unknown> = {}) => ({ caixa, numero: '63 9999-0001', nomeDaCaixa: 'WhatsApp anúncios', oficial: true, estado, detalhe: 'Kapso: DISCONNECTED', link: null, ...extra });
const tela = (...numeros: unknown[]) => ({ lidoEm: '', unidades: [{ nome: 'Parauapebas', numeros }] }) as never;

test('desconectado: aviso urgente para a GERÊNCIA (um por caixa por dia) com o motivo da tela «Números»; sem número cadastrado usa o nome da caixa', () => {
  const [a, b] = avisosDeSistema(tela(n(5, 'desconectado'), n(10, 'desconectado', { numero: null, detalhe: 'Evolution: close' })), AGORA, 'America/Sao_Paulo');
  assert.deepEqual([a!.tipo, a!.grupo, a!.alcance, a!.urgente, a!.caixaId, a!.conversaId, a!.chave, a!.contatoNome], ['sistema_numero_caiu', 'sistema', 'gerencia', true, 5, null, 'sistema_numero_caiu:5:2026-12-17', 'Parauapebas']);
  assert.equal(a!.titulo, 'WhatsApp 63 9999-0001 desconectado'); assert.equal(a!.texto, 'As mensagens por esse número não saem. Kapso: DISCONNECTED.');
  assert.equal(b!.titulo, 'WhatsApp «WhatsApp anúncios» desconectado'); assert.ok(!/\d{8,}/.test(JSON.stringify([a, b]).replace(/63 9999-0001/g, '')));
});

test('parado (sem mensagem de paciente há mais de 24 h): só para a Doutor Digital, sem urgência; online e sem-leitura não geram nada', () => {
  const l = avisosDeSistema(tela(n(5, 'parado', { detalhe: 'desde 16/12, 09h' }), n(6, 'online'), n(7, 'sem-leitura')), AGORA, 'America/Sao_Paulo');
  assert.equal(l.length, 1);
  assert.deepEqual([l[0]!.tipo, l[0]!.alcance, l[0]!.urgente, l[0]!.chave], ['sistema_sem_conversa', 'dd', false, 'sistema_sem_conversa:5:2026-12-17']);
  assert.match(l[0]!.titulo, /Parauapebas: sem mensagem de paciente há mais de 24 h/); assert.match(l[0]!.texto, /desde 16\/12, 09h/);
  assert.deepEqual(avisosDeSistema({ lidoEm: '', unidades: [] }, AGORA, 'America/Sao_Paulo'), []);
});
