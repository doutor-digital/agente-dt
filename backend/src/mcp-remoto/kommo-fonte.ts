/**
 * A `FonteKommo` de uma conta: as leituras do conector sobre um cliente do Kommo. Mora aqui (e não dentro de `producao.ts`) para o teste
 * montar a MESMA fonte com um Kommo falso e provar o que ela faz com o freio global.
 *
 * Duas fontes por conta:
 *  - `fonte`: cliente COMUM. Um 429/403 dele empurra o `kommoNextSlot` e segura a Sofia de todas as unidades por 30–60 s (é o que o conector quer
 *    para as ferramentas que a Sofia também usa);
 *  - `fonteDePainel`: cliente SEM FREIO (`createKommoClientSemFreio`, o mesmo da página /ia). Para leitura de tela (aba Resultados): nenhum erro dela
 *    pode congelar o Kommo da Sofia. As chamadas continuam na mesma fila de 180 ms.
 */
import type { KommoClient } from '../services/kommo.service.js';
import { historicoOficial } from '../services/kommo-talks.service.js';
import type { FonteKommo } from './kommo.js';

export function fonteDoKommo(cliente: KommoClient, daEntrada: KommoClient): FonteKommo {
  return {
    leadsNaJanela: (campo, de, ate, maxPaginas) => cliente.listLeadsNaJanela(campo, de, ate, maxPaginas, true),
    telefonesDosContatos: (ids) => cliente.telefonesDosContatos(ids),
    funis: () => cliente.listPipelines(),
    lead: (id) => cliente.getLead(id),
    leadsPorTelefone: (tel) => cliente.listLeadsPorTelefone(tel, 50),
    usuarios: () => cliente.listUsers(),
    conversa: (leadId, limite, periodo) => historicoOficial(cliente, leadId, limite, periodo),
    notas: (leadId, limite, periodo) => cliente.listarNotasDoLead(leadId, limite, periodo),
    entrada: (de, ate, maxPaginas) => daEntrada.lerEntrada(de, ate, maxPaginas),
    subdominio: cliente.subdomain,
  };
}
