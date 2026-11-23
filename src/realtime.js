import { db } from './db/knex.js';

let io = null;

export const setIo = (instance) => {
  io = instance;
};

export const userRoom = (userId) => `user:${userId}`;

export function emitToUser(userId, event, payload) {
  io?.to(userRoom(userId)).emit(event, payload);
}

/**
 * Notifica a todos los miembros de un árbol (salvo a quien hizo el cambio) que ha cambiado.
 * También a los de los árboles que lo combinan: así se actualizan al momento.
 */
export async function emitTreeChanged(treeId, actorId) {
  if (!io) return;
  const composites = await db('tree_sources').where({ source_tree_id: treeId }).pluck('tree_id');
  for (const id of [treeId, ...composites]) {
    const tree = await db('trees').where({ id }).first('owner_id');
    if (!tree) continue;
    const shares = await db('tree_shares').where({ tree_id: id }).pluck('user_id');
    for (const uid of [tree.owner_id, ...shares]) {
      if (uid !== actorId) emitToUser(uid, 'tree:changed', { treeId: id });
    }
  }
}
