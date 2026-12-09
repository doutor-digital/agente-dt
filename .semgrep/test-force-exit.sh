# ruleid: agente-test-force-exit
pnpm exec tsx --test --test-force-exit "src/**/*.test.ts"
# ruleid: agente-test-force-exit
  "test": "tsx --test --test-force-exit src/**/*.test.ts",
# ok: agente-test-force-exit
# NUNCA --test-force-exit: ele esconde teste que deixa timer aberto
# ok: agente-test-force-exit
pnpm exec tsx --test --test-concurrency=4 "src/**/*.test.ts"
# ok: agente-test-force-exit
 * a flag `--test-force-exit` escondia o processo pendurado
# ok: agente-test-force-exit
// o que a flag --test-force-exit fazia
