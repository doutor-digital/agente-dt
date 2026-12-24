// Vigia externo do agente-dt. Roda no GitHub Actions (fora da VPS), a cada 10 min.
// Consulta GET /api/health/ia, decide com as regras de backend/src/lib/watchdog-decisao.ts (as mesmas testadas na suíte)
// e avisa o João por WhatsApp (Kapso) e Telegram. Nunca imprime URL, token, chave nem número: o repositório é PÚBLICO.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { ESTADO_VAZIO, avancar, avisoDeTeste, observar, umaLinha } from '../../backend/src/lib/watchdog-decisao.ts';
import { conferirTudo, decidir } from './vigia-extra.mjs';

const env = (k, padrao = '') => String(process.env[k] || padrao).trim(); // secret vazio no Actions chega como '', não como ausente
const ARQUIVO = env('ESTADO_ARQUIVO', 'estado/vigia.json');
const MODO_TESTE = ['1', 'true'].includes(env('MODO_TESTE').toLowerCase());

const log = (o) => console.log(JSON.stringify(o));

// ── 1. consulta a saúde (2 tentativas: um soluço de rede não é queda) ───────────────────────────────────────────────

async function consultar() {
  const url = env('HEALTH_URL');
  try {
    // só https: o token vai no cabeçalho, e um http:// o mandaria em claro no 1º salto
    if (new URL(url).protocol !== 'https:' && !env('VIGIA_PERMITE_HTTP')) throw new Error('so https');
  } catch {
    return { status: 404, corpo: { error: 'url_invalida' } }; // segredo mal colado (sem https://): é o vigia que está cego, não o servidor que caiu
  }
  let ultimo = { status: null, corpo: null };
  for (let tentativa = 1; tentativa <= 2; tentativa++) {
    try {
      const r = await fetch(url, { headers: { 'X-Health-Token': env('HEALTH_IA_TOKEN'), Accept: 'application/json' }, signal: AbortSignal.timeout(20_000), redirect: 'manual' });
      const texto = await r.text();
      let corpo = null;
      try {
        corpo = JSON.parse(texto);
      } catch {
        corpo = null;
      }
      ultimo = { status: r.status, corpo };
      if (r.status < 500 && r.status !== 429) return ultimo;
    } catch {
      ultimo = { status: null, corpo: null };
    }
    if (tentativa < 2) await new Promise((res) => setTimeout(res, Number(env('ESPERA_ENTRE_TENTATIVAS_MS', '8000'))));
  }
  return ultimo;
}

// ── 2. canais de aviso (independentes entre si; basta um chegar) ────────────────────────────────────────────────────

async function postar(url, cabecalhos, corpo) {
  const r = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json', ...cabecalhos }, body: JSON.stringify(corpo), signal: AbortSignal.timeout(20_000) });
  const j = await r.json().catch(() => null);
  return { ok: r.ok, status: r.status, codigo: j?.error?.code ?? j?.error_code ?? null };
}

/** WhatsApp pelo Kapso. Modelo aprovado primeiro (vale a qualquer hora); texto livre só como segunda tentativa (a Meta só aceita dentro de 24 h da última mensagem do João). */
async function enviarKapso(texto) {
  const chave = env('KAPSO_API_KEY');
  const numeroId = env('KAPSO_PHONE_NUMBER_ID');
  const para = env('ALERTA_WHATSAPP_NUMERO').replace(/\D/g, '');
  if (!chave || !numeroId || !para) return { canal: 'whatsapp', configurado: false, ok: false };
  if (!/^\d{10,15}$/.test(para)) return { canal: 'whatsapp', configurado: true, ok: false, motivo: 'número inválido' };
  const url = `${env('KAPSO_BASE', 'https://api.kapso.ai/meta/whatsapp/v24.0').replace(/\/+$/, '')}/${encodeURIComponent(numeroId)}/messages`;
  const cab = { 'X-API-Key': chave };
  let modelo = { ok: false, status: 0, codigo: null };
  try {
    modelo = await postar(url, cab, {
      messaging_product: 'whatsapp',
      to: para,
      type: 'template',
      template: { name: env('KAPSO_TEMPLATE', 'alerta_sistema'), language: { code: env('KAPSO_TEMPLATE_IDIOMA', 'pt_BR') }, components: [{ type: 'body', parameters: [{ type: 'text', text: umaLinha(texto, 900) }] }] },
    });
  } catch {
    // o modelo estourou o prazo ou a rede falhou: ainda vale tentar o texto livre abaixo. Se a Meta tinha aceitado o modelo antes de a
    // resposta voltar, o João recebe a mensagem duas vezes: duplicado raro e aceito de propósito (perder o alerta é pior).
  }
  try {
    if (modelo.ok) return { canal: 'whatsapp', configurado: true, ok: true, via: 'modelo' };
    // Texto livre é só TENTATIVA EXTRA, nunca prova de entrega: fora da janela de 24 h a Meta devolve 200, aceita e descarta depois
    // (o erro 131047 só chega pelo webhook). Por isso `ok: false` aqui: sem modelo aprovado ou Telegram, a rodada fica vermelha.
    await postar(url, cab, { messaging_product: 'whatsapp', to: para, type: 'text', text: { body: texto } });
    return { canal: 'whatsapp', configurado: true, ok: false };
  } catch (err) {
    return { canal: 'whatsapp', configurado: true, ok: false, motivo: String(err?.name ?? 'erro') };
  }
}

