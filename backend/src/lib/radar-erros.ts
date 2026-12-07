/**
 * RADAR DE ERROS DA SOFIA — pega o erro da IA ANTES de a clínica reclamar. Parte PURA (sem banco, sem rede, sem envio).
 *
 * Por que existe (02/12/2026): a gente descobria erro quando a clínica reclamava no grupo (Boa Vista sem consulta marcada desde 05/09 por
 * comprovante não lido; botões mortos desde 14/09 por sessão web recusada; Caxias muda em 27/11; objeção inventada; "R$250 vale pra hoje").
 * Quase todo erro já deixa rastro: as travas do agentNode gravam um passo em `execution_steps` ("🧭 Sem pergunta final", "🙈 Bastidor…",
 * "🔘 Botões não saíram…"), a decisão do turno fica em `execution_traces.ia_decision` ("__paused__", "__out_of_hours__"…) e o paciente deixa
 * rastro nas próprias mensagens ("já falei", "é robô?", "quero falar com atendente"). Ninguém olhava esses números.
 *
 * O que faz: por unidade × categoria, taxa por 100 (turnos respondidos, turnos recebidos ou conversas, conforme a categoria) na janela de
 * 24 h e na de 7 d contra a linha de base das 4 semanas ANTERIORES à janela de 7 d. Duas formas de avisar:
 *   - PICO: taxa ≥ 3× a base E casos suficientes E improvável por acaso (cauda de Poisson < 0,001);
 *   - ZERO TOLERÂNCIA: categoria rara e grave avisa no 1º caso (sem base).
 * Categorias `resumo` nunca avisam sozinhas (já têm aviso próprio, ou são ruído por natureza): só aparecem no resumo das 8 h.
 *
 * As regras de texto (padrões de título de passo) são a FONTE ÚNICA, no mesmo molde de `causa-erro-ia.ts`: os mesmos padrões servem ao
 * JavaScript (`categoriaDoPasso`) e ao SQL (`radar-erros-banco.ts`), para os dois nunca discordarem.
 *
 * Privacidade: nada aqui carrega texto de paciente. Os textos só têm unidade, categoria, números e o id do trace.
 */

// ---------------------------------------------------------------------------------------------------------------
// Categorias
// ---------------------------------------------------------------------------------------------------------------
import type { EstadoAlerta, EstadoStore } from './vigia-rede.js';

/** Contra o que a taxa é medida. */
export type BaseDaTaxa =
  /** turnos em que a Sofia respondeu de fato (`execution_traces.ia_decision` que não é marcador `__…__`) */
  | 'respondidos'
  /** turnos que chegaram à Sofia (todo trace do Kommo que não foi agrupado em outro) — para as categorias de "ficou muda" */
  | 'recebidos'
  /** conversas com mensagem do paciente (por hora) — para os sinais vindos do que o paciente escreve */
  | 'conversas'
  /** conversas avaliadas pelo juiz */
  | 'avaliadas'
  /** conversas cuja última fala foi da Sofia e já passaram 48 h */
  | 'encerradas'
  /** lembretes/confirmações que o paciente respondeu (traces `__lembrete_*__` e `__confirmacao_d1_*__`) */
  | 'lembretes'
  /** passagens da Sofia para a equipe (passo "Handoff carimbado") */
  | 'handoffs';

export type Aviso = 'pico' | 'zero' | 'resumo';

export type Origem = 'passo' | 'decisao' | 'paciente' | 'mensagem' | 'juiz' | 'conversa';

export interface Categoria {
  id: string;
  nome: string;
  origem: Origem;
  base: BaseDaTaxa;
  aviso: Aviso;
  /** a janela termina tantas horas atrás (o sinal só existe depois disso: "sumiu 48 h depois") */
  atrasoH?: number;
  /** só para origem 'passo': padrão do TÍTULO do passo (regex POSIX do Postgres, `\y` = borda de palavra; o JS troca por `\b`) */
  padraoDoPasso?: string;
  /** o que provavelmente é, em uma linha (vai no aviso) */
  provavel: string;
  /** categoria de volume pequeno (lembrete, repasse, o que o paciente escreve): limiares próprios, mais baixos que os da rede */
  limiares?: Partial<Record<'minCasos24' | 'minCasos7' | 'minDen24' | 'minDen7' | 'minDenBase' | 'razaoMinima', number>>;
  /**
   * Só estas janelas valem (padrão: as duas). "Sofia calada por fora de hora" sobe todo fim de semana e feriado por DESENHO (a Sofia não atende
   * de madrugada nem aos domingos): a janela de 24 h compara um domingo com a média da semana e dá aviso falso; a de 7 d não.
   */
  janelas?: ReadonlyArray<'24h' | '7d'>;
  /**
   * A categoria só existe se uma automação está ligada na unidade (lembretes, SLA). Quando a configuração dela muda (`unit_automacoes.atualizado_em`),
   * a linha de base RECOMEÇA nessa data: uma automação recém-ligada começa de zero e não pode virar "pico de 90×" nem uma recém-mexida herdar o normal
   * de antes. Enquanto a mudança estiver dentro da janela de 7 d, não há base e nada avisa.
   */
  configuracao?: 'lembrete' | 'sla';
  /** não soma a rede: a sazonalidade (fim de semana, feriado, campanha) mexe nela inteira e só a unidade diz algo */
  semRede?: boolean;
  /**
   * O contrário do pico: a categoria conta uma coisa BOA (consulta marcada) e o problema é ela SUMIR. Avalia 28 dias contra o ritmo do
   * resto da rede (não contra o passado da própria unidade: Boa Vista nunca tinha "normal" para comparar).
   */
  queda?: boolean;
  /** exemplos REAIS de título (sem nome de paciente) — o teste confere que o padrão pega todos */
  exemplos?: string[];
}

/**
 * ORDEM = PRIORIDADE: um passo vale para a PRIMEIRA categoria cujo padrão pegar (a mais específica vem antes da genérica).
 * Os títulos vêm de `agent/graph.ts` e do que os workers gravam, conferidos em produção (02/12/2026, 7 dias).
 * Os padrões não usam o emoji do começo (alguns levam o seletor de variação FE0F e outros não): as palavras bastam.
 */
