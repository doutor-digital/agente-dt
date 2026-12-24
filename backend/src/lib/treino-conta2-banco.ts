/**
 * O banco do agente para o preparo do login de treinamento (`treino-conta2.ts`): leitura e escrita só nas linhas do preparo (a unidade de demonstração, a chave do 📅, os avisos
 * `treino:` da conta 2). Fica em lib, e não no script, para o teste poder trocar o cliente do banco (o script roda `main()` ao ser importado).
 *
 * `crm_avisos_lidos` aponta para `crm_avisos` com `ON DELETE RESTRICT` (conferido em produção): se o usuário 20 clicou num aviso, apagar o aviso sozinho falha. Por isso o apagar leva
 * os «lidos» desses avisos ANTES, na MESMA transação: ou apaga tudo, ou nada.
 */
import { PREFIXO_DA_CHAVE, type BancoDoTreino } from './treino-conta2.js';

/** O pedaço do cliente do Prisma que o preparo usa (o teste passa um falso; o script passa `prisma`). */
export interface DbDoTreino {
  unit: { findUnique(a: any): Promise<any>; update(a: any): Promise<any> };
  unitAutomacao: { findUnique(a: any): Promise<any>; create(a: any): Promise<any>; delete(a: any): Promise<any> };
  crmAviso: { count(a: any): Promise<number>; createMany(a: any): Promise<{ count: number }>; deleteMany(a: any): Promise<{ count: number }> };
  crmAvisoLido: { deleteMany(a: any): Promise<{ count: number }> };
  $transaction<T>(fn: (tx: DbDoTreino) => Promise<T>): Promise<T>;
}

export function bancoDoTreino(db: DbDoTreino): BancoDoTreino {
  return {
    async unidade(slugs) {
      for (const slug of slugs) {
        const u = await db.unit.findUnique({ where: { slug }, select: { id: true, slug: true, isActive: true } });
        if (u) return { id: u.id, slug: u.slug, ativa: u.isActive };
      }
      return null;
    },
    async definirAtiva(unitId, ativa) {
      await db.unit.update({ where: { id: unitId }, data: { isActive: ativa } });
    },
    async estadoDaAutomacao(unitId, automacao) {
      const l = await db.unitAutomacao.findUnique({ where: { unitId_automacao: { unitId, automacao } }, select: { estado: true, atualizadoPor: true } });
      return l ? { estado: l.estado, atualizadoPor: l.atualizadoPor } : null;
    },
    async gravarEstado(unitId, automacao, estado, por) {
      await db.unitAutomacao.create({ data: { unitId, automacao, estado, atualizadoPor: por } });
    },
    async apagarEstado(unitId, automacao) {
      await db.unitAutomacao.delete({ where: { unitId_automacao: { unitId, automacao } } });
    },
    contarAvisos: (conta) => db.crmAviso.count({ where: { contaId: conta, chave: { startsWith: PREFIXO_DA_CHAVE } } }),
    async criarAvisos(conta, avisos) {
      const r = await db.crmAviso.createMany({
        data: avisos.map((a) => ({
          contaId: conta, caixaId: a.caixaId, conversaId: a.conversaId, atribuidoId: null, tipo: a.tipo, grupo: a.grupo, alcance: a.alcance, urgente: a.urgente,
          titulo: a.titulo, texto: a.texto, contatoNome: a.contatoNome, chave: a.chave, ocorridoEm: a.ocorridoEm,
        })),
        skipDuplicates: true,
      });
      return r.count;
    },
    apagarAvisos(conta) {
      return db.$transaction(async (tx) => {
        await tx.crmAvisoLido.deleteMany({ where: { aviso: { contaId: conta, chave: { startsWith: PREFIXO_DA_CHAVE } } } });
        return (await tx.crmAviso.deleteMany({ where: { contaId: conta, chave: { startsWith: PREFIXO_DA_CHAVE } } })).count;
      });
    },
  };
}
