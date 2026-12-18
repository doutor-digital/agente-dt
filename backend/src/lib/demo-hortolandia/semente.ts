/**
 * A SEMENTE da clínica de demonstração (17/12/2026): ~25 pacientes INVENTADOS espalhados pelo funil na conta 2 do Chatwoot, para a tela parecer uma clínica em uso.
 * Roda só pela API do Chatwoot (o script `scripts/demo-hortolandia.ts` monta a porta), e só na conta da demonstração.
 *
 * SEGURANÇA (o que impede a semente de falar com alguém):
 *  - nenhum contato tem telefone nem e-mail (só o identificador `demo-semente-NN`): a Evolution não tem para onde entregar;
 *  - a conversa e o contato nascem com `demo_semente: true` (na CRIAÇÃO) e a etiqueta `demo-semente`: o servidor ignora os eventos dela e as varreduras de fundo a tiram da lista
 *    (`modo-demonstracao.ts`);
 *  - a conversa só ganha mensagens NA CRIAÇÃO, e só se a caixa ainda NÃO tem a ponte com a Evolution ligada (`webhook_url` vazio): mensagem de saída numa caixa já ligada à Evolution
 *    seria entregue de verdade. Com a ponte ligada o script só atualiza atributos (datas da agenda, etapa) — nunca escreve mensagem;
 *  - recusa qualquer conta que não seja a 2 e qualquer caixa que não seja a 6.
 *
 * IDEMPOTENTE: acha o que já criou pelo identificador do contato; rodar de novo atualiza atributos (reancora as datas) e não duplica contato, conversa nem mensagem.
 * `desfazer`: apaga SÓ os contatos com o identificador `demo-semente-NN` E o atributo `demo_semente` (as conversas deles vão junto).
 */
import { ATRIBUTO_DA_SEMENTE, ETIQUETA_DA_SEMENTE, PREFIXO_DO_IDENTIFICADOR } from '../modo-demonstracao.js';
import { identificadorDe, PACIENTES, type PacienteDaSemente } from './pacientes.js';
import { CAIXA_DA_DEMO, CONTA_DA_DEMO } from './persona.js';

export interface PortaDaSemente {
  /** a conta do Chatwoot que esta porta fala (a semente confere que é a 2) */
  conta: number;
  get(caminho: string, query?: Record<string, string>): Promise<any>;
  post(caminho: string, corpo: unknown): Promise<any>;
  put(caminho: string, corpo: unknown): Promise<any>;
  patch(caminho: string, corpo: unknown): Promise<any>;
  del(caminho: string): Promise<any>;
}

// ── datas ─────────────────────────────────────────────────────────────────────────────────────

/** `n` dias ÚTEIS a partir de `hoje` (AAAA-MM-DD): positivo adiante, negativo para trás, 0 = o mesmo dia (ou o próximo útil, se cair em fim de semana). */
export function somarDiasUteis(hoje: string, n: number): string {
  const d = new Date(`${hoje}T00:00:00Z`);
  const passo = n < 0 ? -1 : 1;
  let falta = Math.abs(n);
  const util = () => ![0, 6].includes(d.getUTCDay());
  while (!util()) d.setUTCDate(d.getUTCDate() + (passo === 1 ? 1 : -1));
  while (falta > 0) {
    d.setUTCDate(d.getUTCDate() + passo);
    if (util()) falta--;
  }
  return d.toISOString().slice(0, 10);
}

