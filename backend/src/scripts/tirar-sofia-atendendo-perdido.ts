/**
 * Correção única: tira a etiqueta `sofia-atendendo` das conversas ABERTAS ou PENDENTES do CRM (Chatwoot) cuja etapa já é «Perdido».
 * Só as que levam a marca da régua «sem-resposta-24h» (Perdido + «Não interagiu» + etiqueta `sem-resposta`). Só essa etiqueta; não muda etapa, status nem pausa
 * da Sofia e NÃO manda mensagem. A saída não tem nome nem telefone. Roda UMA conta por vez: a do ambiente do servidor (a conta de sempre, a 1).
 *
 *   node dist/scripts/tirar-sofia-atendendo-perdido.js            # SECO (padrão): só conta e lista o que tiraria
 *   node dist/scripts/tirar-sofia-atendendo-perdido.js --aplicar  # grava
 *   opção: --caixa=3  (só esta caixa; sem ela, a conta inteira)
 */
import { prisma } from '../lib/prisma.js';
import { chamar, contextoDoAmbiente } from '../mcp-remoto/chatwoot.js';
import { portaDoAtendimento, type PortaDoAtendimento } from '../lib/chatwoot-sofia-atendendo.js';
import { etapasDoContexto, papeisDosAtributos } from '../lib/chatwoot-etapas.js';
import { corrigirPerdidosComSofia, lerArgumentosDoPerdido, type ItemDaLista } from '../lib/chatwoot-sofia-atendendo-perdido.js';

const MAX_PAGINAS = 80;
const STATUS = ['open', 'pending'] as const;

async function main() {
  const a = lerArgumentosDoPerdido(process.argv.slice(2));
  const ctx = contextoDoAmbiente();
  if (!ctx) throw new Error('o Chatwoot não está configurado neste servidor');
  console.log(`conta ${ctx.conta?.conta ?? '(do ambiente)'}${a.caixa ? `, caixa ${a.caixa}` : ', todas as caixas DESTA conta'} — ${a.aplicar ? 'APLICANDO' : 'SECO (nada é gravado; use --aplicar)'}`);

  // `abrir` nunca é chamado aqui; a porta é a mesma do fluxo ao vivo (a etiqueta sai pela fila de gravações da conversa)
  const base = portaDoAtendimento(ctx, async () => undefined);
  // a etapa pelo PAPEL (a conta pode chamar «Perdido» de outro nome); na conta de sempre o mapa é o molde e nada muda
  const mapa = etapasDoContexto(ctx);
  const atendimento: PortaDoAtendimento = {
    ...base,
    async conversa(id) {
      const c = await base.conversa(id);
      return c ? { ...c, lida: { ...c.lida, attrs: papeisDosAtributos(mapa, c.lida.attrs) } } : null;
    },
  };
  const r = await corrigirPerdidosComSofia(
    a,
    {
      atendimento,
      async listar() {
        const itens: ItemDaLista[] = [];
        const vistas = new Set<number>();
        let truncado = false;
        for (const status of STATUS) {
          let acabou = false;
          for (let pagina = 1; pagina <= MAX_PAGINAS && !acabou; pagina++) {
            const query: Record<string, string> = { status, assignee_type: 'all', page: String(pagina) };
            if (a.caixa) query.inbox_id = String(a.caixa);
            const res = (await chamar(ctx, 'GET', 'conversations', { query, baixa: true })) as { data?: { payload?: any[] }; payload?: any[] } | null;
            const pag = res?.data?.payload ?? res?.payload ?? [];
            if (!Array.isArray(pag) || pag.length === 0) acabou = true;
            else
              for (const c of pag) {
                const id = Number(c?.id);
                if (!Number.isInteger(id) || id <= 0 || vistas.has(id)) continue;
                vistas.add(id);
                const etapa = papeisDosAtributos(mapa, c?.custom_attributes ?? {}).etapa;
                itens.push({ id, etapa: typeof etapa === 'string' ? etapa.trim() : '', motivo: typeof c?.custom_attributes?.motivo_nao_agendamento === 'string' ? c.custom_attributes.motivo_nao_agendamento : '', etiquetas: Array.isArray(c?.labels) ? c.labels.map(String) : [] });
              }
          }
          if (!acabou) truncado = true;
        }
        return { itens, truncado };
      },
    },
    (l) => console.log(l),
  );
  console.log('\nresumo:', r, a.aplicar ? '' : '(SECO: nada foi gravado, `tiradas` é sempre 0; rode com --aplicar)');
  if (r.truncado) console.log(`AVISO  parei em ${MAX_PAGINAS} páginas por status: o número pode estar incompleto.`);
  // a listagem é viva (a conversa muda de status/ordem enquanto se lê): confira rodando de novo até `comOsDois` dar 0
  if (a.aplicar && r.tiradas > 0) console.log('Confira: rode de novo (seco) e espere comOsDois = 0.');
  if (a.aplicar && r.falhou) process.exitCode = 1;
}

main()
  .catch((err) => {
    console.error(err instanceof Error ? err.message : String(err));
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
