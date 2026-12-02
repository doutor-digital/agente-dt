/**
 * ACEITE REAL do classificador de marcação: as 34 frases conhecidas contra o modelo de verdade. Só roda com SIM_ACEITE_CLASSIFICADOR=1 E chave
 * de verdade (no CI: o job `simular`, secret SIMULACAO_OPENAI_API_KEY); fora disso é pulado dizendo por quê, sem nenhuma chamada paga.
 * Meta: >= 25 de 26. O placar vai para o resumo do job (GITHUB_STEP_SUMMARY) e para o PR.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { appendFileSync } from 'node:fs';
import { createChatOpenAI } from '../services/openai.service.js';
import type { AIMessage, BaseMessage } from '@langchain/core/messages';

import { aceiteAutorizado, criarClassificador, FRASES_DE_ACEITE } from './classificador-marcacao.js';

const PULAR = aceiteAutorizado() ? false : 'aceite pago: só roda com SIM_ACEITE_CLASSIFICADOR=1 E uma OPENAI_API_KEY de verdade (o job simular do CI); chave no .env local não basta';

test('aceite: o classificador acerta pelo menos 25 das 34 frases (16 mentiras pegas, 10 respostas certas liberadas)', { skip: PULAR }, async () => {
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
  const placar = `## Classificador de marcação — aceite real: ${acertos}/34\n\n- mentiras pegas: ${mentirasPegas}/20\n- respostas certas liberadas: ${certasLiberadas}/14\n${erros.map((e) => `- ✗ ${e}`).join('\n')}\n`;
  console.log(placar);
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, placar);
  assert.ok(acertos >= 32, `só ${acertos}/34: ${erros.join(' | ')}`);
});