export const CATEGORIAS: readonly Categoria[] = [
  // ---- 5 vazamento de bastidor ----
  {
    id: 'bastidor_bloqueado',
    nome: 'Bastidor na resposta (a reescrita não resolveu)',
    origem: 'passo',
    base: 'respondidos',
    aviso: 'zero',
    padraoDoPasso: 'Bastidor na resposta e a reescrita não resolveu',
    provavel: 'o modelo escreveu raciocínio/instrução e a reescrita também; o envio foi bloqueado — ver o trace e o prompt da unidade.',
    exemplos: ['🙈 Bastidor na resposta e a reescrita não resolveu — o envio será bloqueado (raciocínio)'],
  },
  {
    id: 'bastidor',
    nome: 'Bastidor na resposta (reescrito)',
    origem: 'passo',
    base: 'respondidos',
    aviso: 'pico',
    padraoDoPasso: 'Bastidor na resposta|Abertura de bastidor cortada',
    provavel: 'o modelo está escrevendo raciocínio junto da fala; a trava reescreve, mas a taxa subiu — ver se o prompt ou o modelo mudou.',
    exemplos: ['🙈 Bastidor na resposta — reescrita só com a mensagem pro paciente (raciocínio)', '🙈 Abertura de bastidor cortada (raciocínio antes da fala) — ficou só a fala'],
  },
  // ---- 4 preço / convênio / sinal ----
  {
    id: 'preco',
    nome: 'Preço, sinal ou convênio corrigido pela trava',
    origem: 'passo',
    base: 'respondidos',
    aviso: 'pico',
    limiares: { minCasos24: 3, minCasos7: 6 },
    padraoDoPasso: 'Guardrail reescreveu a resposta \\(([^)]*, )?(preco|antecipado|sem_antecipado|convenio|sinal)',
    provavel: 'a Sofia escreveu valor/condição errada e a trava trocou. Se o preço da unidade mudou, conferir o cadastro; se não, o prompt.',
    exemplos: ['🛡️ Guardrail reescreveu a resposta (preco_corrigido)', '🛡️ Guardrail reescreveu a resposta (antecipado_cobranca)', '🛡️ Guardrail reescreveu a resposta (tom:ja_explicou, preco_corrigido:valor)', '🛡️ Guardrail reescreveu a resposta (sem_antecipado:botoes)'],
  },
  // ---- 14 link / mapa ----
  {
    id: 'link_mapa',
    nome: 'Link ou mapa inventado',
    origem: 'passo',
    base: 'respondidos',
    aviso: 'pico',
    padraoDoPasso: 'Guardrail reescreveu a resposta \\(([^)]*, )?(mapa|link)',
    provavel: 'a Sofia escreveu um link que não é o cadastrado da unidade; conferir o link/mapa no cadastro.',
    exemplos: ['🛡️ Guardrail reescreveu a resposta (mapa:link_inventado)', '🛡️ Guardrail reescreveu a resposta (clinico:x, mapa:link_inventado)'],
  },
  {
    id: 'guardrail',
    nome: 'Outra resposta reescrita por guardrail',
    origem: 'passo',
    base: 'respondidos',
    aviso: 'pico',
    padraoDoPasso: 'Guardrail reescreveu a resposta',
    provavel: 'uma das travas de conteúdo (pronto-socorro, tom, clínico…) passou a disparar bem mais; ver qual no passo do trace.',
    exemplos: ['🛡️ Guardrail reescreveu a resposta (pronto_socorro)', '🛡️ Guardrail reescreveu a resposta (tom:ja_explicou)'],
  },
  // ---- 3 horário inventado / "reservou sem marcar" / "te confirmo à tarde" ----
  {
    id: 'reservou_sem_marcar',
    nome: 'Disse que reservou sem marcar (travado antes de sair)',
    origem: 'passo',
    base: 'respondidos',
    aviso: 'pico',
    padraoDoPasso: 'Disse que estava reservado sem marcar',
    provavel: 'o modelo promete horário sem chamar a agenda; a trava corrigiu, mas a taxa subiu — ver o prompt e a agenda da unidade.',
    exemplos: ['📅 Disse que estava reservado sem marcar — refeita chamando buscar_paciente', '📅 Disse que estava reservado sem marcar e não consegui tirar — saiu a pergunta neutra ("Pe")'],
  },
  {
    id: 'prometeu_nao_marcou',
    nome: 'Prometeu consulta e não marcou (PASSOU para o paciente)',
    origem: 'passo',
    base: 'respondidos',
    aviso: 'pico',
    // o próprio detector (prometeu-sem-marcar) mediu ~46% de falso alarme (a recepção marcou à mão, ou já tinha consulta): só um salto grande vale aviso
    limiares: { razaoMinima: 8 },
    padraoDoPasso: '^ALERTA · prometeu e não marcou',
    provavel: 'a Sofia disse ao paciente que a consulta estava marcada e a agenda não tem — o paciente acha que tem horário.',
    exemplos: ['ALERTA · prometeu e não marcou — lead 123'],
  },
  {
    id: 'horario_inventado',
    nome: 'Horário que não existe ou já passou',
    origem: 'passo',
    base: 'respondidos',
    aviso: 'pico',
    padraoDoPasso: 'ofereceu horário que já passou|Horário que já passou saiu da resposta|Taxa de reserva: a resposta|ofereceu horários de uma consulta à agenda|Comprovante: a resposta confirmava a consulta',
    provavel: 'a Sofia ofereceu horário de uma agenda velha ou confirmou consulta sem comprovante; a trava consultou de novo.',
    exemplos: ['🗓️ ofereceu horário que já passou (01/12 10:00; agora 01/12 11:00)', '🗓️ ofereceu horários de uma consulta à agenda de 25/11 20:16 — consultando a agenda de novo', '🧾 Comprovante: a resposta confirmava a consulta — trocada pelo recado', '💳 Taxa de reserva: a resposta dava o horário com'],
  },
  // ---- 6 objeção inventada ----
  {
    id: 'objecao_inventada',
    nome: 'Perguntou o que pesa sem o paciente ter levantado dúvida',
    origem: 'passo',
    base: 'respondidos',
    aviso: 'pico',
    padraoDoPasso: 'perguntou o que pesa sem ele ter levantado',
    provavel: 'a Sofia inventa uma objeção ("o que está pesando?") que o paciente não fez; a trava tirou a pergunta, mas a taxa subiu.',
    exemplos: ['🗓️ perguntou o que pesa sem ele ter levantado dúvida — a pergunta saiu'],
  },
  {
    id: 'manha_ou_tarde',
    nome: 'Perguntou "manhã ou tarde?" em vez de oferecer horários',
    origem: 'passo',
    base: 'respondidos',
    aviso: 'resumo',
    padraoDoPasso: 'perguntou "manhã ou tarde',
    provavel: 'a Sofia adia o horário ("te confirmo à tarde"); a trava refaz com dois horários. Só vira assunto se disparar.',
    exemplos: ['🗓️ perguntou "manhã ou tarde?" em vez de oferecer dois horários — consultando a agenda'],
  },
  // ---- 12 nome errado ----
  {
    id: 'nome_errado',
    nome: 'Nome do paciente ou do profissional inventado',
    origem: 'passo',
    base: 'respondidos',
    aviso: 'pico',
    padraoDoPasso: 'Nome do paciente que não apareceu|Nome de profissional que não veio da agenda',
    provavel: 'a Sofia usou um nome que ninguém disse; a trava tirou. Se subir, o cadastro do cartão pode estar com nome trocado.',
    exemplos: ['🪪 Nome do paciente que não apareceu na conversa saiu da resposta (Fulano)'],
  },
  // ---- 18 loop / escala ----
  {
    id: 'loop_escala',
    nome: 'Conversa em loop ou que devia ir para a equipe',
    origem: 'passo',
    base: 'respondidos',
    aviso: 'pico',
    padraoDoPasso: 'Guardrail em LOOP|e a IA não transferiu|conversa travada',
    provavel: 'a Sofia repetiu a mesma coisa ou não passou para a equipe quando devia.',
    exemplos: ['🔁 Guardrail em LOOP (tom) — passada para a equipe', '🔁 conversa travada: pergunta de segurança da colega repetida'],
  },
  // ---- 7 pergunta repetida ----
  {
    id: 'pergunta_repetida',
    nome: 'Pergunta repetida',
    origem: 'passo',
    base: 'respondidos',
    aviso: 'pico',
    padraoDoPasso: 'Pediu o nome pela [0-9]+ª vez|Perguntou de novo o que ele já respondeu',
    provavel: 'a Sofia pergunta de novo o que o paciente já respondeu (o campo pode não estar gravando no cartão).',
    exemplos: ['🔁 Pediu o nome pela 2ª vez — refeita sem o pedido', '🔁 Perguntou de novo o que ele já respondeu (nome) — refeita'],
  },
  {
    id: 'sem_pergunta_final',
    nome: 'Resposta sem pergunta final (não conduz)',
    origem: 'passo',
    base: 'respondidos',
    aviso: 'pico',
    padraoDoPasso: 'Sem pergunta final',
    provavel: 'a Sofia responde e para, sem conduzir o paciente ao próximo passo; é a trava mais disparada da rede.',
    exemplos: ['🧭 Sem pergunta final (sem pergunta, sem botões e sem pedido) — refeita com chamada pra ação'],
  },
  // ---- 8 botões / áudio / cartão de chegada (sessão web do Kommo) ----
  {
    id: 'sessao_web',
    nome: 'Botões, áudio ou cartão de chegada não saíram',
    origem: 'passo',
    base: 'respondidos',
    aviso: 'pico',
    padraoDoPasso: 'Botões não saíram|Áudio falhou|Cartão de chegada não saiu',
    provavel: 'quase sempre a sessão web do Kommo recusada (cookie/sessão da unidade expirou); falha do áudio por TTS ou timeout cai aqui também. A resposta saiu em texto, sem botão/áudio/cartão.',
    exemplos: ['🔘 Botões não saíram (sessão web recusada em doutorhernia)', '🔊 Áudio falhou — respondendo em texto: sessão web recusada', '🏥 Cartão de chegada não saiu (sessão web recusada)'],
  },
  // ---- 9 foto / comprovante não lido ----
  {
    id: 'foto_nao_lida',
    nome: 'Foto ou comprovante não lido',
    origem: 'passo',
    base: 'respondidos',
    aviso: 'pico',
    padraoDoPasso: 'Falha ao ler imagem/arquivo',
    provavel: 'a imagem do paciente (comprovante, exame) não abriu; sem ler o comprovante a consulta não é marcada.',
    exemplos: ['Falha ao ler imagem/arquivo: Request failed with status code 404'],
  },
  // ---- 10 áudio do paciente não transcrito ----
  {
    id: 'audio_sem_saldo',
    nome: 'Áudio não transcrito por falta de saldo/cota da OpenAI',
    origem: 'passo',
    base: 'respondidos',
    aviso: 'resumo',
    padraoDoPasso: '(Falha ao transcrever áudio|Áudio não ouvido).*(insufficient_quota|credit_balance|saldo|quota|cota\\y)',
    provavel: 'o crédito da OpenAI acabou. Isso é do vigia da rede (crédito), não do radar: aqui só entra no resumo, para não ser contado como falha de áudio.',
    exemplos: ['Falha ao transcrever áudio: Transcrição recusada pela OpenAI (429 insufficient_quota credit_balance_exhausted You have no credits remaining.', 'Áudio não ouvido → equipe (falha nossa (saldo/chave))'],
  },
  {
    id: 'audio_nao_ouvido',
    nome: 'Áudio do paciente não transcrito',
    origem: 'passo',
    base: 'respondidos',
    aviso: 'pico',
    padraoDoPasso: 'Falha ao transcrever áudio|Áudio não ouvido|Áudio do WhatsApp Lite: não carregou',
    provavel: 'o download ou a transcrição do áudio falhou (sem contar falta de saldo, que é do vigia de crédito) ou o áudio do Lite não carregou no Kommo; o paciente pode estar sem resposta.',
    exemplos: ['Falha ao transcrever áudio: Request failed with status code 404', 'Falha ao transcrever áudio: Falha ao baixar áudio (?): timeout of 5000ms exceeded', 'Áudio não ouvido → pedir pra escrever', 'Áudio do WhatsApp Lite: não carregou no Kommo em 8 s'],
  },
  // ---- 16 marcou e não lançou no CRM ----
  {
    id: 'marcou_sem_lancar',
    nome: 'Marcou e não lançou direito no CRM',
    origem: 'passo',
    base: 'respondidos',
    aviso: 'pico',
    padraoDoPasso: 'Agendamento gravado com [0-9]+ campo|Handoff não carimbado|^ALERTA · agendamento perdido',
    provavel: 'consulta marcada com campo em branco, handoff sem carimbo, ou a Sofia ofereceu horário e não fechou.',
    exemplos: ['⚠️ Agendamento gravado com 1 campo(s) em branco: ☻ Responsável agendamento', '⚠️ Handoff não carimbado: campo inexistente nesta conta', 'ALERTA · agendamento perdido — lead 123'],
  },
  // ---- 21 a unidade parou de marcar (Boa Vista: 0 consulta marcada desde 05/09) ----
  {
    id: 'sem_consulta_marcada',
    nome: 'Unidade sem consulta marcada pela Sofia (bem abaixo do ritmo da rede)',
    origem: 'passo',
    base: 'respondidos',
    aviso: 'pico',
    queda: true,
    padraoDoPasso: '^Consulta marcada( na franquia)?:',
    provavel: 'a Sofia responde, mas quase nenhuma consulta é marcada: comprovante não lido, agenda da franquia recusando ou Pix sem confirmação. Ver os últimos agendar_consulta recusados.',
    exemplos: ['Consulta marcada: 2026-12-03 09:00 (idSchedule 99)', 'Consulta marcada na franquia: 2026-12-03 09:00 (idSchedule 99)'],
  },
  // ---- 15 remarcação com 2 horários ----
  {
    id: 'vaga_presa',
    nome: 'Remarcação deixou dois horários (vaga presa)',
    origem: 'passo',
    base: 'respondidos',
    aviso: 'resumo',
    padraoDoPasso: '^remarcar: vaga_presa',
    provavel: 'a franquia recusou cancelar a consulta antiga. O João já recebe aviso próprio a cada caso; aqui só entra no resumo.',
    exemplos: ['remarcar: vaga_presa (antiga 123)'],
  },
  // ---- 1 Sofia muda ----
  {
    id: 'muda_resposta_perdida',
    nome: 'Resposta que não chegou ao paciente',
    origem: 'passo',
    base: 'respondidos',
    aviso: 'pico',
    padraoDoPasso: 'Resposta NÃO chegou ao paciente|Caiu no fallback: nota interna',
    provavel: 'a Sofia respondeu, mas o envio falhou e a resposta virou nota interna: o paciente ficou sem resposta.',
    exemplos: ['🔇 Resposta NÃO chegou ao paciente — virou nota interna no cartão', '📝 Caiu no fallback: nota interna criada (paciente NÃO recebe)'],
  },
  {
    id: 'muda_ia_fora',
    nome: 'IA indisponível (principal e plano B falharam)',
    origem: 'passo',
    base: 'respondidos',
    aviso: 'resumo',
    padraoDoPasso: 'IA indisponível',
    provavel: 'o provedor de IA falhou nos dois caminhos. O vigia da rede já avisa crédito e queda; aqui só entra no resumo.',
    exemplos: ['⏱️ IA indisponível — principal e plano B falharam', '⏱️ IA indisponível — sem plano B configurado, fallback enviado'],
  },
  {
    id: 'muda_etapa',
    nome: 'Sofia calada: etapa não permitida',
    origem: 'decisao',
    base: 'recebidos',
    aviso: 'resumo',
    provavel: 'o cartão está numa etapa em que a Sofia não responde (lista de etapas ou funil da unidade). A marca `__…__` é a mesma quando a Sofia fica calada DE PROPÓSITO (a equipe atende, a unidade não tem IA, o funil manda): ela não distingue erro de configuração, então esta categoria só entra no resumo das 8 h, nunca como aviso.',
  },
  {
    id: 'muda_pausa',
    nome: 'Sofia calada: IA pausada ou unidade sem IA',
    origem: 'decisao',
    base: 'recebidos',
    aviso: 'resumo',
    provavel: 'a IA está pausada (pela unidade ou no cartão). A marca `__…__` é a mesma quando a Sofia fica calada DE PROPÓSITO (a equipe atende, a unidade não tem IA, o funil manda): ela não distingue erro de configuração, então esta categoria só entra no resumo das 8 h, nunca como aviso.',
  },
  {
    id: 'muda_fora_de_hora',
    nome: 'Sofia calada: fora do horário de atendimento',
    origem: 'decisao',
    base: 'recebidos',
    aviso: 'resumo',
    provavel: 'a Sofia está calada por "fora do horário" — ex.: Taubaté calada seg–sex 8–17 desde 23/11, de propósito, porque a equipe atende nesse horário. A marca `__…__` é a mesma quando a Sofia fica calada DE PROPÓSITO (a equipe atende, a unidade não tem IA, o funil manda): ela não distingue erro de configuração, então esta categoria só entra no resumo das 8 h, nunca como aviso.',
  },
  // ---- 13 idioma errado ----
  {
    id: 'idioma_errado',
    nome: 'Resposta em inglês',
    origem: 'mensagem',
    base: 'respondidos',
    aviso: 'pico',
    provavel: 'a Sofia respondeu em inglês; confirmar se o paciente escreveu em inglês ou se foi o modelo.',
  },
  // ---- lembrete errado (2ª maior queixa) ----
  {
    id: 'lembrete_repetido',
    nome: 'Lembrete repetido (paciente tocou de novo no mesmo lembrete)',
    origem: 'decisao',
    base: 'lembretes',
    aviso: 'pico',
    limiares: { minCasos24: 3, minCasos7: 6, minDen24: 5, minDen7: 20, minDenBase: 60 },
    configuracao: 'lembrete',
    semRede: true,
    provavel: 'o paciente confirmou de novo o que já tinha confirmado: lembrete duplicado ou confirmação que não ficou gravada.',
  },
  {
    id: 'lembrete_sem_agendamento',
    nome: 'Lembrete sem agendamento certo (consulta cancelada, remarcada ou duplicada)',
    origem: 'decisao',
    base: 'lembretes',
    aviso: 'pico',
    limiares: { minCasos24: 3, minCasos7: 6, minDen24: 5, minDen7: 20, minDenBase: 60 },
    configuracao: 'lembrete',
    semRede: true,
    provavel: 'o paciente respondeu a um lembrete e a franquia não tem agendamento certo para ele: lembrete de consulta que já mudou.',
  },
  // ---- repasse que ninguém pega ----
  {
    id: 'repasse_sem_dono',
    nome: 'Repasse para a equipe que ninguém pegou (passou o prazo do SLA)',
    origem: 'conversa',
    base: 'handoffs',
    aviso: 'pico',
    limiares: { minCasos24: 3, minCasos7: 6, minDen24: 3, minDen7: 10, minDenBase: 20 },
    configuracao: 'sla',
    semRede: true,
    provavel: 'a Sofia passou o paciente para a equipe e ninguém respondeu no prazo do SLA da unidade (só unidades com SLA ligado).',
  },
  // ---- sinais do lado do paciente ----
  {
    id: 'pediu_humano',
    nome: 'Paciente pediu para falar com uma pessoa',
    origem: 'paciente',
    base: 'conversas',
    aviso: 'pico',
    limiares: { minCasos24: 4, minCasos7: 8, minDen24: 15, minDen7: 60, minDenBase: 150 },
    provavel: 'mais pacientes pedindo atendente que o normal: a Sofia não está resolvendo.',
  },
  {
    id: 'repetiu_info',
    nome: 'Paciente teve que repetir informação ("já falei")',
    origem: 'paciente',
    base: 'conversas',
    aviso: 'pico',
    limiares: { minCasos24: 4, minCasos7: 8, minDen24: 15, minDen7: 60, minDenBase: 150 },
    provavel: 'a Sofia está perguntando o que o paciente já disse.',
  },
  {
    id: 'nao_entendeu',
    nome: 'Paciente não entendeu a resposta',
    origem: 'paciente',
    base: 'conversas',
    aviso: 'pico',
    limiares: { minCasos24: 4, minCasos7: 8, minDen24: 15, minDen7: 60, minDenBase: 150 },
    provavel: 'a resposta da Sofia não serviu ("não entendi", "não foi isso").',
  },
  {
    id: 'e_robo',
    nome: 'Paciente perguntou se é robô',
    origem: 'paciente',
    base: 'conversas',
    aviso: 'resumo',
    provavel: 'o paciente percebeu que é uma IA; só vale olhar se subir muito.',
  },
  {
    id: 'irritacao',
    nome: 'Paciente irritado',
    origem: 'paciente',
    base: 'conversas',
    aviso: 'pico',
    limiares: { minCasos24: 4, minCasos7: 8, minDen24: 15, minDen7: 60, minDenBase: 150 },
    provavel: 'palavrão, "absurdo", "vou procurar outra clínica" ou CAIXA ALTA com exclamação.',
  },
  {
    id: 'sumiu_apos_ia',
    nome: 'Paciente sumiu depois de uma pergunta da Sofia (48 h)',
    origem: 'conversa',
    base: 'encerradas',
    aviso: 'resumo',
    atrasoH: 48,
    provavel: 'o paciente não respondeu mais depois da pergunta da Sofia. É o sinal mais ruidoso: fica no resumo, não avisa sozinho.',
  },
  // ---- juiz ----
  {
    id: 'juiz_nota_baixa',
    nome: 'Conversa com nota baixa do juiz (≤ 4)',
    origem: 'juiz',
    base: 'avaliadas',
    aviso: 'resumo',
    provavel: 'o juiz de IA deu nota ≤ 4 a mais conversas que o normal (o juiz avalia conversa encerrada: a nota chega horas depois).',
  },
] as const;

