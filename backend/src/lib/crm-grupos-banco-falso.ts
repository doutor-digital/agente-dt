/** Só para os testes dos Grupos do CRM: o banco em memória, com a mesma interface (`BancoDosGrupos`). Nada de rede, nada de Prisma. */
import type { BancoDosGrupos, FotoGravada, GrupoGravado, MensagemGravada, MidiaGravada } from './crm-grupos-banco.js';
import type { MensagemDeGrupo } from './crm-grupos-mensagem.js';

export function bancoFalso(): BancoDosGrupos & { _grupos: GrupoGravado[]; _msgs: Array<MensagemGravada & { contaId: number; unidade: string }>; _fotos: Map<string, FotoGravada>; _leituras: Map<string, Date>; _midias: Map<string, MidiaGravada>; chamadas: string[] } {
  const grupos: GrupoGravado[] = [];
  const msgs: Array<MensagemGravada & { contaId: number; unidade: string }> = [];
  const fotos = new Map<string, FotoGravada>();
  const leituras = new Map<string, Date>();
  const midias = new Map<string, MidiaGravada>();
  const chamadas: string[] = [];
  const nova = (m: MensagemDeGrupo, contaId: number, unidade: string) => ({ ...m, porUsuarioId: null, porNome: null, origem: 'whatsapp' as const, contaId, unidade });
  return {
    _grupos: grupos, _msgs: msgs, _fotos: fotos, _leituras: leituras, _midias: midias, chamadas,
    async grupos(conta, unidade) { chamadas.push('grupos'); return grupos.filter((g) => g.contaId === conta && g.unidade === unidade); },
    async todosLigados() { chamadas.push('todosLigados'); return grupos.filter((g) => g.ligado).map((g) => ({ contaId: g.contaId, unidade: g.unidade, jid: g.jid })); },
    async salvarGrupo(g, mudanca) {
      let x = grupos.find((y) => y.contaId === g.contaId && y.unidade === g.unidade && y.jid === g.jid);
      if (!x) { x = { ...g, ligado: false, ligadoPor: null, ligadoEm: null, importadoEm: null }; grupos.push(x); }
      x.nome = g.nome; x.participantes = g.participantes;
      if (mudanca) { x.ligado = mudanca.ligado; if (mudanca.ligado) { x.ligadoPor = mudanca.por; x.ligadoEm = mudanca.agora; } }
      return { ...x };
    },
    async marcarImportado(conta, unidade, jid, agora) { const x = grupos.find((y) => y.contaId === conta && y.unidade === unidade && y.jid === jid); if (x) x.importadoEm = agora; },
    async gravarMensagens(conta, unidade, linhas) {
      let n = 0;
      for (const m of linhas) { if (msgs.some((x) => x.contaId === conta && x.unidade === unidade && x.grupoJid === m.grupoJid && x.waId === m.waId)) continue; msgs.push(nova(m, conta, unidade)); n++; }
      return n;
    },
    async gravarEnviada(conta, unidade, linha, quem) {
      const x = msgs.find((y) => y.contaId === conta && y.unidade === unidade && y.grupoJid === linha.grupoJid && y.waId === linha.waId);
      if (x) { x.porUsuarioId = quem.id; x.porNome = quem.nome; x.origem = 'crm'; return; }
      msgs.push({ ...nova(linha, conta, unidade), porUsuarioId: quem.id, porNome: quem.nome, origem: 'crm' });
    },
    async mensagens(conta, unidade, jid, o) {
      let l = msgs.filter((m) => m.contaId === conta && m.unidade === unidade && m.grupoJid === jid);
      if (o.antes) l = l.filter((m) => m.enviadaEm <= o.antes!);
      if (o.depois) l = l.filter((m) => m.enviadaEm > o.depois!);
      l = l.sort((a, b) => b.enviadaEm.getTime() - a.enviadaEm.getTime());
      if (o.depois && !o.antes) l = l.reverse();
      return l.slice(0, o.limite).sort((a, b) => a.enviadaEm.getTime() - b.enviadaEm.getTime());
    },
    async ultimaPorGrupo(conta, unidade, jids) {
      const r = new Map<string, MensagemGravada>();
      for (const j of jids) { const l = msgs.filter((m) => m.contaId === conta && m.unidade === unidade && m.grupoJid === j).sort((a, b) => b.enviadaEm.getTime() - a.enviadaEm.getTime()); if (l[0]) r.set(j, l[0]); }
      return r;
    },
    async ultimaEnviadaEm(conta, unidade, jid) { const l = msgs.filter((m) => m.contaId === conta && m.unidade === unidade && m.grupoJid === jid).sort((a, b) => b.enviadaEm.getTime() - a.enviadaEm.getTime()); return l[0]?.enviadaEm ?? null; },
    async naoLidas(conta, unidade, usuarioId) {
      const r = new Map<string, number>();
      for (const g of grupos.filter((y) => y.contaId === conta && y.unidade === unidade && y.ligado)) {
        const base = leituras.get(`${conta}|${unidade}|${usuarioId}|${g.jid}`) ?? g.ligadoEm ?? new Date(0);
        const n = msgs.filter((m) => m.contaId === conta && m.unidade === unidade && m.grupoJid === g.jid && !m.deMim && m.enviadaEm > base).length;
        if (n) r.set(g.jid, n);
      }
      return r;
    },
    async marcarLida(conta, unidade, usuarioId, jid, ate) { const k = `${conta}|${unidade}|${usuarioId}|${jid}`; const a = leituras.get(k); if (!a || a < ate) leituras.set(k, ate); },
    async foto(conta, chave) { return fotos.get(`${conta}|${chave}`) ?? null; },
    async fotosComBytes(conta, chaves) { return new Set(chaves.filter((c) => fotos.get(`${conta}|${c}`)?.estado === 'ok')); },
    async gravarFoto(conta, chave, f) { fotos.set(`${conta}|${chave}`, f); },
    async autoresSemFoto(conta, unidade, agora, venceSem, venceFalha, limite) {
      const chaves = new Set(msgs.filter((m) => m.contaId === conta && m.unidade === unidade && !m.deMim && m.autorChave && !m.autorChave.startsWith('lid:') && grupos.some((g) => g.jid === m.grupoJid && g.ligado)).map((m) => `p:${m.autorChave}`));
      return [...chaves].filter((c) => { const f = fotos.get(`${conta}|${c}`); return !f || (f.estado === 'sem' && agora.getTime() - f.consultadaEm.getTime() > venceSem) || (f.estado === 'falha' && agora.getTime() - f.consultadaEm.getTime() > venceFalha); }).slice(0, limite);
    },
    async midia(conta, unidade, jid, waId) { return midias.get(`${conta}|${unidade}|${jid}|${waId}`) ?? null; },
    async gravarMidia(conta, unidade, jid, waId, m) { midias.set(`${conta}|${unidade}|${jid}|${waId}`, m); },
    async mensagem(conta, unidade, jid, waId) { return msgs.find((m) => m.contaId === conta && m.unidade === unidade && m.grupoJid === jid && m.waId === waId) ?? null; },
  };
}
