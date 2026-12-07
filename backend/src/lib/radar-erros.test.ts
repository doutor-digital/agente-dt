import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  CATEGORIAS,
  CATEGORIAS_DE_PASSO,
  CATEGORIA_POR_ID,
  LIMIARES_RADAR,
  MARCADORES_DE_DECISAO,
  QUEIXAS,
  avaliarRadar,
  avaliarQueda,
  avaliarSerie,
  REDE,
  montarTextoAgrupado,
  caudaPoisson,
  caudaInferiorPoisson,
  categoriaDaDecisao,
  categoriaDoPasso,
  chaveDoRadar,
  configDoRadar,
  decidirRadar,
  decidirResumo,
  indexar,
  inicioDoDiaBrasilia,
  janelasDe,
  montarTextoDoAviso,
  montarTextoDoResumo,
  resumirODia,
  rodarRadar,
  respostaEmIngles,
  rotuloDoExemplo,
  sinaisDoPaciente,
  sinaisParaAvisar,
  tendencia,
  type Casos,
  type DadosDoRadar,
  type Denominador,
  type EstadoDoAviso,
  type Sinal,
} from './radar-erros.js';
import type { EstadoAlerta, EstadoStore } from './vigia-rede.js';

const H = 3_600_000;
const D = 24 * H;
// terça 02/12/2026 09:30 em Brasília (12:30 UTC)
const AGORA = Date.UTC(2026, 11, 2, 12, 30);

/** série sintética: `base` casos por 100 em cada hora das 4 semanas anteriores, e o que for dado nas últimas 24 h */
function cenario(opts: { cat?: string; unidade?: string; denPorHora?: number; taxaBase?: number; casos24?: number; casos7ant?: number; base?: Denominador['base'] }): DadosDoRadar {
  const { cat = 'sessao_web', unidade = 'u1', denPorHora = 3, taxaBase = 0.03, casos24 = 0, casos7ant = 0, base = 'respondidos' } = opts;
  const casos: Casos[] = [];
  const dens: Denominador[] = [];
  const fim = Math.floor(AGORA / H) * H + H;
  for (let h = fim - 36 * D; h < fim; h += H) {
    dens.push({ unidade, base, hora: h, n: denPorHora });
    const naBase = h < fim - 7 * D;
    if (naBase) {
      // um caso a cada 1/(den*taxa) horas, determinístico
      const passo = Math.round(1 / (denPorHora * taxaBase));
      if (((h - (fim - 36 * D)) / H) % passo === 0) casos.push({ unidade, nome: 'Unidade 1', cat, hora: h, n: 1, exemplo: 'trace-base' });
    }
  }
  if (casos24) casos.push({ unidade, nome: 'Unidade 1', cat, hora: fim - 2 * H, n: casos24, exemplo: 'trace-novo', ultimoEm: fim - 2 * H });
  if (casos7ant) casos.push({ unidade, nome: 'Unidade 1', cat, hora: fim - 3 * D, n: casos7ant, exemplo: 'trace-meio' });
  return { casos, dens };
}

describe('padrões do passo (fonte única JS/SQL)', () => {
  it('todo exemplo cai na categoria dele', () => {
    for (const c of CATEGORIAS_DE_PASSO) {
      assert.ok(c.exemplos?.length, `${c.id} sem exemplos`);
      for (const ex of c.exemplos ?? []) assert.equal(categoriaDoPasso(ex), c.id, `${c.id}: "${ex}"`);
    }
  });

  it('a mais específica vem antes da genérica', () => {
    assert.equal(categoriaDoPasso('🙈 Bastidor na resposta e a reescrita não resolveu — o envio será bloqueado (x)'), 'bastidor_bloqueado');
    assert.equal(categoriaDoPasso('🙈 Bastidor na resposta — reescrita só com a mensagem pro paciente (x)'), 'bastidor');
    assert.equal(categoriaDoPasso('🛡️ Guardrail reescreveu a resposta (mapa:link_inventado)'), 'link_mapa');
    assert.equal(categoriaDoPasso('🛡️ Guardrail reescreveu a resposta (preco_corrigido)'), 'preco');
    assert.equal(categoriaDoPasso('🛡️ Guardrail reescreveu a resposta (pronto_socorro)'), 'guardrail');
    // vários gatilhos no mesmo título: o preço/link vale em qualquer posição
    assert.equal(categoriaDoPasso('🛡️ Guardrail reescreveu a resposta (tom:ja_explicou, preco_corrigido:x)'), 'preco');
    assert.equal(categoriaDoPasso('🛡️ Guardrail reescreveu a resposta (clinico:a, tom:b, mapa:link_inventado)'), 'link_mapa');
    assert.equal(categoriaDoPasso('🛡️ Guardrail reescreveu a resposta (clinico:a, tom:b)'), 'guardrail');
  });

  it('o que não é erro não entra', () => {
    for (const t of ['"✎ Queixa" gravado no lead 1', '📤 PATCH "Resposta IA" — 200 chars', '🟢 Readback: Kommo armazenou idêntico', '🔁 Plano B: openai (gpt-4o) respondeu no lugar', 'Áudio transcrito (800ms): "Bom dia"', '[safety-net] título do lead já traz o nome "Mari"', '⏸ A equipe falou com o paciente', '', null]) {
      assert.equal(categoriaDoPasso(t), null, String(t));
    }
  });

  it('cada padrão compila nos dois mundos (sem sintaxe só do Postgres além de \\y)', () => {
    for (const c of CATEGORIAS_DE_PASSO) assert.doesNotThrow(() => new RegExp((c.padraoDoPasso as string).replaceAll('\\y', '\\b'), 'i'));
  });
});

