/**
 * As linhas de PREÇO do `units.source_produtos` de Salto e Tatuí, copiadas do banco de produção em 08/12/2026 (só leitura), sem mudar uma letra.
 * Existem porque o #643 foi testado com um texto inventado («R$ 350 no dia, ou R$ 250 com pagamento antecipado») e errou o valor com o texto real.
 * Se o texto de produção mudar, atualize aqui junto: o teste de `precos-da-confirmacao` é a prova de que o leitor entende as fichas de verdade.
 */
export const PRECOS_TATUI = String.raw`- R$ 250,00 pagando no dia, na clínica: \[FORMAS DE PAGAMENTO NO DIA, ex.: dinheiro, Pix, cartão de débito ou crédito\].
- R$ 200,00 pagando antecipado: Pix ou link de pagamento (débito ou crédito). Quem envia a chave Pix e o link é a secretária, nunca a IA.
- Quem não quiser pagar antes pode agendar e pagar R$ 250,00 no dia.
"A consulta com o nosso especialista está R$ 250,00 no dia. Para pagamento antecipado, consigo uma condição especial: R$ 200,00, por Pix ou link de pagamento no cartão."\
Sempre "no dia" e "antecipado". Nunca "à vista" nem "preço do Pix": o paciente não pode achar que a consulta custa R$ 200,00 em qualquer caso.
CONVÊNIO: a clínica é particular e não atende pelo convênio. \[CONDIÇÃO PARA CONVENIADO? ex.: Para quem tem plano de saúde, a consulta sai por R$ \__\_ — ou apague esta frase.\] SÓ fale de convênio se o paciente perguntar.`;

export const PRECOS_SALTO = String.raw`- R$ 250,00 pagando no dia, na clínica (dinheiro, Pix, cartão de débito ou de crédito).
- R$ 200,00 pagando antes: por Pix ou por link de pagamento (débito ou crédito). Quem não paga antes pode pagar os R$ 250,00 no dia.
- R$ 150,00 para conveniados — é uma condição especial (a clínica é particular e não trabalha com convênio, mas oferece esse valor a quem tem convênio).
Frase do valor: "A consulta de avaliação com a doutora que é especialista em coluna está R$ 250,00 no dia. Para pagamentos antecipados, consigo uma condição especial e esse valor fica R$ 200,00, pagos por Pix ou por link de pagamento." Nunca dizer "preço do Pix" nem "à vista".`;