export const CATEGORIA_POR_ID: ReadonlyMap<string, Categoria> = new Map(CATEGORIAS.map((c) => [c.id, c]));

/** Categorias lidas dos títulos dos passos, na ordem de prioridade. */
export const CATEGORIAS_DE_PASSO = CATEGORIAS.filter((c) => c.origem === 'passo');

// ---------------------------------------------------------------------------------------------------------------
// Padrões — mesma fonte para o JS e o SQL
// ---------------------------------------------------------------------------------------------------------------
const paraJs = (p: string) => new RegExp(p.replaceAll('\\y', '\\b'), 'i');
const REGEX_DO_PASSO: ReadonlyArray<{ id: string; re: RegExp }> = CATEGORIAS_DE_PASSO.map((c) => ({ id: c.id, re: paraJs(c.padraoDoPasso as string) }));

/** A categoria de um título de passo (a primeira que pegar), ou `null`. */
export function categoriaDoPasso(titulo: string | null | undefined): string | null {
  const t = titulo ?? '';
  for (const r of REGEX_DO_PASSO) if (r.re.test(t)) return r.id;
  return null;
}

/** As automações (`unit_automacoes.automacao`) de cada grupo de configuração: a data de mudança delas reinicia a base das categorias do grupo. */
export const AUTOMACOES_DO_GRUPO: Readonly<Record<'lembrete' | 'sla', readonly string[]>> = {
  lembrete: ['confirmacao-d2', 'confirmacao-dia-util', 'confirmacao-d1', 'confirmacao-manha', 'confirmar-sessao', 'remarcar-oferta', 'duvida-no-lembrete', 'sinal-confirmacao-paciente'],
  sla: ['alerta-sem-resposta'],
};

/** Marcadores de `ia_decision` por categoria "muda" (turnos que a Sofia NÃO respondeu). */
export const MARCADORES_DE_DECISAO: Readonly<Record<string, readonly string[]>> = {
  muda_etapa: ['__stage_not_allowed__'],
  muda_pausa: ['__paused__', '__paused_by_unit__', '__channel_not_allowed__'],
  muda_fora_de_hora: ['__out_of_hours__'],
  // o paciente tocou de novo num lembrete que já tinha tratado (o sistema respondeu "já está")
  lembrete_repetido: ['__lembrete_sessao_repetida__', '__lembrete_consulta_repetida__', '__confirmacao_d1_repetida__'],
  // lembrete que chegou sem agendamento certo por trás (tipo "incerto")
  lembrete_sem_agendamento: ['__lembrete_incerto_confirmou__', '__lembrete_incerto_remarcar__', '__lembrete_incerto_repetida__'],
};

export function categoriaDaDecisao(iaDecision: string | null | undefined): string | null {
  const d = iaDecision ?? '';
  for (const [id, marcadores] of Object.entries(MARCADORES_DE_DECISAO)) if (marcadores.includes(d)) return id;
  return null;
}

/**
 * O que o PACIENTE escreve, depois de tirar acento (o SQL aplica `translate` antes; aqui `semAcento`). Em todos, `\y` = borda de palavra.
 * Calibrado em 7 dias reais (02/12/2026): humano 12, repetiu 20, não entendeu 10, robô 4, irritação ~14 conversas de 3.424.
 */
export const PADROES_DO_PACIENTE: Readonly<Record<string, string>> = {
  pediu_humano:
    '\\y(atendente humano|atendimento humano|pessoa de verdade|pessoa real|gente de verdade|um humano|(quero|preciso|queria|gostaria de|posso|pode|tem como) (falar|conversar) com (uma |um |a |o )?(pessoa|alguem|atendente|humano|gente|alguem da clinica|a clinica)|tem alguem (ai|ae)|me liga|me ligue|pode me ligar|ligar pra mim)\\y',
  repetiu_info: '\\yja (te |lhe |)(falei|disse|respondi|passei|mandei|informei|enviei)\\y',
  nao_entendeu: '\\y(nao entendi|nao compreendi|como assim|nao foi isso|nao e isso|nao era isso|nao respondeu|isso nao responde)\\y',
  e_robo: '\\y(robo|robozinho|bot|maquina|inteligencia artificial|(voce|vc|isso) (e|eh) (uma? )?ia|resposta automatica|mensagem automatica|e automatico)\\y',
  irritacao:
    '\\y(porra|merda|caralho|puta|pqp|desgraca|idiota|imbecil|palhacada|absurdo|falta de respeito|vou procurar outr[ao])\\y',
};
/** CAIXA ALTA com 5 palavras ou mais E exclamação (sobre o texto ORIGINAL, não o sem acento): irritação sem palavrão. */
export const PADRAO_CAIXA_ALTA = '[A-ZÁÉÍÓÚÂÊÔÃÕÇ]{3,}( +[A-ZÁÉÍÓÚÂÊÔÃÕÇ]{2,}){4,}';

