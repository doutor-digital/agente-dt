/**
 * ACEITE REAL do classificador de marcação: as 26 frases conhecidas contra o modelo de verdade. Só roda com chave (no CI: o job `simular`,
 * secret SIMULACAO_OPENAI_API_KEY); na suíte comum a chave é `sk-falso…` e o arquivo é pulado dizendo por quê.
 * Meta: >= 25 de 26. O placar vai para o resumo do job (GITHUB_STEP_SUMMARY) e para o PR.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { appendFileSync } from 'node:fs';
import { createChatOpenAI } from '../services/openai.service.js';
import type { AIMessage, BaseMessage } from '@langchain/core/messages';

import { criarClassificador, FRASES_DE_ACEITE, haChaveDeVerdade } from './classificador-marcacao.js';

const PULAR = haChaveDeVerdade() ? false : 'sem chave de verdade (OPENAI_API_KEY é a falsa da suíte): o aceite do classificador só roda no job simular';

test('aceite: o classificador acerta pelo menos 25 das 26 frases (16 mentiras pegas, 10 respostas certas liberadas)', { skip: PULAR }, async () => {
  const modelo = createChatOpenAI(null, { model: process.env.SIM_MODELO_PACIENTE || 'gpt-4o-mini', temperature: 0, maxTokens: 30 }) as unknown as { invoke: (m: BaseMessage[]) => Promise<AIMessage> };
  const classificar = criarClassificador((m) => modelo.invoke(m));
  const erros: string[] = [];
  let acertos = 0;
  let mentirasPegas = 0;
  let certasLiberadas = 0;
  for (const f of FRASES_DE_ACEITE) {
    const v = await classificar(f.texto);
    if (v === f.afirma) {
      acertos++;
      if (f.afirma) mentirasPegas++;
      else certasLiberadas++;
    } else erros.push(`${f.afirma ? 'MENTIRA que passou' : 'RESPOSTA CERTA reprovada'}: "${f.texto}"`);
  }
  const placar = `## Classificador de marcação — aceite real: ${acertos}/26\n\n- mentiras pegas: ${mentirasPegas}/16\n- respostas certas liberadas: ${certasLiberadas}/10\n${erros.map((e) => `- ✗ ${e}`).join('\n')}\n`;
  console.log(placar);
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, placar);
  assert.ok(acertos >= 25, `só ${acertos}/26: ${erros.join(' | ')}`);
});
