import http from 'node:http';
import { config } from './config.js';
import { createApp } from './app.js';
import { attachSocket } from './socket.js';
import { db } from './db/knex.js';
import { dbStatus } from './db/status.js';

const server = http.createServer(createApp());
attachSocket(server);

// Primero se escucha (así /api/health responde siempre y el problema se puede diagnosticar)
// y después se aplican las migraciones pendientes, reintentando si la base de datos no responde.
server.listen(config.port, () => {
  console.log(`GenTree API escuchando en http://localhost:${config.port}`);
  migrate();
});

async function migrate(attempt = 1) {
  try {
    const [batch, applied] = await db.migrate.latest();
    dbStatus.state = 'ok';
    dbStatus.error = null;
    dbStatus.migratedAt = new Date().toISOString();
    console.log(applied.length ? `Migraciones aplicadas (lote ${batch}): ${applied.join(', ')}` : 'Base de datos al día');
    if (config.superadminUsernames.length) {
      const promoted = await db('users')
        .whereRaw('lower(username) = ANY(?)', [config.superadminUsernames])
        .whereNot({ role: 'superadmin' })
        .update({ role: 'superadmin', disabled: false });
      if (promoted) console.log(`Superadministradores asignados desde SUPERADMIN_USERNAMES: ${promoted}`);
    }
  } catch (err) {
    dbStatus.state = 'error';
    dbStatus.error = err.message;
    const wait = Math.min(5000 * attempt, 60000);
    console.error(`❌ No se pudo preparar la base de datos (intento ${attempt}): ${err.message}. Reintento en ${wait / 1000} s`);
    setTimeout(() => migrate(attempt + 1), wait);
  }
}

const shutdown = () => {
  server.close(async () => {
    await db.destroy();
    process.exit(0);
  });
};
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
