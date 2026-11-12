import { db } from './db/knex.js';

let io = null;

export const setIo = (instance) => {
  io = instance;
};

export const userRoom = (userId) => `user:${userId}`;

export function emitToUser(userId, event, payload) {
  io?.to(userRoom(userId)).emit(event, payload);
}

/** Notifica a todos los miembros de un árbol (salvo a quien hizo el cambio) que ha cambiado. */
export async function emitTreeChanged(treeId, actorId) {
  if (!io) return;
  const tree = await db('trees').where({ id: treeId }).first('owner_id');
  if (!tree) return;
  const shares = await db('tree_shares').where({ tree_id: treeId }).pluck('user_id');
  for (const uid of [tree.owner_id, ...shares]) {
    if (uid !== actorId) emitToUser(uid, 'tree:changed', { treeId });
  }
}
