import { db } from '../db/knex.js';
import { forbidden, notFound } from '../utils/httpError.js';

const LEVEL = { viewer: 1, editor: 2, owner: 3 };

/**
 * Devuelve el árbol y el rol del usuario sobre él.
 * Lanza 404 si no existe o el usuario no tiene acceso (no revelamos árboles ajenos).
 */
export async function getTreeAccess(treeId, userOrId, minRole = 'viewer') {
  const userId = typeof userOrId === 'object' ? userOrId.id : userOrId;
  const userRole = typeof userOrId === 'object' ? userOrId.role : null;
  const tree = await db('trees').where({ id: treeId }).first();
  if (!tree) throw notFound('Árbol no encontrado');

  let role = null;
  if (tree.owner_id === userId) role = 'owner';
  else {
    const share = await db('tree_shares').where({ tree_id: treeId, user_id: userId }).first();
    role = share?.role ?? null;
    // La administración puede ver cualquier árbol, siempre en solo lectura
    if (!role && (userRole === 'admin' || userRole === 'superadmin')) role = 'viewer';
  }
  if (!role) throw notFound('Árbol no encontrado');
  if (LEVEL[role] < LEVEL[minRole]) {
    throw forbidden(minRole === 'owner' ? 'Solo el propietario puede hacer esto' : 'No tienes permiso de edición en este árbol');
  }
  return { tree, role };
}
