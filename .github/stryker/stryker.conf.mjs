// Configuração do Stryker para o mutacao.yml. Lida DENTRO de backend/ (o diretório de trabalho do job), um módulo por vez, pelas variáveis:
//   MUT_ARQUIVO  o arquivo a mutar            (ex.: src/lib/dedup-cache.ts)
//   MUT_TESTES   os testes que o cobrem        (ex.: "src/lib/dedup-cache*.test.ts")
// `testRunner: command`: roda `tsx --test <testes>` uma vez por mutante e olha só o código de saída (0 = o mutante SOBREVIVEU; ≠0 = foi morto).
// Sem análise de cobertura (o runner de comando não a tem): todo mutante roda todos os testes listados. Nada vai ao package.json nem ao lockfile.
const arquivo = process.env.MUT_ARQUIVO;
const testes = process.env.MUT_TESTES;
if (!arquivo || !testes) throw new Error('Faltam MUT_ARQUIVO e MUT_TESTES');

export default {
  mutate: [arquivo],
  testRunner: 'command',
  commandRunner: {
    // o tsx do próprio backend (node_modules é ligado por symlink dentro da cópia de trabalho do Stryker); NUNCA --test-force-exit
    command: `./node_modules/.bin/tsx --test --test-concurrency=1 ${testes}`,
  },
  coverageAnalysis: 'off',
  concurrency: 3,
  // um mutante pode virar laço infinito (ex.: condição de parada trocada): o tempo máximo por mutante evita travar a rodada
  timeoutMS: 60000,
  dryRunTimeoutMinutes: 10,
  reporters: ['clear-text', 'json', 'html'],
  clearTextReporter: { allowColor: false, logTests: false, maxTestsToLog: 0 },
  jsonReporter: { fileName: 'reports/mutation/mutation.json' },
  htmlReporter: { fileName: 'reports/mutation/mutation.html' },
  tempDirName: '.stryker-tmp',
  cleanTempDir: true,
  // sem nota mínima por enquanto: primeiro medir
  thresholds: { high: 90, low: 70, break: null },
};
