import { badRequest, conflict, notFound } from '../utils/httpError.js';

/** Obtiene una persona de un árbol concreto o lanza 404. */
export async function getPersonInTree(trx, treeId, personId) {
  const person = await trx('persons').where({ id: personId, tree_id: treeId }).first();
  if (!person) throw notFound('Persona no encontrada en este árbol');
  return person;
}

export const parentsOf = (trx, personId) =>
  trx('relationships').where({ type: 'parent', person_b_id: personId }).pluck('person_a_id');

/** ¿Es `candidateId` descendiente de `ancestorId`? (recorre las relaciones del árbol en memoria) */
async function isDescendant(trx, treeId, ancestorId, candidateId) {
  const rows = await trx('relationships').where({ tree_id: treeId, type: 'parent' }).select('person_a_id', 'person_b_id');
  const children = new Map();
  for (const r of rows) {
    if (!children.has(r.person_a_id)) children.set(r.person_a_id, []);
    children.get(r.person_a_id).push(r.person_b_id);
  }
  const stack = [ancestorId];
  const seen = new Set();
  while (stack.length) {
    const id = stack.pop();
    if (id === candidateId) return true;
    if (seen.has(id)) continue;
    seen.add(id);
    stack.push(...(children.get(id) || []));
  }
  return false;
}

/** Crea la relación "parentId es progenitor de childId" validando las reglas del árbol. */
export async function addParent(trx, treeId, parentId, childId) {
  if (parentId === childId) throw badRequest('Una persona no puede ser su propio progenitor');
  const parents = await parentsOf(trx, childId);
  if (parents.includes(parentId)) throw conflict('Esa relación ya existe');
  if (parents.length >= 2) throw badRequest('Esta persona ya tiene dos progenitores');
  if (await isDescendant(trx, treeId, childId, parentId)) {
    throw badRequest('Relación imposible: un descendiente no puede ser también antepasado');
  }
  const [rel] = await trx('relationships')
    .insert({ tree_id: treeId, type: 'parent', person_a_id: parentId, person_b_id: childId })
    .returning('*');
  return rel;
}

/** Crea una relación de pareja entre dos personas. */
export async function addPartner(trx, treeId, aId, bId) {
  if (aId === bId) throw badRequest('Una persona no puede ser pareja de sí misma');
  const [a, b] = [aId, bId].sort();
  const exists = await trx('relationships').where({ type: 'partner', person_a_id: a, person_b_id: b }).first();
  if (exists) throw conflict('Esa relación ya existe');
  const direct = await trx('relationships')
    .where({ type: 'parent' })
    .andWhere((q) => q.where({ person_a_id: a, person_b_id: b }).orWhere({ person_a_id: b, person_b_id: a }))
    .first();
  if (direct) throw badRequest('Un progenitor y su hijo/a no pueden ser pareja');
  const [rel] = await trx('relationships')
    .insert({ tree_id: treeId, type: 'partner', person_a_id: a, person_b_id: b })
    .returning('*');
  return rel;
}

/**
 * Relaciona una persona recién creada (`newId`) con una existente (`relativeId`).
 * relation: 'parent' | 'child' | 'partner' | 'sibling'  (lo que la nueva persona ES de la existente)
 */
export async function linkNewPerson(trx, treeId, newId, relation, relativeId, { otherParentId } = {}) {
  await getPersonInTree(trx, treeId, relativeId);
  switch (relation) {
    case 'parent':
      return [await addParent(trx, treeId, newId, relativeId)];
    case 'child': {
      const rels = [await addParent(trx, treeId, relativeId, newId)];
      if (otherParentId) {
        await getPersonInTree(trx, treeId, otherParentId);
        rels.push(await addParent(trx, treeId, otherParentId, newId));
      }
      return rels;
    }
    case 'partner':
      return [await addPartner(trx, treeId, newId, relativeId)];
    case 'sibling': {
      const parents = await parentsOf(trx, relativeId);
      if (!parents.length) {
        throw badRequest('Para añadir un hermano/a, primero añade al menos un progenitor a esta persona');
      }
      const rels = [];
      for (const p of parents) rels.push(await addParent(trx, treeId, p, newId));
      return rels;
    }
    default:
      throw badRequest('Tipo de relación no válido');
  }
}
