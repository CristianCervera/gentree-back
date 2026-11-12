import http from 'node:http';
import { config } from './config.js';
import { createApp } from './app.js';
import { attachSocket } from './socket.js';
import { db } from './db/knex.js';

const server = http.createServer(createApp());
attachSocket(server);

server.listen(config.port, () => {
  console.log(`GenTree API escuchando en http://localhost:${config.port}`);
});

const shutdown = () => {
  server.close(async () => {
    await db.destroy();
    process.exit(0);
  });
};
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
