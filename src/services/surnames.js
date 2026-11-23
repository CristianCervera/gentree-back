/**
 * Propagación de un cambio de apellido a quienes lo comparten por herencia (sistema español):
 * - hermanos: comparten los dos apellidos, en la misma posición;
 * - progenitores: cada uno transmite su PRIMER apellido (el padre el primero del hijo, la madre el segundo);
 * - hijos: heredan el primer apellido de cada progenitor.
 * Solo se sigue un vínculo si la otra persona lleva exactamente ese apellido (sin distinguir mayúsculas
 * ni tildes); así no se tocan apellidos escritos a mano de otra forma. El cambio se propaga en cadena
 * (abuelos, tíos, primos...).
 */

const norm = (s) =>
  (s || '')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .trim()
    .toLowerCase();

const FIELD = { first: 'first_surname', second: 'second_surname' };

/**
 * Calcula a quién afecta cambiar los apellidos de `personId`.
 * Devuelve [{ id, first_surname?, second_surname? }] (sin incluir a la propia persona).
 */
export async function surnameImpact(db, treeId, personId, { firstSurname, secondSurname }) {
  const persons = new Map((await db('persons').where({ tree_id: treeId })).map((p) => [p.id, p]));
  // Solo personas de este árbol: las que vienen de un árbol combinado se cambian en su propio árbol
  const rels = (await db('relationships').where({ tree_id: treeId }).whereIn('type', ['parent', 'sibling'])).filter(
    (r) => persons.has(r.person_a_id) && persons.has(r.person_b_id),
  );
  const me = persons.get(personId);
  if (!me) return [];

  const parents = new Map();
  const children = new Map();
  const sibLinks = new Map();
  const push = (m, k, v) => (m.has(k) ? m.get(k).push(v) : m.set(k, [v]));
  for (const r of rels) {
    if (r.type === 'parent') {
      push(parents, r.person_b_id, r.person_a_id);
      push(children, r.person_a_id, r.person_b_id);
    } else {
      push(sibLinks, r.person_a_id, r.person_b_id);
      push(sibLinks, r.person_b_id, r.person_a_id);
    }
  }
  const siblingsOf = (id) => {
    const out = new Set(sibLinks.get(id) || []);
    for (const p of parents.get(id) || []) for (const c of children.get(p) || []) out.add(c);
    out.delete(id);
    return [...out];
  };

  // Valor «actual» de cada campo durante la propagación (lo ya cambiado cuenta con su valor nuevo)
  const updates = new Map();
  const visited = new Set();
  const queue = [];
  const change = (id, field, oldValue, newValue) => {
    const key = `${id}:${field}`;
    if (visited.has(key)) return;
    visited.add(key);
    if (id !== personId) {
      if (!updates.has(id)) updates.set(id, { id });
      updates.get(id)[FIELD[field]] = newValue;
    }
    queue.push({ id, field, oldValue, newValue });
  };
  const has = (p, field, value) => norm(p[FIELD[field]]) === norm(value);

  // Cualquier cambio cuenta, también corregir una tilde o una mayúscula («Garcia» → «García»)
  const differs = (a, b) => (a || '').trim() !== (b || '').trim();
  if (firstSurname !== undefined && differs(firstSurname, me.first_surname) && me.first_surname) {
    change(personId, 'first', me.first_surname, firstSurname);
  }
  if (secondSurname !== undefined && differs(secondSurname, me.second_surname) && me.second_surname) {
    change(personId, 'second', me.second_surname, secondSurname);
  }

  while (queue.length) {
    const { id, field, oldValue, newValue } = queue.shift();
    const person = persons.get(id);
    // Hermanos: mismo apellido en la misma posición
    for (const s of siblingsOf(id)) if (has(persons.get(s), field, oldValue)) change(s, field, oldValue, newValue);
    // Progenitor que lo transmitió (su primer apellido). Si los dos coinciden: el padre da el primero, la madre el segundo
    const fromParents = (parents.get(id) || []).filter((p) => has(persons.get(p), 'first', oldValue));
    const preferred = fromParents.find((p) => persons.get(p).sex === (field === 'first' ? 'male' : 'female'));
    const parent = fromParents.length > 1 ? preferred || fromParents[0] : fromParents[0];
    if (parent) change(parent, 'first', oldValue, newValue);
    // Hijos: solo heredan el primer apellido
    if (field === 'first') {
      for (const c of children.get(id) || []) {
        const kid = persons.get(c);
        const inFirst = has(kid, 'first', oldValue);
        const inSecond = has(kid, 'second', oldValue);
        if (inFirst && inSecond) change(c, person.sex === 'female' ? 'second' : 'first', oldValue, newValue);
        else if (inFirst) change(c, 'first', oldValue, newValue);
        else if (inSecond) change(c, 'second', oldValue, newValue);
      }
    }
  }
  return [...updates.values()];
}