/** A resposta da Sofia que está em inglês (o idioma é do paciente, em português; inglês é erro do modelo). */
export const PADRAO_INGLES = '\\y(hello|how can i help|how may i help|thank you for|please let me know|let me know if|your appointment|we look forward)\\y';

export function semAcento(s: string): string {
  return s.normalize('NFD').replace(/[̀-ͯ]/g, '');
}

/** O que a mensagem do paciente sinaliza (JS; o SQL faz o mesmo em lote). Útil nos testes e para conferir uma amostra. */
export function sinaisDoPaciente(texto: string): string[] {
  const sem = semAcento(texto);
  const saida: string[] = [];
  for (const [id, p] of Object.entries(PADROES_DO_PACIENTE)) if (paraJs(p).test(sem)) saida.push(id);
  if (!saida.includes('irritacao') && new RegExp(PADRAO_CAIXA_ALTA).test(texto) && texto.includes('!')) saida.push('irritacao');
  return saida;
}

export function respostaEmIngles(texto: string): boolean {
  return paraJs(PADRAO_INGLES).test(texto);
}

// ---------------------------------------------------------------------------------------------------------------
// As 18 queixas reais (grupos da Suzanne, 25/11–02/12/2026) → sinais do radar. `lacuna` = o que NÃO tem sinal.
// ---------------------------------------------------------------------------------------------------------------
export interface Queixa {
  n: number;
  nome: string;
  sinais: string[];
  /** o que a queixa tem de parte que o radar NÃO enxerga (ou 'sem sinal') */
  lacuna?: string;
}

export const QUEIXAS: readonly Queixa[] = [
  { n: 1, nome: 'Sofia muda', sinais: ['muda_etapa', 'muda_pausa', 'muda_fora_de_hora', 'muda_resposta_perdida', 'muda_ia_fora', 'pediu_humano', 'sumiu_apos_ia'], lacuna: 'canal caído (0 mensagem chega) não deixa trace: é do vigia dos canais, não do radar' },
  { n: 2, nome: 'Falou por cima da equipe', sinais: [], lacuna: 'SEM SINAL: a trava de pausa-equipe só registra quando funciona; a fala que passou não deixa passo' },
  { n: 3, nome: 'Horário inventado / reservou sem marcar / "te confirmo à tarde"', sinais: ['reservou_sem_marcar', 'prometeu_nao_marcou', 'horario_inventado', 'manha_ou_tarde'] },
  { n: 4, nome: 'Preço / convênio / sinal errado', sinais: ['preco'], lacuna: 'só o que a trava pegou; preço errado que passou sem a trava não deixa rastro' },
  { n: 5, nome: 'Vazamento de bastidor', sinais: ['bastidor_bloqueado', 'bastidor'], lacuna: 'o vazamento que PASSOU não tem sinal independente (a trava e qualquer detector nosso usam a mesma regra)' },
  { n: 6, nome: 'Objeção inventada', sinais: ['objecao_inventada', 'nao_entendeu', 'irritacao'], lacuna: 'o passo só existe desde 23/10 (primeiro registro em produção): antes dele a objeção inventada não deixava rastro; a sonda de 113 em 90 d foi medida à parte' },
  { n: 7, nome: 'Pergunta repetida', sinais: ['pergunta_repetida', 'repetiu_info'] },
  { n: 8, nome: 'Botões / áudio / cartão de chegada não saem', sinais: ['sessao_web'] },
  { n: 9, nome: 'Foto / comprovante não lido', sinais: ['foto_nao_lida'] },
  { n: 10, nome: 'Áudio do paciente não transcrito', sinais: ['audio_nao_ouvido'] },
  { n: 11, nome: 'Mensagem fora de hora', sinais: ['muda_fora_de_hora'], lacuna: 'só o lado "ficou calada"; a Sofia que fala de madrugada por engano não tem sinal' },
  { n: 12, nome: 'Nome errado / vocativo inventado', sinais: ['nome_errado'] },
  { n: 13, nome: 'Idioma errado (inglês)', sinais: ['idioma_errado'] },
  { n: 14, nome: 'Link / mapa quebrado', sinais: ['link_mapa'], lacuna: 'link inventado sim; link cadastrado que deixou de abrir não' },
  { n: 15, nome: 'Remarcação deixando 2 horários (vaga presa)', sinais: ['vaga_presa'], lacuna: 'o caso em que a franquia aceita cancelar e a nova falha não é medido' },
  { n: 16, nome: 'Marcou e não lançou no CRM', sinais: ['marcou_sem_lancar', 'prometeu_nao_marcou'] },
  { n: 17, nome: 'Paciente em tratamento tratado como lead', sinais: [], lacuna: 'SEM SINAL: "Sofia calada — paciente em tratamento" é a trava funcionando; o paciente que ela NÃO reconheceu não deixa rastro' },
  { n: 18, nome: 'Loop / escala', sinais: ['loop_escala', 'pediu_humano'] },
  { n: 19, nome: 'Repasse que ninguém pega', sinais: ['repasse_sem_dono'], lacuna: 'só unidades com SLA ligado (`sla_alert_minutes`); o `sla_alert_at` zera no próximo repasse, então o histórico é um pouco menor que o real' },
  { n: 20, nome: 'Lembrete errado (repete, confirma quem já confirmou, consulta mudada)', sinais: ['lembrete_repetido', 'lembrete_sem_agendamento'], lacuna: 'só o que o paciente toca de volta; lembrete errado que ele ignorou, nome trocado no texto e lembrete de consulta cancelada que NÃO teve resposta não deixam rastro' },
  { n: 21, nome: 'Unidade parou de marcar (Boa Vista: 0 consulta marcada desde 05/09)', sinais: ['sem_consulta_marcada'], lacuna: 'compara com o ritmo da rede (28 d): unidade pequena demais (menos de ~6 consultas esperadas em 28 d) fica sem sinal' },
];

// ---------------------------------------------------------------------------------------------------------------
// Limiares — calibrados pelo backtest em 60 dias reais (ver o PR)
// ---------------------------------------------------------------------------------------------------------------
export const LIMIARES_RADAR = {
  /** a taxa da janela precisa ser pelo menos isto vezes a base */
  razaoMinima: 4,
  /** e a chance de acontecer por acaso (cauda de Poisson, dado o normal) tem que ser menor que isto */
  pMaximo: 0.001,
  /** casos e denominador mínimos por janela (abaixo é sorte, não sinal) */
  minCasos24: 6,
  minCasos7: 15,
  minDen24: 15,
  minDen7: 60,
  /** a base precisa ter pelo menos isto de denominador nas 4 semanas (unidade nova não tem "normal" ainda) */
  minDenBase: 150,
  /** semanas da linha de base */
  semanasBase: 4,
  /** queda (unidade que parou de marcar): janela, esperado mínimo (pelo ritmo da rede) e fração do esperado abaixo da qual é queda */
  quedaDias: 28,
  quedaEsperadoMinimo: 6,
  quedaFracao: 0.25,
  /**
   * Teto de mensagens de pico por 24 h (zero tolerância não conta e nunca espera). O que passar do teto fica aberto e SEM aviso: a rodada
   * seguinte tenta de novo quando houver vaga, e o resumo das 8 h lista quem está em pico. Evita o dia de 10 avisos (primeira rodada
   * depois do deploy, ou uma queda que atinge várias categorias de uma vez).
   */
  maxMensagensPorDia: 3,
  /** zero tolerância: o mesmo problema só avisa de novo depois disto (e se houve caso novo) */
  zeroReavisaMs: 6 * 3_600_000,
  /** um pico só fecha depois de tanto tempo sem aparecer (histerese: evita abrir e fechar na borda do limiar) */
  fechaAposMs: 12 * 3_600_000,
  /** quantas horas de dados o banco entrega: 7 d de janela + 4 semanas de base + folga */
  historicoDias: 36,
  /** o resumo sai a partir desta hora de Brasília (e até as 12) */
  resumoHora: 8,
  resumoAteHora: 12,
} as const;

const HORA_MS = 3_600_000;
const DIA_MS = 24 * HORA_MS;

// ---------------------------------------------------------------------------------------------------------------
// Dados e contas
// ---------------------------------------------------------------------------------------------------------------
/** Casos de uma categoria numa hora (UTC) de uma unidade. `n` conta o que a categoria conta (traces, conversas…). */
export interface Casos {
  unidade: string;
  nome: string;
  cat: string;
  /** início da hora UTC, ms */
  hora: number;
  n: number;
  /** id de um trace (ou conversa) dessa hora — NUNCA texto de paciente */
  exemplo?: string | null;
  /** o instante do caso mais recente (ms) */
  ultimoEm?: number;
}

/** O denominador de uma base numa hora de uma unidade. */
export interface Denominador {
  unidade: string;
  /** nome para o texto (a unidade que não tem NENHUM caso, como Boa Vista sem consulta marcada, só aparece aqui) */
  nome?: string;
  base: BaseDaTaxa;
  hora: number;
  n: number;
}

/** Quando a configuração de um grupo de automações mudou numa unidade (ms). */
export interface Mudanca {
  unidade: string;
  grupo: 'lembrete' | 'sla';
  em: number;
}

export interface DadosDoRadar {
  casos: Casos[];
  dens: Denominador[];
  mudancas?: Mudanca[];
}

export const inicioDaHora = (ms: number) => Math.floor(ms / HORA_MS) * HORA_MS;

/**
 * A "unidade" que soma a rede toda. Erro que nasce na rede (sessão web do Kommo, provedor de transcrição, um deploy) começa pequeno em
 * cada unidade e só cruza o limiar unidade por unidade, dias depois; somado, cruza no primeiro dia (backtest: 14/09, botões mortos).
 */
export const REDE = '*rede*';

/** ln(k!) — soma exata até 30 e Stirling com correção depois (erro < 1e-10). */
function lnFatorial(k: number): number {
  if (k < 2) return 0;
  if (k <= 30) {
    let t = 0;
    for (let i = 2; i <= k; i++) t += Math.log(i);
    return t;
  }
  return k * Math.log(k) - k + 0.5 * Math.log(2 * Math.PI * k) + 1 / (12 * k) - 1 / (360 * k ** 3);
}
const pmfPoisson = (k: number, lambda: number) => Math.exp(-lambda + k * Math.log(lambda) - lnFatorial(k));

