// VIGIA EXTRA (E4 do plano de segurança, 17/12/2026): três conferências a mais no vigia-externo, cada uma DESLIGADA enquanto o seu
// segredo/variável não existir (nada quebra ao mesclar):
//   evolution9103  instância Evolution do 9103 no estado «open»   → segredos EVOLUTION_URL, EVOLUTION_INSTANCIA_9103, EVOLUTION_TOKEN_9103
//                  (use o token DA INSTÂNCIA, não a chave global da Evolution: menor privilégio)
//   kapso          número oficial do Kapso saudável (status CONNECTED e qualidade ≠ RED). NASCE DESLIGADA até
//                  existirem os segredos KAPSO_API_KEY e KAPSO_PHONE_NUMBER_ID (hoje o repositório NÃO os tem). Quem tem MAIS de um número oficial (uma clínica por
//                  número) cadastra o segredo opcional KAPSO_NUMEROS_VIGIADOS: «id», «id=Rótulo» separados por
//                  vírgula; cada número vira uma conferência própria (kapso, kapso2, kapso3…) com o rótulo só no AVISO (privado).
//   vigia          batimento do vigia de menções (PC do João): variável de repositório VIGIA_BATIMENTO = epoch em segundos, gravada
//                  por ops/vigia-batimento-joao.sh. Só cobra dentro de VIGIA_JANELA (horário de Brasília, padrão «08-20»: o PC desliga 20h), só
//                  em VIGIA_DIAS (dias da semana, 0=domingo, padrão «1-5»: sábado e domingo a rede está fechada) e só depois de 30 min
//                  de janela aberta (o PC liga, o cron do batimento roda: o valor de ontem à noite não é falha) e não
//                  cobra nos feriados fixos 25/12 e 01/01 (VIGIA_FERIADOS, «MM-DD» separados por vírgula).
// Cada conferência do Kapso guarda o estado pelo HASH do id (reordenar a lista não troca o estado de um número pelo de outro).
// Regra de aviso: 2 rodadas seguidas falhando (≈ 20 min) → ALERTA; lembrete a cada 2 h; «voltou ao normal» quando volta. Nada de URL,
// token ou número no log (o repositório é PÚBLICO).

import { createHash } from 'node:crypto';

export const LEMBRETE_MS = 2 * 60 * 60 * 1000;
export const FALHAS_PARA_AVISAR = 2;
const TITULO = { evolution9103: 'WhatsApp 9103 (Evolution)', kapso: 'número oficial do Kapso', vigia: 'vigia de menções do 9103 (PC)' };
const tituloDe = (chave, r) => r?.titulo || TITULO[chave] || chave;

// ---------- decisões puras (testadas) ----------

export function julgarEvolution(status, corpo) {
  if (status === null) return { estado: 'falha', resumo: 'a Evolution não respondeu' };
  if (status !== 200) return { estado: 'falha', resumo: `a Evolution respondeu ${status}` };
  const st = String(corpo?.instance?.state ?? corpo?.state ?? '').toLowerCase();
  return st === 'open' ? { estado: 'ok', resumo: 'open' } : { estado: 'falha', resumo: `estado «${st || 'desconhecido'}» (o certo é open: ler o QR de novo)` };
}

export function julgarKapso(status, corpo) {
  if (status === null) return { estado: 'falha', resumo: 'o Kapso não respondeu' };
  if (status !== 200) return { estado: 'falha', resumo: `o Kapso respondeu ${status}` };
  const st = String(corpo?.status ?? '').toUpperCase();
  const q = String(corpo?.quality_rating ?? '').toUpperCase();
  // 200 sem `status` não prova nada (só a qualidade não diz se o número está conectado; proxy que devolve outra coisa): verde falso é pior que alarme.
  if (!st) return { estado: 'falha', resumo: 'a resposta veio sem status (não dá para provar que o número está conectado)' };
  if (st && st !== 'CONNECTED') return { estado: 'falha', resumo: `status ${st}` };
  if (q === 'RED') return { estado: 'falha', resumo: 'qualidade VERMELHA na Meta' };
  return { estado: 'ok', resumo: `${st} · ${q || '?'}` };
}

// janela «HH-HH» no horário de Brasília (UTC−3, sem horário de verão)
export function dentroDaJanela(agoraMs, janela = '08-20') {
  const m = String(janela).match(/^(\d{1,2})-(\d{1,2})$/);
  const [ini, fim] = m ? [Number(m[1]), Number(m[2])] : [8, 20];
  const h = new Date(agoraMs - 3 * 3600 * 1000).getUTCHours();
  return ini <= fim ? h >= ini && h < fim : h >= ini || h < fim;
}

