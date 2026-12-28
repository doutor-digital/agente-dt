#!/usr/bin/env node
// Cria na Kommo de Tatuí o campo «⌂ Cidade», com o mesmo nome e tipo do de Salto (decisão do João, 28/12/2026).
// Roda no COMPUTADOR do João (nunca dentro do contêiner do agente). As credenciais vêm do banco por ssh, em sessão SÓ LEITURA.
//
//   node ops/organizacao-ia/campo-cidade-tatui.mjs          # medir: só confere as duas contas e imprime o id, se já existir
//   node ops/organizacao-ia/campo-cidade-tatui.mjs criar    # cria em Tatuí (idempotente: se já existe, não cria outro) e imprime o id
//
// O código acha o campo pelo NOME: nada precisa receber o id.
import { execFileSync } from 'node:child_process';
import { homedir } from 'node:os';

const MODO = process.argv[2] ?? 'medir';
if (!['medir', 'criar'].includes(MODO)) {
  console.error('uso: campo-cidade-tatui.mjs [medir|criar]');
  process.exit(2);
}
const SALTO = 'doutor-hernia-salto';
const TATUI = 'doutor-hernia-tatui';
const NOME = /^⌂ ?cidade$/i;

function credenciais() {
  const sql = `SET default_transaction_read_only=on;
select slug || chr(9) || kommo_subdomain || chr(9) || kommo_access_token from units where slug in ('${SALTO}','${TATUI}');`;
  const saida = execFileSync(
    'ssh',
    ['-i', process.env.KEY_VPS ?? `${homedir()}/.ssh/doutordigital_vps`, '-o', 'BatchMode=yes', '-o', 'ConnectTimeout=15', process.env.VPS ?? 'root@89.116.214.130',
      'CID=$(docker ps --filter name=ddagentdb_db --format "{{.ID}}" | head -1); docker exec -i "$CID" psql -U agente -d agente_dt -At -v ON_ERROR_STOP=1 -f -'],
    { input: sql, encoding: 'utf8', timeout: 60_000 },
  );
  const out = {};
  for (const linha of saida.split('\n')) {
    const [slug, sub, token] = linha.split('\t');
    if (token) out[slug] = { sub, token };
  }
  if (!out[SALTO] || !out[TATUI]) throw new Error('não achei a credencial das duas unidades no banco');
  return out;
}

async function kommo({ sub, token }, caminho, corpo) {
  const r = await fetch(`https://${sub}.kommo.com/api/v4${caminho}`, {
    method: corpo ? 'POST' : 'GET',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: corpo ? JSON.stringify(corpo) : undefined,
    signal: AbortSignal.timeout(30_000),
  });
  if (r.status === 204) return {};
  if (!r.ok) throw new Error(`Kommo ${sub} ${caminho}: ${r.status} ${(await r.text()).slice(0, 300)}`);
  return r.json();
}

async function campos(conta) {
  const todos = [];
  for (let page = 1; page <= 20; page++) {
    const j = await kommo(conta, `/leads/custom_fields?limit=250&page=${page}`);
    const lote = j._embedded?.custom_fields ?? [];
    todos.push(...lote);
    if (!j._links?.next) break;
  }
  return todos;
}
const grupos = async (conta) => (await kommo(conta, '/leads/custom_fields/groups'))._embedded?.custom_field_groups ?? [];
const mostra = (c) => `id=${c.id} nome=«${c.name}» tipo=${c.type} grupo=${c.group_id ?? 'principal'}`;

const cred = credenciais();
const salto = (await campos(cred[SALTO])).filter((c) => NOME.test(c.name.trim()));
if (salto.length !== 1) throw new Error(`Salto deveria ter UM campo ⌂ Cidade e tem ${salto.length}: não sei qual copiar`);
console.log(`Salto: ${mostra(salto[0])}`);

const tatui = (await campos(cred[TATUI])).filter((c) => NOME.test(c.name.trim()));
if (tatui.length) {
  for (const c of tatui) console.log(`Tatuí: já existe ${mostra(c)}${c.type === salto[0].type ? '' : ` (ATENÇÃO: em Salto o tipo é ${salto[0].type})`}`);
  process.exit(0);
}
// o grupo (aba) do campo é por conta: acha em Tatuí o de mesmo nome do de Salto; sem par, o campo nasce na aba principal
const nomeDoGrupo = salto[0].group_id ? (await grupos(cred[SALTO])).find((g) => g.id === salto[0].group_id)?.name : null;
const grupo = nomeDoGrupo ? (await grupos(cred[TATUI])).find((g) => g.name === nomeDoGrupo) : null;
const novo = { name: salto[0].name, type: salto[0].type, ...(grupo ? { group_id: grupo.id } : {}) };
console.log(`Tatuí: NÃO existe. ${MODO === 'criar' ? 'Criando' : 'O modo «criar» criaria'} ${JSON.stringify(novo)} (aba em Salto: ${nomeDoGrupo ?? 'principal'})`);
if (MODO !== 'criar') process.exit(0);
const feito = await kommo(cred[TATUI], '/leads/custom_fields', [novo]);
const criado = feito._embedded?.custom_fields?.[0];
if (!criado?.id) throw new Error('o Kommo respondeu sem o id: rode no modo «medir» antes de tentar de novo');
console.log(`Tatuí: criado ${mostra(criado)}`);
