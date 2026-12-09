/**
 * Importa o HISTÓRICO ANTIGO dos pacientes para a tabela `chatwoot_historico_antigo` (lida pela tela da conversa do CRM novo). Roda DENTRO do contêiner do agente, na VPS:
 * nome, telefone e texto de paciente nunca saem dela; a tela e o log levam só contagens; a chave do Kapso e o token da Kommo nunca são impressos.
 * SÓ LÊ as fontes e SÓ grava na tabela do próprio agente: nada vai ao Chatwoot (nenhuma mensagem é criada), nada é enviado a ninguém.
 *
 *   node dist/scripts/historico-antigo-importar.js --conta=1 --unidade=doutor-hernia-parauapebas \
 *        --fontes=kapso,sofia --kapso-numeros=1143581958837087,1212928641906230 \
 *        --sofia-unidades=doutor-hernia-parauapebas,parauapebas-resgate [--leads=arquivo.jsonl] [--gravar]
 *
 *   SEM --gravar é SECO (o padrão): lê e conta. COM --gravar grava (idempotente: rodar de novo só acrescenta o novo).
 *   --fontes   kapso, sofia e/ou kommo. A Kommo só entra se pedida de propósito (precisa de token com permissão de chats; ver abaixo).
 *   --leads    arquivo .jsonl com uma linha `{"lead_id": 123, "fone": "+5594…"}` por cartão: serve de telefone para as conversas da Sofia que não o guardaram e é a LISTA de
 *              cartões da Kommo (--fontes=kommo). Dá para gerar do importador de Parauapebas: jq -c '{lead_id: .attrs.kommo_lead_id, fone: .fone}' import.jsonl
 *   CORTE POR FONTE (o que foi enviado NELE ou depois já é mensagem nativa do Atende e não entra; cada fonte tem o seu instante, NÃO é um valor único):
 *     --ate-kapso=<phone_number_id>=<AAAA-MM-DDTHH:MM:SSZ>[,<phone_number_id>=<instante>]   um por número do Kapso
 *     --ate-sofia=<instante>      --ate-kommo=<instante>
 *   COM --gravar cada fonte e cada número usados EXIGEM o seu corte; em seco são opcionais. Os instantes medidos estão em ops/crm-historico-antigo/README.md.
 *   (O corte por PACIENTE — a 1ª mensagem nativa dele — é feito na hora de mostrar; estes são o teto de cada fonte.)
 *   --limite-leads=N  (só Kommo) lê só os N primeiros cartões da lista (teste)
 * Linhas começando com `LOG ` são as que o ops/*.sh mostra.
 */
import { readFileSync } from 'node:fs';
import { prisma } from '../lib/prisma.js';
import { createKommoClientSemFreio } from '../services/kommo.service.js';
import { lerConversa, type Ambiente, type PortaKommo } from '../lib/kommo-historico-leitura.js';
import { chaveDoFoneHistorico, type LinhaDoHistorico } from '../lib/chatwoot-historico-antigo.js';
import {
  importarKapso,
  importarKommo,
  importarSofia,
  portaKapsoHttp,
  type Gravador,
  type LeadDoKommo,
  type PortaSofia,
  type RelatorioDaFonte,
} from '../lib/chatwoot-historico-importar.js';

const arg = (nome: string): string | undefined => process.argv.find((a) => a.startsWith(`--${nome}=`))?.slice(nome.length + 3);
class ErroDeUso extends Error {}
const GRAVAR = process.argv.includes('--gravar');
const log = (t: string) => console.log(`LOG ${new Date().toISOString().slice(11, 19)} ${t}`);
const lista = (v: string | undefined): string[] => (v ?? '').split(',').map((s) => s.trim()).filter(Boolean);

const gravador: Gravador = {
  async gravar(contaId, unidade, linhas: readonly LinhaDoHistorico[]) {
    const r = await prisma.chatwootHistoricoAntigo.createMany({
      data: linhas.map((l) => ({ contaId, unidade, foneChave: l.foneChave, fonte: l.fonte, idExterno: l.idExterno, enviadaEm: l.enviadaEm, autor: l.autor, tipo: l.tipo, texto: l.texto, detalhe: l.detalhe })),
      skipDuplicates: true,
    });
    return r.count;
  },
};

