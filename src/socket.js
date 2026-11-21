import { Server } from 'socket.io';
import { config } from './config.js';
import { db } from './db/knex.js';
import { verifyToken } from './utils/token.js';
import { setIo, userRoom } from './realtime.js';

export function attachSocket(httpServer) {
  const io = new Server(httpServer, { cors: { origin: config.clientUrls } });

  io.use(async (socket, next) => {
    try {
      const { sub } = verifyToken(socket.handshake.auth?.token);
      const user = await db('users').where({ id: sub }).first('id', 'disabled');
      if (!user || user.disabled) throw new Error('usuario no encontrado o desactivado');
      socket.data.userId = user.id;
      next();
    } catch {
      next(new Error('No autenticado'));
    }
  });

  io.on('connection', (socket) => {
    const { userId } = socket.data;
    socket.join(userRoom(userId));

    // Indicador de "escribiendo..."
    socket.on('typing', (payload) => {
      if (payload?.to && typeof payload.to === 'string') {
        io.to(userRoom(payload.to)).emit('typing', { from: userId });
      }
    });
  });

  setIo(io);
  return io;
}