// dias da semana em Brasília, «1-5» (0 = domingo); «0-6» = todos
export function diaVale(agoraMs, dias = '1-5') {
  const m = String(dias).match(/^([0-6])-([0-6])$/);
  const [a, b] = m ? [Number(m[1]), Number(m[2])] : [1, 5];
  const d = new Date(agoraMs - 3 * 3600 * 1000).getUTCDay();
  return a <= b ? d >= a && d <= b : d >= a || d <= b;
}

// feriados fixos «MM-DD» (Brasília): a rede fecha e o PC pode ficar desligado
export function ehFeriado(agoraMs, lista = '12-25,01-01') {
  const d = new Date(agoraMs - 3 * 3600 * 1000);
  const hoje = `${String(d.getUTCMonth() + 1).padStart(2, '0')}-${String(d.getUTCDate()).padStart(2, '0')}`;
  return String(lista).split(',').map((x) => x.trim()).includes(hoje);
}

// minutos desde que a janela abriu hoje (só faz sentido para janela que não vira a meia-noite; senão 24 h, sem carência)
function minutosDeJanela(agoraMs, janela) {
  const m = String(janela).match(/^(\d{1,2})-(\d{1,2})$/);
  const ini = m ? Number(m[1]) : 8;
  const d = new Date(agoraMs - 3 * 3600 * 1000);
  return (d.getUTCHours() - ini) * 60 + d.getUTCMinutes();
}

export const CARENCIA_MIN = 30;

export function julgarBatimento(valor, agoraMs, janela, maxMin = 20, dias = '1-5', feriados = '12-25,01-01') {
  const v = String(valor ?? '').trim();
  if (!v || v.startsWith('pausado')) return { estado: 'desligado', resumo: v ? 'vigia pausado de propósito' : 'sem batimento cadastrado' };
  if (!dentroDaJanela(agoraMs, janela)) return { estado: 'desligado', resumo: 'fora da janela' };
  if (!diaVale(agoraMs, dias)) return { estado: 'desligado', resumo: 'fora dos dias' };
  if (ehFeriado(agoraMs, feriados)) return { estado: 'desligado', resumo: 'feriado' };
  // o PC liga e o cron do batimento roda: o valor de ontem à noite (ou de sexta, numa segunda) não é falha nos primeiros minutos da janela
  const desde = minutosDeJanela(agoraMs, janela);
  if (desde >= 0 && desde < CARENCIA_MIN) return { estado: 'desligado', resumo: 'janela recém-aberta' };
  const seg = Number(v);
  if (!Number.isFinite(seg)) return { estado: 'falha', resumo: 'batimento ilegível' };
  if (seg === 0) return { estado: 'falha', resumo: 'sem batimento (lock não encontrado: o vigia nunca rodou aqui, ou a pasta mudou)' }; // o script do PC grava 0 sem lock
  const min = Math.floor((agoraMs / 1000 - seg) / 60);
  return min > maxMin ? { estado: 'falha', resumo: `sem batimento há ${min} min (o PC está ligado? o cron do vigia roda? o gh do PC ainda está logado?)` } : { estado: 'ok', resumo: `${min} min` };
}

// estado: { [chave]: { falhas, avisadoEm } }  →  { avisos: [{chave,tipo,texto}], estado }
export function decidir(anterior, resultados, agoraMs) {
  const antes = anterior || {};
  const estado = {}; // só as conferências de hoje: a chave de um número que saiu da lista não fica no cache para sempre
  const avisos = [];
  for (const [chave, r] of Object.entries(resultados)) {
    const k = r.chaveEstado || chave;
    const a = antes[k] || { falhas: 0, avisadoEm: null };
    if (r.estado === 'falha') {
      const falhas = a.falhas + 1;
      let avisadoEm = a.avisadoEm;
      if (falhas >= FALHAS_PARA_AVISAR && (!avisadoEm || agoraMs - avisadoEm >= LEMBRETE_MS)) {
        avisos.push({ chave: k, tipo: avisadoEm ? 'lembrete' : 'alerta', texto: `${avisadoEm ? 'LEMBRETE' : 'ALERTA'} Doutor Digital: ${tituloDe(chave, r)} com problema: ${r.resumo}.` });
        avisadoEm = agoraMs;
      }
      estado[k] = { falhas, avisadoEm };
    } else if (r.estado === 'ok') {
      if (a.avisadoEm) avisos.push({ chave: k, tipo: 'voltou', texto: `OK Doutor Digital: ${tituloDe(chave, r)} voltou ao normal.` });
      estado[k] = { falhas: 0, avisadoEm: null };
    } else {
      estado[k] = { falhas: 0, avisadoEm: null }; // desligado / fora da janela: zera em silêncio
    }
  }
  return { avisos, estado };
}

