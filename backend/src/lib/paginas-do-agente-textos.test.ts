// Textos das telas do agente (Sofia, Disparos, Robôs, Tarefas, Resgate) para quem não tem acesso: sem nome de pessoa nem jargão («caixa»), sem «Kommo» nem «Painel CEO» à vista (18/12/2026).
import { test } from 'node:test';
import assert from 'node:assert/strict';

process.env.KOMMO_SUBDOMAIN ??= 'teste';
process.env.KOMMO_ACCESS_TOKEN ??= 'token-de-teste-123';
process.env.OPENAI_API_KEY ??= 'sk-teste-1234567890';
process.env.DATABASE_URL ??= 'postgresql://u:p@localhost:5432/x';
process.env.SESSION_JWT_SECRET ??= 'abcdefghijklmnopqrstuvwxyz0123456789ABCD';

const { paginaDoAgente } = await import('./agente-pagina.js');
const { paginaDosDisparos } = await import('./disparos-pagina.js');
const { paginaDosRobos } = await import('./robos-pagina.js');
const { paginaDasTarefas } = await import('./tarefas-pagina.js');
const { paginaDoResgate } = await import('./resgate-crm-pagina.js');

const ORIGEM = 'https://atendimento.exemplo.com.br';
const SUPORTE = 'Fale com o suporte da Doutor Digital.';

test('TELAS DO AGENTE sem acesso: «Seu usuário ainda não tem acesso …» + «Fale com o suporte da Doutor Digital.», sem «Suzanne» nem «liberar a caixa»', () => {
  const paginas: Array<[string, string, string]> = [
    ['Sofia', paginaDoAgente(ORIGEM), 'Seu usuário ainda não tem acesso à Sofia desta clínica. ' + SUPORTE],
    ['Disparos', paginaDosDisparos(ORIGEM), 'Seu usuário ainda não tem acesso aos disparos desta clínica. ' + SUPORTE],
    ['Robôs', paginaDosRobos(ORIGEM), 'Seu usuário ainda não tem acesso aos robôs desta clínica. ' + SUPORTE],
    ['Tarefas', paginaDasTarefas(ORIGEM), 'Seu usuário ainda não tem acesso às tarefas desta unidade. ' + SUPORTE],
  ];
  for (const [nome, html, frase] of paginas) {
    assert.ok(html.includes(frase), nome + ': frase nova');
    assert.ok(!/Peça para a Suzanne|liberar a (sua )?caixa|nenhuma caixa/.test(html), nome + ': nada da frase antiga');
  }
});

test('RESGATE: «telefone no cadastro antigo» no lugar de «telefone no Kommo» e «histórico do paciente» no lugar de «Painel CEO»', () => {
  const html = paginaDoResgate(ORIGEM);
  assert.ok(html.includes("'telefone no cadastro antigo'")); assert.ok(!html.includes("'telefone no Kommo'"));
  assert.ok(html.includes('fica tudo no histórico do paciente.')); assert.ok(!html.includes('Painel CEO'));
});

test('RESGATE (10 de 10, 21/12): a tela fala em «pacientes», não em «leads» (título, resumo, botões, mensagens e lista vazia)', () => {
  const html = paginaDoResgate(ORIGEM);
  assert.ok(html.includes('<title>Resgate de pacientes · Doutor Digital</title>') && html.includes('📞 Resgate de pacientes'));
  for (const frase of ['Pacientes no período', '+ Novo paciente', 'Nenhum paciente neste filtro.', 'Salvar paciente', 'Esse paciente já estava registrado.', 'Paciente salvo.']) assert.ok(html.includes(frase), frase);
  // o que a pessoa lê: nenhum texto visível com «lead» (os nomes de campo e de rota do código ficam: D.leads, /resgate/lead)
  assert.ok(!/['>](?:[^'<>]*\s)?(Novo lead|Salvar lead|Leads no período|Lead salvo|Nenhum lead|Esse lead|Resgate de leads)/.test(html), 'sobrou «lead» à vista');
});