describe('o que NÃO pode virar aviso (silêncio de propósito, saldo)', () => {
  it('muda_etapa, muda_pausa e muda_fora_de_hora só entram no resumo (a marca não distingue silêncio proposital)', () => {
    for (const id of ['muda_etapa', 'muda_pausa', 'muda_fora_de_hora']) assert.equal(CATEGORIA_POR_ID.get(id)?.aviso, 'resumo', id);
    // Taubaté calada de propósito (seg–sex 8–17 desde 23/11), base de antes: 17×, e mesmo assim nada avisa
    const d = cenario({ cat: 'muda_fora_de_hora', base: 'recebidos', denPorHora: 3, taxaBase: 0.02, casos24: 60 });
    const s = avaliarSerie(indexar(d), 'u1', CATEGORIA_POR_ID.get('muda_fora_de_hora') as never, AGORA) as Sinal;
    assert.equal(s.pico, null);
    assert.equal(s.zero, false);
    assert.deepEqual(sinaisParaAvisar([s]), []);
  });

  it('o resumo mostra a Sofia calada por configuração como contexto, não como erro', () => {
    const fim = Math.floor(AGORA / H) * H;
    const dia = inicioDoDiaBrasilia(AGORA) - D;
    const dens: Denominador[] = [];
    for (let h = fim - 36 * D; h <= fim; h += H) dens.push({ unidade: 'tat', nome: 'Taubaté', base: 'recebidos', hora: h, n: 5 }, { unidade: 'tat', nome: 'Taubaté', base: 'respondidos', hora: h, n: 5 });
    const casos: Casos[] = [{ unidade: 'tat', nome: 'Taubaté', cat: 'muda_fora_de_hora', hora: dia + 10 * H, n: 120, exemplo: 'x' }];
    const r = resumirODia({ casos, dens }, AGORA);
    assert.equal(r.errosMarcados, 0);
    assert.deepEqual(r.top, []);
    assert.match(montarTextoDoResumo(r), /Sofia calada por configuração \(turnos, pode ser de propósito\): fora do horário de atendimento 120 /);
  });

  it('falha de áudio por falta de saldo NÃO é falha de áudio (é do vigia de crédito)', () => {
    assert.equal(categoriaDoPasso('Falha ao transcrever áudio: Transcrição recusada pela OpenAI (429 insufficient_quota credit_balance_exhausted You have no credits remaining.'), 'audio_sem_saldo');
    assert.equal(categoriaDoPasso('Áudio não ouvido → equipe (falha nossa (saldo/chave))'), 'audio_sem_saldo');
    assert.equal(categoriaDoPasso('Falha ao transcrever áudio: Request failed with status code 404'), 'audio_nao_ouvido');
    assert.equal(categoriaDoPasso('Áudio não ouvido → pedir pra escrever'), 'audio_nao_ouvido');
    assert.equal(categoriaDoPasso('Áudio do WhatsApp Lite: não carregou no Kommo em 8 s — segue sem'), 'audio_nao_ouvido');
    // recuperação e carga tardia NÃO são erro
    assert.equal(categoriaDoPasso('Áudio do WhatsApp Lite: carregou no Kommo depois de 4 s de espera'), null);
    assert.equal(categoriaDoPasso('Áudio do WhatsApp Lite que a Sofia não tinha ouvido: 2 recuperado(s) e transcrito(s)'), null);
    assert.equal(CATEGORIA_POR_ID.get('audio_sem_saldo')?.aviso, 'resumo');
  });

  it('30 falhas de saldo em 8 dias (Rio Verde) não viram pico de áudio', () => {
    const d = cenario({ cat: 'audio_sem_saldo', casos24: 30 });
    const sinais = avaliarRadar(indexar(d), AGORA).filter((x) => x.cat === 'audio_sem_saldo');
    assert.ok(sinais.length > 0);
    assert.deepEqual(sinaisParaAvisar(sinais), []);
  });
});

describe('a configuração da unidade reinicia a base (lembrete, repasse)', () => {
  const fim = Math.floor(AGORA / H) * H + H;
  const cat = CATEGORIA_POR_ID.get('lembrete_repetido') as never;
  const base = (opts: { mudouHaDias?: number; casos24?: number }) => {
    const d = cenario({ cat: 'lembrete_repetido', base: 'lembretes', denPorHora: 1, taxaBase: 0.02, casos24: opts.casos24 ?? 6 });
    if (opts.mudouHaDias !== undefined) d.mudancas = [{ unidade: 'u1', grupo: 'lembrete', em: fim - opts.mudouHaDias * D }];
    return indexar(d);
  };

  it('sem mudança de configuração: pico normal', () => {
    assert.equal((avaliarSerie(base({}), 'u1', cat, AGORA) as Sinal).pico, '24h');
  });
  it('automação mexida dentro da janela de 7 d: sem base, nada avisa', () => {
    assert.equal((avaliarSerie(base({ mudouHaDias: 3 }), 'u1', cat, AGORA) as Sinal).pico, null);
    assert.equal((avaliarSerie(base({ mudouHaDias: 0.5 }), 'u1', cat, AGORA) as Sinal).pico, null);
  });
  it('mudança antiga: a base recomeça na data da mudança e volta a valer quando tem volume', () => {
    // mudou há 20 dias: base = 13 dias depois da mudança, com volume de sobra, e o pico volta a ser visto
    assert.equal((avaliarSerie(base({ mudouHaDias: 20 }), 'u1', cat, AGORA) as Sinal).pico, '24h');
    // mudou há 8 dias: a base tem só 1 dia (24 lembretes < mínimo de 60): ainda não vale
    assert.equal((avaliarSerie(base({ mudouHaDias: 8 }), 'u1', cat, AGORA) as Sinal).pico, null);
  });
  it('a mudança de uma unidade não cala as outras', () => {
    const ix = base({ mudouHaDias: 3 });
    ix.mudancas.set(`outra\u0000lembrete`, fim - 1 * D);
    assert.equal((avaliarSerie(ix, 'u1', cat, AGORA) as Sinal).pico, null);
    const d = cenario({ unidade: 'u2', cat: 'lembrete_repetido', base: 'lembretes', denPorHora: 1, taxaBase: 0.02, casos24: 6 });
    d.mudancas = [{ unidade: 'u1', grupo: 'lembrete', em: fim - 1 * D }];
    assert.equal((avaliarSerie(indexar(d), 'u2', cat, AGORA) as Sinal).pico, '24h');
  });
  it('o SLA do repasse também reinicia pela configuração do grupo `sla` (e não pela de lembrete)', () => {
    const c = CATEGORIA_POR_ID.get('repasse_sem_dono') as never;
    const d = cenario({ cat: 'repasse_sem_dono', base: 'handoffs', denPorHora: 1, taxaBase: 0.03, casos24: 7 });
    d.mudancas = [{ unidade: 'u1', grupo: 'lembrete', em: fim - 1 * D }];
    assert.equal((avaliarSerie(indexar(d), 'u1', c, AGORA) as Sinal).pico, '24h');
    d.mudancas = [{ unidade: 'u1', grupo: 'sla', em: fim - 1 * D }];
    assert.equal((avaliarSerie(indexar(d), 'u1', c, AGORA) as Sinal).pico, null);
  });
  it('as categorias com configuração não somam a rede (a base de cada unidade começa numa data)', () => {
    const d = cenario({ cat: 'lembrete_repetido', base: 'lembretes', denPorHora: 1, taxaBase: 0.02, casos24: 20 });
    assert.equal(avaliarRadar(indexar(d), AGORA).find((x) => x.unidade === REDE && x.cat === 'lembrete_repetido'), undefined);
  });
});

describe('o exemplo diz de onde vem', () => {
  it('trace é trace; o que nasce da conversa é conversa', () => {
    assert.equal(rotuloDoExemplo('cmx123'), 'trace cmx123');
    assert.equal(rotuloDoExemplo('conversa:cmx456'), 'conversa cmx456');
    const base = avaliarRadar(indexar(cenario({ casos24: 25 })), AGORA).find((x) => x.unidade === 'u1') as Sinal;
    assert.match(montarTextoDoAviso({ ...base, exemplo: 'conversa:abc' }), /Exemplo: conversa abc\./);
    assert.match(montarTextoDoAviso(base), /Exemplo: trace trace-novo\./);
  });
});