// ---------- rede ----------

async function pegarJson(url, cabecalhos) {
  try {
    const r = await fetch(url, { headers: { Accept: 'application/json', ...cabecalhos }, signal: AbortSignal.timeout(20_000), redirect: 'manual' });
    let corpo = null;
    try { corpo = JSON.parse(await r.text()); } catch { corpo = null; }
    return { status: r.status, corpo };
  } catch {
    return { status: null, corpo: null };
  }
}
const soHttps = (u) => { try { return new URL(u).protocol === 'https:'; } catch { return false; } };

/** O número que envia o alerta + os de KAPSO_NUMEROS_VIGIADOS («id» ou «id=Rótulo», vírgula/quebra de linha). Sem repetição, só dígitos no id. */
export function numerosDoKapso(principal, lista) {
  const vistos = new Set();
  const saida = [];
  const add = (id, rotulo) => {
    const limpo = String(id ?? '').trim();
    if (!/^\d{5,25}$/.test(limpo) || vistos.has(limpo)) return;
    vistos.add(limpo);
    saida.push({ id: limpo, rotulo: String(rotulo ?? '').trim().slice(0, 40) });
  };
  add(principal, '');
  for (const item of String(lista ?? '').split(/[,\n;]+/)) {
    const [id, ...resto] = item.split('=');
    add(id, resto.join('='));
  }
  return saida;
}

export async function conferirTudo(env, agoraMs = Date.now()) {
  const res = {};
  const tarefas = []; // as leituras de rede saem TODAS juntas: 5 números lentos não estouram o prazo do job (cada uma tem o seu timeout de 20 s)
  const evoUrl = env('EVOLUTION_URL');
  const evoInst = env('EVOLUTION_INSTANCIA_9103');
  const evoTok = env('EVOLUTION_TOKEN_9103');
  if (evoUrl && evoInst && evoTok) {
    if (!soHttps(evoUrl)) res.evolution9103 = { estado: 'falha', resumo: 'EVOLUTION_URL sem https://' };
    else {
      res.evolution9103 = null; // reserva o lugar na ordem
      tarefas.push(pegarJson(`${evoUrl.replace(/\/+$/, '')}/instance/connectionState/${encodeURIComponent(evoInst)}`, { apikey: evoTok }).then((r) => { res.evolution9103 = julgarEvolution(r.status, r.corpo); }));
    }
  } else res.evolution9103 = { estado: 'desligado', resumo: 'segredos da Evolution não cadastrados' };

  const kChave = env('KAPSO_API_KEY');
  const numeros = numerosDoKapso(env('KAPSO_PHONE_NUMBER_ID'), env('KAPSO_NUMEROS_VIGIADOS'));
  if (kChave && numeros.length) {
    const base = env('KAPSO_BASE', 'https://api.kapso.ai/meta/whatsapp/v24.0').replace(/\/+$/, '');
    numeros.forEach((n, i) => {
      // chave do LOG por posição (o log do Actions é público: nada de id nem rótulo ali); chave do ESTADO pelo hash do id (reordenar a lista não troca o estado de um número pelo de outro); o rótulo só no aviso
      const chave = i === 0 ? 'kapso' : `kapso${i + 1}`;
      res[chave] = null;
      tarefas.push(pegarJson(`${base}/${encodeURIComponent(n.id)}?fields=status,quality_rating`, { 'X-API-Key': kChave }).then((r) => {
        res[chave] = { ...julgarKapso(r.status, r.corpo), titulo: n.rotulo ? `número oficial do Kapso (${n.rotulo})` : undefined, chaveEstado: `kapso:${createHash('sha256').update(n.id).digest('hex').slice(0, 12)}` };
      }));
    });
  } else res.kapso = { estado: 'desligado', resumo: 'segredos do Kapso não cadastrados' };

  await Promise.all(tarefas);
  res.vigia = julgarBatimento(env('VIGIA_BATIMENTO'), agoraMs, env('VIGIA_JANELA', '08-20'), Number(env('VIGIA_BATIMENTO_MAX_MIN', '20')), env('VIGIA_DIAS', '1-5'), env('VIGIA_FERIADOS', '12-25,01-01'));
  return res;
}
