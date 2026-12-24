// VIGIA EXTRA (E4 do plano de segurança, 17/12/2026): três conferências a mais no vigia-externo, cada uma DESLIGADA enquanto o seu
// segredo/variável não existir (nada quebra ao mesclar):
//   evolution9103  instância Evolution do 9103 no estado «open»   → segredos EVOLUTION_URL, EVOLUTION_INSTANCIA_9103, EVOLUTION_TOKEN_9103
//                  (use o token DA INSTÂNCIA, não a chave global da Evolution: menor privilégio)
//   kapso          número oficial do Kapso saudável (status CONNECTED e qualidade ≠ RED), com os segredos que o vigia JÁ tem
//                  (KAPSO_API_KEY, KAPSO_PHONE_NUMBER_ID). Nenhum segredo novo. Quem tem MAIS de um número (Trauma, Parauapebas 0153,
//                  Parauapebas 5883, Imperatriz…) cadastra o segredo opcional KAPSO_NUMEROS_VIGIADOS: «id», «id=Rótulo» separados por
//                  vírgula; cada número vira uma conferência própria (kapso, kapso2, kapso3…) com o rótulo só no AVISO (privado).
//   vigia          batimento do vigia de menções (PC do João): variável de repositório VIGIA_BATIMENTO = epoch em segundos, gravada
//                  por ops/vigia-batimento-joao.sh. Só cobra dentro de VIGIA_JANELA (horário de Brasília, padrão «08-20»: o PC desliga 20h).
// Regra de aviso: 2 rodadas seguidas falhando (≈ 20 min) → ALERTA; lembrete a cada 2 h; «voltou ao normal» quando volta. Nada de URL,
// token ou número no log (o repositório é PÚBLICO).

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
  // 200 sem status NEM qualidade não prova nada (proxy que devolve outra coisa): verde falso é pior que alarme.
  if (!st && !q) return { estado: 'falha', resumo: 'a resposta veio sem status nem qualidade (não dá para provar que o número está saudável)' };
  if (st && st !== 'CONNECTED') return { estado: 'falha', resumo: `status ${st}` };
  if (q === 'RED') return { estado: 'falha', resumo: 'qualidade VERMELHA na Meta' };
  return { estado: 'ok', resumo: `${st || '?'} · ${q || '?'}` };
}

// janela «HH-HH» no horário de Brasília (UTC−3, sem horário de verão)
export function dentroDaJanela(agoraMs, janela = '08-20') {
  const m = String(janela).match(/^(\d{1,2})-(\d{1,2})$/);
  const [ini, fim] = m ? [Number(m[1]), Number(m[2])] : [8, 20];
  const h = new Date(agoraMs - 3 * 3600 * 1000).getUTCHours();
  return ini <= fim ? h >= ini && h < fim : h >= ini || h < fim;
}

export function julgarBatimento(valor, agoraMs, janela, maxMin = 20) {
  const v = String(valor ?? '').trim();
  if (!v || v.startsWith('pausado')) return { estado: 'desligado', resumo: v ? 'vigia pausado de propósito' : 'sem batimento cadastrado' };
  if (!dentroDaJanela(agoraMs, janela)) return { estado: 'desligado', resumo: 'fora da janela' };
  const seg = Number(v);
  if (!Number.isFinite(seg)) return { estado: 'falha', resumo: 'batimento ilegível' };
  const min = Math.floor((agoraMs / 1000 - seg) / 60);
  return min > maxMin ? { estado: 'falha', resumo: `sem batimento há ${min} min (o PC está ligado? o cron do vigia roda?)` } : { estado: 'ok', resumo: `${min} min` };
}

// estado: { [chave]: { falhas, avisadoEm } }  →  { avisos: [{chave,tipo,texto}], estado }
export function decidir(anterior, resultados, agoraMs) {
  const estado = { ...(anterior || {}) };
  const avisos = [];
  for (const [chave, r] of Object.entries(resultados)) {
    const a = estado[chave] || { falhas: 0, avisadoEm: null };
    if (r.estado === 'falha') {
      const falhas = a.falhas + 1;
      let avisadoEm = a.avisadoEm;
      if (falhas >= FALHAS_PARA_AVISAR && (!avisadoEm || agoraMs - avisadoEm >= LEMBRETE_MS)) {
        avisos.push({ chave, tipo: avisadoEm ? 'lembrete' : 'alerta', texto: `${avisadoEm ? 'LEMBRETE' : 'ALERTA'} Doutor Digital: ${tituloDe(chave, r)} com problema: ${r.resumo}.` });
        avisadoEm = agoraMs;
      }
      estado[chave] = { falhas, avisadoEm };
    } else if (r.estado === 'ok') {
      if (a.avisadoEm) avisos.push({ chave, tipo: 'voltou', texto: `OK Doutor Digital: ${tituloDe(chave, r)} voltou ao normal.` });
      estado[chave] = { falhas: 0, avisadoEm: null };
    } else {
      estado[chave] = { falhas: 0, avisadoEm: null }; // desligado / fora da janela: zera em silêncio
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
  const evoUrl = env('EVOLUTION_URL');
  const evoInst = env('EVOLUTION_INSTANCIA_9103');
  const evoTok = env('EVOLUTION_TOKEN_9103');
  if (evoUrl && evoInst && evoTok) {
    if (!soHttps(evoUrl)) res.evolution9103 = { estado: 'falha', resumo: 'EVOLUTION_URL sem https://' };
    else {
      const r = await pegarJson(`${evoUrl.replace(/\/+$/, '')}/instance/connectionState/${encodeURIComponent(evoInst)}`, { apikey: evoTok });
      res.evolution9103 = julgarEvolution(r.status, r.corpo);
    }
  } else res.evolution9103 = { estado: 'desligado', resumo: 'segredos da Evolution não cadastrados' };

  const kChave = env('KAPSO_API_KEY');
  const numeros = numerosDoKapso(env('KAPSO_PHONE_NUMBER_ID'), env('KAPSO_NUMEROS_VIGIADOS'));
  if (kChave && numeros.length) {
    const base = env('KAPSO_BASE', 'https://api.kapso.ai/meta/whatsapp/v24.0').replace(/\/+$/, '');
    for (const [i, n] of numeros.entries()) {
      const r = await pegarJson(`${base}/${encodeURIComponent(n.id)}?fields=status,quality_rating`, { 'X-API-Key': kChave });
      // chave estável por posição (o log do Actions é público: nada de id nem rótulo ali); o rótulo só vai no aviso
      res[i === 0 ? 'kapso' : `kapso${i + 1}`] = { ...julgarKapso(r.status, r.corpo), titulo: n.rotulo ? `número oficial do Kapso (${n.rotulo})` : undefined };
    }
  } else res.kapso = { estado: 'desligado', resumo: 'segredos do Kapso não cadastrados' };

  res.vigia = julgarBatimento(env('VIGIA_BATIMENTO'), agoraMs, env('VIGIA_JANELA', '08-20'), Number(env('VIGIA_BATIMENTO_MAX_MIN', '20')));
  return res;
}