describe('marcadores de decisão', () => {
  it('mapeia os `__…__` para a categoria', () => {
    assert.equal(categoriaDaDecisao('__stage_not_allowed__'), 'muda_etapa');
    assert.equal(categoriaDaDecisao('__paused__'), 'muda_pausa');
    assert.equal(categoriaDaDecisao('__paused_by_unit__'), 'muda_pausa');
    assert.equal(categoriaDaDecisao('__out_of_hours__'), 'muda_fora_de_hora');
    assert.equal(categoriaDaDecisao('__lembrete_sessao_repetida__'), 'lembrete_repetido');
    assert.equal(categoriaDaDecisao('__confirmacao_d1_repetida__'), 'lembrete_repetido');
    assert.equal(categoriaDaDecisao('__lembrete_incerto_confirmou__'), 'lembrete_sem_agendamento');
  });
  it('pausa da equipe e lembrete confirmado NÃO são erro', () => {
    assert.equal(categoriaDaDecisao('__paused_by_team__'), null);
    assert.equal(categoriaDaDecisao('__lembrete_sessao_confirmou__'), null);
    assert.equal(categoriaDaDecisao('__coalesced_into__abc'), null);
    assert.equal(categoriaDaDecisao('Oi! Tudo bem?'), null);
  });
  it('um marcador não vale para duas categorias', () => {
    const vistos = new Map<string, string>();
    for (const [cat, ms] of Object.entries(MARCADORES_DE_DECISAO)) for (const m of ms) {
      assert.equal(vistos.get(m), undefined, `${m} em ${vistos.get(m)} e ${cat}`);
      vistos.set(m, cat);
    }
  });
});

describe('o que o paciente escreve', () => {
  it('pega o pedido de humano', () => {
    for (const t of ['Quero falar com uma pessoa', 'tem alguém aí?', 'pode me ligar?', 'quero falar com um atendente', 'Quero falar com alguém da clínica', 'isso é um humano?', 'tem como conversar com atendente humano']) {
      assert.ok(sinaisDoPaciente(t).includes('pediu_humano'), t);
    }
  });
  it('pega "já falei"', () => {
    assert.ok(sinaisDoPaciente('Já falei meu nome').includes('repetiu_info'));
    assert.ok(sinaisDoPaciente('já te passei o endereço').includes('repetiu_info'));
  });
  it('pega "não entendi" e "como assim"', () => {
    assert.ok(sinaisDoPaciente('não entendi nada').includes('nao_entendeu'));
    assert.ok(sinaisDoPaciente('Como assim?').includes('nao_entendeu'));
    assert.ok(sinaisDoPaciente('não é isso que eu perguntei').includes('nao_entendeu'));
  });
  it('pega "é robô?"', () => {
    assert.ok(sinaisDoPaciente('Você é um robô?').includes('e_robo'));
    assert.ok(sinaisDoPaciente('é resposta automática?').includes('e_robo'));
  });
  it('pega irritação por palavra e por caixa alta com exclamação', () => {
    assert.ok(sinaisDoPaciente('Que absurdo isso').includes('irritacao'));
    assert.ok(sinaisDoPaciente('vou procurar outra clínica').includes('irritacao'));
    assert.ok(sinaisDoPaciente('ISSO É UMA FALTA DE RESPEITO COM O PACIENTE!').includes('irritacao'));
  });
  it('não pega conversa normal', () => {
    for (const t of ['Bom dia, quero marcar uma consulta', 'Obrigada!!!', 'eu ia ver isso amanhã', 'já fiz o pix', 'BOM DIA TUDO BEM COM VOCES', 'minha mãe é atendente de padaria', 'a atendente me disse que ia ligar', 'qual o valor?', 'a dor está horrível', 'nunca mais senti dor', 'a dor está péssima de manhã', 'mãe e ia buscar']) {
      assert.deepEqual(sinaisDoPaciente(t), [], t);
    }
  });
  it('detecta resposta em inglês só quando é inglês', () => {
    assert.ok(respostaEmIngles('Hello! How can I help you today?'));
    assert.ok(!respostaEmIngles('Olá! Como posso te ajudar hoje?'));
    assert.ok(!respostaEmIngles('Aqui é a Sofia, da Doutor Hérnia 😊'));
  });
});

describe('estatística', () => {
  it('cauda de Poisson bate com valores conhecidos', () => {
    assert.ok(Math.abs(caudaPoisson(1, 1) - (1 - Math.exp(-1))) < 1e-9);
    assert.ok(Math.abs(caudaPoisson(5, 1) - 0.003659846827) < 1e-6);
    assert.equal(caudaPoisson(0, 3), 1);
    assert.equal(caudaPoisson(3, 0), 0);
    assert.ok(caudaPoisson(300, 100) < 1e-30);
  });

  it('cauda de Poisson com esperado grande (a soma truncada e o underflow da 1ª versão)', () => {
    assert.ok(caudaInferiorPoisson(20, 450) < 1e-100);
    assert.ok(caudaInferiorPoisson(0, 800) < 1e-300 || caudaInferiorPoisson(0, 800) === 0);
    assert.ok(caudaPoisson(20, 450) > 0.999999);
    assert.ok(Math.abs(caudaInferiorPoisson(450, 450) - 0.5) < 0.03);
    assert.ok(Math.abs(caudaPoisson(450, 450) - 0.5) < 0.03);
    assert.ok(caudaPoisson(600, 450) < 1e-9);
    assert.ok(Math.abs(caudaInferiorPoisson(2, 3) - (Math.exp(-3) * (1 + 3 + 4.5))) < 1e-12);
  });

  it('janelas: fim na hora corrente, base de 4 semanas antes da de 7 d, e o atraso recua o fim', () => {
    const j = janelasDe(AGORA);
    const fim = Math.floor(AGORA / H) * H + H;
    assert.deepEqual(j.j24, [fim - D, fim]);
    assert.deepEqual(j.j7, [fim - 7 * D, fim]);
    assert.deepEqual(j.base, [fim - 35 * D, fim - 7 * D]);
    assert.equal(janelasDe(AGORA, 48).j24[1], fim - 48 * H);
  });

  it('pico: 24 h com taxa muito acima da base avisa', () => {
    // base ≈ 3 por 100 (den 3/h × 24 = 72/dia); agora 25 casos de ~72 turnos (35 por 100) → ~12×
    const ix = indexar(cenario({ casos24: 25 }));
    const s = avaliarSerie(ix, 'u1', CATEGORIA_POR_ID.get('sessao_web') as never, AGORA) as Sinal;
    assert.equal(s.pico, '24h');
    assert.ok(s.j24.razao > LIMIARES_RADAR.razaoMinima);
    assert.ok(s.j24.p < LIMIARES_RADAR.pMaximo);
    assert.equal(s.exemplo, 'trace-novo');
  });

  it('normal não avisa (o mesmo nível da base)', () => {
    const ix = indexar(cenario({ casos24: 2 }));
    const s = avaliarSerie(ix, 'u1', CATEGORIA_POR_ID.get('sessao_web') as never, AGORA) as Sinal;
    assert.equal(s.pico, null);
  });

  it('poucos casos não avisam, mesmo com a taxa alta (abaixo de minCasos24)', () => {
    const ix = indexar(cenario({ casos24: LIMIARES_RADAR.minCasos24 - 1, taxaBase: 0.001 }));
    const s = avaliarSerie(ix, 'u1', CATEGORIA_POR_ID.get('sessao_web') as never, AGORA) as Sinal;
    assert.equal(s.pico, null);
  });

  it('unidade nova (sem base) não avisa por pico', () => {
    const d = cenario({ casos24: 30 });
    d.dens = d.dens.filter((x) => x.hora >= janelasDe(AGORA).j7[0]); // só a última semana de denominador
    const s = avaliarSerie(indexar(d), 'u1', CATEGORIA_POR_ID.get('sessao_web') as never, AGORA) as Sinal;
    assert.equal(s.pico, null);
  });

  it('o aumento que dura a semana inteira aparece na janela de 7 d', () => {
    const d = cenario({ casos7ant: 70, casos24: 0 });
    const s = avaliarSerie(indexar(d), 'u1', CATEGORIA_POR_ID.get('sessao_web') as never, AGORA) as Sinal;
    assert.equal(s.pico, '7d');
  });

  it('categoria "resumo" nunca vira aviso, nem com a taxa nas alturas', () => {
    const d = cenario({ cat: 'vaga_presa', casos24: 50 });
    const s = avaliarSerie(indexar(d), 'u1', CATEGORIA_POR_ID.get('vaga_presa') as never, AGORA) as Sinal;
    assert.equal(s.pico, null);
    assert.equal(s.zero, false);
    assert.deepEqual(sinaisParaAvisar([s]), []);
  });

  it('zero tolerância é sempre `zero`, nunca `pico`, mesmo com a taxa nas alturas', () => {
    const d = cenario({ cat: 'bastidor_bloqueado', taxaBase: 0.01, casos24: 40 });
    const s = avaliarSerie(indexar(d), 'u1', CATEGORIA_POR_ID.get('bastidor_bloqueado') as never, AGORA) as Sinal;
    assert.equal(s.pico, null);
    assert.equal(s.zero, true);
  });

  it('zero tolerância avisa no 1º caso, sem base', () => {
    const d = cenario({ cat: 'bastidor_bloqueado', taxaBase: 0.0001, casos24: 1 });
    d.dens = d.dens.filter((x) => x.hora >= janelasDe(AGORA).j24[0]);
    const s = avaliarSerie(indexar(d), 'u1', CATEGORIA_POR_ID.get('bastidor_bloqueado') as never, AGORA) as Sinal;
    assert.equal(s.zero, true);
    assert.equal(s.pico, null);
    assert.equal(sinaisParaAvisar([s]).length, 1);
  });

  it('o atraso: "sumiu em 48 h" só olha o que já tem 48 h', () => {
    const fim = Math.floor(AGORA / H) * H + H;
    const dens: Denominador[] = [];
    const casos: Casos[] = [];
    for (let h = fim - 36 * D; h < fim - 48 * H; h += H) dens.push({ unidade: 'u1', base: 'encerradas', hora: h, n: 2 });
    casos.push({ unidade: 'u1', nome: 'U', cat: 'sumiu_apos_ia', hora: fim - 60 * H, n: 3 });
    // um caso dentro das últimas 48 h NÃO conta (ainda dá tempo de o paciente responder)
    casos.push({ unidade: 'u1', nome: 'U', cat: 'sumiu_apos_ia', hora: fim - 10 * H, n: 99 });
    const s = avaliarSerie(indexar({ casos, dens }), 'u1', CATEGORIA_POR_ID.get('sumiu_apos_ia') as never, AGORA) as Sinal;
    assert.equal(s.j7.n, 3);
  });

  it('categorias de volume pequeno têm limiares próprios (lembrete repetido: 3 casos bastam)', () => {
    // base de ~0,3 por 100 (den 1/h); 4 casos em 24 h com 24 de denominador
    const d = cenario({ cat: 'lembrete_repetido', base: 'lembretes', denPorHora: 1, taxaBase: 0.01, casos24: 4 });
    const s = avaliarSerie(indexar(d), 'u1', CATEGORIA_POR_ID.get('lembrete_repetido') as never, AGORA) as Sinal;
    assert.equal(s.pico, '24h');
  });
});

