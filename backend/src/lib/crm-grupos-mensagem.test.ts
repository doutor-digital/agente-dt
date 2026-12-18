/**
 * A mensagem de GRUPO da Evolution → a linha do CRM. Tudo INVENTADO (o repositório é público): telefones 55949…, nomes de fantasia.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { autorDoRegistro, chaveDoJid, comMencoes, ehJidDeGrupo, horarioDaMensagem, normalizarMensagem, previaDaMensagem, type RegistroDaEvolution } from './crm-grupos-mensagem.js';

const GRUPO = '120363000000000001@g.us';
const TS = Math.floor(Date.now() / 1000) - 3600;
const base = (message: Record<string, any>, extra: Partial<RegistroDaEvolution> = {}): RegistroDaEvolution => ({
  key: { id: 'ABC123', fromMe: false, remoteJid: GRUPO, participant: '98765432100001@lid', participantAlt: '5594900000001@s.whatsapp.net' },
  pushName: 'Maria Teste',
  messageTimestamp: TS,
  message,
  ...extra,
});

test('texto simples: quem escreveu é o TELEFONE (participantAlt), o nome é o de perfil', () => {
  const m = normalizarMensagem(base({ conversation: 'Bom dia, equipe' }))!;
  assert.equal(m.tipo, 'texto');
  assert.equal(m.texto, 'Bom dia, equipe');
  assert.equal(m.autorChave, '5594900000001');
  assert.equal(m.autorNome, 'Maria Teste');
  assert.equal(m.deMim, false);
  assert.equal(m.grupoJid, GRUPO);
  assert.equal(m.enviadaEm.getTime(), TS * 1000);
});

test('sem telefone, quem escreveu é o lid (e o lid não tem foto: a chave começa com «lid:»)', () => {
  const m = normalizarMensagem(base({ conversation: 'oi' }, { key: { id: 'X1', remoteJid: GRUPO, participant: '98765432100001@lid' } }))!;
  assert.equal(m.autorChave, 'lid:98765432100001');
});

test('texto estendido, com resposta (citada) e a capa de «mensagem temporária»', () => {
  const m = normalizarMensagem(
    base({ ephemeralMessage: { message: { extendedTextMessage: { text: 'Combinado', contextInfo: { participant: '5594900000002@s.whatsapp.net', quotedMessage: { conversation: 'Podemos fechar hoje?' } } } } } }),
  )!;
  assert.equal(m.texto, 'Combinado');
  assert.deepEqual(m.citada, { autor: '5594900000002', texto: 'Podemos fechar hoje?' });
});

test('imagem, vídeo, áudio, documento: tipo, legenda, nome, tamanho (número, texto ou {low})', () => {
  const i = normalizarMensagem(base({ imageMessage: { caption: 'Comprovante', mimetype: 'image/jpeg', fileLength: '48213' } }))!;
  assert.deepEqual([i.tipo, i.texto, i.mime, i.tamanho], ['imagem', 'Comprovante', 'image/jpeg', 48213]);
  const v = normalizarMensagem(base({ videoMessage: { mimetype: 'video/mp4', fileLength: { low: 1000 } } }))!;
  assert.deepEqual([v.tipo, v.tamanho], ['video', 1000]);
  const a = normalizarMensagem(base({ audioMessage: { mimetype: 'audio/ogg; codecs=opus', fileLength: 5000, ptt: true } }))!;
  assert.equal(a.tipo, 'audio');
  const d = normalizarMensagem(base({ documentWithCaptionMessage: { message: { documentMessage: { fileName: 'recibo.pdf', mimetype: 'application/pdf', caption: 'segue', fileLength: 2048 } } } }))!;
  assert.deepEqual([d.tipo, d.arquivoNome, d.texto, d.tamanho], ['documento', 'recibo.pdf', 'segue', 2048]);
});

test('figurinha, contato, localização e enquete viram rótulo; reação, mensagem apagada, chave de criptografia e «não abriu» ficam de fora', () => {
  assert.equal(normalizarMensagem(base({ stickerMessage: {} }))!.tipo, 'figurinha');
  assert.equal(normalizarMensagem(base({ contactMessage: { displayName: 'Fulano' } }))!.texto, 'Fulano');
  assert.equal(normalizarMensagem(base({ locationMessage: { name: 'Clínica' } }))!.tipo, 'local');
  assert.equal(normalizarMensagem(base({ pollCreationMessageV3: { name: 'Qual dia?' } }))!.tipo, 'enquete');
  for (const fora of [{ reactionMessage: { text: '👍' } }, { protocolMessage: { type: 0 } }, { senderKeyDistributionMessage: {} }, { secretEncryptedMessage: {} }, { associatedChildMessage: { message: {} } }]) {
    assert.equal(normalizarMensagem(base(fora)), null, JSON.stringify(Object.keys(fora)));
  }
});

test('só GRUPO entra: conversa individual, lista de transmissão e jid torto são recusados', () => {
  for (const jid of ['5594900000001@s.whatsapp.net', '5594900000001@lid', 'status@broadcast', 'qualquer', undefined]) {
    assert.equal(normalizarMensagem(base({ conversation: 'oi' }, { key: { id: 'Z', remoteJid: jid as string } })), null, String(jid));
  }
  assert.equal(ehJidDeGrupo(GRUPO), true);
  assert.equal(ehJidDeGrupo('5594900000001-1600000000@g.us'), true);
  assert.equal(ehJidDeGrupo('x@g.us'), false);
});

test('mensagem sem id, sem horário, com horário absurdo ou só espaço não entra', () => {
  assert.equal(normalizarMensagem(base({ conversation: 'oi' }, { key: { remoteJid: GRUPO } })), null);
  assert.equal(normalizarMensagem(base({ conversation: 'oi' }, { messageTimestamp: undefined })), null);
  assert.equal(normalizarMensagem(base({ conversation: 'oi' }, { messageTimestamp: 5 })), null);
  assert.equal(normalizarMensagem(base({ conversation: 'oi' }, { messageTimestamp: Math.floor(Date.now() / 1000) + 10 * 86400 })), null);
  assert.equal(normalizarMensagem(base({ conversation: '   ' })), null);
  assert.ok(horarioDaMensagem({ messageTimestamp: { low: TS } }));
  assert.ok(horarioDaMensagem({ messageTimestamp: TS * 1000 }), 'milissegundos também');
});

test('nossa mensagem (fromMe): deMim, e o texto longo é cortado em 8.000', () => {
  const m = normalizarMensagem(base({ conversation: 'x'.repeat(9000) }, { key: { id: 'M1', fromMe: true, remoteJid: GRUPO } }))!;
  assert.equal(m.deMim, true);
  assert.equal(m.texto!.length, 8000);
  assert.equal(m.autorChave, null);
});

test('chaveDoJid e autorDoRegistro: telefone puro, lid, ou nada', () => {
  assert.equal(chaveDoJid('5594900000001@s.whatsapp.net'), '5594900000001');
  assert.equal(chaveDoJid('5594900000001:12@s.whatsapp.net'), '5594900000001');
  assert.equal(chaveDoJid('123456789012@lid'), 'lid:123456789012');
  assert.equal(chaveDoJid('lixo'), null);
  assert.equal(autorDoRegistro({ participant: '123456789012@lid', participantAlt: '5594900000009@s.whatsapp.net' }), '5594900000009');
  assert.equal(autorDoRegistro({}), null);
});

test('prévia da lista e menções', () => {
  assert.equal(previaDaMensagem({ tipo: 'texto', texto: ' oi\n tudo ' }), 'oi tudo');
  assert.equal(previaDaMensagem({ tipo: 'imagem', texto: null }), '📷 Foto');
  assert.equal(previaDaMensagem({ tipo: 'audio', texto: null }), '🎤 Áudio');
  assert.equal(previaDaMensagem({ tipo: 'documento', texto: null, arquivoNome: 'a.pdf' }), '📄 a.pdf');
  assert.equal(comMencoes('oi @5594900000001 e @5594900000002', new Map([['5594900000001', 'Maria']])), 'oi @Maria e @5594900000002');
});