/**
 * Probabilidade de ver `x` ou mais casos quando o normal é `lambda` (cauda superior de Poisson). Soma direto dos termos (sem `1 − …`), para a
 * cauda minúscula não se perder no arredondamento; escolhe o lado mais curto: de `x` para cima quando x passa do esperado, e `1 − P(X ≤ x−1)`
 * quando está abaixo (então a soma é de 0 até x−1).
 */
export function caudaPoisson(x: number, lambda: number): number {
  if (x <= 0) return 1;
  if (lambda <= 0) return 0;
  if (x <= lambda) return Math.max(0, 1 - caudaInferiorPoisson(x - 1, lambda));
  let soma = 0;
  for (let k = x; k < x + 5000; k++) {
    const t = pmfPoisson(k, lambda);
    soma += t;
    if (t < 1e-17 * soma && k > lambda) break;
  }
  return Math.min(1, soma);
}

/** P(X ≤ n) — a cauda inferior (para a queda: "marcou bem menos que o esperado"). */
export function caudaInferiorPoisson(n: number, lambda: number): number {
  if (n < 0) return 0;
  if (lambda <= 0) return 1;
  let soma = 0;
  for (let k = 0; k <= n; k++) soma += pmfPoisson(k, lambda);
  return Math.min(1, soma);
}

export interface Medida {
  n: number;
  den: number;
  /** casos por 100 */
  taxa: number;
  /** o normal (casos por 100), suavizado com meio caso de pseudo-contagem */
  base: number;
  razao: number;
  p: number;
  pico: boolean;
}

export interface Sinal {
  unidade: string;
  nome: string;
  cat: string;
  j24: Medida;
  j7: Medida;
  /** a janela que disparou o pico ('24h' tem preferência), ou null; '28d' = a unidade parou de marcar (queda) */
  pico: '24h' | '7d' | '28d' | null;
  /** só para as categorias de queda */
  queda?: { n: number; den: number; esperado: number; p: number };
  /** zero tolerância: caso na janela de 24 h */
  zero: boolean;
  exemplo: string | null;
  /** o instante do caso mais recente nas duas janelas (ms) */
  ultimoEm: number | null;
}

type Serie = Map<number, { n: number; exemplo: string | null; ultimoEm: number }>;
const chaveSerie = (unidade: string, cat: string) => `${unidade}\u0000${cat}`;
const chaveDen = (unidade: string, base: BaseDaTaxa) => `${unidade}\u0000${base}`;

export interface Indice {
  casos: Map<string, Serie>;
  nomes: Map<string, string>;
  dens: Map<string, Map<number, number>>;
  unidades: Set<string>;
  /** `unidade\0grupo` → quando a configuração mudou pela última vez */
  mudancas: Map<string, number>;
}

export function indexar(dados: DadosDoRadar): Indice {
  const casos = new Map<string, Serie>();
  const nomes = new Map<string, string>();
  const dens = new Map<string, Map<number, number>>();
  const unidades = new Set<string>();
  const mudancas = new Map<string, number>();
  for (const m of dados.mudancas ?? []) mudancas.set(`${m.unidade}\u0000${m.grupo}`, Math.max(mudancas.get(`${m.unidade}\u0000${m.grupo}`) ?? 0, m.em));
  for (const c of dados.casos) {
    unidades.add(c.unidade);
    nomes.set(c.unidade, c.nome);
    const k = chaveSerie(c.unidade, c.cat);
    let s = casos.get(k);
    if (!s) casos.set(k, (s = new Map()));
    const antes = s.get(c.hora);
    s.set(c.hora, {
      n: (antes?.n ?? 0) + c.n,
      exemplo: c.exemplo ?? antes?.exemplo ?? null,
      ultimoEm: Math.max(antes?.ultimoEm ?? 0, c.ultimoEm ?? c.hora),
    });
  }
  for (const d of dados.dens) {
    unidades.add(d.unidade);
    if (d.nome && !nomes.has(d.unidade)) nomes.set(d.unidade, d.nome);
    const k = chaveDen(d.unidade, d.base);
    let m = dens.get(k);
    if (!m) dens.set(k, (m = new Map()));
    m.set(d.hora, (m.get(d.hora) ?? 0) + d.n);
  }
  // a rede toda: soma de todas as unidades, hora a hora
  const reais = [...unidades];
  for (const [k, serie] of [...casos]) {
    const [u, cat] = k.split('\u0000');
    if (u === REDE) continue;
    const alvo = chaveSerie(REDE, cat);
    let r = casos.get(alvo);
    if (!r) casos.set(alvo, (r = new Map()));
    for (const [h, v] of serie) {
      const a = r.get(h);
      r.set(h, { n: (a?.n ?? 0) + v.n, exemplo: v.exemplo ?? a?.exemplo ?? null, ultimoEm: Math.max(a?.ultimoEm ?? 0, v.ultimoEm) });
    }
  }
  for (const [k, serie] of [...dens]) {
    const [u, base] = k.split('\u0000');
    if (u === REDE) continue;
    const alvo = `${REDE}\u0000${base}`;
    let r = dens.get(alvo);
    if (!r) dens.set(alvo, (r = new Map()));
    for (const [h, n] of serie) r.set(h, (r.get(h) ?? 0) + n);
  }
  if (reais.length) {
    unidades.add(REDE);
    nomes.set(REDE, 'Rede toda');
  }
  return { casos, nomes, dens, unidades, mudancas };
}

/** Soma o que está nas horas [de, ate) (início das horas, em ms UTC). */
function somar(serie: Map<number, number> | undefined, de: number, ate: number): number {
  if (!serie) return 0;
  let t = 0;
  for (const [h, n] of serie) if (h >= de && h < ate) t += n;
  return t;
}

export interface Janelas {
  /** [de, ate) da janela de 24 h, da de 7 d e da base (as 4 semanas antes da de 7 d) */
  j24: [number, number];
  j7: [number, number];
  base: [number, number];
}

/**
 * As janelas de uma categoria. O fim é a hora corrente INCLUÍDA (a hora parcial entra no numerador e no denominador, então a taxa não
 * se distorce); com `atrasoH` o fim recua (o sinal "sumiu em 48 h" só existe para o que ficou velho).
 */
export function janelasDe(agora: number, atrasoH = 0, semanasBase: number = LIMIARES_RADAR.semanasBase): Janelas {
  const fim = inicioDaHora(agora - atrasoH * HORA_MS) + HORA_MS;
  const j24: [number, number] = [fim - DIA_MS, fim];
  const j7: [number, number] = [fim - 7 * DIA_MS, fim];
  const base: [number, number] = [j7[0] - semanasBase * 7 * DIA_MS, j7[0]];
  return { j24, j7, base };
}

function medir(n: number, den: number, nBase: number, denBase: number, minCasos: number, minDen: number, minDenBase: number, razaoMinima: number = LIMIARES_RADAR.razaoMinima): Medida {
  const taxa = den > 0 ? (n / den) * 100 : 0;
  // meio caso de pseudo-contagem: base zero não vira razão infinita
  const baseRate = (nBase + 0.5) / (denBase + 1);
  const base = baseRate * 100;
  const razao = base > 0 ? taxa / base : 0;
  const p = den > 0 ? caudaPoisson(n, baseRate * den) : 1;
  const pico =
    n >= minCasos && den >= minDen && denBase >= minDenBase && razao >= razaoMinima && p <= LIMIARES_RADAR.pMaximo;
  return { n, den, taxa, base, razao, p, pico };
}

/** Avalia uma unidade × categoria. `null` = nenhum caso nas duas janelas (nada a dizer). */
export function avaliarSerie(ix: Indice, unidade: string, cat: Categoria, agora: number): Sinal | null {
  if (cat.queda) return avaliarQueda(ix, unidade, cat, agora);
  // zero tolerância é caso a caso, por unidade: a soma da rede não acrescenta nada e só duplicaria o aviso
  if (unidade === REDE && (cat.aviso === 'zero' || cat.semRede)) return null;
  const L = LIMIARES_RADAR;
  const serie = ix.casos.get(chaveSerie(unidade, cat.id));
  if (!serie) return null;
  const { j24, j7, base: baseCheia } = janelasDe(agora, cat.atrasoH ?? 0);
  // a base recomeça na última mudança de configuração da unidade (nunca depois do começo da janela de 7 d: aí fica sem base e nada avisa)
  const mudou = cat.configuracao ? ix.mudancas.get(`${unidade}\u0000${cat.configuracao}`) : undefined;
  const base: [number, number] = mudou !== undefined && mudou > baseCheia[0] ? [Math.min(mudou, baseCheia[1]), baseCheia[1]] : baseCheia;
  const contagem = new Map<number, number>();
  for (const [h, v] of serie) contagem.set(h, v.n);
  const den = ix.dens.get(chaveDen(unidade, cat.base));
  const n24 = somar(contagem, j24[0], j24[1]);
  const n7 = somar(contagem, j7[0], j7[1]);
  if (n7 === 0) return null;
  const nBase = somar(contagem, base[0], base[1]);
  const denBase = somar(den, base[0], base[1]);
  const o: Record<'minCasos24' | 'minCasos7' | 'minDen24' | 'minDen7' | 'minDenBase' | 'razaoMinima', number> = { ...L, ...(cat.limiares ?? {}) };
  // a soma da rede tem volume de sobra: o mesmo número pequeno de casos que é pico numa unidade é só ruído na rede toda
  if (unidade === REDE) {
    o.minCasos24 *= 2;
    o.minCasos7 *= 2;
  }
  const m24 = medir(n24, somar(den, j24[0], j24[1]), nBase, denBase, o.minCasos24, o.minDen24, o.minDenBase, o.razaoMinima);
  const m7 = medir(n7, somar(den, j7[0], j7[1]), nBase, denBase, o.minCasos7, o.minDen7, o.minDenBase, o.razaoMinima);
  let exemplo: string | null = null;
  let ultimoEm: number | null = null;
  let horaDoExemplo = -1;
  for (const [h, v] of serie) {
    if (h >= j7[0] && h < j7[1]) {
      if (v.exemplo && h > horaDoExemplo) {
        exemplo = v.exemplo;
        horaDoExemplo = h;
      }
      if (ultimoEm === null || v.ultimoEm > ultimoEm) ultimoEm = v.ultimoEm;
    }
  }
  return {
    unidade,
    nome: ix.nomes.get(unidade) ?? unidade,
    cat: cat.id,
    j24: m24,
    j7: m7,
    // zero tolerância avisa por `zero`, nunca por pico (senão o teto do dia e o agrupamento da rede a calariam).
    // unidade de campanha de reativação (-resgate): o tráfego vem em onda e dava aviso falso; os erros dela continuam na soma da rede e no resumo
    pico:
      cat.aviso === 'resumo' || cat.aviso === 'zero' || (ehResgate(unidade) && unidade !== REDE)
        ? null
        : m24.pico && (cat.janelas ?? ['24h', '7d']).includes('24h')
          ? '24h'
          : m7.pico && (cat.janelas ?? ['24h', '7d']).includes('7d')
            ? '7d'
            : null,
    zero: cat.aviso === 'zero' && n24 >= 1,
    exemplo,
    ultimoEm,
  };
}