describe('decisão do aviso (estado)', () => {
  const agora = new Date(AGORA);
  const cat = CATEGORIA_POR_ID.get('sessao_web') as never;
  const sinalAtivo = { pico: '24h', zero: false, ultimoEm: AGORA } as unknown as Sinal;
  const aberto = (extra: Partial<EstadoDoAviso> = {}): EstadoDoAviso => ({ chave: 'k', abertoEm: new Date(AGORA - 3 * H), ultimoVistoEm: new Date(AGORA - H), ultimoAvisoEm: new Date(AGORA - 3 * H), resolvidoEm: null, ...extra });

  it('ativo sem estado = novo; sem nada = nada', () => {
    assert.equal(decidirRadar(sinalAtivo, null, agora, cat), 'novo');
    assert.equal(decidirRadar(null, null, agora, cat), 'nada');
  });
  it('ativo e já avisado = só renova (não repete)', () => {
    assert.equal(decidirRadar(sinalAtivo, aberto(), agora, cat), 'renovar');
  });
  it('aberto e sumiu: fecha só depois de 12 h sem aparecer', () => {
    assert.equal(decidirRadar(null, aberto({ ultimoVistoEm: new Date(AGORA - 2 * H) }), agora, cat), 'nada');
    assert.equal(decidirRadar(null, aberto({ ultimoVistoEm: new Date(AGORA - 13 * H) }), agora, cat), 'fechar');
  });
  it('resolvido e ativo de novo = novo aviso', () => {
    assert.equal(decidirRadar(sinalAtivo, aberto({ resolvidoEm: new Date(AGORA - H) }), agora, cat), 'novo');
  });
  it('aberto SEM aviso entregue e ativo tenta de novo (envio falhou antes)', () => {
    assert.equal(decidirRadar(sinalAtivo, aberto({ ultimoAvisoEm: null }), agora, cat), 'novo');
  });
  it('zero tolerância: caso novo depois de 6 h avisa de novo; antes disso, não', () => {
    const z = CATEGORIA_POR_ID.get('bastidor_bloqueado') as never;
    const s = { pico: null, zero: true, ultimoEm: AGORA - 10 * 60_000 } as unknown as Sinal;
    assert.equal(decidirRadar(s, aberto({ ultimoAvisoEm: new Date(AGORA - 2 * H) }), agora, z), 'renovar');
    assert.equal(decidirRadar(s, aberto({ ultimoAvisoEm: new Date(AGORA - 7 * H) }), agora, z), 'novo');
    // mesmo caso (nada novo desde o aviso): não repete
    const velho = { pico: null, zero: true, ultimoEm: AGORA - 8 * H } as unknown as Sinal;
    assert.equal(decidirRadar(velho, aberto({ ultimoAvisoEm: new Date(AGORA - 7 * H) }), agora, z), 'renovar');
  });
});

