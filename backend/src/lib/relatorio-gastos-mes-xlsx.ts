/**
 * Excel do relatório de gastos do mês. Só monta a planilha a partir dos dados já lidos (nada de rede nem banco).
 * Câmbio e IOF ficam na aba "Parâmetros" (B4 e B5): mudar ali recalcula tudo, porque as abas usam fórmula.
 */
import ExcelJS from 'exceljs';
import { type DadosRelatorio, type LinhaMetaMoeda, grupoDaClinica, somaMetaPorMoeda } from './relatorio-gastos-mes.js';

const AZUL = 'FF1F4E5A';
const TOTAL = 'FFD6E4E8';
const AMARELO = 'FFFFF4CC';
const USD = '"US$" #,##0.00';
const BRL = '"R$" #,##0.00';
const INT = '#,##0';
const PCT = '0.0%';
const DATA = 'DD/MM/YYYY';
const CAMBIO = "'Parâmetros'!$B$4";
const IOF = "'Parâmetros'!$B$5";

type Celula = string | number | Date | null | { formula: string; result?: number };
const F = (formula: string, result?: number): Celula => ({ formula, result });
/** percentual que não vira #DIV/0! quando o total é zero */
const pct = (num: string, den: string): string => `IF(${den}=0,0,${num}/${den})`;
const r2 = (n: number) => Math.round(n * 100) / 100;
const soma = (o: Record<string, number>) => Object.values(o).reduce((s, n) => s + n, 0);

function titulo(ws: ExcelJS.Worksheet, t: string, sub: string): void {
  ws.getCell('A1').value = t;
  ws.getCell('A1').font = { bold: true, size: 14, color: { argb: AZUL } };
  ws.getCell('A2').value = sub;
  ws.getCell('A2').font = { italic: true, color: { argb: 'FF555555' } };
}

function cabecalho(ws: ExcelJS.Worksheet, linha: number, cols: string[], larguras?: number[]): void {
  cols.forEach((c, i) => {
    const cell = ws.getCell(linha, i + 1);
    cell.value = c;
    cell.font = { bold: true, color: { argb: 'FFFFFFFF' } };
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: AZUL } };
    cell.alignment = { horizontal: 'center', vertical: 'middle', wrapText: true };
  });
  ws.getRow(linha).height = 32;
  larguras?.forEach((w, i) => (ws.getColumn(i + 1).width = w));
}

function linha(ws: ExcelJS.Worksheet, r: number, vals: Celula[], fmts: string[] = [], total = false): void {
  vals.forEach((v, i) => {
    const cell = ws.getCell(r, i + 1);
    cell.value = v as ExcelJS.CellValue;
    if (fmts[i]) cell.numFmt = fmts[i];
    if (total) {
      cell.font = { bold: true };
      cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: TOTAL } };
    }
  });
}

function dias(de: string, ate: string): string[] {
  const out: string[] = [];
  for (let d = new Date(`${de}T00:00:00Z`); d <= new Date(`${ate}T00:00:00Z`); d = new Date(d.getTime() + 86_400_000)) out.push(d.toISOString().slice(0, 10));
  return out;
}
/** Em R$: BRL fica como está, USD pelo câmbio da aba Parâmetros, outra moeda NÃO se converte (fica escrito). */
function emReais(moeda: string, celula: string, valor: number, cambio: number): Celula {
  if (moeda === 'BRL') return F(celula, valor);
  if (moeda === 'USD') return F(`${celula}*${CAMBIO}`, valor * cambio);
  return `sem conversão (${moeda})`;
}
const dataCelula = (iso: string): Date => new Date(`${iso}T00:00:00Z`);
const SEMANA = ['domingo', 'segunda', 'terça', 'quarta', 'quinta', 'sexta', 'sábado'];