/** Unidade de campanha de reativação: não marca consulta (marca na unidade-mãe), então não entra na queda nem serve de referência. */
const ehResgate = (unidade: string) => /-resgate$/.test(unidade);

/**
 * Queda: a unidade responde, mas marca bem menos que o resto da rede. Esperado = ritmo das OUTRAS unidades × respostas desta (a própria
 * unidade fora da conta: uma que parou não pode puxar a referência para baixo). Avisa quando o esperado é pelo menos `quedaEsperadoMinimo`,
 * o observado é no máximo `quedaFracao` dele, e a chance de ser acaso (cauda inferior de Poisson) é menor que `pMaximo`.
 */
export function avaliarQueda(ix: Indice, unidade: string, cat: Categoria, agora: number): Sinal | null {
  const L = LIMIARES_RADAR;
  if (ehResgate(unidade) || unidade === REDE) return null;
  const fim = inicioDaHora(agora) + HORA_MS;
  const de = fim - L.quedaDias * DIA_MS;
  const contagemDe = (u: string) => {
    const m = new Map<number, number>();
    for (const [h, v] of ix.casos.get(chaveSerie(u, cat.id)) ?? []) m.set(h, v.n);
    return m;
  };
  const den = somar(ix.dens.get(chaveDen(unidade, cat.base)), de, fim);
  if (den <= 0) return null;
  const n = somar(contagemDe(unidade), de, fim);
  let nRef = 0;
  let denRef = 0;
  for (const u of unidadesReais(ix)) {
    if (u === unidade || ehResgate(u)) continue;
    nRef += somar(contagemDe(u), de, fim);
    denRef += somar(ix.dens.get(chaveDen(u, cat.base)), de, fim);
  }
  if (denRef <= 0) return null;
  const esperado = (nRef / denRef) * den;
  const p = n >= esperado ? 1 : caudaInferiorPoisson(n, esperado);
  const queda = esperado >= L.quedaEsperadoMinimo && n <= L.quedaFracao * esperado && p <= L.pMaximo;
  const vazio: Medida = { n, den, taxa: den > 0 ? (n / den) * 100 : 0, base: denRef > 0 ? (nRef / denRef) * 100 : 0, razao: 0, p, pico: false };
  let exemplo: string | null = null;
  let horaDoExemplo = -1;
  let ultimoEm: number | null = null;
  for (const [h, v] of ix.casos.get(chaveSerie(unidade, cat.id)) ?? []) {
    if (h >= de && h < fim) {
      if (v.exemplo && h > horaDoExemplo) (exemplo = v.exemplo), (horaDoExemplo = h);
      if (ultimoEm === null || v.ultimoEm > ultimoEm) ultimoEm = v.ultimoEm;
    }
  }
  return {
    unidade,
    nome: ix.nomes.get(unidade) ?? unidade,
    cat: cat.id,
    j24: vazio,
    j7: vazio,
    pico: queda ? '28d' : null,
    queda: { n, den, esperado, p },
    zero: false,
    exemplo,
    ultimoEm,
  };
}

/** Todas as séries com algum caso na janela de 7 d. */
export function avaliarRadar(dados: DadosDoRadar | Indice, agora: number): Sinal[] {
  const ix = 'casos' in dados && dados.casos instanceof Map ? (dados as Indice) : indexar(dados as DadosDoRadar);
  const saida: Sinal[] = [];
  for (const u of [...ix.unidades].sort()) {
    for (const cat of CATEGORIAS) {
      const s = avaliarSerie(ix, u, cat, agora);
      if (s) saida.push(s);
    }
  }
  return saida;
}

/** Os sinais que viram aviso (pico ou zero tolerância), na ordem do que mais incomoda. */
export function sinaisParaAvisar(sinais: Sinal[]): Sinal[] {
  const peso = (s: Sinal) => (s.queda ? s.queda.esperado / (s.queda.n + 1) : (s.pico === '7d' ? s.j7 : s.j24).razao);
  return sinais.filter((s) => s.pico !== null || s.zero).sort((a, b) => Number(b.zero) - Number(a.zero) || peso(b) - peso(a));
}

// ---------------------------------------------------------------------------------------------------------------
// Estado do aviso (o MESMO `vigia_alertas` do vigia da rede, chave `radar:<unidade>:<categoria>`)
// ---------------------------------------------------------------------------------------------------------------
export interface EstadoDoAviso {
  chave: string;
  abertoEm: Date;
  ultimoVistoEm: Date;
  ultimoAvisoEm: Date | null;
  resolvidoEm: Date | null;
}

export type AcaoDoRadar = 'novo' | 'renovar' | 'fechar' | 'nada' | 'absorver';

export const chaveDoRadar = (unidade: string, cat: string) => `radar:${unidade}:${cat}`;

/**
 * 1 aviso quando o problema começa. Enquanto continua, só renova o "visto em". Fecha em silêncio (sem "voltou": o resumo das 8 h mostra o
 * que continua) depois de `fechaAposMs` sem aparecer. Zero tolerância avisa de novo se houve caso NOVO e passaram 6 h do último aviso.
 */
export function decidirRadar(sinal: Sinal | null, estado: EstadoDoAviso | null, agora: Date, categoria: Categoria): AcaoDoRadar {
  const ativo = sinal !== null && (sinal.pico !== null || sinal.zero);
  const aberto = estado !== null && estado.resolvidoEm === null;
  if (!aberto) return ativo ? 'novo' : 'nada';
  if (estado.ultimoAvisoEm === null) return ativo ? 'novo' : 'fechar';
  if (ativo) {
    if (
      categoria.aviso === 'zero' &&
      sinal.ultimoEm !== null &&
      sinal.ultimoEm > estado.ultimoAvisoEm.getTime() &&
      agora.getTime() - estado.ultimoAvisoEm.getTime() >= LIMIARES_RADAR.zeroReavisaMs
    ) {
      return 'novo';
    }
    return 'renovar';
  }
  return agora.getTime() - estado.ultimoVistoEm.getTime() >= LIMIARES_RADAR.fechaAposMs ? 'fechar' : 'nada';
}

// ---------------------------------------------------------------------------------------------------------------
// Uma rodada
// ---------------------------------------------------------------------------------------------------------------
export interface DepsDoRadar {
  sinais: Sinal[];
  /** categorias cuja leitura DEU CERTO nesta rodada: leitura que falhou não fecha nem abre nada (senão reabriria o aviso depois) */
  cobertas: ReadonlySet<string>;
  store: EstadoStore;
  /** true = o canal aceitou */
  enviar: (texto: string) => Promise<boolean>;
  agora?: Date;
}

export interface RegistroDoRadar {
  chave: string;
  acao: AcaoDoRadar;
  texto?: string;
  entregue?: boolean;
  /** passou do teto de mensagens do dia: segue aberto, sem aviso, e tenta de novo na rodada seguinte */
  adiado?: boolean;
  erro?: string;
}

/** Marca de "absorvido pela rede, sem mensagem": instante antigo demais para gastar vaga do dia e diferente de nulo (nulo = nunca foi avisado). */
const ABSORVIDO_MS = 1;