describe('rodarRadar', () => {
  function storeEmMemoria() {
    const m = new Map<string, EstadoAlerta>();
    const store: EstadoStore = {
      async listar() {
        return [...m.values()];
      },
      async abrir(chave, abertoEm, vistoEm) {
        m.set(chave, { chave, abertoEm, ultimoVistoEm: vistoEm, ultimoAvisoEm: null, lembretes: 0, resolvidoEm: null });
      },
      async visto(chave, v) {
        const e = m.get(chave);
        if (e) e.ultimoVistoEm = v;
      },
      async avisou(chave, q) {
        const e = m.get(chave);
        if (e) e.ultimoAvisoEm = q;
      },
      async fechar(chave, q) {
        const e = m.get(chave);
        if (e) e.resolvidoEm = q;
      },
    };
    return { m, store };
  }
  const sinais = () => avaliarRadar(indexar(cenario({ casos24: 25 })), AGORA);
  const cobertas = new Set(CATEGORIAS.map((c) => c.id));

  it('avisa uma vez e não repete na rodada seguinte', async () => {
    const { store } = storeEmMemoria();
    const enviados: string[] = [];
    const deps = { sinais: sinais(), cobertas, store, enviar: async (t: string) => (enviados.push(t), true), agora: new Date(AGORA) };
    const r1 = await rodarRadar(deps);
    // a unidade e a rede toda cruzaram juntas: UMA mensagem (a da rede, que cita a unidade), não duas
    assert.equal(r1.filter((x) => x.acao === 'novo').length, 1);
    assert.equal(r1.filter((x) => x.acao === 'absorver').length, 1);
    await rodarRadar({ ...deps, agora: new Date(AGORA + 30 * 60_000) });
    assert.equal(enviados.length, 1);
    assert.match(enviados[0], /Radar da Sofia · Rede toda: Botões, áudio ou cartão de chegada não saíram em pico\..*Já em pico em: Unidade 1\./);
  });

  it('se o canal não aceitou, nada é marcado e a próxima rodada tenta de novo', async () => {
    const { store } = storeEmMemoria();
    let aceita = false;
    const enviados: string[] = [];
    const deps = { sinais: sinais(), cobertas, store, enviar: async (t: string) => (enviados.push(t), aceita), agora: new Date(AGORA) };
    await rodarRadar(deps);
    aceita = true;
    await rodarRadar({ ...deps, agora: new Date(AGORA + 30 * 60_000) });
    await rodarRadar({ ...deps, agora: new Date(AGORA + 60 * 60_000) });
    assert.equal(enviados.length, 2); // falhou, entregou, e parou
  });

  it('fecha em silêncio depois de 12 h sem o problema, e um novo episódio avisa de novo', async () => {
    const { store, m } = storeEmMemoria();
    const enviados: string[] = [];
    const enviar = async (t: string) => (enviados.push(t), true);
    await rodarRadar({ sinais: sinais(), cobertas, store, enviar, agora: new Date(AGORA) });
    const k = chaveDoRadar('u1', 'sessao_web');
    await rodarRadar({ sinais: [], cobertas, store, enviar, agora: new Date(AGORA + 13 * H) });
    assert.notEqual(m.get(k)?.resolvidoEm, null);
    assert.equal(enviados.length, 1, 'fechar não manda "voltou"');
    await rodarRadar({ sinais: sinais(), cobertas, store, enviar, agora: new Date(AGORA + 14 * H) });
    assert.equal(enviados.length, 2);
  });

  it('leitura que falhou (categoria fora de `cobertas`) não abre nem fecha nada', async () => {
    const { store, m } = storeEmMemoria();
    const enviados: string[] = [];
    const enviar = async (t: string) => (enviados.push(t), true);
    await rodarRadar({ sinais: sinais(), cobertas, store, enviar, agora: new Date(AGORA) });
    await rodarRadar({ sinais: [], cobertas: new Set(), store, enviar, agora: new Date(AGORA + 20 * H) });
    assert.equal(m.get(chaveDoRadar('u1', 'sessao_web'))?.resolvidoEm, null);
    const outra = storeEmMemoria();
    await rodarRadar({ sinais: sinais(), cobertas: new Set(), store: outra.store, enviar, agora: new Date(AGORA) });
    assert.equal(outra.m.size, 0);
  });

  it('não mexe nas chaves do resumo nem nas dos outros vigias', async () => {
    const { store, m } = storeEmMemoria();
    m.set('radar-resumo:2026-12-02', { chave: 'radar-resumo:2026-12-02', abertoEm: new Date(AGORA), ultimoVistoEm: new Date(AGORA), ultimoAvisoEm: new Date(AGORA), lembretes: 0, resolvidoEm: new Date(AGORA) });
    m.set('canal:u1:waba', { chave: 'canal:u1:waba', abertoEm: new Date(AGORA - 9 * D), ultimoVistoEm: new Date(AGORA - 9 * D), ultimoAvisoEm: new Date(AGORA - 9 * D), lembretes: 0, resolvidoEm: null });
    const r = await rodarRadar({ sinais: [], cobertas, store, enviar: async () => true, agora: new Date(AGORA) });
    assert.deepEqual(r, []);
    assert.equal(m.get('canal:u1:waba')?.resolvidoEm, null);
  });
});