export function montarPlanilha(d: DadosRelatorio): ExcelJS.Workbook {
  const wb = new ExcelJS.Workbook();
  wb.calcProperties.fullCalcOnLoad = true;
  const [ano, mm] = d.mes.split('-');
  const nomeMes = `${mm}/${ano}`;
  const periodo = `${d.de.slice(8)} a ${d.ate.slice(8)}/${mm}`;
  const todosDias = dias(d.de, d.ate);

  const metaPorMoeda = somaMetaPorMoeda(d.meta);
  const metaUsd = metaPorMoeda.USD ?? 0;
  const metaBrl = metaPorMoeda.BRL ?? 0;
  const metaOutras = Object.entries(metaPorMoeda).filter(([m]) => m !== 'USD' && m !== 'BRL');

  const wsR = wb.addWorksheet('Resumo');
  const wsC = wb.addWorksheet('Por clínica');
  const wsD = wb.addWorksheet('Por dia');
  const wsP = wb.addWorksheet('Parâmetros');
  const wsA = wb.addWorksheet('IA Anthropic (API de custo)');
  const wsO = wb.addWorksheet('OpenAI (detalhe)');
  const wsM = wb.addWorksheet('Meta WhatsApp (categorias)');
  const wsMD = wb.addWorksheet('Meta WhatsApp (dia a dia)');
  const wsT = wb.addWorksheet('IA tokens (sistema)');
  const wsE = wb.addWorksheet('Falhas de IA');
  const wsF = wb.addWorksheet('Fontes e lacunas');

  // ── Parâmetros ──
  titulo(wsP, 'Parâmetros da conversão', 'Mude as células amarelas e a planilha inteira recalcula.');
  cabecalho(wsP, 3, ['Parâmetro', 'Valor', 'De onde vem'], [34, 14, 90]);
  linha(wsP, 4, ['Câmbio US$ → R$', d.cambio, d.cambioFonte], ['', '0.0000']);
  linha(wsP, 5, ['IOF no cartão (compras em dólar)', d.iof, 'Alíquota de IOF para compra internacional no cartão. Vale só para o que é cobrado em dólar: Anthropic, OpenAI e WABAs da Meta em US$.'], ['', PCT]);
  for (const c of ['B4', 'B5']) {
    wsP.getCell(c).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: AMARELO } };
    wsP.getCell(c).font = { bold: true };
  }
  if (d.ptax.length) {
    wsP.getCell('A7').value = `PTAX diária de ${nomeMes} (Banco Central)`;
    wsP.getCell('A7').font = { bold: true };
    cabecalho(wsP, 8, ['Data', 'PTAX venda', '']);
    d.ptax.forEach((x, i) => linha(wsP, 9 + i, [x.dataHoraCotacao.slice(0, 10), x.cotacaoVenda, ''], ['', '0.0000']));
  }

  // ── Resumo ──
  titulo(wsR, `Gastos com IA, OpenAI e Meta (WhatsApp) — ${nomeMes} (${periodo})`, `Gerado em ${d.geradoEm.toISOString().slice(0, 10).split('-').reverse().join('/')}. Valores em dólar convertidos pelo câmbio da aba Parâmetros.`);
  cabecalho(wsR, 4, ['Fornecedor', 'O que é', 'Fonte do número', 'Moeda original', 'Valor na moeda original', 'Em US$', 'Em R$ (câmbio)', 'Em R$ no cartão (c/ IOF)', '% do total'], [26, 44, 46, 10, 16, 14, 18, 20, 10]);
  const itens: Array<[string, string, string, 'USD' | 'BRL', number]> = [
    ['IA — Anthropic (Claude)', 'Sofia e demais robôs de IA (Claude)', d.anthropic.oficial ? 'Custo oficial pela API da Anthropic (chave admin); pode diferir da fatura' : 'ATENÇÃO: NÃO é a fatura. Registro do sistema (llm_calls) recalculado a preço de lista', 'USD', d.anthropic.total],
    ['IA — OpenAI (GPT)', 'Plano B da Sofia, classificadores e resumos (gpt-4o, gpt-4o-mini)', 'Registro de cada chamada no sistema (llm_calls), preço de lista', 'USD', d.openai.total],
    ['Meta — WhatsApp (contas em US$)', 'Mensagens pagas (marketing, utilidade, serviço) das WABAs cobradas em dólar', 'whatsapp_cost_daily (sync da Meta pricing_analytics), por WABA', 'USD', metaUsd],
    ['Meta — WhatsApp (contas em R$)', 'Mensagens pagas das WABAs cobradas em real', 'whatsapp_cost_daily (sync da Meta pricing_analytics), por WABA', 'BRL', metaBrl],
  ];
  const r0 = 5;
  const rt = r0 + itens.length;
  const totais = { usd: 0, brl: 0, cartao: 0 };
  const linhasRes = itens.map(([, , , cur, v]) => ({
    usd: cur === 'USD' ? v : v / d.cambio,
    brl: cur === 'USD' ? v * d.cambio : v,
    cartao: cur === 'USD' ? v * d.cambio * (1 + d.iof) : v,
  }));
  for (const l of linhasRes) {
    totais.usd += l.usd;
    totais.brl += l.brl;
    totais.cartao += l.cartao;
  }
  itens.forEach(([a, b, c, cur, v], i) => {
    const r = r0 + i;
    linha(wsR, r, [a, b, c, cur, r2(v),
      F(cur === 'USD' ? `E${r}` : `E${r}/${CAMBIO}`, linhasRes[i].usd),
      F(cur === 'USD' ? `E${r}*${CAMBIO}` : `E${r}`, linhasRes[i].brl),
      F(cur === 'USD' ? `E${r}*${CAMBIO}*(1+${IOF})` : `E${r}`, linhasRes[i].cartao),
      F(pct(`G${r}`, `$G$${rt}`), totais.brl ? linhasRes[i].brl / totais.brl : 0)],
    ['', '', '', '', cur === 'USD' ? USD : BRL, USD, BRL, BRL, PCT]);
    for (const col of [1, 2, 3]) wsR.getCell(r, col).alignment = { wrapText: true, vertical: 'top' };
  });
  linha(wsR, rt, ['TOTAL', '', '', '', '', F(`SUM(F${r0}:F${rt - 1})`, totais.usd), F(`SUM(G${r0}:G${rt - 1})`, totais.brl), F(`SUM(H${r0}:H${rt - 1})`, totais.cartao), F(pct(`G${rt}`, `$G$${rt}`), 1)], ['', '', '', '', '', USD, BRL, BRL, PCT], true);
  wsR.getCell(rt + 2, 1).value = 'Somente IA (Anthropic + OpenAI)';
  wsR.getCell(rt + 2, 7).value = F(`G${r0}+G${r0 + 1}`, linhasRes[0].brl + linhasRes[1].brl);
  wsR.getCell(rt + 2, 8).value = F(`H${r0}+H${r0 + 1}`, linhasRes[0].cartao + linhasRes[1].cartao);
  wsR.getCell(rt + 3, 1).value = 'Somente Meta / WhatsApp';
  wsR.getCell(rt + 3, 7).value = F(`G${r0 + 2}+G${r0 + 3}`, linhasRes[2].brl + linhasRes[3].brl);
  wsR.getCell(rt + 3, 8).value = F(`H${r0 + 2}+H${r0 + 3}`, linhasRes[2].cartao + linhasRes[3].cartao);
  for (const r of [rt + 2, rt + 3]) {
    wsR.getCell(r, 1).font = { bold: true };
    wsR.getCell(r, 7).numFmt = BRL;
    wsR.getCell(r, 8).numFmt = BRL;
  }
  const notas = [
    d.anthropic.oficial
      ? 'Anthropic é o custo oficial pela API da Anthropic (dias em UTC; `amount` depois de descontos e antes de créditos): PODE DIFERIR DA FATURA, e é a fatura que vale. OpenAI é o que o sistema registrou a preço de lista: a OpenAI não deixa ler a fatura sem uma chave de administrador.'
      : 'ATENÇÃO: a chave de administrador da Anthropic (ANTHROPIC_ADMIN_KEY) não estava disponível. O valor da Anthropic aqui é o registro do sistema recalculado a preço de lista e NÃO é a fatura.',
    'Ficou de fora da OpenAI o que não passa pelo registro do sistema: transcrição de áudio, voz e chaves usadas fora do agente. A fatura real da OpenAI pode ser maior.',
    d.metaSemDados.length
      ? `Meta sem dado no mês (gasto NÃO está aqui): ${d.metaSemDados.map((x) => `${x.clinica} (${x.motivo})`).join('; ')}.`
      : 'Meta: todas as unidades com WABA tiveram custo gravado no mês.',
    d.moedaSuspeita.length
      ? `ATENÇÃO — MOEDA DA META SUSPEITA em ${d.moedaSuspeita.join(', ')}: o preço de marketing por mensagem está acima de US$ 0,20, sinal de WABA em real gravada como dólar. Regravar o histórico (sync-whatsapp-costs --days=...) antes de confiar nesses números.`
      : 'Meta: cada WABA é somada na moeda em que a Meta a cobra (reais não passam pelo câmbio).',
    'Mensagens de serviço (resposta dentro de 24 h) e as que chegam por anúncio são grátis; o volume delas está nas abas da Meta, com custo zero.',
    'Fora do escopo: assinaturas (Kommo, Chatwoot, VPS, Kapso, Claude Code) e anúncios pagos na Meta.',
  ];
  const n0 = rt + 5;
  wsR.getCell(n0, 1).value = 'Leia antes de usar';
  wsR.getCell(n0, 1).font = { bold: true, size: 12, color: { argb: AZUL } };
  notas.forEach((t, i) => {
    wsR.mergeCells(n0 + 1 + i, 1, n0 + 1 + i, 9);
    wsR.getCell(n0 + 1 + i, 1).value = `${i + 1}. ${t}`;
    wsR.getCell(n0 + 1 + i, 1).alignment = { wrapText: true, vertical: 'top' };
    wsR.getRow(n0 + 1 + i).height = 30;
  });
  wsR.views = [{ state: 'frozen', ySplit: 4, showGridLines: false }];

  // ── Por clínica ──
  titulo(wsC, `Gasto por clínica / empresa — ${nomeMes}`, d.anthropic.oficial
    ? 'Anthropic: custo oficial pela API por chave (pode diferir da fatura; chaves compartilhadas rateadas pelo uso medido). OpenAI: registro do sistema. Meta: whatsapp_cost_daily.'
    : 'Anthropic: registro do sistema recalculado (NÃO é a fatura). OpenAI: registro do sistema. Meta: whatsapp_cost_daily.');
  cabecalho(wsC, 4, ['Clínica / empresa', 'Grupo', 'IA Anthropic (US$)', 'OpenAI (US$)', 'Meta WhatsApp (US$)', 'Meta WhatsApp (R$)', 'Total em R$ (câmbio)', 'Total em R$ no cartão (c/ IOF)', '% do total', 'Mensagens pagas no WhatsApp', 'Observação'], [24, 16, 16, 14, 16, 16, 18, 20, 9, 14, 70]);
  const metaC: Record<string, { usd: number; brl: number; vol: number }> = {};
  for (const l of d.meta) {
    const e = (metaC[l.clinica] ??= { usd: 0, brl: 0, vol: 0 });
    if (l.moeda === 'BRL') e.brl += l.valor;
    else if (l.moeda === 'USD') e.usd += l.valor;
    if (l.tipo.toUpperCase() === 'REGULAR') e.vol += l.volume;
  }
  const clinicas = new Set([...Object.keys(d.anthropic.porClinica), ...Object.keys(d.openai.porClinica), ...Object.keys(metaC), ...d.metaSemDados.map((x) => x.clinica)]);
  const totalDe = (c: string) => ((d.anthropic.porClinica[c] ?? 0) + (d.openai.porClinica[c] ?? 0) + (metaC[c]?.usd ?? 0)) * d.cambio + (metaC[c]?.brl ?? 0);
  const ordem = [...clinicas].filter((c) => totalDe(c) > 0 || d.metaSemDados.some((x) => x.clinica === c)).sort((a, b) => totalDe(b) - totalDe(a));
  const rtC = 5 + ordem.length;
  const totC = ordem.reduce((s, c) => s + totalDe(c), 0);
  ordem.forEach((c, i) => {
    const r = 5 + i;
    const obs: string[] = [];
    if (d.anthropic.observacaoPorClinica[c]) obs.push(d.anthropic.observacaoPorClinica[c]);
    const sem = d.metaSemDados.find((x) => x.clinica === c);
    if (sem) obs.push(`Meta sem dado no mês: ${sem.motivo}`);
    if (metaC[c]?.brl) obs.push('WABA cobrada em real');
    const usd = (d.anthropic.porClinica[c] ?? 0) + (d.openai.porClinica[c] ?? 0) + (metaC[c]?.usd ?? 0);
    linha(wsC, r, [c, grupoDaClinica(c), r2(d.anthropic.porClinica[c] ?? 0), r2(d.openai.porClinica[c] ?? 0), r2(metaC[c]?.usd ?? 0), r2(metaC[c]?.brl ?? 0),
      F(`(C${r}+D${r}+E${r})*${CAMBIO}+F${r}`, totalDe(c)), F(`(C${r}+D${r}+E${r})*${CAMBIO}*(1+${IOF})+F${r}`, usd * d.cambio * (1 + d.iof) + (metaC[c]?.brl ?? 0)),
      F(pct(`G${r}`, `$G$${rtC}`), totC ? totalDe(c) / totC : 0), metaC[c]?.vol ?? 0, obs.join('; ')],
    ['', '', USD, USD, USD, BRL, BRL, BRL, PCT, INT, '']);
  });
  const col = (k: string) => ordem.reduce((s, c) => s + (k === 'a' ? d.anthropic.porClinica[c] ?? 0 : k === 'o' ? d.openai.porClinica[c] ?? 0 : k === 'mu' ? metaC[c]?.usd ?? 0 : metaC[c]?.brl ?? 0), 0);
  linha(wsC, rtC, ['TOTAL', '', F(`SUM(C5:C${rtC - 1})`, col('a')), F(`SUM(D5:D${rtC - 1})`, col('o')), F(`SUM(E5:E${rtC - 1})`, col('mu')), F(`SUM(F5:F${rtC - 1})`, col('mb')), F(`SUM(G5:G${rtC - 1})`, totC), F(`SUM(H5:H${rtC - 1})`, ordem.reduce((s, c) => s + (((d.anthropic.porClinica[c] ?? 0) + (d.openai.porClinica[c] ?? 0) + (metaC[c]?.usd ?? 0)) * d.cambio * (1 + d.iof) + (metaC[c]?.brl ?? 0)), 0)), F(pct(`G${rtC}`, `G${rtC}`), 1), F(`SUM(J5:J${rtC - 1})`, ordem.reduce((s, c) => s + (metaC[c]?.vol ?? 0), 0)), ''], ['', '', USD, USD, USD, BRL, BRL, BRL, PCT, INT, ''], true);
  wsC.views = [{ state: 'frozen', xSplit: 1, ySplit: 4, showGridLines: false }];
  if (ordem.length) wsC.autoFilter = `A4:K${rtC - 1}`;

  // ── Por dia ──
  titulo(wsD, `Gasto dia a dia — ${nomeMes}`, `Anthropic: ${d.anthropic.oficial ? 'custo oficial pela API (dia em UTC; pode diferir da fatura)' : 'registro do sistema (dia em Brasília; NÃO é a fatura)'}. OpenAI: registro do sistema (dia em Brasília). Meta: whatsapp_cost_daily (dia em UTC).`);
  cabecalho(wsD, 4, ['Dia', 'Dia da semana', 'Anthropic (US$)', 'OpenAI (US$)', 'Meta (US$)', 'Meta (R$)', 'Total em R$ (câmbio)', 'Chamadas de IA que FALHARAM', 'Observação'], [12, 14, 16, 14, 13, 13, 18, 16, 60]);
  const metaDia: Record<string, { usd: number; brl: number }> = {};
  for (const l of d.meta) {
    const e = (metaDia[l.dia] ??= { usd: 0, brl: 0 });
    if (l.moeda === 'BRL') e.brl += l.valor;
    else if (l.moeda === 'USD') e.usd += l.valor;
  }
  const rtD = 5 + todosDias.length;
  todosDias.forEach((dia, i) => {
    const r = 5 + i;
    const a = soma(d.anthropic.porDia[dia] ?? {});
    const o = d.openai.porDia[dia] ?? 0;
    const m = metaDia[dia] ?? { usd: 0, brl: 0 };
    linha(wsD, r, [dataCelula(dia), SEMANA[dataCelula(dia).getUTCDay()], r2(a), r2(o), r2(m.usd), r2(m.brl), F(`(C${r}+D${r}+E${r})*${CAMBIO}+F${r}`, (a + o + m.usd) * d.cambio + m.brl), d.falhasPorDia[dia] ?? 0, ''], [DATA, '', USD, USD, USD, BRL, BRL, INT, '']);
  });
  linha(wsD, rtD, ['TOTAL', '', F(`SUM(C5:C${rtD - 1})`), F(`SUM(D5:D${rtD - 1})`), F(`SUM(E5:E${rtD - 1})`), F(`SUM(F5:F${rtD - 1})`), F(`SUM(G5:G${rtD - 1})`), F(`SUM(H5:H${rtD - 1})`), ''], ['', '', USD, USD, USD, BRL, BRL, INT, ''], true);
  linha(wsD, rtD + 1, ['MÉDIA/DIA', '', F(`AVERAGE(C5:C${rtD - 1})`), F(`AVERAGE(D5:D${rtD - 1})`), F(`AVERAGE(E5:E${rtD - 1})`), F(`AVERAGE(F5:F${rtD - 1})`), F(`AVERAGE(G5:G${rtD - 1})`), '', ''], ['', '', USD, USD, USD, BRL, BRL, '', '']);
  wsD.views = [{ state: 'frozen', ySplit: 4, showGridLines: false }];

  // ── IA Anthropic (API de custo) ──
  if (d.anthropic.oficial) {
    titulo(wsA, `Anthropic (Claude) — custo oficial pela API em ${nomeMes}, por chave e modelo (pode diferir da fatura)`, `Fonte: API de custo da Anthropic (/v1/organizations/analytics/cost), ${d.de} a ${d.ate} (UTC). Dados completos até ${d.anthropic.atualizadoEm ?? 'data não informada'}.`);
    cabecalho(wsA, 4, ['Chave de API', 'Clínica(s) que usam a chave', 'Modelo', 'Requisições', 'Custo (US$)', 'Custo (R$)', 'Custo médio por requisição (US$)', '% do total'], [40, 32, 22, 13, 14, 14, 16, 10]);
    const linhasA = d.anthropic.porChave;
    const rtA = 5 + linhasA.length;
    linhasA.forEach((x, i) => {
      const r = 5 + i;
      linha(wsA, r, [x.chave, (d.anthropic.clinicasDaChave[x.chave] ?? ['?']).join(' + '), x.modelo, x.requisicoes, r2(x.usd), F(`E${r}*${CAMBIO}`, x.usd * d.cambio), F(`IF(D${r}>0,E${r}/D${r},0)`, x.requisicoes ? x.usd / x.requisicoes : 0), F(pct(`E${r}`, `$E$${rtA}`))], ['', '', '', INT, USD, BRL, '"US$" 0.0000', PCT]);
    });
    linha(wsA, rtA, ['TOTAL', '', '', F(`SUM(D5:D${rtA - 1})`), F(`SUM(E5:E${rtA - 1})`), F(`SUM(F5:F${rtA - 1})`), F(pct(`E${rtA}`, `D${rtA}`)), F(pct(`E${rtA}`, `E${rtA}`))], ['', '', '', INT, USD, BRL, '"US$" 0.0000', PCT], true);
    wsA.views = [{ state: 'frozen', ySplit: 4, showGridLines: false }];
    if (linhasA.length) wsA.autoFilter = `A4:H${rtA - 1}`;
    let r = rtA + 3;
    wsA.getCell(r - 1, 1).value = 'Resumo por modelo';
    wsA.getCell(r - 1, 1).font = { bold: true, size: 12, color: { argb: AZUL } };
    cabecalho(wsA, r, ['Modelo', 'Requisições', 'Custo (US$)', 'Custo (R$)']);
    const pm = new Map<string, { q: number; v: number }>();
    for (const x of d.anthropic.porChave) {
      const e = pm.get(x.modelo) ?? { q: 0, v: 0 };
      e.q += x.requisicoes;
      e.v += x.usd;
      pm.set(x.modelo, e);
    }
    for (const [m, e] of [...pm.entries()].sort((a, b) => b[1].v - a[1].v)) {
      r += 1;
      linha(wsA, r, [m, e.q, r2(e.v), F(`C${r}*${CAMBIO}`, e.v * d.cambio)], ['', INT, USD, BRL]);
    }
  } else {
    titulo(wsA, 'Anthropic — custo oficial pela API NÃO disponível', 'Sem a chave de administrador (ANTHROPIC_ADMIN_KEY) o relatório usa o registro do sistema; veja as abas "Por clínica" e "IA tokens (sistema)".');
  }

  // ── OpenAI ──
  titulo(wsO, `OpenAI (GPT) — uso registrado pelo sistema em ${nomeMes}`, 'Fonte: tabela llm_calls (cada chamada do agente), dia em horário de Brasília. Custo a preço de lista (gpt-4o US$ 2,50 / 10,00; gpt-4o-mini US$ 0,15 / 0,60 por milhão). Provedor decidido pelo MODELO REAL da chamada, não pela coluna provider.');
  cabecalho(wsO, 4, ['Clínica / empresa', 'Modelo', 'Chamadas com sucesso', 'Chamadas com erro', 'Tokens de entrada', 'Tokens de saída', 'Custo (US$)', 'Custo (R$)', '% do total OpenAI'], [24, 16, 14, 14, 16, 14, 13, 13, 12]);
  const oa = d.uso.filter((u) => u.provedor === 'OpenAI').sort((a, b) => b.recalculado - a.recalculado);
  const rtO = 5 + oa.length;
  oa.forEach((u, i) => {
    const r = 5 + i;
    linha(wsO, r, [u.clinica, u.modelo, u.ok, u.erro, u.promptTokens, u.completionTokens, r2(u.recalculado), F(`G${r}*${CAMBIO}`, u.recalculado * d.cambio), F(pct(`G${r}`, `$G$${rtO}`))], ['', '', INT, INT, INT, INT, USD, BRL, PCT]);
  });
  linha(wsO, rtO, ['TOTAL', '', F(`SUM(C5:C${rtO - 1})`), F(`SUM(D5:D${rtO - 1})`), F(`SUM(E5:E${rtO - 1})`), F(`SUM(F5:F${rtO - 1})`), F(`SUM(G5:G${rtO - 1})`), F(`SUM(H5:H${rtO - 1})`), F(pct(`G${rtO}`, `G${rtO}`))], ['', '', INT, INT, INT, INT, USD, BRL, PCT], true);
  wsO.views = [{ state: 'frozen', ySplit: 4, showGridLines: false }];
  wsO.mergeCells(rtO + 2, 1, rtO + 2, 9);
  wsO.getCell(rtO + 2, 1).value = 'Atenção: a OpenAI só mostra a fatura com uma chave de administrador (sk-admin-...). Para ter o valor faturado de verdade: platform.openai.com → Organization → Admin keys, criar a chave de administrador (poder total sobre a organização: guardar fora do repositório e passar só na hora do comando).';
  wsO.getCell(rtO + 2, 1).alignment = { wrapText: true };
  wsO.getRow(rtO + 2).height = 32;

  // ── Meta por categoria ──
  const TIPO: Record<string, string> = { REGULAR: 'Paga', FREE_CUSTOMER_SERVICE: 'Grátis (janela de 24 h)', FREE_ENTRY_POINT: 'Grátis (veio de anúncio)', FREE_GROUP_CUSTOMER_SERVICE: 'Grátis (grupo)' };
  const CAT: Record<string, string> = { MARKETING_LITE: 'Marketing (Lite)', MARKETING: 'Marketing', UTILITY: 'Utilidade', SERVICE: 'Serviço', AUTHENTICATION: 'Autenticação' };
  titulo(wsM, `Meta / WhatsApp — mensagens e custo por clínica e categoria em ${nomeMes}`, 'Fonte: whatsapp_cost_daily (gravado pelo sync da Meta pricing_analytics), dia em UTC. "Grátis" = conversa aberta pelo cliente (24 h) ou vinda de anúncio.');
  cabecalho(wsM, 4, ['Clínica / empresa', 'WABA', 'Moeda da WABA', 'Categoria', 'Tipo de cobrança', 'Mensagens', 'Valor (moeda da WABA)', 'Em R$', 'Custo médio por mensagem (moeda da WABA)'], [24, 18, 10, 18, 26, 12, 16, 13, 16]);
  const mc = new Map<string, { l: LinhaMetaMoeda; vol: number; val: number }>();
  for (const l of d.meta) {
    const k = [l.clinica, l.waba, l.moeda, l.categoria, l.tipo].join('|');
    const e = mc.get(k) ?? { l, vol: 0, val: 0 };
    e.vol += l.volume;
    e.val += l.valor;
    mc.set(k, e);
  }
  const grupos = [...mc.values()].sort((a, b) => a.l.clinica.localeCompare(b.l.clinica) || b.val - a.val);
  grupos.forEach((g, i) => {
    const r = 5 + i;
    linha(wsM, r, [g.l.clinica, g.l.waba, g.l.moeda, CAT[g.l.categoria] ?? g.l.categoria, TIPO[g.l.tipo] ?? g.l.tipo, g.vol, r2(g.val * 1e4) / 1e4, emReais(g.l.moeda, `G${r}`, g.val, d.cambio), F(`IF(F${r}>0,G${r}/F${r},0)`)], ['', '@', '', '', '', INT, g.l.moeda === 'BRL' ? BRL : USD, BRL, '0.0000']);
  });
  const rtM = 5 + grupos.length;
  linha(wsM, rtM, ['TOTAL', '', '', '', '', F(`SUM(F5:F${rtM - 1})`), '', F(`SUM(H5:H${rtM - 1})`), ''], ['', '', '', '', '', INT, '', BRL, ''], true);
  wsM.views = [{ state: 'frozen', ySplit: 4, showGridLines: false }];
  if (grupos.length) wsM.autoFilter = `A4:I${rtM - 1}`;

  // ── Meta dia a dia ──
  titulo(wsMD, 'Meta / WhatsApp — todas as linhas por dia, clínica e categoria', 'Fonte: whatsapp_cost_daily, dia em UTC. Use o filtro do cabeçalho.');
  cabecalho(wsMD, 4, ['Dia', 'Clínica / empresa', 'WABA', 'Moeda', 'Categoria', 'Tipo de cobrança', 'Mensagens', 'Valor (moeda da WABA)', 'Em R$'], [12, 24, 18, 8, 18, 26, 11, 16, 12]);
  const ordemMd = [...d.meta].sort((a, b) => a.dia.localeCompare(b.dia) || a.clinica.localeCompare(b.clinica) || a.categoria.localeCompare(b.categoria));
  ordemMd.forEach((x, i) => {
    const r = 5 + i;
    linha(wsMD, r, [dataCelula(x.dia), x.clinica, x.waba, x.moeda, CAT[x.categoria] ?? x.categoria, TIPO[x.tipo] ?? x.tipo, x.volume, r2(x.valor * 1e4) / 1e4, emReais(x.moeda, `H${r}`, x.valor, d.cambio)], [DATA, '', '@', '', '', '', INT, x.moeda === 'BRL' ? BRL : USD, BRL]);
  });
  const rtMd = 5 + ordemMd.length;
  linha(wsMD, rtMd, ['TOTAL', '', '', '', '', '', F(`SUBTOTAL(9,G5:G${rtMd - 1})`), '', F(`SUBTOTAL(9,I5:I${rtMd - 1})`)], ['', '', '', '', '', '', INT, '', BRL], true);
  wsMD.views = [{ state: 'frozen', ySplit: 4, showGridLines: false }];
  if (ordemMd.length) wsMD.autoFilter = `A4:I${rtMd - 1}`;

  // ── IA tokens ──
  titulo(wsT, 'IA — tokens e custo medidos pelo sistema, por clínica e modelo (conferência)', 'Fonte: llm_calls, horário de Brasília. Custo recalculado pelos tokens a preço de lista. Provedor pelo modelo real da chamada.');
  cabecalho(wsT, 4, ['Clínica / empresa', 'Provedor', 'Modelo', 'Chamadas OK', 'Chamadas com erro', 'Entrada sem cache (tokens)', 'Saída (tokens)', 'Lido do cache (tokens)', 'Gravado no cache (tokens)', 'Custo recalculado (US$)', 'Custo gravado no sistema (US$)', 'Custo por chamada (US$)'], [24, 11, 18, 12, 12, 16, 14, 18, 16, 15, 15, 13]);
  const ut = d.uso.filter((u) => u.ok + u.erro > 0).sort((a, b) => a.clinica.localeCompare(b.clinica) || b.recalculado - a.recalculado);
  ut.forEach((u, i) => {
    const r = 5 + i;
    const claude = u.provedor === 'Anthropic';
    linha(wsT, r, [u.clinica, u.provedor, u.modelo, u.ok, u.erro, claude && u.entrada ? u.entrada : u.promptTokens, claude && u.saida ? u.saida : u.completionTokens, u.cacheLeitura, u.cacheGravado, r2(u.recalculado * 1e2) / 1e2, r2(u.registrado * 1e2) / 1e2, F(`IF(D${r}>0,J${r}/D${r},0)`)], ['', '', '', INT, INT, INT, INT, INT, INT, USD, USD, '"US$" 0.0000']);
  });
  const rtT = 5 + ut.length;
  linha(wsT, rtT, ['TOTAL', '', '', ...['D', 'E', 'F', 'G', 'H', 'I', 'J', 'K'].map((c) => F(`SUM(${c}5:${c}${rtT - 1})`)), ''], ['', '', '', INT, INT, INT, INT, INT, INT, USD, USD, ''], true);
  wsT.views = [{ state: 'frozen', xSplit: 1, ySplit: 4, showGridLines: false }];
  if (ut.length) wsT.autoFilter = `A4:L${rtT - 1}`;
  wsT.getCell(rtT + 2, 1).value = 'Conferência Anthropic';
  wsT.getCell(rtT + 2, 1).font = { bold: true };
  wsT.getCell(rtT + 3, 1).value = 'Medido pelo sistema (recalculado)';
  wsT.getCell(rtT + 3, 10).value = r2(d.anthropic.medidoNoSistema);
  wsT.getCell(rtT + 4, 1).value = d.anthropic.oficial ? 'Custo oficial pela API da Anthropic (pode diferir da fatura)' : 'Custo oficial pela API da Anthropic (indisponível: sem ANTHROPIC_ADMIN_KEY)';
  wsT.getCell(rtT + 4, 10).value = d.anthropic.oficial ? r2(d.anthropic.total) : null;
  if (d.anthropic.oficial) {
    wsT.getCell(rtT + 5, 1).value = 'Diferença (API oficial − sistema)';
    wsT.getCell(rtT + 5, 10).value = F(`J${rtT + 4}-J${rtT + 3}`, d.anthropic.total - d.anthropic.medidoNoSistema);
    wsT.getCell(rtT + 6, 1).value = 'A diferença vem do fuso (UTC × Brasília), de scripts que usam a mesma chave sem passar pelo registro e de chamadas sem o bloco de uso.';
  }
  for (const r of [rtT + 3, rtT + 4, rtT + 5]) wsT.getCell(r, 10).numFmt = USD;

  // ── Falhas ──
  titulo(wsE, `Chamadas de IA que falharam em ${nomeMes} (não custam, mas o paciente ficou sem resposta boa)`, 'Fonte: llm_calls com status de erro (15 mensagens mais frequentes).');
  cabecalho(wsE, 4, ['Modelo', 'Mensagem de erro (início)', 'Quantidade', 'O que significa'], [18, 90, 12, 60]);
  const SIG: Array<[RegExp, string]> = [
    [/credit balance/i, 'Crédito pré-pago da Anthropic acabou'], [/no credits remaining/i, 'Crédito da OpenAI acabou'],
    [/not scoped to a workspace/i, 'Chave da Anthropic sem workspace: modelo bloqueado para essa chave'],
    [/request body/i, 'Pedido mal formado (bug pontual)'], [/invalid body/i, 'Pedido mal formado (bug pontual)'],
    [/overloaded/i, 'Anthropic sobrecarregada (instabilidade do fornecedor)'], [/\b503\b/, 'Fornecedor fora do ar momentaneamente'],
  ];
  d.erros.forEach((e, i) => linha(wsE, 5 + i, [e.modelo, e.erro, e.quantidade, SIG.find(([k]) => k.test(e.erro))?.[1] ?? ''], ['', '', INT, '']));
  linha(wsE, 5 + d.erros.length, ['TOTAL', '', F(`SUM(C5:C${4 + d.erros.length})`), ''], ['', '', INT, ''], true);

  // ── Fontes ──
  titulo(wsF, 'De onde vem cada número e o que ficou de fora', '');
  cabecalho(wsF, 4, ['Item', 'Detalhe'], [34, 130]);
  const fontes: Array<[string, string]> = [
    ['Período', `${d.de} a ${d.ate}. Anthropic e Meta contam o dia em UTC (3 h à frente de Brasília); o registro do sistema conta em horário de Brasília.`],
    ['Anthropic (Claude)', d.anthropic.oficial
      ? `API oficial de custo da Anthropic com a chave de administrador. Total US$ ${d.anthropic.total.toFixed(2)}. O valor da API vem depois de descontos e antes de créditos, em centavos de dólar: PODE DIFERIR DA FATURA, e é a fatura que vale.`
      : `ATENÇÃO: sem ANTHROPIC_ADMIN_KEY. Total US$ ${d.anthropic.total.toFixed(2)} é o registro do sistema (llm_calls) recalculado a preço de lista: NÃO é a fatura.`],
    ['OpenAI (GPT)', `Registro do sistema (llm_calls), preço de lista. Total US$ ${d.openai.total.toFixed(2)}. Sem chave de administrador não dá para ler a fatura da OpenAI.`],
    ['Meta (WhatsApp)', `whatsapp_cost_daily: US$ ${metaUsd.toFixed(2)} + R$ ${metaBrl.toFixed(2)}${metaOutras.length ? ` + outras moedas NÃO convertidas: ${metaOutras.map(([m, v]) => `${m} ${v.toFixed(2)}`).join(', ')}` : ''}. Cada WABA na moeda em que a Meta a cobra.`],
    ['Câmbio', d.cambioFonte],
    ['Lacuna — Meta sem dado no mês', d.metaSemDados.length ? d.metaSemDados.map((x) => `${x.clinica}: ${x.motivo}`).join('; ') : 'nenhuma'],
    ['Lacuna — moeda suspeita', d.moedaSuspeita.length ? `${d.moedaSuspeita.join(', ')}: preço de marketing por mensagem acima de US$ 0,20 gravado como USD (provável WABA em real; regravar o histórico).` : 'nenhuma'],
    ['Lacuna — OpenAI fora do registro', 'Transcrição de áudio, voz (TTS) e chaves usadas fora do agente (Copiloto, suporte, n8n) não entram no registro.'],
    ['Fora do escopo', 'Anúncios pagos na Meta, assinaturas (Kommo, Chatwoot, Kapso, VPS, Claude Code) e impostos além do IOF.'],
    ...d.avisos.map((a): [string, string] => ['Aviso', a]),
  ];
  fontes.forEach(([a, b], i) => {
    linha(wsF, 5 + i, [a, b]);
    wsF.getCell(5 + i, 1).font = { bold: true };
    wsF.getCell(5 + i, 2).alignment = { wrapText: true, vertical: 'top' };
    wsF.getRow(5 + i).height = 32;
  });

  for (const ws of wb.worksheets) {
    ws.pageSetup.orientation = 'landscape';
    ws.pageSetup.fitToPage = true;
    ws.pageSetup.fitToWidth = 1;
    ws.pageSetup.fitToHeight = 0;
    if (!ws.views.length) ws.views = [{ showGridLines: false }];
  }
  return wb;
}
