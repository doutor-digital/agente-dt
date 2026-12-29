#!/usr/bin/env node
/**
 * Gera os «N exemplos» legíveis da organização do cartão pela IA a partir do diário (`organizacao_ia_registros`).
 * Só LÊ stdin (linhas JSON que o `exemplos.sh` tira do banco em modo somente leitura) e imprime markdown. Não fala com Kommo nem com banco.
 * O nome do paciente nunca está no diário inteiro: só o MASCARADO («Maria S.»). A frase do paciente que prova cada mudança vem junto.
 *
 *   node ops/organizacao-ia/exemplos.mjs [--n=20] < linhas.jsonl
 *
 * Escolha dos exemplos: variedade antes de quantidade — pega primeiro um de cada TIPO de mudança (Quente, Morno, Frio, EM ESPERA,
 * PERDIDO por motivo, EM NEGOCIAÇÃO, CONFERIR NA FRANQUIA, campos), depois completa pelos mais recentes. Um cartão por exemplo.
 */
import { createInterface } from 'node:readline';

const n = Number((process.argv.find((a) => a.startsWith('--n=')) ?? '--n=20').slice(4)) || 20;

export function tipoDoExemplo(r) {
  const muda = (r.plano?.mudancas ?? []);
  const etapa = muda.find((m) => m.tipo === 'etapa');
  if (etapa) return `etapa:${etapa.alvo}${etapa.motivoDePerda ? ':' + etapa.motivoDePerda : ''}`;
  const q = muda.find((m) => m.tipo === 'campo' && m.campo === 'qualificacao');
  if (q) return `qualificacao:${q.depois}`;
  return 'campos';
}

export function escolher(linhas, total = 20) {
  const vistos = new Set();
  const unicos = [];
  for (const r of linhas) {
    const chave = `${r.slug}:${r.kommo_lead_id}`;
    if (vistos.has(chave)) continue;
    vistos.add(chave);
    unicos.push(r);
  }
  const porTipo = new Map();
  for (const r of unicos) {
    const t = tipoDoExemplo(r);
    porTipo.set(t, [...(porTipo.get(t) ?? []), r]);
  }
  const escolhidos = [];
  // uma rodada por tipo, na ordem em que aparecem, até acabar os tipos; depois completa pelos mais recentes
  for (let i = 0; escolhidos.length < total; i++) {
    let algum = false;
    for (const lista of porTipo.values()) {
      if (lista[i] && escolhidos.length < total) {
        escolhidos.push(lista[i]);
        algum = true;
      }
    }
    if (!algum) break;
  }
  return escolhidos;
}

const hora = (iso) => new Date(iso).toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
const unidade = (slug) => (slug.endsWith('salto') ? 'Salto' : slug.endsWith('tatui') ? 'Tatuí' : slug);
const campoNome = { qualificacao: '★ Qualificação', queixa: '✎ Queixa', regiao_dor: '⚕ Região da dor', cidade: '⌂ Cidade' };

export function formatar(r, i) {
  const f = r.fatos?.fatos ?? {};
  const linhas = [];
  linhas.push(`### ${i + 1}. ${unidade(r.slug)} · ${r.fatos?.nome ?? 'sem nome'} · cartão ${r.kommo_lead_id} · ${hora(r.criado_em)} · ${r.modo === 'seco' ? 'SECO (nada foi gravado)' : 'LIGADO'}`);
  linhas.push(`- Etapa agora: ${r.etapa_antes ?? '?'}`);
  for (const m of r.plano?.mudancas ?? []) {
    if (m.tipo === 'campo') linhas.push(`- ${campoNome[m.campo] ?? m.campo}: ${m.antes ?? '(vazio)'} → **${m.depois}** — ${m.porque}${m.trecho ? `\n  - paciente: «${m.trecho}»` : ''}`);
    else {
      const extra = [m.motivoDePerda && `motivo «${m.motivoDePerda}»`, m.motivoDaEspera && `motivo da espera «${m.motivoDaEspera}»`, m.retomarEm && `Retomar em ${m.retomarEm.split('-').reverse().join('/')} (${m.origemDaData === 'paciente' ? 'a data que o paciente deu' : 'padrão da unidade'})`, m.origemDaData === 'sem_data' && (m.dataRecusada ? 'sem «Retomar em» (a data do paciente está fora do prazo)' : 'sem «Retomar em» (não há data combinada)')].filter(Boolean).join(' · ');
      linhas.push(`- ETAPA: ${m.antes} → **${m.depois}**${m.soCampos ? ' (só completa os campos)' : ''}${extra ? ` · ${extra}` : ''} — ${m.porque}${m.trecho ? `\n  - paciente: «${m.trecho}»` : ''}`);
    }
  }
  for (const p of r.plano?.pulos ?? []) linhas.push(`- (não faria) ${p.oQue}: ${p.porque}`);
  if (r.plano?.temperatura) linhas.push(`- Regra do Quente: ${r.plano.temperatura.temperatura} — ${r.plano.temperatura.porque}`);
  if (f.cidade || f.dorTratada) linhas.push(`- A IA entendeu: cidade ${f.cidade ?? '—'} · dor tratada ${f.dorTratada ?? '—'} · quer avaliar ${f.querAvaliar ?? '—'} · marcou ${f.marcou ?? '—'} · situação ${f.situacao ?? '—'}`);
  for (const rec of r.fatos?.recusas ?? []) linhas.push(`- (a IA disse, o código recusou) ${rec}`);
  return linhas.join('\n');
}

async function main() {
  const linhas = [];
  for await (const l of createInterface({ input: process.stdin })) {
    const t = l.trim();
    if (!t) continue;
    try { linhas.push(JSON.parse(t)); } catch { /* linha que não é JSON (aviso do psql) */ }
  }
  const sel = escolher(linhas, n);
  const placar = new Map();
  for (const r of linhas) placar.set(tipoDoExemplo(r), (placar.get(tipoDoExemplo(r)) ?? 0) + 1);
  console.log(`# Exemplos da organização do cartão pela IA — ${sel.length} de ${linhas.length} decisões (${new Set(linhas.map((r) => `${r.slug}:${r.kommo_lead_id}`)).size} cartões)\n`);
  console.log('Placar do período (decisões com mudança):\n');
  for (const [t, c] of [...placar.entries()].sort((a, b) => b[1] - a[1])) console.log(`- ${t}: ${c}`);
  console.log('');
  sel.forEach((r, i) => console.log(formatar(r, i) + '\n'));
}

if (import.meta.url === `file://${process.argv[1]}`) await main();