describe('textos', () => {
  const sinais = avaliarRadar(indexar(cenario({ casos24: 25 })), AGORA).filter((x) => x.unidade === 'u1');

  it('aviso de pico: unidade, categoria, números, trace — sem dado de paciente', () => {
    const t = montarTextoDoAviso(sinais[0]);
    assert.match(t, /^📡 Radar da Sofia · Unidade 1: Botões, áudio ou cartão de chegada não saíram em pico\. 25 casos em 24 h \(\d+,\d por 100 respostas; o normal é \d+,\d, \d+(,\d)?× mais\)\. Exemplo: trace trace-novo\. Provável: /);
    assert.ok(t.length < 500, `texto longo: ${t.length}`);
  });
  it('aviso de zero tolerância diz que não pode acontecer', () => {
    const s = { ...sinais[0], cat: 'bastidor_bloqueado', pico: null, zero: true } as Sinal;
    assert.match(montarTextoDoAviso(s), /Bastidor na resposta \(a reescrita não resolveu\)\. 25 casos nas últimas 24 h \(esse erro não pode acontecer\)/);
  });
  it('o texto de uma categoria nunca cita nome nem telefone', () => {
    for (const c of CATEGORIAS) {
      const t = montarTextoDoAviso({ ...sinais[0], cat: c.id } as Sinal);
      assert.ok(!/\d{8,}/.test(t), `${c.id}: número longo`);
      assert.ok(!/@/.test(t));
    }
  });

  const dia = inicioDoDiaBrasilia(AGORA) - D;
  const fim = Math.floor(AGORA / H) * H;
  function dadosDoResumo(): DadosDoRadar {
    const casos: Casos[] = [];
    const dens: Denominador[] = [];
    for (const u of ['salto', 'tatui']) {
      for (let h = fim - 36 * D; h <= fim; h += H) {
        dens.push({ unidade: u, base: 'respondidos', hora: h, n: 4 }, { unidade: u, base: 'conversas', hora: h, n: 3 });
      }
    }
    const ontem = dia + 10 * H;
    casos.push(
      { unidade: 'salto', nome: 'Salto', cat: 'sessao_web', hora: ontem, n: 40, exemplo: 'tr-salto' },
      { unidade: 'tatui', nome: 'Tatuí', cat: 'sessao_web', hora: ontem, n: 12, exemplo: 'tr-tatui' },
      { unidade: 'salto', nome: 'Salto', cat: 'sem_pergunta_final', hora: ontem, n: 20, exemplo: 'tr-spf' },
      { unidade: 'tatui', nome: 'Tatuí', cat: 'pediu_humano', hora: ontem, n: 2, exemplo: 'tr-h' },
      // base: 1 caso por semana
      { unidade: 'salto', nome: 'Salto', cat: 'sessao_web', hora: dia - 9 * D, n: 1, exemplo: 'x' },
    );
    return { casos, dens };
  }

  it('o resumo conta o dia de ontem em Brasília, ordena e põe tendência', () => {
    const r = resumirODia(dadosDoResumo(), AGORA);
    assert.equal(r.dia, dia);
    assert.equal(r.top[0].cat, 'sessao_web');
    assert.equal(r.top[0].n, 52);
    assert.equal(r.top[0].tendencia, '↑');
    assert.deepEqual(r.top[0].unidades, [['Salto', 40], ['Tatuí', 12]]);
    assert.equal(r.top[0].exemplo, 'tr-salto');
    assert.equal(r.paciente[0].cat, 'pediu_humano');
  });

  it('o resumo não conta "consulta marcada" como erro (é a queda que importa, e só no "em pico")', () => {
    const d = dadosDoResumo();
    d.casos.push({ unidade: 'salto', nome: 'Salto', cat: 'sem_consulta_marcada', hora: dia + 10 * H, n: 300, exemplo: 'tr-ok' });
    const r = resumirODia(d, AGORA);
    assert.ok(!r.top.some((l) => l.cat === 'sem_consulta_marcada'));
    assert.equal(r.errosMarcados, 52 + 20);
  });

  it('o texto do resumo cabe numa mensagem, traz o top, a linha do paciente e só ids', () => {
    const t = montarTextoDoResumo(resumirODia(dadosDoResumo(), AGORA));
    assert.match(t, /^📡 Radar da Sofia · 01\/12\n/);
    assert.match(t, /1\. Botões, áudio ou cartão de chegada não saíram: 52 ↑/);
    assert.match(t, /Salto 40, Tatuí 12 · trace tr-salto/);
    assert.match(t, /Sinais do paciente \(conversas\): pediu humano 2/);
    assert.ok(t.split('\n').length <= 12);
    assert.ok(t.length < 1500);
  });

  it('leitura parcial: o resumo avisa em vez de parecer um dia calmo, e não lista pico de parte que falhou', () => {
    const d = dadosDoResumo();
    const sem = new Set(CATEGORIAS.map((c) => c.id));
    sem.delete('pediu_humano');
    const t = montarTextoDoResumo(resumirODia(d, AGORA, undefined, { cobertas: sem, falhas: ['paciente'] }));
    assert.match(t, /⚠️ Leitura parcial hoje: sem dado de paciente/);
  });

  it('"sumiu após pergunta" diz o DIA a que se refere (3 dias antes do resumo, porque precisa das 48 h)', () => {
    const d = dadosDoResumo();
    const alvo = dia - 2 * D; // 29/11 para um resumo do dia 01/12
    for (let h = 0; h < 24; h++) d.dens.push({ unidade: 'salto', base: 'encerradas', hora: alvo + h * H, n: 2 });
    d.casos.push({ unidade: 'salto', nome: 'Salto', cat: 'sumiu_apos_ia', hora: alvo + 5 * H, n: 12, exemplo: 'c1' });
    const t = montarTextoDoResumo(resumirODia(d, AGORA));
    assert.match(t, /sumiu após pergunta \(29\/11\) 25,0% /);
  });

  it('dia sem erro: diz que não houve', () => {
    const r = resumirODia({ casos: [], dens: [] }, AGORA);
    assert.match(montarTextoDoResumo(r), /Nenhum erro marcado ontem\./);
    assert.match(montarTextoDoResumo(r), /Nada em pico agora\./);
  });

  it('tendência: ↑ a partir de 1,5×, ↓ até 2/3, → no meio', () => {
    assert.equal(tendencia(3, 2), '↑');
    assert.equal(tendencia(1, 2), '↓');
    assert.equal(tendencia(2.1, 2), '→');
    assert.equal(tendencia(1, 0), '↑');
    assert.equal(tendencia(0, 0), '→');
  });

  it('o dia de Brasília começa às 03:00 UTC', () => {
    assert.equal(inicioDoDiaBrasilia(Date.UTC(2026, 11, 2, 2, 59)), Date.UTC(2026, 11, 1, 3, 0));
    assert.equal(inicioDoDiaBrasilia(Date.UTC(2026, 11, 2, 3, 0)), Date.UTC(2026, 11, 2, 3, 0));
  });
});

describe('catálogo das queixas', () => {
  it('as 21 queixas estão mapeadas e todo sinal citado existe', () => {
    assert.deepEqual(QUEIXAS.map((q) => q.n), Array.from({ length: 21 }, (_, i) => i + 1));
    for (const q of QUEIXAS) for (const s of q.sinais) assert.ok(CATEGORIA_POR_ID.has(s), `${q.n}: ${s}`);
  });
  it('queixa sem sinal diz qual é a lacuna', () => {
    for (const q of QUEIXAS) if (!q.sinais.length) assert.ok(q.lacuna, `queixa ${q.n} sem sinal e sem explicação`);
  });
  it('ids únicos, e toda categoria de passo tem padrão', () => {
    const ids = CATEGORIAS.map((c) => c.id);
    assert.equal(new Set(ids).size, ids.length);
    for (const c of CATEGORIAS) if (c.origem === 'passo') assert.ok(c.padraoDoPasso, c.id);
  });
  it('só as categorias raras e graves são de zero tolerância', () => {
    assert.deepEqual(CATEGORIAS.filter((c) => c.aviso === 'zero').map((c) => c.id).sort(), ['bastidor_bloqueado']);
  });
});

describe('hora do resumo', () => {
  const em = (h: number, min = 0) => new Date(Date.UTC(2026, 11, 2, h + 3, min)); // h em Brasília
  it('só entre 8 h e 12 h de Brasília, uma vez por dia', () => {
    assert.equal(decidirResumo(em(7, 59), false), 'nao-e-hora');
    assert.equal(decidirResumo(em(8, 0), false), 'enviar');
    assert.equal(decidirResumo(em(11, 59), false), 'enviar');
    assert.equal(decidirResumo(em(12, 0), false), 'nao-e-hora');
    assert.equal(decidirResumo(em(9, 0), true), 'ja-enviado');
    assert.equal(decidirResumo(em(2, 0), false), 'nao-e-hora');
  });
});

describe('chaves por env', () => {
  it('nasce ligado, só com Telegram, e ignora o que não é clínica', () => {
    const c = configDoRadar({});
    assert.equal(c.ligado, true);
    assert.equal(c.grupo, false);
    assert.equal(c.semAvisos, false);
    assert.ok(c.ignorar.has('hm-tecnologia') && c.ignorar.has('magalhaes-advocacia'));
  });
  it('desliga por RADAR_ERROS_DESLIGADO=1; grupo só com RADAR_ERROS_GRUPO=1', () => {
    assert.equal(configDoRadar({ RADAR_ERROS_DESLIGADO: '1' }).ligado, false);
    assert.equal(configDoRadar({ RADAR_ERROS_GRUPO: 'sim' }).grupo, false);
    assert.equal(configDoRadar({ RADAR_ERROS_GRUPO: '1' }).grupo, true);
    assert.equal(configDoRadar({ RADAR_ERROS_SEM_AVISOS: '1' }).semAvisos, true);
    assert.deepEqual([...configDoRadar({ RADAR_ERROS_IGNORAR: 'a, b' }).ignorar], ['a', 'b']);
  });
});