export function somarDias(hoje: string, n: number): string {
  return new Date(Date.parse(`${hoje}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
}

/** Hoje (AAAA-MM-DD) no fuso da clínica. */
export function hojeNoFuso(agora: Date = new Date(), tz = 'America/Sao_Paulo'): string {
  const p = new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).format(agora);
  return p;
}

// ── os atributos ───────────────────────────────────────────────────────────────────────────────

export interface DefinicaoDeAtributo {
  chave: string;
  nome: string;
  tipo: 'text' | 'number' | 'list' | 'checkbox' | 'date';
  modelo: 'contact_attribute' | 'conversation_attribute';
  valores?: string[];
  descricao: string;
}

/** O que o cartão da semente usa e que a conta de demonstração pode não ter (a conta foi criada antes de estes campos entrarem no molde). Só se cria o que falta. */
export const DEFINICOES: readonly DefinicaoDeAtributo[] = [
  { chave: 'cidade', nome: 'Cidade', tipo: 'text', modelo: 'contact_attribute', descricao: 'Cidade onde o paciente mora' },
  { chave: 'idade', nome: 'Idade', tipo: 'number', modelo: 'contact_attribute', descricao: 'Idade do paciente em anos' },
  { chave: 'origem', nome: 'Origem', tipo: 'list', modelo: 'contact_attribute', valores: ['Meta Ads', 'Instagram', 'Google', 'Indicação', 'Formulário', 'Outros'], descricao: 'De onde veio o contato' },
  { chave: 'campanha_nome', nome: 'Campanha', tipo: 'text', modelo: 'contact_attribute', descricao: 'Nome da campanha do anúncio' },
  { chave: 'conjunto', nome: 'Conjunto de anúncios', tipo: 'text', modelo: 'contact_attribute', descricao: 'Conjunto do anúncio' },
  { chave: ATRIBUTO_DA_SEMENTE, nome: 'Demonstração (semente)', tipo: 'checkbox', modelo: 'contact_attribute', descricao: 'Contato inventado da demonstração: nunca recebe mensagem' },
  { chave: 'queixa', nome: 'Queixa', tipo: 'text', modelo: 'conversation_attribute', descricao: 'Queixa do paciente em poucas palavras' },
  { chave: ATRIBUTO_DA_SEMENTE, nome: 'Demonstração (semente)', tipo: 'checkbox', modelo: 'conversation_attribute', descricao: 'Conversa inventada da demonstração: nunca recebe mensagem' },
];

export function atributosDoContato(p: PacienteDaSemente): Record<string, unknown> {
  return {
    cidade: p.cidade,
    idade: p.idade,
    origem: p.origem,
    ...(p.campanha ? { campanha_nome: p.campanha } : {}),
    ...(p.conjunto ? { conjunto: p.conjunto } : {}),
    [ATRIBUTO_DA_SEMENTE]: true,
  };
}

export function atributosDaConversa(p: PacienteDaSemente, hoje: string): Record<string, unknown> {
  const a: Record<string, unknown> = { etapa: p.etapa, funil: p.tratamento ? 'Tratamento' : 'Comercial', queixa: p.queixa, [ATRIBUTO_DA_SEMENTE]: true };
  if (p.qualificacao) a.qualificacao = p.qualificacao;
  if (p.consultaEmDiasUteis !== undefined) {
    a.data_consulta = somarDiasUteis(hoje, p.consultaEmDiasUteis);
    if (p.hora) a.hora_consulta = p.hora;
    if (p.situacao) a.situacao_consulta = p.situacao;
    if (p.categoria) a.categoria_consulta = p.categoria;
  }
  if (p.pagouSinal) a.pagamento_antecipado = true;
  if (p.fechouTratamento) a.fechou_tratamento = true;
  if (p.tratamento) {
    a.etapa_tratamento = p.tratamento.etapa;
    a.programa = 'Coluna · plano de sessões';
    if (p.tratamento.proximaSessaoEmDiasUteis !== undefined) {
      a.proxima_sessao = somarDiasUteis(hoje, p.tratamento.proximaSessaoEmDiasUteis);
      if (p.tratamento.horaSessao) a.hora_sessao = p.tratamento.horaSessao;
      a.compareceu_ultima_sessao = 'Sim';
    }
    if (p.tratamento.etapa === 'Alta') a.data_alta = somarDias(hoje, -3);
  }
  if (p.retomarEmDias !== undefined) a.retomar_em = somarDias(hoje, p.retomarEmDias);
  if (p.motivoEspera) a.motivo_espera = p.motivoEspera;
  if (p.motivoPerda) a.motivo_nao_agendamento = p.motivoPerda;
  return a;
}

export const etiquetasDoPaciente = (p: PacienteDaSemente): string[] => [...new Set([ETIQUETA_DA_SEMENTE, ...(p.etiquetas ?? [])])];

// ── o que o servidor já tem ─────────────────────────────────────────────────────────────────────

const lista = (r: any): any[] => (Array.isArray(r) ? r : Array.isArray(r?.payload) ? r.payload : Array.isArray(r?.data?.payload) ? r.data.payload : Array.isArray(r?.payload?.contacts) ? r.payload.contacts : []);
const chaves = (r: any): Set<string> => new Set(lista(r).map((d: any) => String(d?.attribute_key ?? '')).filter(Boolean));

export interface Relatorio {
  aplicar: boolean;
  linhas: string[];
  criados: number;
  atualizados: number;
  mensagens: number;
}

export interface OpcoesDaSemente {
  aplicar: boolean;
  /** AAAA-MM-DD; padrão = hoje no fuso da clínica */
  hoje?: string;
  /** só os N primeiros (teste) */
  limite?: number;
  /** imprime o andamento */
  dizer?: (linha: string) => void;
}

function conferirConta(porta: PortaDaSemente): void {
  // a barreira da semente: conta de clínica de verdade NUNCA é tocada, qualquer que seja o ambiente em que o script rodou
  if (porta.conta !== CONTA_DA_DEMO) throw new Error(`recuso: a semente só roda na conta ${CONTA_DA_DEMO} (a da demonstração), e esta porta é da conta ${porta.conta}`);
}

/** O id do contato e a `source_id` de uma resposta de criação de contato (o Chatwoot varia o formato entre versões). */
function contatoCriado(r: any): { id: number; sourceId: string | null } {
  const c = r?.payload?.contact ?? r?.contact ?? r?.payload ?? r;
  const ci = r?.payload?.contact_inbox ?? r?.contact_inbox ?? c?.contact_inboxes?.[0] ?? null;
  return { id: Number(c?.id), sourceId: typeof ci?.source_id === 'string' ? ci.source_id : null };
}

/** Povoa (ou atualiza) a conta de demonstração. `aplicar: false` só LÊ e conta o que faria. */
export async function semear(porta: PortaDaSemente, o: OpcoesDaSemente): Promise<Relatorio> {
  conferirConta(porta);
  const hoje = o.hoje ?? hojeNoFuso();
  const rel: Relatorio = { aplicar: o.aplicar, linhas: [], criados: 0, atualizados: 0, mensagens: 0 };
  const dizer = (l: string): void => {
    rel.linhas.push(l);
    o.dizer?.(l);
  };
  const quem = o.aplicar ? 'FEZ' : 'FARIA';

  // a caixa
  const caixa = await porta.get(`inboxes/${CAIXA_DA_DEMO}`);
  if (!caixa || Number(caixa.id) !== CAIXA_DA_DEMO) throw new Error(`a caixa ${CAIXA_DA_DEMO} não existe na conta ${CONTA_DA_DEMO}`);
  if (String(caixa.channel_type) !== 'Channel::Api') throw new Error(`a caixa ${CAIXA_DA_DEMO} não é um canal API (${String(caixa.channel_type)}): recuso`);
  const pontePronta = typeof caixa.webhook_url === 'string' && caixa.webhook_url.trim() !== '';
  dizer(pontePronta ? 'caixa 6: a ponte com a Evolution JÁ está ligada → só atualizo atributos; NÃO escrevo mensagem nem crio conversa' : 'caixa 6: sem ponte com a Evolution (webhook vazio) → posso criar conversas com mensagens');

  // definições de atributo e etiquetas que faltam
  const contato = chaves(await porta.get('custom_attribute_definitions', { attribute_model: 'contact_attribute' }));
  const conversa = chaves(await porta.get('custom_attribute_definitions', { attribute_model: 'conversation_attribute' }));
  for (const d of DEFINICOES) {
    if ((d.modelo === 'contact_attribute' ? contato : conversa).has(d.chave)) continue;
    dizer(`${quem}: criar atributo ${d.modelo === 'contact_attribute' ? 'do contato' : 'da conversa'} «${d.chave}»`);
    if (o.aplicar) await porta.post('custom_attribute_definitions', { attribute_key: d.chave, attribute_display_name: d.nome, attribute_display_type: d.tipo, attribute_description: d.descricao, attribute_values: d.valores ?? [], attribute_model: d.modelo });
  }
  const existentes = new Set(lista(await porta.get('labels')).map((l: any) => String(l?.title ?? '')));
  const precisam = [...new Set(PACIENTES.flatMap(etiquetasDoPaciente))];
  for (const e of precisam) {
    if (existentes.has(e)) continue;
    dizer(`${quem}: criar etiqueta «${e}»`);
    if (o.aplicar) await porta.post('labels', { title: e, description: e === ETIQUETA_DA_SEMENTE ? 'Paciente inventado da demonstração: nunca recebe mensagem' : e, color: e === ETIQUETA_DA_SEMENTE ? '#8B8D98' : '#1f93ff', show_on_sidebar: false });
  }

  /** a conversa nasce JÁ marcada (atributo na criação: nenhum evento chega antes da marca), com etiquetas e mensagens (só aqui: a ponte da Evolution ainda não está ligada) */
  const criarConversa = async (p: PacienteDaSemente, contatoId: number, sourceIdDado: string | null, hoje_: string): Promise<void> => {
    let sourceId = sourceIdDado;
    if (!sourceId) {
      const c = await porta.get(`contacts/${contatoId}`);
      sourceId = String((c?.payload ?? c)?.contact_inboxes?.find((x: any) => Number(x?.inbox?.id) === CAIXA_DA_DEMO)?.source_id ?? '') || null;
    }
    if (!sourceId) throw new Error(`o Chatwoot não devolveu o source_id do contato ${identificadorDe(p.n)}`);
    const conv = await porta.post('conversations', { source_id: sourceId, inbox_id: CAIXA_DA_DEMO, contact_id: contatoId, status: 'open', custom_attributes: atributosDaConversa(p, hoje_) });
    const convId = Number(conv?.id);
    if (!Number.isInteger(convId) || convId <= 0) throw new Error(`o Chatwoot não devolveu o id da conversa de ${identificadorDe(p.n)}`);
    await porta.post(`conversations/${convId}/labels`, { labels: etiquetasDoPaciente(p) });
    for (const [lado, texto] of p.conversa) {
      await porta.post(`conversations/${convId}/messages`, { content: texto, message_type: lado === 'p' ? 'incoming' : 'outgoing', private: false });
      rel.mensagens++;
    }
  };

  for (const p of PACIENTES.slice(0, o.limite ?? PACIENTES.length)) {
    const ident = identificadorDe(p.n);
    const achados = lista(await porta.get('contacts/search', { q: ident })).filter((c: any) => String(c?.identifier ?? '') === ident);
    const atributosC = atributosDoContato(p);
    const atributosV = atributosDaConversa(p, hoje);
    let contatoId: number | null = achados[0] ? Number(achados[0].id) : null;
    if (contatoId === null) {
      if (pontePronta) {
        dizer(`${ident}: não existe e a ponte da Evolution está ligada → NÃO crio (criar já com mensagens seria entregue). Rode a semente ANTES de ligar a Evolution.`);
        continue;
      }
      dizer(`${quem}: criar ${ident} · ${p.nome} · ${p.cidade} · etapa ${p.etapa}`);
      rel.criados++;
      if (!o.aplicar) {
        rel.mensagens += p.conversa.length;
        continue;
      }
      const novo = contatoCriado(
        await porta.post('contacts', { inbox_id: CAIXA_DA_DEMO, name: p.nome, identifier: ident, custom_attributes: atributosC, additional_attributes: { city: p.cidade, country: 'Brasil' } }),
      );
      if (!Number.isInteger(novo.id) || novo.id <= 0) throw new Error(`o Chatwoot não devolveu o id do contato ${ident}`);
      await criarConversa(p, novo.id, novo.sourceId, hoje);
      continue;
    }
    // já existe: reancora atributos (datas da agenda) e etiquetas; mensagem NUNCA (só se faltou a conversa inteira e a ponte ainda não existe: sobra de uma rodada que parou no meio)
    const convs = lista(await porta.get(`contacts/${contatoId}/conversations`)).filter((c: any) => Number(c?.inbox_id) === CAIXA_DA_DEMO);
    const convId = convs[0] ? Number(convs[0].id) : null;
    if (!convId && !pontePronta) {
      dizer(`${quem}: completar ${ident} (contato ${contatoId} existe sem conversa) · etapa ${p.etapa}`);
      rel.criados++;
      if (o.aplicar) {
        await porta.put(`contacts/${contatoId}`, { name: p.nome, custom_attributes: atributosC });
        await criarConversa(p, contatoId, null, hoje);
      } else rel.mensagens += p.conversa.length;
      continue;
    }
    dizer(`${quem}: atualizar ${ident} (contato ${contatoId}${convId ? `, conversa ${convId}` : ', sem conversa'}) · etapa ${p.etapa}`);
    rel.atualizados++;
    if (!o.aplicar) continue;
    await porta.put(`contacts/${contatoId}`, { name: p.nome, custom_attributes: atributosC });
    if (convId) {
      await porta.post(`conversations/${convId}/custom_attributes`, { custom_attributes: atributosV });
      await porta.post(`conversations/${convId}/labels`, { labels: etiquetasDoPaciente(p) });
    }
  }
  dizer(`${o.aplicar ? 'feito' : 'simulado'}: ${rel.criados} a criar/criados, ${rel.atualizados} atualizados, ${rel.mensagens} mensagens`);
  return rel;
}

/**
 * Apaga SÓ o que a semente criou: contato com identificador `demo-semente-NN` E atributo `demo_semente` (as conversas dele vão junto). Nada mais. `aplicar: false` só lista.
 */
export async function desfazer(porta: PortaDaSemente, o: { aplicar: boolean; dizer?: (l: string) => void }): Promise<{ apagados: number; linhas: string[] }> {
  conferirConta(porta);
  const linhas: string[] = [];
  const dizer = (l: string): void => {
    linhas.push(l);
    o.dizer?.(l);
  };
  let apagados = 0;
  for (const p of PACIENTES) {
    const ident = identificadorDe(p.n);
    const c = lista(await porta.get('contacts/search', { q: ident })).find((x: any) => String(x?.identifier ?? '') === ident && x?.custom_attributes?.[ATRIBUTO_DA_SEMENTE] === true);
    if (!c) continue;
    dizer(`${o.aplicar ? 'APAGO' : 'APAGARIA'}: ${ident} (contato ${c.id}) e as conversas dele`);
    if (o.aplicar) await porta.del(`contacts/${c.id}`);
    apagados++;
  }
  dizer(`${o.aplicar ? 'apagados' : 'a apagar'}: ${apagados}. Etiquetas e atributos criados pela semente ficam (são do CRM).`);
  return { apagados, linhas };
}

export { PREFIXO_DO_IDENTIFICADOR };