async function enviarTelegram(texto) {
  const token = env('TELEGRAM_BOT_TOKEN');
  const chat = env('TELEGRAM_CHAT_ID');
  if (!token || !chat) return { canal: 'telegram', configurado: false, ok: false };
  try {
    const r = await postar(`${env('TELEGRAM_API', 'https://api.telegram.org').replace(/\/+$/, '')}/bot${token}/sendMessage`, {}, { chat_id: chat, text: texto, disable_web_page_preview: true });
    return { canal: 'telegram', configurado: true, ok: r.ok, status: r.status };
  } catch (err) {
    return { canal: 'telegram', configurado: true, ok: false, motivo: String(err?.name ?? 'erro') };
  }
}

async function avisar(texto) {
  const r = await Promise.all([enviarKapso(texto), enviarTelegram(texto)]);
  // O log do Actions é PÚBLICO (o repositório é público): só canal e ok/falhou, sem status, código, motivo, causa, unidade ou número.
  for (const c of r) log({ canal: c.canal, ok: c.ok });
  return r.some((c) => c.ok);
}

// ── 3. estado entre rodadas (cache do Actions) ──────────────────────────────────────────────────────────────────────

function lerEstado() {
  try {
    return existsSync(ARQUIVO) ? JSON.parse(readFileSync(ARQUIVO, 'utf8')) : null;
  } catch {
    console.log('::warning::o estado do vigia existe mas não pôde ser lido: recomeçando do zero (um incidente aberto pode ser reanunciado)');
    return null;
  }
}
function gravarEstado(e) {
  mkdirSync(dirname(ARQUIVO), { recursive: true });
  writeFileSync(ARQUIVO, JSON.stringify(e));
}

// ── 4. a rodada ─────────────────────────────────────────────────────────────────────────────────────────────────────

async function main() {
  if (MODO_TESTE) {
    const chegou = await avisar(avisoDeTeste(env('MOTIVO_DO_TESTE', 'manual')).texto);
    log({ teste: true, entregue: chegou });
    return chegou ? 0 : 1;
  }

  if (!env('HEALTH_URL')) {
    // Segredo ainda não cadastrado: sair VERDE com aviso. Vermelho aqui seria ~144 e-mails de «falhou» por dia até alguém cadastrar.
    console.log('::warning::HEALTH_URL não está cadastrado nos segredos do GitHub: o vigia externo está DESLIGADO (docs/vigia-externo.md)');
    log({ vigia: 'desligado' });
    return 0;
  }
  const resposta = await consultar();
  const obs = observar(resposta);
  const anterior = lerEstado();
  const { avisos, estado } = avancar(anterior ?? ESTADO_VAZIO, obs, Date.now());
  // sem tipo, causa, unidade ou número no log público: só se a rodada viu algo e quantos avisos saíram
  log({ rodada: obs.tipo === 'ok' ? 'ok' : 'atencao', avisos: avisos.length });

  let entregue = true;
  for (const a of avisos) {
    if (!(await avisar(a.texto))) entregue = false;
  }

  if (entregue) {
    gravarEstado(estado);
    return 0;
  }
  // Não chegou por canal nenhum: NÃO gasta o throttle (a próxima rodada tenta de novo) e deixa a rodada VERMELHA, que o
  // GitHub avisa por e-mail: o último recurso de quem não sabe que o alerta não está saindo.
  const voltou = avisos.some((a) => a.tipo === 'voltou');
  gravarEstado(voltou ? (anterior ?? ESTADO_VAZIO) : { ...estado, ultimoAviso: anterior?.ultimoAviso ?? {} });
  log({ erro: 'nenhum canal confirmou a entrega (modelo do WhatsApp aprovado ou Telegram)' });
  return 1;
}

// ── 4. conferências extras (E4: Evolution do 9103, número do Kapso, batimento do vigia); cada uma desligada sem o seu segredo ──
// EXTRAS_SO_OBSERVAR=1 (rodada manual): lê, mostra o resultado no log («kapso»: «ok»…) e NÃO avisa nem mexe no estado: uma rodada à mão não conta como «2ª rodada seguida».
async function extras() {
  const arq = env('ESTADO_EXTRA_ARQUIVO', 'estado/vigia-extra.json');
  try {
    let anterior = {};
    try {
      if (existsSync(arq)) anterior = JSON.parse(readFileSync(arq, 'utf8'));
    } catch {
      anterior = {};
    }
    const resultados = await conferirTudo(env);
    const { avisos, estado } = decidir(anterior, resultados, Date.now());
    const soObservar = ['1', 'true'].includes(env('EXTRAS_SO_OBSERVAR').toLowerCase());
    log({ extras: Object.fromEntries(Object.entries(resultados).map(([k, r]) => [k, r.estado])), avisos: soObservar ? 0 : avisos.length, ...(soObservar ? { observando: true } : {}) });
    if (soObservar) return 0;
    let entregue = true;
    for (const a of avisos) {
      if (await avisar(a.texto)) continue;
      entregue = false;
      // o aviso que NÃO chegou não gasta o throttle (a próxima rodada tenta de novo); os que chegaram ficam gravados, senão sairiam de novo
      estado[a.chave] = { falhas: estado[a.chave]?.falhas ?? 0, avisadoEm: anterior[a.chave]?.avisadoEm ?? null };
    }
    try {
      mkdirSync(dirname(arq), { recursive: true });
      writeFileSync(arq, JSON.stringify(estado));
    } catch {
      console.log('::warning::o estado das conferências extras não pôde ser gravado: os mesmos avisos podem se repetir na próxima rodada');
    }
    return entregue ? 0 : 1;
  } catch (e) {
    log({ extras: 'erro', motivo: String(e?.name || 'erro') }); // nunca derruba a ronda principal
    return 0;
  }
}

const codigo = await main();
const codigoExtra = MODO_TESTE ? 0 : await extras();
process.exitCode = codigo || codigoExtra;