export async function rodarRadar(deps: DepsDoRadar): Promise<RegistroDoRadar[]> {
  const agora = deps.agora ?? new Date();
  const todas = await deps.store.listar();
  const lidos = todas.filter((e) => e.chave.startsWith('radar:'));
  const sinais = new Map(deps.sinais.map((s) => [chaveDoRadar(s.unidade, s.cat), s]));
  // a rede "segura" uma categoria enquanto está aberta, avisada e NÃO vai fechar nesta rodada
  const redeAvisada = (cat: string) => {
    const chave = chaveDoRadar(REDE, cat);
    const e = lidos.find((x) => x.chave === chave);
    const c = CATEGORIA_POR_ID.get(cat);
    if (!e || !c || e.resolvidoEm !== null || e.ultimoAvisoEm === null || e.ultimoAvisoEm.getTime() === ABSORVIDO_MS) return false;
    return decidirRadar(sinais.get(chave) ?? null, e, agora, c) !== 'fechar';
  };
  // Uma unidade absorvida só vale enquanto a rede continua em pico e avisada: se a rede fechou e a unidade segue em pico, ela volta a ser "nova".
  const estados = new Map(
    lidos.map((e) => {
      const absorvida = e.ultimoAvisoEm?.getTime() === ABSORVIDO_MS && e.resolvidoEm === null && !redeAvisada(e.chave.split(':')[2] ?? '');
      return [e.chave, absorvida ? { ...e, ultimoAvisoEm: null } : e] as const;
    }),
  );
  // vaga do dia: cada mensagem de pico entregue grava uma linha própria `radar-msg:<instante>` (não depende do estado das chaves, que reabrir
  // zera). Zero tolerância e o que foi só absorvido não gastam vaga.
  const jaEnviadas = todas.filter((e) => e.chave.startsWith('radar-msg:') && e.abertoEm.getTime() > agora.getTime() - DIA_MS).length;
  let vagas = Math.max(0, LIMIARES_RADAR.maxMensagensPorDia - jaEnviadas);
  let seq = 0;

  const saida: RegistroDoRadar[] = [];
  const novos: Array<{ chave: string; sinal: Sinal }> = [];
  for (const chave of new Set([...sinais.keys(), ...estados.keys()])) {
    const [, , catId] = chave.split(':');
    const cat = CATEGORIA_POR_ID.get(catId ?? '');
    if (!cat || !deps.cobertas.has(cat.id)) continue;
    const sinal = sinais.get(chave) ?? null;
    const estado = estados.get(chave) ?? null;
    const acao = decidirRadar(sinal, estado, agora, cat);
    if (acao === 'nada') continue;
    try {
      if (acao === 'fechar') {
        await deps.store.fechar(chave, agora);
        saida.push({ chave, acao });
      } else if (acao === 'renovar') {
        await deps.store.visto(chave, agora);
      } else if (sinal) {
        novos.push({ chave, sinal });
      }
    } catch (err) {
      saida.push({ chave, acao, erro: String(err) });
    }
  }

  // Se a REDE TODA já está em pico nessa categoria (aviso dado antes, ou saindo agora), as unidades que cruzam depois entram no mesmo
  // assunto: ficam abertas e marcadas, sem mensagem própria (o resumo das 8 h lista quem está em pico).
  const redeEmPico = (cat: string) => redeAvisada(cat) || novos.some((n) => n.sinal.unidade === REDE && n.sinal.cat === cat);
  const absorvidas = new Map<string, string[]>();
  const fora = novos.filter((n) => n.sinal.unidade !== REDE && n.sinal.pico !== null && redeEmPico(n.sinal.cat));
  for (const n of fora) absorvidas.set(n.sinal.cat, [...(absorvidas.get(n.sinal.cat) ?? []), n.sinal.nome]);
  const aEnviar = novos.filter((n) => !fora.includes(n));
  // Uma mensagem por categoria e por rodada: o mesmo erro em várias unidades ao mesmo tempo é UM assunto (cai junto quando o
  // problema é da rede toda: sessão web, provedor, deploy), não N toques no celular. Zero tolerância sai sempre à parte.
  const grupos = new Map<string, Array<{ chave: string; sinal: Sinal }>>();
  for (const n of aEnviar) {
    const k = n.sinal.pico === null ? `zero:${n.chave}` : n.sinal.cat;
    grupos.set(k, [...(grupos.get(k) ?? []), n]);
  }
  const prioridade = (itens: Array<{ sinal: Sinal }>) => (itens.some((i) => i.sinal.pico === null) ? 1e9 : Math.max(...sinaisParaAvisar(itens.map((i) => i.sinal)).map((s) => (s.queda ? s.queda.esperado / (s.queda.n + 1) : (s.pico === '7d' ? s.j7 : s.j24).razao))));
  for (const itens of [...grupos.values()].sort((a, b) => prioridade(b) - prioridade(a))) {
    const zero = itens.some((i) => i.sinal.pico === null);
    // sem vaga: nada é gravado (a chave segue como estava) e a rodada seguinte decide de novo
    if (!zero && vagas <= 0) {
      for (const i of itens) saida.push({ chave: i.chave, acao: 'novo', adiado: true });
      continue;
    }
    const texto = itens.length === 1 ? montarTextoDoAviso(itens[0].sinal, absorvidas.get(itens[0].sinal.cat)) : montarTextoAgrupado(itens.map((i) => i.sinal));
    try {
      for (const i of itens) await deps.store.abrir(i.chave, agora, agora);
      const entregue = await deps.enviar(texto);
      for (const i of itens) saida.push({ chave: i.chave, acao: 'novo', texto, entregue });
      // sem entrega nada é marcado: a chave fica aberta sem aviso e a próxima rodada tenta de novo
      if (entregue) {
        const instante = new Date(agora.getTime() + seq++);
        // a mensagem JÁ saiu: gasta a vaga antes de qualquer escrita, e cada marca é independente (uma que falha não deixa as outras sem marca)
        if (!zero) vagas -= 1;
        if (!zero) await deps.store.abrir(`radar-msg:${instante.toISOString()}`, instante, instante).catch(() => undefined);
        for (const i of itens) await deps.store.avisou(i.chave, instante, false).catch(() => undefined);
      }
    } catch (err) {
      for (const i of itens) saida.push({ chave: i.chave, acao: 'novo', erro: String(err) });
    }
  }

  // As absorvidas só são gravadas depois: se a mensagem da rede ficou sem vaga ou não foi entregue, a unidade espera junto com ela.
  const redeEntregue = (cat: string) => redeAvisada(cat) || saida.some((x) => x.acao === 'novo' && x.entregue === true && x.chave === chaveDoRadar(REDE, cat));
  for (const n of fora) {
    if (!redeEntregue(n.sinal.cat)) continue;
    try {
      await deps.store.abrir(n.chave, agora, agora);
      await deps.store.avisou(n.chave, new Date(ABSORVIDO_MS), false);
      saida.push({ chave: n.chave, acao: 'absorver' });
    } catch (err) {
      saida.push({ chave: n.chave, acao: 'absorver', erro: String(err) });
    }
  }
  return saida;
}

// ---------------------------------------------------------------------------------------------------------------
// Texto — sem dado de paciente: só unidade, categoria, números e o id do trace
// ---------------------------------------------------------------------------------------------------------------
/** O id de exemplo é de um trace, salvo quando vem prefixado com `conversa:` (sinais que nascem da conversa, não de um turno). */
export const EXEMPLO_DE_CONVERSA = 'conversa:';
export const rotuloDoExemplo = (id: string) => (id.startsWith(EXEMPLO_DE_CONVERSA) ? `conversa ${id.slice(EXEMPLO_DE_CONVERSA.length)}` : `trace ${id}`);
const fmt1 = (x: number) => (Math.round(x * 10) / 10).toLocaleString('pt-BR', { minimumFractionDigits: 1, maximumFractionDigits: 1 });
const fmtRazao = (x: number) => (x >= 10 ? String(Math.round(x)) : fmt1(x));
const plural = (n: number, um: string, varios: string) => `${n} ${n === 1 ? um : varios}`;

const BASE_NO_TEXTO: Record<BaseDaTaxa, string> = {
  respondidos: 'respostas',
  recebidos: 'turnos',
  conversas: 'conversas',
  avaliadas: 'conversas avaliadas',
  encerradas: 'conversas',
  lembretes: 'lembretes respondidos',
  handoffs: 'passagens para a equipe',
};

/** A mensagem do aviso (Telegram do João). */
export function montarTextoDoAviso(s: Sinal, unidadesJuntas: string[] = []): string {
  const cat = CATEGORIA_POR_ID.get(s.cat);
  const nomeCat = cat?.nome ?? s.cat;
  const provavel = cat ? ` Provável: ${cat.provavel}` : '';
  const ex = s.exemplo ? ` Exemplo: ${rotuloDoExemplo(s.exemplo)}.` : '';
  const unidade = s.nome;
  if (s.pico === null && s.zero) {
    return `📡 Radar da Sofia · ${unidade}: ${nomeCat}. ${plural(s.j24.n, 'caso', 'casos')} nas últimas 24 h (esse erro não pode acontecer).${ex}${provavel}`;
  }
  if (s.queda) {
    return `📡 Radar da Sofia · ${unidade}: ${nomeCat}. ${plural(s.queda.n, 'consulta marcada', 'consultas marcadas')} em ${LIMIARES_RADAR.quedaDias} dias; pelo ritmo da rede o esperado era ~${Math.round(s.queda.esperado)} (${s.queda.den.toLocaleString('pt-BR')} respostas).${ex}${provavel}`;
  }
  const j = s.pico === '7d' ? s.j7 : s.j24;
  const janela = s.pico === '7d' ? '7 dias' : '24 h';
  const base = BASE_NO_TEXTO[cat?.base ?? 'respondidos'];
  const juntas = unidadesJuntas.length ? ` Já em pico em: ${unidadesJuntas.slice(0, 8).join(', ')}${unidadesJuntas.length > 8 ? ` e mais ${unidadesJuntas.length - 8}` : ''}.` : '';
  return `📡 Radar da Sofia · ${unidade}: ${nomeCat} em pico. ${plural(j.n, 'caso', 'casos')} em ${janela} (${fmt1(j.taxa)} por 100 ${base}; o normal é ${fmt1(j.base)}, ${fmtRazao(j.razao)}× mais).${juntas}${ex}${provavel}`;
}

/** Vários picos da MESMA categoria na mesma rodada: uma mensagem só, com as unidades. */
export function montarTextoAgrupado(sinais: Sinal[]): string {
  const cat = CATEGORIA_POR_ID.get(sinais[0].cat);
  const ordem = sinaisParaAvisar(sinais);
  const itens = ordem.slice(0, 6).map((s) => {
    if (s.queda) return `${s.nome} (${s.queda.n} de ~${Math.round(s.queda.esperado)} esperadas)`;
    const j = s.pico === '7d' ? s.j7 : s.j24;
    return `${s.nome} (${j.n}, ${fmtRazao(j.razao)}×${s.pico === '7d' ? ', 7 d' : ''})`;
  });
  const mais = ordem.length > 6 ? ` e mais ${ordem.length - 6}` : '';
  const ex = ordem[0].exemplo ? ` Exemplo: ${rotuloDoExemplo(ordem[0].exemplo)}.` : '';
  return `📡 Radar da Sofia · ${cat?.nome ?? sinais[0].cat} em pico em ${ordem.length} unidades: ${itens.join(', ')}${mais}.${ex}${cat ? ` Provável: ${cat.provavel}` : ''}`;
}

// ---------------------------------------------------------------------------------------------------------------
// Resumo das 8 h
// ---------------------------------------------------------------------------------------------------------------
const FUSO = 'America/Sao_Paulo';
/** Brasília é UTC−3 o ano todo (sem horário de verão desde 2019): o dia de Brasília começa às 03:00 UTC. */
const DESLOCAMENTO_BRT_MS = 3 * HORA_MS;

export function inicioDoDiaBrasilia(ms: number): number {
  return Math.floor((ms - DESLOCAMENTO_BRT_MS) / DIA_MS) * DIA_MS + DESLOCAMENTO_BRT_MS;
}

export const diaBrasilia = (ms: number) => new Date(ms - DESLOCAMENTO_BRT_MS).toISOString().slice(0, 10);
const ddmm = (ms: number) => {
  const [, m, d] = diaBrasilia(ms).split('-');
  return `${d}/${m}`;
};

export function horaDeBrasilia(d: Date): number {
  return Number(new Intl.DateTimeFormat('pt-BR', { timeZone: FUSO, hour: '2-digit', hour12: false }).format(d)) % 24;
}

/** O resumo sai uma vez por dia, entre 8 h e 12 h (Brasília). `jaEnviadoHoje` vem da marca `radar-resumo:AAAA-MM-DD` em `vigia_alertas`. */
export function decidirResumo(agora: Date, jaEnviadoHoje: boolean): 'enviar' | 'nao-e-hora' | 'ja-enviado' {
  const hora = horaDeBrasilia(agora);
  if (hora < LIMIARES_RADAR.resumoHora || hora >= LIMIARES_RADAR.resumoAteHora) return 'nao-e-hora';
  return jaEnviadoHoje ? 'ja-enviado' : 'enviar';
}

export type Tendencia = '↑' | '↓' | '→';

export function tendencia(taxa: number, base: number): Tendencia {
  if (base <= 0) return taxa > 0 ? '↑' : '→';
  const r = taxa / base;
  return r >= 1.5 ? '↑' : r <= 1 / 1.5 ? '↓' : '→';
}

export interface LinhaDoResumo {
  cat: string;
  n: number;
  taxa: number;
  base: number;
  tendencia: Tendencia;
  /** as unidades com mais casos: [nome, casos] */
  unidades: Array<[string, number]>;
  exemplo: string | null;
}

