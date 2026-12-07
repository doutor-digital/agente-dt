/**
 * Backtest do radar de erros: reexecuta, de 3 em 3 horas, a MESMA lógica da produção (`avaliarRadar` + `rodarRadar`, com o teto de mensagens por
 * dia e o estado em memória) sobre os dados coletados por `coletar.mts`.
 *   npx tsx ops/radar-erros/backtest.mts 60 3 [lista]     (variáveis: DESDE=10 ignora os 10 primeiros dias, de base curta; ZERO=a,b muda a lista de zero tolerância)
 */
// Backtest do radar: reexecuta, de 3 em 3 horas nos últimos 60 dias, a MESMA lógica (avaliarRadar + rodarRadar) sobre os dados reais coletados.
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { CATEGORIAS, CATEGORIA_POR_ID, avaliarRadar, indexar, rodarRadar, chaveDoRadar, type Casos, type Denominador, type Sinal } from '../../backend/src/lib/radar-erros.js';
import type { EstadoAlerta, EstadoStore } from '../../backend/src/lib/vigia-rede.js';

const dir = (process.env.RADAR_DADOS ?? `${dirname(fileURLToPath(import.meta.url))}/dados`) + '/';
const IGN = new Set(['hm-tecnologia', 'magalhaes-advocacia']);
const arquivos = readdirSync(dir).filter((f) => /^dados-[a-z+]+\.json$/.test(f));
let casos: Casos[] = [];
let dens: Denominador[] = [];
let fimDados = 0;
let mudancas: any[] = [];
for (const f of arquivos) {
  const j = JSON.parse(readFileSync(dir + f, 'utf8')) as { fim: string; saida: Record<string, { casos: any[]; dens: any[]; mudancas?: any[] }> };
  fimDados = Math.max(fimDados, Date.parse(j.fim));
  for (const p of Object.values(j.saida)) {
    if ((p as any).mudancas) mudancas = (p as any).mudancas;
    for (const c of p.casos) casos.push({ ...c, hora: typeof c.hora === 'string' ? Date.parse(c.hora) : c.hora });
    for (const d of p.dens) dens.push({ ...d, hora: typeof d.hora === 'string' ? Date.parse(d.hora) : d.hora });
  }
}
casos = casos.filter((c) => !IGN.has(c.unidade));
dens = dens.filter((d) => !IGN.has(d.unidade));
console.error('arquivos', arquivos.join(','), 'casos', casos.length, 'dens', dens.length);
const ix = indexar({ casos, dens, mudancas });

const H = 3_600_000, D = 24 * H;
const dias = Number(process.argv[2] ?? 60);
const ignorarDias = Number(process.env.DESDE ?? 0);
const passoH = Number(process.argv[3] ?? 3);
const m = new Map<string, EstadoAlerta>();
const store: EstadoStore = {
  async listar() { return [...m.values()]; },
  async abrir(chave, abertoEm, vistoEm) { m.set(chave, { chave, abertoEm, ultimoVistoEm: vistoEm, ultimoAvisoEm: null, lembretes: 0, resolvidoEm: null }); },
  async visto(chave, v) { const e = m.get(chave); if (e) e.ultimoVistoEm = v; },
  async avisou(chave, q) { const e = m.get(chave); if (e) e.ultimoAvisoEm = q; },
  async fechar(chave, q) { const e = m.get(chave); if (e) e.resolvidoEm = q; },
};
const cobertas = new Set(CATEGORIAS.map((c) => c.id));
// variações para calibrar: ZERO=id,id (quem é zero tolerância), SEMRES=1 desliga as de "resumo" (já são), DESDE=n ignora os primeiros n dias (base curta)
if (process.env.ZERO !== undefined) for (const c of CATEGORIAS as any[]) if (c.aviso !== 'resumo') c.aviso = process.env.ZERO.split(',').includes(c.id) ? 'zero' : 'pico';
interface Av { t: number; chave: string; unidade: string; cat: string; texto: string; razao: number; n: number; janela: string; zero: boolean }
const avisos: Av[] = [];
const t0 = Math.floor(fimDados / H) * H - dias * D;
for (let t = t0; t <= fimDados; t += passoH * H) {
  const sinais = avaliarRadar(ix, t);
  const por = new Map(sinais.map((s) => [chaveDoRadar(s.unidade, s.cat), s]));
  const r = await rodarRadar({ sinais, cobertas, store, enviar: async () => true, agora: new Date(t) });
  for (const x of r) if (x.acao === 'novo' && x.texto !== undefined && x.entregue && t >= t0 + ignorarDias * D) {
    const s = por.get(x.chave) as Sinal;
    const j = s.pico === '7d' ? s.j7 : s.j24;
    avisos.push({ t, chave: x.chave, unidade: s.unidade, cat: s.cat, texto: x.texto ?? '', razao: j.razao, n: j.n, janela: s.pico ?? 'zero', zero: s.pico === null });
  }
}
writeFileSync(dir + 'avisos.json', JSON.stringify(avisos));
const dia = (t: number) => new Date(t - 3 * H).toISOString().slice(0, 10);
const semanas = dias / 7;
const msgs = new Map<string, Av>();
for (const a of avisos) msgs.set(a.t + '|' + a.texto, a);
const mensagens = [...msgs.values()];
console.log(`TOTAL: ${avisos.length} unidade×categoria abertas, em ${mensagens.length} MENSAGENS em ${dias} d  (${(mensagens.length / semanas).toFixed(1)} mensagens/semana)`);
const msgPorSem = new Map<string, number>();
for (const a of mensagens) { const d = new Date(a.t - 3 * H); const seg = new Date(d.getTime() - ((d.getUTCDay() + 6) % 7) * D).toISOString().slice(0, 10); msgPorSem.set(seg, (msgPorSem.get(seg) ?? 0) + 1); }
console.log('MENSAGENS POR SEMANA:', [...msgPorSem.entries()].sort().map(([s, n]) => `${s}=${n}`).join(' '));
const msgPorCat = new Map<string, number>();
for (const a of mensagens) msgPorCat.set(a.cat, (msgPorCat.get(a.cat) ?? 0) + 1);
console.log('MENSAGENS POR CATEGORIA:', [...msgPorCat.entries()].sort((a, b) => b[1] - a[1]).map(([c, n]) => `${c}=${n}`).join(' '));
const porCat = new Map<string, number>();
for (const a of avisos) porCat.set(a.cat, (porCat.get(a.cat) ?? 0) + 1);
console.log('POR CATEGORIA:', [...porCat.entries()].sort((a, b) => b[1] - a[1]).map(([c, n]) => `${c}=${n}`).join(' '));
const porSem = new Map<string, number>();
for (const a of avisos) { const d = new Date(a.t - 3 * H); const seg = new Date(d.getTime() - ((d.getUTCDay() + 6) % 7) * D).toISOString().slice(0, 10); porSem.set(seg, (porSem.get(seg) ?? 0) + 1); }
console.log('POR SEMANA:', [...porSem.entries()].sort().map(([s, n]) => `${s}=${n}`).join(' '));
if (process.argv[4] === 'lista') for (const a of avisos) console.log(`${dia(a.t)} ${new Date(a.t - 3 * H).toISOString().slice(11, 16)} ${a.unidade} ${a.cat} ${a.janela} n=${a.n} ${a.razao.toFixed(1)}x`);