const portaSofia: PortaSofia = {
  async mensagens(slugs, depois, quantas) {
    const r = await prisma.message.findMany({
      where: { role: { in: ['user', 'assistant'] }, conversation: { unit: { slug: { in: [...slugs] } } } },
      select: { id: true, role: true, content: true, createdAt: true, conversation: { select: { phone: true, leadId: true } } },
      orderBy: { id: 'asc' },
      take: quantas,
      ...(depois ? { cursor: { id: depois }, skip: 1 } : {}),
    });
    return r.map((m) => ({ id: m.id, role: m.role, content: m.content, createdAt: m.createdAt, phone: m.conversation.phone, leadId: m.conversation.leadId }));
  },
};

function lerLeads(arquivo: string): LeadDoKommo[] {
  const r: LeadDoKommo[] = [];
  for (const l of readFileSync(arquivo, 'utf8').split('\n')) {
    if (!l.trim()) continue;
    const j = JSON.parse(l) as { lead_id?: unknown; fone?: unknown };
    const id = Number(j.lead_id);
    if (Number.isInteger(id) && id > 0 && typeof j.fone === 'string' && chaveDoFoneHistorico(j.fone)) r.push({ leadId: id, telefone: j.fone });
  }
  return r;
}

function mostrar(r: RelatorioDaFonte): void {
  const d = (x: Date | null) => (x ? x.toISOString().slice(0, 10) : '-');
  log(`FONTE ${r.fonte}: lidas=${r.lidas} importaveis=${r.importaveis} telefones=${r.telefones} de=${d(r.maisAntiga)} ate=${d(r.maisNova)} ${GRAVAR ? `novas_gravadas=${r.novas}` : '(seco: nada gravado)'}`);
  for (const [o, n] of Object.entries(r.porOrigem).sort()) log(`  origem ${o} = ${n}`);
  for (const [m, n] of Object.entries(r.descartadas).sort()) log(`  descartadas ${m} = ${n}`);
}