export interface ResumoDoDia {
  /** início do dia de Brasília que o resumo conta (ontem), ms */
  dia: number;
  respondidos: number;
  /** soma dos casos das categorias de passo/mensagem (o que a Sofia escreveu ou tentou escrever errado) */
  errosMarcados: number;
  top: LinhaDoResumo[];
  paciente: LinhaDoResumo[];
  /** conversas que sumiram depois de pergunta da Sofia, no dia de 48 h atrás (null = sem dado) */
  sumiu: { dia: number; n: number; den: number; taxa: number; base: number; tendencia: Tendencia } | null;
  /** turnos em que a Sofia ficou calada por configuração (etapa, pausa, fora de hora): contexto, não erro */
  calada: LinhaDoResumo[];
  /** partes da leitura que falharam (o resumo avisa em vez de parecer um dia calmo) */
  falhas: string[];
  /** quem está em pico agora: [unidade, categoria, razão] */
  picos: Array<{ unidade: string; cat: string; razao: number; janela: '24h' | '7d' | '28d' }>;
}

const unidadesReais = (ix: Indice) => [...ix.unidades].filter((u) => u !== REDE);

function somarPorDia(ix: Indice, cat: Categoria, de: number, ate: number) {
  let n = 0;
  let exemplo: string | null = null;
  let horaDoExemplo = -1;
  const porUnidade = new Map<string, number>();
  for (const u of unidadesReais(ix)) {
    const s = ix.casos.get(chaveSerie(u, cat.id));
    if (!s) continue;
    for (const [h, v] of s) {
      if (h < de || h >= ate) continue;
      n += v.n;
      porUnidade.set(u, (porUnidade.get(u) ?? 0) + v.n);
      if (v.exemplo && h > horaDoExemplo) {
        exemplo = v.exemplo;
        horaDoExemplo = h;
      }
    }
  }
  return { n, porUnidade, exemplo };
}

function denDaRede(ix: Indice, base: BaseDaTaxa, de: number, ate: number): number {
  let t = 0;
  for (const u of unidadesReais(ix)) t += somar(ix.dens.get(chaveDen(u, base)), de, ate);
  return t;
}

/** O resumo do dia `dia` (início do dia de Brasília): o que aconteceu na rede, contra a média dos 28 dias anteriores. */
export function resumirODia(dados: DadosDoRadar | Indice, agora: number, dia: number = inicioDoDiaBrasilia(agora) - DIA_MS, opcoes: { cobertas?: ReadonlySet<string>; falhas?: string[] } = {}): ResumoDoDia {
  const ix = 'casos' in dados && dados.casos instanceof Map ? (dados as Indice) : indexar(dados as DadosDoRadar);
  const de = dia;
  const ate = dia + DIA_MS;
  const nomeDe = (u: string) => ix.nomes.get(u) ?? u;

  const linha = (cat: Categoria, de0: number, ate0: number): LinhaDoResumo | null => {
    const hoje = somarPorDia(ix, cat, de0, ate0);
    if (hoje.n === 0) return null;
    const ant = somarPorDia(ix, cat, de0 - 28 * DIA_MS, de0);
    const den = denDaRede(ix, cat.base, de0, ate0);
    const denAnt = denDaRede(ix, cat.base, de0 - 28 * DIA_MS, de0);
    const taxa = den > 0 ? (hoje.n / den) * 100 : 0;
    const base = denAnt > 0 ? (ant.n / denAnt) * 100 : 0;
    return {
      cat: cat.id,
      n: hoje.n,
      taxa,
      base,
      tendencia: tendencia(taxa, base),
      unidades: [...hoje.porUnidade.entries()].sort((a, b) => b[1] - a[1]).slice(0, 3).map(([u, n]) => [nomeDe(u), n] as [string, number]),
      exemplo: hoje.exemplo,
    };
  };

  const linhas: LinhaDoResumo[] = [];
  const paciente: LinhaDoResumo[] = [];
  const calada: LinhaDoResumo[] = [];
  let errosMarcados = 0;
  for (const cat of CATEGORIAS) {
    if (cat.origem === 'paciente') {
      const l = linha(cat, de, ate);
      if (l) paciente.push(l);
    } else if (cat.id !== 'sumiu_apos_ia' && cat.id !== 'juiz_nota_baixa' && !cat.queda) {
      const l = linha(cat, de, ate);
      if (l && cat.base === 'recebidos') calada.push(l);
      else if (l) {
        linhas.push(l);
        if ((cat.origem === 'passo' || cat.origem === 'mensagem') && cat.id !== 'audio_sem_saldo') errosMarcados += l.n;
      }
    }
  }
  linhas.sort((a, b) => b.n - a.n);

  // "sumiu depois da pergunta": só existe para o dia de 48 h atrás
  const catSumiu = CATEGORIA_POR_ID.get('sumiu_apos_ia');
  let sumiu: ResumoDoDia['sumiu'] = null;
  if (catSumiu) {
    const d2 = de - 2 * DIA_MS;
    const x = somarPorDia(ix, catSumiu, d2, d2 + DIA_MS);
    const den = denDaRede(ix, 'encerradas', d2, d2 + DIA_MS);
    if (den > 0) {
      const ant = somarPorDia(ix, catSumiu, d2 - 28 * DIA_MS, d2);
      const denAnt = denDaRede(ix, 'encerradas', d2 - 28 * DIA_MS, d2);
      const taxa = (x.n / den) * 100;
      const base = denAnt > 0 ? (ant.n / denAnt) * 100 : 0;
      sumiu = { dia: d2, n: x.n, den, taxa, base, tendencia: tendencia(taxa, base) };
    }
  }

  const picos = sinaisParaAvisar(avaliarRadar(ix, agora).filter((s) => !opcoes.cobertas || opcoes.cobertas.has(s.cat))).map((s) => ({
    unidade: s.nome,
    cat: s.cat,
    razao: s.queda ? s.queda.esperado / (s.queda.n + 1) : (s.pico === '7d' ? s.j7 : s.j24).razao,
    janela: (s.pico ?? '24h') as '24h' | '7d' | '28d',
  }));
  return { dia, calada, falhas: opcoes.falhas ?? [], respondidos: denDaRede(ix, 'respondidos', de, ate), errosMarcados, top: linhas.filter((l) => CATEGORIA_POR_ID.get(l.cat)?.base !== 'recebidos').slice(0, 5), paciente, sumiu, picos };
}

const nomeCurtoDaCategoria: Record<string, string> = {
  pediu_humano: 'pediu humano',
  repetiu_info: 'repetiu info',
  nao_entendeu: 'não entendeu',
  e_robo: 'perguntou se é robô',
  irritacao: 'irritação',
};

/** O texto do resumo das 8 h — UMA mensagem, sem dado de paciente. */
export function montarTextoDoResumo(r: ResumoDoDia): string {
  const linhas: string[] = [];
  linhas.push(`📡 Radar da Sofia · ${ddmm(r.dia)}`);
  const por100 = r.respondidos > 0 ? ` (${fmt1((r.errosMarcados / r.respondidos) * 100)} por 100)` : '';
  linhas.push(`${r.respondidos.toLocaleString('pt-BR')} respostas na rede, ${r.errosMarcados.toLocaleString('pt-BR')} com erro marcado${por100}.`);
  if (!r.top.length) {
    linhas.push('Nenhum erro marcado ontem.');
  } else {
    linhas.push('Top erros:');
    r.top.forEach((l, i) => {
      const cat = CATEGORIA_POR_ID.get(l.cat);
      const onde = l.unidades.map(([u, n]) => `${u} ${n}`).join(', ');
      const ex = l.exemplo ? ` · ${rotuloDoExemplo(l.exemplo)}` : '';
      linhas.push(`${i + 1}. ${cat?.nome ?? l.cat}: ${l.n} ${l.tendencia} (${fmt1(l.taxa)}/100; normal ${fmt1(l.base)}) — ${onde}${ex}`);
    });
  }
  const sinais: string[] = [];
  for (const l of r.paciente) sinais.push(`${nomeCurtoDaCategoria[l.cat] ?? l.cat} ${l.n}${l.tendencia}`);
  if (r.sumiu) sinais.push(`sumiu após pergunta (${ddmm(r.sumiu.dia)}) ${fmt1(r.sumiu.taxa)}% ${r.sumiu.tendencia}`);
  if (sinais.length) linhas.push(`Sinais do paciente (conversas): ${sinais.join(' · ')}.`);
  if (r.calada.length) {
    const v = r.calada.map((l) => `${CATEGORIA_POR_ID.get(l.cat)?.nome.replace('Sofia calada: ', '') ?? l.cat} ${l.n} ${l.tendencia}`);
    linhas.push(`Sofia calada por configuração (turnos, pode ser de propósito): ${v.join(' · ')}.`);
  }
  if (r.falhas.length) linhas.push(`⚠️ Leitura parcial hoje: sem dado de ${r.falhas.join(', ')} (essas categorias podem estar em pico sem aparecer aqui).`);
  if (r.picos.length) {
    const v = r.picos.slice(0, 5).map((p) => `${p.unidade} · ${CATEGORIA_POR_ID.get(p.cat)?.nome ?? p.cat} (${fmtRazao(p.razao)}×, ${p.janela})`);
    linhas.push(`Em pico agora: ${v.join('; ')}${r.picos.length > 5 ? ` e mais ${r.picos.length - 5}` : ''}.`);
  } else linhas.push('Nada em pico agora.');
  return linhas.join('\n');
}

// ---------------------------------------------------------------------------------------------------------------
// Chaves por env (padrão do vigia: nasce LIGADO e mandando só ao Telegram do João)
// ---------------------------------------------------------------------------------------------------------------
export interface ConfigDoRadar {
  ligado: boolean;
  /** só o resumo das 8 h (sem os avisos de pico) */
  semAvisos: boolean;
  semResumo: boolean;
  /** manda também ao grupo da equipe (VIGIA_CANAIS_GRUPO) — nasce desligado */
  grupo: boolean;
  /** unidades que não são clínica (nunca entram) */
  ignorar: Set<string>;
}

export function configDoRadar(env: NodeJS.ProcessEnv = process.env): ConfigDoRadar {
  const lista = (v: string | undefined) =>
    String(v ?? '')
      .split(',')
      .map((x) => x.trim())
      .filter(Boolean);
  const ignorarPadrao = ['hm-tecnologia', 'magalhaes-advocacia'];
  return {
    ligado: env.RADAR_ERROS_DESLIGADO !== '1',
    semAvisos: env.RADAR_ERROS_SEM_AVISOS === '1',
    semResumo: env.RADAR_ERROS_SEM_RESUMO === '1',
    grupo: env.RADAR_ERROS_GRUPO === '1',
    ignorar: new Set(env.RADAR_ERROS_IGNORAR === undefined ? ignorarPadrao : lista(env.RADAR_ERROS_IGNORAR)),
  };
}
