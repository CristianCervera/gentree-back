import { db } from '../db/knex.js';

/**
 * Historial de cambios de los árboles.
 * Acciones: tree.created, tree.renamed, tree.description, tree.root,
 * person.added, person.updated, person.deleted,
 * relationship.added, relationship.updated, relationship.removed,
 * share.added, share.removed, share.left, invite.created, invite.revoked, invite.accepted,
 * source.added, source.removed, layout.reset.
 */

/** Nombre completo de una persona tal como está guardada («Ana López Vidal»). */
export const personName = (p) => (p ? [p.name, p.first_surname, p.second_surname].filter(Boolean).join(' ') : '');

/** Datos mínimos de una persona para el historial: id y nombre en ese momento. */
export const personRef = (p) => (p ? { id: p.id, name: personName(p) } : null);

/**
 * Apunta una acción en el historial. Se llama después de guardar el cambio (fuera de la transacción)
 * y nunca hace fallar la petición: si no se puede guardar, solo se pierde la entrada del historial.
 */
export async function logActivity(treeId, userId, action, data = {}) {
  try {
    await db('tree_activity').insert({ tree_id: treeId, user_id: userId, action, data: JSON.stringify(data) });
  } catch (e) {
    console.error('No se pudo guardar el historial:', e.message);
  }
}

/** Personas por id (para nombrar a las de una relación). */
export async function personsById(trx, ids) {
  const rows = ids.length ? await (trx || db)('persons').whereIn('id', [...new Set(ids)]) : [];
  return new Map(rows.map((p) => [p.id, p]));
}

/** Datos de una relación para el historial: tipo, las dos personas y, si es pareja, su estado. */
export async function relationshipRef(trx, rel) {
  const byId = await personsById(trx, [rel.person_a_id, rel.person_b_id]);
  return {
    type: rel.type,
    a: personRef(byId.get(rel.person_a_id)),
    b: personRef(byId.get(rel.person_b_id)),
  };
}
