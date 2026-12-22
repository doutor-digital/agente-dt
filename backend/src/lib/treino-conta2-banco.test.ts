/**
 * O banco do preparo do treinamento: o desfazer apaga os avisos `treino:` MESMO quando o usuário 20 já clicou num deles (`crm_avisos_lidos` → `crm_avisos` é ON DELETE RESTRICT em
 * produção), na mesma transação, e não toca em aviso de outro tipo, de outra conta nem nos «lidos» deles.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';

process.env.KOMMO_SUBDOMAIN ??= 'teste';
process.env.KOMMO_ACCESS_TOKEN ??= 'token-de-teste-123';
process.env.OPENAI_API_KEY ??= 'sk-teste-1234567890';
process.env.DATABASE_URL ??= 'postgresql://x:y@127.0.0.1:1/z';
process.env.SESSION_JWT_SECRET ??= 'segredo-de-teste-com-mais-de-32-caracteres-ok';

const { bancoDoTreino } = await import('./treino-conta2-banco.js');

type Aviso = { id: string; contaId: number; chave: string };
type Lido = { avisoId: string; usuarioId: number };

/** Um «Prisma» falso com a MESMA regra de chave estrangeira do banco: apagar aviso que ainda tem «lido» FALHA (RESTRICT), e a transação desfaz tudo se algo falhar. */
function dbFalso(avisos: Aviso[], lidos: Lido[]) {
  const s = { avisos: [...avisos], lidos: [...lidos], transacoes: 0 };
  const casa = (a: Aviso, where: any): boolean => a.contaId === where.contaId && a.chave.startsWith(where.chave.startsWith);
  const db: any = {
    crmAvisoLido: {
      async deleteMany({ where }: any) {
        const ids = new Set(s.avisos.filter((a) => casa(a, where.aviso)).map((a) => a.id));
        const antes = s.lidos.length;
        s.lidos = s.lidos.filter((l) => !ids.has(l.avisoId));
        return { count: antes - s.lidos.length };
      },
    },
    crmAviso: {
      async count({ where }: any) {
        return s.avisos.filter((a) => casa(a, where)).length;
      },
      async createMany() {
        return { count: 0 };
      },
      async deleteMany({ where }: any) {
        const alvo = s.avisos.filter((a) => casa(a, where));
        if (alvo.some((a) => s.lidos.some((l) => l.avisoId === a.id))) throw new Error('violação de chave estrangeira: crm_avisos_lidos_aviso_id_fkey (ON DELETE RESTRICT)');
        s.avisos = s.avisos.filter((a) => !alvo.includes(a));
        return { count: alvo.length };
      },
    },
    async $transaction(fn: (tx: any) => Promise<any>) {
      s.transacoes++;
      const foto = { avisos: [...s.avisos], lidos: [...s.lidos] };
      try {
        return await fn(db);
      } catch (e) {
        s.avisos = foto.avisos;
        s.lidos = foto.lidos;
        throw e;
      }
    },
  };
  return { s, db };
}

const AVISOS: Aviso[] = [
  { id: 'a1', contaId: 2, chave: 'treino:esperando:10' },
  { id: 'a2', contaId: 2, chave: 'treino:nao_enviada:11' },
  { id: 'a3', contaId: 2, chave: 'esperando:12:1700000000' }, // aviso de verdade da varredura: NÃO é do treino
  { id: 'a4', contaId: 1, chave: 'treino:esperando:99' }, // outra conta
];

test('o próprio banco falso é fiel: apagar o aviso sem apagar o «lido» falha (RESTRICT)', async () => {
  const { db } = dbFalso(AVISOS, [{ avisoId: 'a1', usuarioId: 20 }]);
  await assert.rejects(() => db.crmAviso.deleteMany({ where: { contaId: 2, chave: { startsWith: 'treino:' } } }), /RESTRICT/);
});

test('apagarAvisos: aviso que o usuário 20 já leu é apagado junto com o «lido», na mesma transação', async () => {
  const { s, db } = dbFalso(AVISOS, [{ avisoId: 'a1', usuarioId: 20 }, { avisoId: 'a2', usuarioId: 20 }, { avisoId: 'a2', usuarioId: 7 }]);
  const banco = bancoDoTreino(db);
  assert.equal(await banco.contarAvisos(2), 2);
  const n = await banco.apagarAvisos(2);
  assert.equal(n, 2);
  assert.equal(s.transacoes, 1);
  assert.deepEqual(s.avisos.map((a) => a.id).sort(), ['a3', 'a4']);
  assert.deepEqual(s.lidos, [], 'os «lidos» dos avisos do treino saíram junto');
});

test('apagarAvisos: o que não é do treino (outra chave, outra conta) e os «lidos» deles ficam', async () => {
  const lidos = [{ avisoId: 'a3', usuarioId: 5 }, { avisoId: 'a4', usuarioId: 5 }, { avisoId: 'a1', usuarioId: 20 }];
  const { s, db } = dbFalso(AVISOS, lidos);
  await bancoDoTreino(db).apagarAvisos(2);
  assert.deepEqual(s.lidos, [{ avisoId: 'a3', usuarioId: 5 }, { avisoId: 'a4', usuarioId: 5 }]);
  assert.deepEqual(s.avisos.map((a) => a.id).sort(), ['a3', 'a4']);
});

test('apagarAvisos: se a apagada dos avisos falhar, os «lidos» voltam (nada fica pela metade)', async () => {
  const { s, db } = dbFalso(AVISOS, [{ avisoId: 'a1', usuarioId: 20 }]);
  const original = db.crmAviso.deleteMany;
  db.crmAviso.deleteMany = async () => {
    throw new Error('banco caiu');
  };
  await assert.rejects(() => bancoDoTreino(db).apagarAvisos(2), /banco caiu/);
  assert.deepEqual(s.lidos, [{ avisoId: 'a1', usuarioId: 20 }]);
  assert.equal(s.avisos.length, 4);
  db.crmAviso.deleteMany = original;
});

test('apagarAvisos sem nenhum aviso do treino: zero, sem erro', async () => {
  const { db } = dbFalso([AVISOS[2]!], []);
  assert.equal(await bancoDoTreino(db).apagarAvisos(2), 0);
});
