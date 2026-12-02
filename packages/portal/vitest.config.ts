import { defineConfig } from 'vitest/config'

export default defineConfig({
  test: {
    globals: true,
    environment: 'node',
    include: ['tests/**/*.test.ts'],
    // bcrypt (Kostenfaktor 12) ist in reinem JavaScript langsam; auf einer ausgelasteten CI-Maschine reichen die
    // Standard-5-Sekunden für Tests mit mehreren Passwort-Hashes nicht (so geschehen). Großzügig, damit nichts flackert.
    testTimeout: 30_000,
    // Integrationstests brauchen ein echtes PostgreSQL → eigener Lauf via test:integration
    exclude: ['**/node_modules/**', 'tests/integration/**'],
  },
})