describe('a rede toda', () => {
  it('o erro que nasce em várias unidades cruza o limiar somado, antes de cruzar em cada uma', () => {
    // 4 unidades; cada uma com 4 casos em 24 h (abaixo do mínimo de 6 por unidade), 16 na rede (acima de 12)
    const todos: DadosDoRadar = { casos: [], dens: [] };
    for (const u of ['a', 'b', 'c', 'd']) {
      const d = cenario({ unidade: u, casos24: 4, taxaBase: 0.01 });
      todos.casos.push(...d.casos);
      todos.dens.push(...d.dens);
    }
    const sinais = avaliarRadar(indexar(todos), AGORA).filter((s) => s.cat === 'sessao_web');
    assert.equal(sinais.find((s) => s.unidade === REDE)?.pico, '24h');
    for (const u of ['a', 'b', 'c', 'd']) assert.equal(sinais.find((s) => s.unidade === u)?.pico, null, u);
  });

  it('a rede soma casos e denominadores e não entra no resumo duas vezes', () => {
    const ix = indexar({ casos: [{ unidade: 'a', nome: 'A', cat: 'sessao_web', hora: Math.floor(AGORA / H) * H, n: 3 }, { unidade: 'b', nome: 'B', cat: 'sessao_web', hora: Math.floor(AGORA / H) * H, n: 4 }], dens: [{ unidade: 'a', base: 'respondidos', hora: Math.floor(AGORA / H) * H, n: 10 }, { unidade: 'b', base: 'respondidos', hora: Math.floor(AGORA / H) * H, n: 20 }] });
    assert.equal(ix.casos.get(`${REDE}\u0000sessao_web`)?.get(Math.floor(AGORA / H) * H)?.n, 7);
    assert.equal(ix.dens.get(`${REDE}\u0000respondidos`)?.get(Math.floor(AGORA / H) * H), 30);
    const r = resumirODia(ix, AGORA, Math.floor(AGORA / H) * H - 5 * H);
    assert.equal(r.respondidos, 30);
    assert.equal(r.top[0]?.n, 7);
  });

  it('zero tolerância não é somada na rede (seria o mesmo aviso duas vezes)', () => {
    const d = cenario({ cat: 'bastidor_bloqueado', casos24: 1 });
    const s = avaliarRadar(indexar(d), AGORA).filter((x) => x.cat === 'bastidor_bloqueado');
    assert.deepEqual(s.map((x) => x.unidade), ['u1']);
  });

  it('unidade de campanha (-resgate) nunca vira aviso de pico sozinha, mas a rede conta os casos dela', () => {
    const d = cenario({ unidade: 'x-resgate', casos24: 25 });
    const s = avaliarRadar(indexar(d), AGORA).filter((x) => x.cat === 'sessao_web');
    assert.equal(s.find((x) => x.unidade === 'x-resgate')?.pico, null);
    assert.equal(s.find((x) => x.unidade === REDE)?.pico, '24h');
  });
});

describe('queda: a unidade que parou de marcar (Boa Vista)', () => {
  const fim = Math.floor(AGORA / H) * H + H;
  function rede(marcacoesDaBoaVista: number, respostasDaBoaVista = 2000) {
    const casos: Casos[] = [];
    const dens: Denominador[] = [];
    for (const u of ['u1', 'u2', 'u3', 'u4']) {
      dens.push({ unidade: u, base: 'respondidos', hora: fim - 10 * D, n: 1500 });
      casos.push({ unidade: u, nome: u, cat: 'sem_consulta_marcada', hora: fim - 10 * D, n: 25, exemplo: `t-${u}` });
    }
    dens.push({ unidade: 'bv', nome: 'Boa Vista', base: 'respondidos', hora: fim - 10 * D, n: respostasDaBoaVista });
    if (marcacoesDaBoaVista) casos.push({ unidade: 'bv', nome: 'Boa Vista', cat: 'sem_consulta_marcada', hora: fim - 10 * D, n: marcacoesDaBoaVista, exemplo: 't-bv' });
    // a unidade de campanha, com muita resposta e zero marcação, não pode baixar a referência
    dens.push({ unidade: 'u1-resgate', base: 'respondidos', hora: fim - 10 * D, n: 5000 });
    return indexar({ casos, dens });
  }
  const cat = CATEGORIA_POR_ID.get('sem_consulta_marcada') as never;

  it('zero consulta com resposta de sobra, no ritmo da rede: avisa, e o texto diz o esperado', () => {
    const s = avaliarQueda(rede(0), 'bv', cat, AGORA) as Sinal;
    assert.equal(s.pico, '28d');
    assert.ok(s.queda && s.queda.esperado > 20);
    assert.match(montarTextoDoAviso(s), /Boa Vista: Unidade sem consulta marcada pela Sofia.*0 consultas marcadas em 28 dias; pelo ritmo da rede o esperado era ~\d+ \(2\.000 respostas\)/);
  });
  it('marcando no ritmo da rede não avisa', () => {
    assert.equal((avaliarQueda(rede(30), 'bv', cat, AGORA) as Sinal).pico, null);
  });
  it('unidade pequena (esperado < 6) não entra: não dá para provar nada', () => {
    assert.equal((avaliarQueda(rede(0, 200), 'bv', cat, AGORA) as Sinal).pico, null);
  });
  it('unidade de campanha não entra', () => {
    assert.equal(avaliarQueda(rede(0), 'u1-resgate', cat, AGORA), null);
  });
});