async function main(): Promise<void> {
  const contaId = Number(arg('conta'));
  if (!Number.isInteger(contaId) || contaId <= 0) throw new ErroDeUso('falta --conta=<id da conta do Chatwoot>');
  const unidade = arg('unidade') ?? '';
  if (!/^[a-z0-9][a-z0-9-]{1,48}[a-z0-9]$/.test(unidade)) throw new ErroDeUso('falta --unidade=<slug> válido');
  const fontes = lista(arg('fontes') ?? 'kapso,sofia');
  for (const f of fontes) if (!['kapso', 'sofia', 'kommo'].includes(f)) throw new ErroDeUso(`fonte desconhecida: ${f}`);
  const g = GRAVAR ? gravador : null;
  const instante = (nome: string, v: string): Date => {
    const d = /^20\d\d-\d\d-\d\dT\d\d:\d\d:\d\dZ$/.test(v) ? new Date(v) : new Date(NaN);
    if (Number.isNaN(d.getTime())) throw new ErroDeUso(`${nome} inválido (use AAAA-MM-DDTHH:MM:SSZ)`);
    return d;
  };
  const atePorNumero: Record<string, Date> = {};
  for (const par of lista(arg('ate-kapso'))) {
    const [numero, quando] = par.split('=');
    if (!/^\d{5,25}$/.test(numero ?? '') || !quando) throw new ErroDeUso('--ate-kapso=<phone_number_id>=<instante>[,…]');
    atePorNumero[numero!] = instante(`--ate-kapso (${numero})`, quando);
  }
  const ateSofia = arg('ate-sofia') ? instante('--ate-sofia', arg('ate-sofia')!) : null;
  const ateKommo = arg('ate-kommo') ? instante('--ate-kommo', arg('ate-kommo')!) : null;
  if (GRAVAR) {
    if (fontes.includes('kapso')) for (const n of lista(arg('kapso-numeros'))) if (!atePorNumero[n]) throw new ErroDeUso(`--gravar exige --ate-kapso=${n}=<instante> (o corte de CADA número)`);
    if (fontes.includes('sofia') && !ateSofia) throw new ErroDeUso('--gravar exige --ate-sofia=<instante>');
    if (fontes.includes('kommo') && !ateKommo) throw new ErroDeUso('--gravar exige --ate-kommo=<instante>');
  }
  log(`${GRAVAR ? 'IMPORTANDO (grava só em chatwoot_historico_antigo)' : 'CONFERÊNCIA EM SECO (nada é gravado)'} — conta ${contaId}, unidade ${unidade}, fontes ${fontes.join('+')}${Object.keys(atePorNumero).length ? `, cortes kapso: ${Object.entries(atePorNumero).map(([n, d]) => `${n.slice(-4)}=${d.toISOString()}`).join(' ')}` : ''}${ateSofia ? `, sofia até ${ateSofia.toISOString()}` : ''}${ateKommo ? `, kommo até ${ateKommo.toISOString()}` : ''}`);

  const arquivoLeads = arg('leads');
  const leads = arquivoLeads ? lerLeads(arquivoLeads) : [];
  if (arquivoLeads) log(`LEADS do arquivo: ${leads.length} cartões com telefone válido`);

  if (fontes.includes('kapso')) {
    const chave = process.env.KAPSO_API_KEY?.trim();
    if (!chave) throw new ErroDeUso('falta KAPSO_API_KEY no ambiente');
    const numeros = lista(arg('kapso-numeros'));
    if (!numeros.length || numeros.some((n) => !/^\d{5,25}$/.test(n))) throw new ErroDeUso('falta --kapso-numeros=<phone_number_id>[,<phone_number_id>] (só dígitos)');
    mostrar(await importarKapso({ contaId, unidade, gravador: g, atePorNumero, porta: portaKapsoHttp(chave), numeros, log }));
  }
  if (fontes.includes('sofia')) {
    const slugs = lista(arg('sofia-unidades') ?? unidade);
    const fonePorLead = new Map(leads.map((l) => [String(l.leadId), l.telefone]));
    mostrar(await importarSofia({ contaId, unidade, gravador: g, ate: ateSofia, porta: portaSofia, slugs, fonePorLead, log }));
  }
  if (fontes.includes('kommo')) {
    if (!leads.length) throw new ErroDeUso('--fontes=kommo precisa de --leads=<arquivo.jsonl>');
    const unit = await prisma.unit.findUnique({ where: { slug: unidade } });
    if (!unit?.kommoSubdomain || !unit.kommoAccessToken) throw new ErroDeUso('unidade ou credencial da Kommo ausente');
    const kommo = createKommoClientSemFreio(unit);
    const amb = { porta: kommo as unknown as PortaKommo, eventosCapi: () => [], pausa: (ms: number) => new Promise<void>((r) => setTimeout(r, ms)), agora: () => new Date(), log } satisfies Ambiente;
    const limite = Number(arg('limite-leads') ?? 0);
    const alvo = limite > 0 ? leads.slice(0, limite) : leads;
    const r = await importarKommo({ contaId, unidade, gravador: g, ate: ateKommo, leads: alvo, pausa: amb.pausa, log, porta: { conversa: async (leadId) => (await lerConversa(amb, leadId)) } });
    mostrar(r);
    log(`KOMMO cartoes=${r.cartoes} sem_conversa_ou_sem_permissao=${r.semConversa}`);
    if (r.cartoes > 0 && r.semConversa === r.cartoes) log('AVISO a Kommo não entregou conversa de NENHUM cartão: o token provavelmente não tem permissão de chats (403). Nada foi importado desta fonte.');
  }
}

main()
  .then(async () => {
    await prisma.$disconnect();
    log('FIM');
  })
  .catch(async (e) => {
    // só a mensagem das NOSSAS recusas de uso; erro do Kapso/Kommo pode trazer URL com telefone: vai só a classe e o status
    const status = (e as { status?: number })?.status ?? (e as { response?: { status?: number } })?.response?.status;
    log(`ERRO FATAL (${e instanceof ErroDeUso ? e.message : `${e instanceof Error ? e.name : 'erro'}${status ? ` http ${status}` : ''}`})`);
    await prisma.$disconnect().catch(() => undefined);
    log('FIM');
    process.exit(1);
  });
