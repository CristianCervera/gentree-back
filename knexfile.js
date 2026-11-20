import { config } from './src/config.js';

export default {
  client: 'pg',
  connection: {
    connectionString: config.databaseUrl,
    // Falla rápido si la base de datos no responde (p. ej. Neon suspendido) en vez de colgarse
    connectionTimeoutMillis: 15000,
    statement_timeout: 30000,
  },
  migrations: { directory: './src/db/migrations', loadExtensions: ['.js'] },
  pool: { min: 0, max: 10 },
  acquireConnectionTimeout: 20000,
};