describe('teto de mensagens por dia e agrupamento', () => {
  function mem() {
    const m = new Map<string, EstadoAlerta>();
    const store: EstadoStore = {
      async listar() { return [...m.values()]; },
      async abrir(chave, a, v) { m.set(chave, { chave, abertoEm: a, ultimoVistoEm: v, ultimoAvisoEm: null, lembretes: 0, resolvidoEm: null }); },
      async visto(chave, v) { const e = m.get(chave); if (e) e.ultimoVistoEm = v; },
      async avisou(chave, q) { const e = m.get(chave); if (e) e.ultimoAvisoEm = q; },
      async fechar(chave, q) { const e = m.get(chave); if (e) e.resolvidoEm = q; },
    };
    return { m, store };
  }
  const cats = ['sessao_web', 'foto_nao_lida', 'audio_nao_ouvido', 'link_mapa', 'bastidor'];
  const dadosDe = (ids: string[]) => {
    const d: DadosDoRadar = { casos: [], dens: [] };
    for (const c of ids) {
      const x = cenario({ cat: c, casos24: 25, taxaBase: 0.01 });
      d.casos.push(...x.casos);
      d.dens.push(...x.dens);
    }
    // um único denominador (o cenário repete o mesmo para cada categoria)
    const vistos = new Set<string>();
    d.dens = d.dens.filter((x) => (vistos.has(`${x.unidade}${x.hora}${x.base}`) ? false : (vistos.add(`${x.unidade}${x.hora}${x.base}`), true)));
    return d;
  };

  it('passou do teto do dia: o resto fica aberto e SEM aviso, e sai quando abrir vaga', async () => {
    const { store, m } = mem();
    const enviados: string[] = [];
    const sinais = avaliarRadar(indexar(dadosDe(cats)), AGORA);
    const cobertas = new Set(CATEGORIAS.map((c) => c.id));
    const r1 = await rodarRadar({ sinais, cobertas, store, enviar: async (t) => (enviados.push(t), true), agora: new Date(AGORA) });
    assert.equal(enviados.length, LIMIARES_RADAR.maxMensagensPorDia);
    assert.ok(r1.some((x) => x.adiado));
    // 25 h depois as 3 primeiras já saíram do relógio de 24 h: as adiadas saem
    const sinais2 = avaliarRadar(indexar(dadosDe(cats)), AGORA);
    await rodarRadar({ sinais: sinais2, cobertas, store, enviar: async (t) => (enviados.push(t), true), agora: new Date(AGORA + 25 * H) });
    assert.ok(enviados.length > LIMIARES_RADAR.maxMensagensPorDia);
    assert.ok([...m.values()].every((e) => e.ultimoAvisoEm !== null || e.chave.includes(REDE) === false));
  });

  it('o teto conta MENSAGENS, não rodadas: 3 mensagens na mesma rodada gastam as 3 vagas', async () => {
    const { store } = mem();
    const enviados: string[] = [];
    const cobertas = new Set(CATEGORIAS.map((c) => c.id));
    const enviar = async (t: string) => (enviados.push(t), true);
    const sinais = avaliarRadar(indexar(dadosDe(cats)), AGORA);
    await rodarRadar({ sinais, cobertas, store, enviar, agora: new Date(AGORA) });
    assert.equal(enviados.length, 3);
    await rodarRadar({ sinais, cobertas, store, enviar, agora: new Date(AGORA + 30 * 60_000) });
    await rodarRadar({ sinais, cobertas, store, enviar, agora: new Date(AGORA + 60 * 60_000) });
    assert.equal(enviados.length, 3, 'a rodada seguinte não tem vaga');
  });

  it('unidade absorvida pela rede não gasta vaga do dia', async () => {
    const { store } = mem();
    const enviados: string[] = [];
    const cobertas = new Set(CATEGORIAS.map((c) => c.id));
    const enviar = async (t: string) => (enviados.push(t), true);
    // rodada 1: a rede toda em pico (2 unidades somando); rodada 2: 3 horas depois, mais categorias em pico
    const d1 = dadosDe(['sessao_web']);
    await rodarRadar({ sinais: avaliarRadar(indexar(d1), AGORA), cobertas, store, enviar, agora: new Date(AGORA) });
    assert.equal(enviados.length, 1);
    const d2 = dadosDe(['sessao_web', 'foto_nao_lida', 'audio_nao_ouvido']);
    await rodarRadar({ sinais: avaliarRadar(indexar(d2), AGORA), cobertas, store, enviar, agora: new Date(AGORA + 3 * H) });
    assert.equal(enviados.length, 3, 'a absorvida (sessao_web da unidade) não consome as vagas das outras duas categorias');
  });

  it('sem vaga, a chave não é mexida: a decisão se repete na rodada seguinte', async () => {
    const { store, m } = mem();
    const enviados: string[] = [];
    const cobertas = new Set(CATEGORIAS.map((c) => c.id));
    const enviar = async (t: string) => (enviados.push(t), true);
    const sinais = avaliarRadar(indexar(dadosDe(cats)), AGORA);
    await rodarRadar({ sinais, cobertas, store, enviar, agora: new Date(AGORA) });
    const adiadas = [...m.values()].filter((e) => e.chave.startsWith('radar:') && e.ultimoAvisoEm === null);
    assert.equal(adiadas.length, 0, 'o que ficou sem vaga nem foi aberto');
    assert.equal([...m.keys()].filter((k) => k.startsWith('radar:')).length, enviados.length * 2, 'cada mensagem grava a rede e a unidade absorvida; as sem vaga não gravam nada');
    assert.equal([...m.keys()].filter((k) => k.startsWith('radar-msg:')).length, enviados.length, 'e uma linha de vaga por mensagem');
  });

  it('a unidade absorvida pela rede volta a ser nova se a rede fecha e ela segue em pico', async () => {
    const { store, m } = mem();
    const enviados: string[] = [];
    const cobertas = new Set(CATEGORIAS.map((c) => c.id));
    const enviar = async (t: string) => (enviados.push(t), true);
    const todos = avaliarRadar(indexar(dadosDe(['sessao_web'])), AGORA);
    await rodarRadar({ sinais: todos, cobertas, store, enviar, agora: new Date(AGORA) });
    assert.equal(enviados.length, 1);
    // 13 h depois a rede saiu do pico (fechou), a unidade continua
    const soUnidade = todos.filter((x) => x.unidade === 'u1');
    await rodarRadar({ sinais: soUnidade, cobertas, store, enviar, agora: new Date(AGORA + 13 * H) });
    assert.equal(enviados.length, 2);
    assert.match(enviados[1], /Unidade 1: Botões, áudio ou cartão de chegada não saíram em pico/);
    assert.notEqual(m.get(chaveDoRadar(REDE, 'sessao_web'))?.resolvidoEm, null);
  });

  it('a vaga do dia não depende do estado das chaves: reabrir uma chave não devolve a vaga', async () => {
    const { store, m } = mem();
    const enviados: string[] = [];
    const cobertas = new Set(CATEGORIAS.map((c) => c.id));
    const enviar = async (t: string) => (enviados.push(t), true);
    const sinais = avaliarRadar(indexar(dadosDe(cats)), AGORA);
    await rodarRadar({ sinais, cobertas, store, enviar, agora: new Date(AGORA) });
    assert.equal(enviados.length, 3);
    // as chaves fecham (12 h sem o problema) e voltam: o estado delas zerou, a vaga continua gasta
    await rodarRadar({ sinais: [], cobertas, store, enviar, agora: new Date(AGORA + 13 * H) });
    for (const e of m.values()) if (e.chave.startsWith('radar:')) e.ultimoAvisoEm = null;
    await rodarRadar({ sinais, cobertas, store, enviar, agora: new Date(AGORA + 14 * H) });
    assert.equal(enviados.length, 3, 'ainda dentro das 24 h do 1º aviso');
  });

  it('se a gravação da marca falhar depois do envio, a vaga é gasta e as outras chaves ainda são marcadas', async () => {
    const { store, m } = mem();
    const enviados: string[] = [];
    let n = 0;
    const quebra: EstadoStore = { ...store, async avisou(chave, q, l) { if (++n === 1) throw new Error('banco'); return store.avisou(chave, q, l); } };
    const cobertas = new Set(CATEGORIAS.map((c) => c.id));
    const sinais = avaliarRadar(indexar(dadosDe(['sessao_web'])), AGORA);
    await rodarRadar({ sinais, cobertas, store: quebra, enviar: async (t) => (enviados.push(t), true), agora: new Date(AGORA) });
    assert.equal(enviados.length, 1);
    assert.equal([...m.keys()].filter((k) => k.startsWith('radar-msg:')).length, 1);
  });

  it('zero tolerância passa por cima do teto', async () => {
    const { store } = mem();
    const enviados: string[] = [];
    const d = dadosDe(cats);
    const z = cenario({ cat: 'bastidor_bloqueado', casos24: 1 });
    d.casos.push(...z.casos);
    const sinais = avaliarRadar(indexar(d), AGORA);
    await rodarRadar({ sinais, cobertas: new Set(CATEGORIAS.map((c) => c.id)), store, enviar: async (t) => (enviados.push(t), true), agora: new Date(AGORA) });
    assert.ok(enviados.some((t) => /Bastidor na resposta \(a reescrita não resolveu\)/.test(t)));
    assert.equal(enviados.length, LIMIARES_RADAR.maxMensagensPorDia + 1);
  });

  it('o texto agrupado lista as unidades e o exemplo, em uma mensagem só', () => {
    const base = avaliarRadar(indexar(cenario({ casos24: 25 })), AGORA).find((x) => x.unidade === 'u1') as Sinal;
    const t = montarTextoAgrupado([base, { ...base, unidade: 'u2', nome: 'Unidade 2' }]);
    assert.match(t, /^📡 Radar da Sofia · Botões, áudio ou cartão de chegada não saíram em pico em 2 unidades: Unidade 1 \(25, \d+(,\d)?×\), Unidade 2 \(25, /);
    assert.match(t, /Exemplo: trace trace-novo\./);
  });
});
