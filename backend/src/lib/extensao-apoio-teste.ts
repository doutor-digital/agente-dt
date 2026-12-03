/** Só para os testes da extensão: armazém de tokens em memória e um Chatwoot de mentira. */
import type { ArmazemDeTokens, LinhaDoToken } from './extensao-token.js';
import type { ConversaCw, ContatoCw, PortaDoCrm } from './extensao-conversa.js';

export function armazemEmMemoria(): ArmazemDeTokens & { linhas: LinhaDoToken[] } {
  const linhas: LinhaDoToken[] = [];
  let n = 0;
  return {
    linhas,
    async criar(l) {
      const nova: LinhaDoToken = { ...l, id: `t${++n}`, criadoEm: l.criadoEm, ultimoUsoEm: null, revogadoEm: null };
      linhas.push(nova);
      return nova;
    },
    async porHash(hash) {
      return linhas.find((l) => l.tokenHash === hash) ?? null;
    },
    async tocar(id, quando) {
      const l = linhas.find((x) => x.id === id);
      if (l) l.ultimoUsoEm = quando;
    },
    async revogar(id, quando) {
      const l = linhas.find((x) => x.id === id && !x.revogadoEm);
      if (!l) return false;
      l.revogadoEm = quando;
      return true;
    },
    async revogarDoEmail(email, unitId, quando) {
      let c = 0;
      for (const l of linhas) if (!l.revogadoEm && l.email === email && (!unitId || l.unitId === unitId)) { l.revogadoEm = quando; c++; }
      return c;
    },
    async revogarDaUnidade(unitId, quando) {
      let c = 0;
      for (const l of linhas) if (!l.revogadoEm && l.unitId === unitId) { l.revogadoEm = quando; c++; }
      return c;
    },
    async ativos(unitId) {
      return linhas.filter((l) => !l.revogadoEm && (!unitId || l.unitId === unitId)).map(({ tokenHash: _h, ...resto }) => resto);
    },
  };
}

export function crmDeMentira(contatos: Array<ContatoCw & { conversas: ConversaCw[] }>): PortaDoCrm & { chamadas: string[] } {
  const chamadas: string[] = [];
  const todas = contatos.flatMap((c) => c.conversas);
  return {
    chamadas,
    async buscarContatos(termo) {
      chamadas.push(`busca:${termo}`);
      const d = termo.replace(/\D/g, '');
      return contatos.filter((c) => (d.length >= 6 ? String(c.phone_number ?? '').replace(/\D/g, '').includes(d) : String(c.name ?? '').toLowerCase().includes(termo.toLowerCase()))).map(({ conversas: _c, ...resto }) => resto);
    },
    async conversasDoContato(id) {
      chamadas.push(`conversas:${id}`);
      return contatos.find((c) => c.id === id)?.conversas ?? [];
    },
    async conversa(id) {
      chamadas.push(`conversa:${id}`);
      return todas.find((c) => c.id === id) ?? null;
    },
  };
}
