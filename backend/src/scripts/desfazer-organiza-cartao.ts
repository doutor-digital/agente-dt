/**
 * DESFAZ o que a `chatwoot-organiza-cartao` gravou: limpa o campo da conversa SÓ se o valor de agora ainda é o que o diário (`organizacao_ia_registros`)
 * diz que ela gravou. O que a equipe ou a Sofia trocaram depois fica. SIMULA por padrão; só com `--aplicar` grava. O diário não é apagado (é dele que se recria).
 * Antes de aplicar, desligue a chave na tela: ligada, a próxima mensagem do paciente preenche de novo. A saída não tem nome, telefone nem texto de paciente.
 *
 *   node dist/scripts/desfazer-organiza-cartao.js                      # simula, em todas as unidades da automação
 *   node dist/scripts/desfazer-organiza-cartao.js --aplicar            # limpa
 *   opções: --unidade=slug (repetível)
 * Rode pelo `ops/chatwoot-organiza-cartao/desfazer-joao.sh` (contêiner AVULSO).
 */
import { UNIDADES_DO_ORGANIZA_CARTAO } from '../lib/automacoes.js';
import { motivoParaNaoTocar, gravarNaConversa } from '../lib/chatwoot-organiza-cartao.js';
import { oQueDesfazer } from '../lib/chatwoot-organiza-cartao-regras.js';
import { recarregarConfigChatwoot } from '../lib/chatwoot-unidades-banco.js';
import { contextoDaUnidade, contextoDoAmbiente } from '../mcp-remoto/chatwoot.js';
import { prisma } from '../lib/prisma.js';

const APLICAR = process.argv.includes('--aplicar');
const pedidas = process.argv.filter((a) => a.startsWith('--unidade=')).map((a) => a.split('=')[1] ?? '');

async function main(): Promise<void> {
  const base = contextoDoAmbiente();
  if (!base) throw new Error('o Chatwoot não está configurado neste servidor');
  await recarregarConfigChatwoot();
  console.log(APLICAR ? 'APLICANDO (limpa só o que ainda é o que a automação gravou)' : 'SIMULANDO (nada é gravado; use --aplicar)');
  for (const slug of UNIDADES_DO_ORGANIZA_CARTAO.filter((s) => !pedidas.length || pedidas.includes(s))) {
    const unit = await prisma.unit.findUnique({ where: { slug } });
    const ctx = contextoDaUnidade(base, slug);
    if (!unit || !ctx?.conta) {
      console.log(`${slug}: sem unidade ou sem conta do Chatwoot — pulo`);
      continue;
    }
    const linhas = await prisma.organizacaoIaRegistro.findMany({ where: { unitId: unit.id, resultado: 'aplicou' }, orderBy: { criadoEm: 'asc' } });
    const porConversa = new Map<number, typeof linhas>();
    for (const l of linhas) porConversa.set(l.kommoLeadId, [...(porConversa.get(l.kommoLeadId) ?? []), l]);
    console.log(`${slug}: ${porConversa.size} conversa(s) com gravação da automação`);
    for (const [id, registros] of porConversa) {
      try {
        let saida = '';
        await gravarNaConversa(ctx, id, (fresca) => {
          const attrs: Record<string, unknown> = { ...(fresca.custom_attributes ?? {}) };
          const { limpar, trocados } = oQueDesfazer(registros, attrs);
          if (trocados.length) saida += ` fica (trocado depois): ${trocados.join(', ')};`;
          if (!limpar.length) return null;
          for (const campo of limpar) delete attrs[campo];
          // tirar atributo também dispara `conversation_updated`: não onde isso mexeria em etiqueta ou pausa
          const trava = motivoParaNaoTocar(fresca, attrs);
          if (trava) {
            saida += ` NÃO limpo (${trava}): ${limpar.join(', ')};`;
            return null;
          }
          saida += ` ${APLICAR ? 'limpando' : 'limparia'}: ${limpar.join(', ')};`;
          if (!APLICAR) return null;
          // as chaves limpas vão como null: o resto do objeto segue como está
          return Object.fromEntries(limpar.map((c) => [c, null]));
        });
        if (saida) console.log(`  conversa ${id}:${saida}`);
      } catch (err) {
        process.exitCode = 1;
        console.error(`  conversa ${id}: FALHOU — ${err instanceof Error ? err.message : String(err)}`);
      }
    }
  }
}

main()
  .catch((err) => {
    console.error(err instanceof Error ? err.message : String(err));
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
