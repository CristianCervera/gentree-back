import { db } from '../db/knex.js';
import { badRequest, notFound } from '../utils/httpError.js';

/**
 * Árboles combinados: un árbol puede incluir otros árboles («fuentes»).
 * - El ámbito de un árbol son él mismo y sus fuentes directas (no se anidan: de una fuente solo se
 *   toman sus propias personas y relaciones, no las de los árboles que a su vez combine).
 * - Cada usuario solo ve las fuentes a las que tiene acceso; así combinar un árbol y compartir el
 *   resultado no enseña a nadie una familia que no le han compartido.
 */
export const MAX_SOURCES = 10;

export const sourceIdsOf = (trx, treeId) =>
  trx('tree_sources').where({ tree_id: treeId }).orderBy('created_at').pluck('source_tree_id');

/** Ámbito completo (para validar las reglas del árbol): el árbol y todas sus fuentes. */
export async function scopeOf(trx, treeId) {
  return [treeId, ...(await sourceIdsOf(trx, treeId))];
}

/** Rol del usuario en un árbol, o null si no tiene acceso (no lanza errores). */
export async function roleIn(trx, tree, user) {
  if (tree.owner_id === user.id) return 'owner';
  const share = await trx('tree_shares').where({ tree_id: tree.id, user_id: user.id }).first();
  if (share) return share.role;
  return user.role === 'admin' || user.role === 'superadmin' ? 'viewer' : null;
}

/** Fuentes de un árbol con la información que ve este usuario (las que no puede ver, sin datos). */
export async function sourcesFor(trx, treeId, user) {
  const rows = await trx('tree_sources as s')
    .join('trees as t', 't.id', 's.source_tree_id')
    .join('users as u', 'u.id', 't.owner_id')
    .where('s.tree_id', treeId)
    .orderBy('s.created_at')
    .select('t.*', 'u.display_name as owner_display_name', 's.created_at as added_at');
  const out = [];
  for (const t of rows) {
    const role = await roleIn(trx, t, user);
    out.push({ tree: t, accessible: Boolean(role) });
  }
  return out;
}

/** Ámbito visible para el usuario: el árbol y las fuentes a las que tiene acceso. */
export async function visibleScope(trx, treeId, user) {
  const sources = await sourcesFor(trx, treeId, user);
  return [treeId, ...sources.filter((s) => s.accessible).map((s) => s.tree.id)];
}

/**
 * Persona visible desde el árbol (suya o de una fuente que el usuario puede ver), o 404.
 */
export async function getPersonInScope(trx, scope, personId) {
  const person = await trx('persons').where({ id: personId }).whereIn('tree_id', scope).first();
  if (!person) throw notFound('Persona no encontrada en este árbol');
  return person;
}

/**
 * Persona propia del árbol para editarla o borrarla. Si viene de un árbol combinado, se explica
 * que hay que hacerlo en su árbol (así el cambio se ve en todos los árboles que la incluyen).
 */
export async function getOwnPerson(trx, treeId, personId, scope) {
  const person = await trx('persons').where({ id: personId }).whereIn('tree_id', scope).first();
  if (!person) throw notFound('Persona no encontrada en este árbol');
  if (person.tree_id !== treeId) throw badRequest('Esta persona viene de otro árbol: edítala desde su árbol');
  return person;
}
