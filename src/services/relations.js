import { badRequest, conflict, notFound } from '../utils/httpError.js';
import { getPersonInScope, scopeOf } from './treeScope.js';

/*
 * Las reglas (dos progenitores como máximo, sin ciclos, sin duplicados...) se comprueban sobre el
 * ámbito del árbol: el propio árbol y, si combina otros árboles, también los suyos. Las relaciones
 * nuevas siempre se guardan en el árbol donde se crean (nunca en un árbol combinado).
 */

/** Obtiene una persona de un árbol concreto o lanza 404. */
export async function getPersonInTree(trx, treeId, personId) {
  const person = await trx('persons').where({ id: personId, tree_id: treeId }).first();
  if (!person) throw notFound('Persona no encontrada en este árbol');
  return person;
}

export const parentsOf = (trx, personId, scope) =>
  trx('relationships').whereIn('tree_id', scope).where({ type: 'parent', person_b_id: personId }).pluck('person_a_id');

/** ¿Es `candidateId` descendiente de `ancestorId`? (recorre las relaciones del árbol en memoria) */
async function isDescendant(trx, scope, ancestorId, candidateId) {
  const rows = await trx('relationships').whereIn('tree_id', scope).where({ type: 'parent' }).select('person_a_id', 'person_b_id');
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

/** Hermanos «explícitos» de una persona (relaciones de tipo sibling, de forma transitiva). */
async function explicitSiblings(trx, scope, personId) {
  const rows = await trx('relationships').whereIn('tree_id', scope).where({ type: 'sibling' }).select('person_a_id', 'person_b_id');
  const seen = new Set([personId]);
  const stack = [personId];
  while (stack.length) {
    const id = stack.pop();
    for (const r of rows) {
      const other = r.person_a_id === id ? r.person_b_id : r.person_b_id === id ? r.person_a_id : null;
      if (other && !seen.has(other)) {
        seen.add(other);
        stack.push(other);
      }
    }
  }
  seen.delete(personId);
  return [...seen];
}

/**
 * Crea la relación "parentId es progenitor de childId" validando las reglas del árbol.
 * Si childId tenía hermanos sin padres en el árbol, el progenitor pasa también a ellos (son hermanos)
 * y la relación de hermanos explícita ya no hace falta: se deduce del progenitor común.
 */
export async function addParent(trx, treeId, parentId, childId, { shareWithSiblings = true } = {}) {
  if (parentId === childId) throw badRequest('Una persona no puede ser su propio progenitor');
  const scope = await scopeOf(trx, treeId);
  const parents = await parentsOf(trx, childId, scope);
  if (parents.includes(parentId)) throw conflict('Esa relación ya existe');
  if (parents.length >= 2) throw badRequest('Esta persona ya tiene dos progenitores');
  if (await isDescendant(trx, scope, childId, parentId)) {
    throw badRequest('Relación imposible: un descendiente no puede ser también antepasado');
  }
  const [rel] = await trx('relationships')
    .insert({ tree_id: treeId, type: 'parent', person_a_id: parentId, person_b_id: childId })
    .returning('*');
  if (shareWithSiblings) {
    const siblings = await explicitSiblings(trx, scope, childId);
    for (const s of siblings) {
      try {
        await addParent(trx, treeId, parentId, s, { shareWithSiblings: false });
      } catch {
        // Ya tenía dos progenitores u otra regla lo impide: se queda con su relación de hermanos
      }
    }
    // Las relaciones de hermanos entre quienes ahora comparten este progenitor sobran
    const withParent = new Set(
      await trx('relationships').whereIn('tree_id', scope).where({ type: 'parent', person_a_id: parentId }).pluck('person_b_id'),
    );
    const group = [childId, ...siblings].filter((id) => withParent.has(id));
    if (group.length > 1) {
      await trx('relationships')
        .where({ tree_id: treeId, type: 'sibling' })
        .whereIn('person_a_id', group)
        .whereIn('person_b_id', group)
        .del();
    }
  }
  return rel;
}

/** Crea una relación de hermanos explícita (para hermanos sin padres en el árbol). */
export async function addSibling(trx, treeId, aId, bId) {
  if (aId === bId) throw badRequest('Una persona no puede ser hermana de sí misma');
  const [a, b] = [aId, bId].sort();
  const scope = await scopeOf(trx, treeId);
  const [pa, pb] = await Promise.all([parentsOf(trx, a, scope), parentsOf(trx, b, scope)]);
  if (pa.some((p) => pb.includes(p)) || (await explicitSiblings(trx, scope, a)).includes(b)) {
    throw conflict('Ya son hermanos');
  }
  const direct = await trx('relationships')
    .whereIn('tree_id', scope)
    .whereIn('type', ['parent', 'partner'])
    .andWhere((q) => q.where({ person_a_id: a, person_b_id: b }).orWhere({ person_a_id: b, person_b_id: a }))
    .first();
  if (direct) throw badRequest('Esas personas ya están relacionadas de otra forma');
  const [rel] = await trx('relationships')
    .insert({ tree_id: treeId, type: 'sibling', person_a_id: a, person_b_id: b })
    .returning('*');
  return rel;
}

/**
 * Normaliza los datos de una relación de pareja: con fecha de divorcio es expareja;
 * volver a «pareja» borra el divorcio; el divorcio no puede ser anterior a la boda.
 */
export function unionData({ status, marriageDate, divorceDate }, current = {}) {
  const out = {};
  if (marriageDate !== undefined) out.marriage_date = marriageDate;
  if (divorceDate !== undefined) out.divorce_date = divorceDate;
  if (status !== undefined) out.status = status;
  if (out.divorce_date) out.status = 'ex';
  if (out.status === 'current') out.divorce_date = null;
  const marriage = out.marriage_date !== undefined ? out.marriage_date : current.marriage_date;
  const divorce = out.divorce_date !== undefined ? out.divorce_date : current.divorce_date;
  if (marriage && divorce && divorce < marriage) throw badRequest('La fecha de divorcio no puede ser anterior a la boda');
  return out;
}

/** Crea una relación de pareja entre dos personas (con estado y fechas opcionales). */
export async function addPartner(trx, treeId, aId, bId, union = {}) {
  if (aId === bId) throw badRequest('Una persona no puede ser pareja de sí misma');
  const [a, b] = [aId, bId].sort();
  const scope = await scopeOf(trx, treeId);
  const exists = await trx('relationships').whereIn('tree_id', scope).where({ type: 'partner', person_a_id: a, person_b_id: b }).first();
  if (exists) throw conflict('Esa relación ya existe');
  const direct = await trx('relationships')
    .whereIn('tree_id', scope)
    .where({ type: 'parent' })
    .andWhere((q) => q.where({ person_a_id: a, person_b_id: b }).orWhere({ person_a_id: b, person_b_id: a }))
    .first();
  if (direct) throw badRequest('Un progenitor y su hijo/a no pueden ser pareja');
  const [rel] = await trx('relationships')
    .insert({ tree_id: treeId, type: 'partner', person_a_id: a, person_b_id: b, ...unionData(union) })
    .returning('*');
  return rel;
}

/**
 * Hijos en común de una pareja recién formada: cada hijo cuyo único progenitor en el árbol es uno de los
 * dos pasa a tener también al otro (p. ej. Laura solo tenía a Pedro y se añade a Carmen como pareja de
 * Pedro y madre de Laura). Los hijos que ya tienen dos progenitores, o no son de ninguno, se ignoran.
 * Devuelve las relaciones creadas.
 */
export async function shareChildren(trx, treeId, aId, bId, childIds = []) {
  const scope = await scopeOf(trx, treeId);
  const rels = [];
  for (const childId of [...new Set(childIds)]) {
    const parents = await parentsOf(trx, childId, scope);
    if (parents.length !== 1 || ![aId, bId].includes(parents[0])) continue;
    const other = parents[0] === aId ? bId : aId;
    rels.push(await addParent(trx, treeId, other, childId));
  }
  return rels;
}

/**
 * Relaciona una persona recién creada (`newId`) con una existente (`relativeId`).
 * relation: 'parent' | 'child' | 'partner' | 'sibling'  (lo que la nueva persona ES de la existente)
 */
export async function linkNewPerson(trx, treeId, newId, relation, relativeId, { otherParentId, union } = {}) {
  const scope = await scopeOf(trx, treeId);
  await getPersonInScope(trx, scope, relativeId);
  switch (relation) {
    case 'parent':
      return [await addParent(trx, treeId, newId, relativeId)];
    case 'child': {
      const rels = [await addParent(trx, treeId, relativeId, newId)];
      if (otherParentId) {
        await getPersonInScope(trx, scope, otherParentId);
        rels.push(await addParent(trx, treeId, otherParentId, newId));
      }
      return rels;
    }
    case 'partner':
      return [await addPartner(trx, treeId, newId, relativeId, union)];
    case 'sibling': {
      const parents = await parentsOf(trx, relativeId, scope);
      // Sin padres en el árbol: se guarda como hermanos directamente
      if (!parents.length) return [await addSibling(trx, treeId, newId, relativeId)];
      const rels = [];
      for (const p of parents) rels.push(await addParent(trx, treeId, p, newId));
      return rels;
    }
    default:
      throw badRequest('Tipo de relación no válido');
  }
}
