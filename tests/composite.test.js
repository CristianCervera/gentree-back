import { beforeEach, describe, expect, it } from 'vitest';
import { api, registerUser, resetDb } from './helpers.js';

/** Crea un árbol con una persona raíz y sus dos progenitores. */
async function familyTree(auth, name, root) {
  const { body } = await api().post('/api/trees').set(auth).send({ name, startFrom: 'other', rootPerson: root });
  const treeId = body.tree.id;
  const add = async (b) => (await api().post(`/api/trees/${treeId}/persons`).set(auth).send(b)).body.person;
  const father = await add({ name: 'Padre de ' + root.name, firstSurname: root.firstSurname, sex: 'male', relation: 'parent', relativeId: body.tree.rootPersonId });
  const mother = await add({ name: 'Madre de ' + root.name, firstSurname: root.secondSurname, sex: 'female', relation: 'parent', relativeId: body.tree.rootPersonId });
  return { treeId, rootId: body.tree.rootPersonId, father, mother, add };
}

describe('árboles combinados', () => {
  let me;
  let ana;
  let pedro;
  let combo;
  beforeEach(async () => {
    await resetDb();
    me = await registerUser();
    // La familia de Pedro es de otra persona, que la comparte conmigo en solo lectura
    const owner = await registerUser();
    ana = await familyTree(me.auth, 'Familia de Ana', { name: 'Ana', firstSurname: 'López', secondSurname: 'Vidal', sex: 'female' });
    pedro = await familyTree(owner.auth, 'Familia de Pedro', { name: 'Pedro', firstSurname: 'García', secondSurname: 'Martín', sex: 'male' });
    await api().post(`/api/trees/${pedro.treeId}/shares`).set(owner.auth).send({ userId: me.user.id, role: 'viewer' });
    const res = await api().post('/api/trees').set(me.auth).send({ name: 'Nuestra familia', sources: [ana.treeId, pedro.treeId] });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    combo = res.body.tree;
  });

  const getCombo = async (auth = me.auth) => (await api().get(`/api/trees/${combo.id}`).set(auth)).body;

  it('muestra en directo las personas de los árboles incluidos', async () => {
    let full = await getCombo();
    expect(full.sources.map((s) => s.name)).toEqual(['Familia de Ana', 'Familia de Pedro']);
    expect(full.persons).toHaveLength(6);
    expect(full.relationships).toHaveLength(4);
    expect(combo.rootPersonId).toBeNull();
    // Un cambio en el árbol de Ana se ve al volver a abrir el árbol combinado
    await ana.add({ name: 'Lucía', sex: 'female', relation: 'sibling', relativeId: ana.rootId });
    full = await getCombo();
    expect(full.persons.map((p) => p.name)).toContain('Lucía');
    const list = (await api().get('/api/trees').set(me.auth)).body.owned.find((t) => t.id === combo.id);
    expect(list.sourceCount).toBe(2);
  });

  it('une a Pedro y Ana como pareja sin tocar sus árboles, y sus hijos heredan los apellidos', async () => {
    const res = await api().post(`/api/trees/${combo.id}/relationships`).set(me.auth)
      .send({ type: 'partner', personAId: pedro.rootId, personBId: ana.rootId, marriageDate: '2015-06-20' });
    expect(res.status).toBe(201);
    expect(res.body.relationship.treeId).toBe(combo.id);
    const child = await api().post(`/api/trees/${combo.id}/persons`).set(me.auth)
      .send({ name: 'Leo', sex: 'male', relation: 'child', relativeId: pedro.rootId, otherParentId: ana.rootId });
    expect(child.status).toBe(201);
    expect(child.body.person).toMatchObject({ treeId: combo.id, firstSurname: 'García', secondSurname: 'López' });
    const full = await getCombo();
    expect(full.relationships.filter((r) => r.treeId === combo.id)).toHaveLength(3);
    expect(full.tree.rootPersonId).toBeNull(); // el primer hijo añadido no pasa a ser la raíz
    // Los árboles originales no cambian
    const anaTree = (await api().get(`/api/trees/${ana.treeId}`).set(me.auth)).body;
    expect(anaTree.persons).toHaveLength(3);
    expect(anaTree.relationships.some((r) => r.type === 'partner')).toBe(false);
    // La misma pareja puede existir en otro árbol combinado
    const other = (await api().post('/api/trees').set(me.auth).send({ name: 'Otro', sources: [ana.treeId, pedro.treeId] })).body.tree;
    expect((await api().post(`/api/trees/${other.id}/relationships`).set(me.auth)
      .send({ type: 'partner', personAId: ana.rootId, personBId: pedro.rootId })).status).toBe(201);
    // Pero no dos veces en el mismo
    expect((await api().post(`/api/trees/${combo.id}/relationships`).set(me.auth)
      .send({ type: 'partner', personAId: ana.rootId, personBId: pedro.rootId })).status).toBe(409);
  });

  it('las reglas tienen en cuenta los árboles incluidos', async () => {
    // Ana ya tiene dos progenitores en su árbol
    const res = await api().post(`/api/trees/${combo.id}/persons`).set(me.auth)
      .send({ name: 'Otro', sex: 'male', relation: 'parent', relativeId: ana.rootId });
    expect(res.status).toBe(400);
    // Un progenitor y su hijo no pueden ser pareja, aunque la filiación venga de otro árbol
    expect((await api().post(`/api/trees/${combo.id}/relationships`).set(me.auth)
      .send({ type: 'partner', personAId: ana.rootId, personBId: ana.mother.id })).status).toBe(400);
  });

  it('las personas y relaciones de otro árbol se editan en su árbol', async () => {
    expect((await api().patch(`/api/trees/${combo.id}/persons/${ana.rootId}`).set(me.auth).send({ name: 'Anita' })).status).toBe(400);
    expect((await api().delete(`/api/trees/${combo.id}/persons/${ana.rootId}`).set(me.auth)).status).toBe(400);
    const full = await getCombo();
    const sourceRel = full.relationships.find((r) => r.treeId === ana.treeId);
    expect((await api().delete(`/api/trees/${combo.id}/relationships/${sourceRel.id}`).set(me.auth)).status).toBe(400);
    // Sí se puede elegir como persona raíz del árbol combinado
    expect((await api().patch(`/api/trees/${combo.id}`).set(me.auth).send({ rootPersonId: ana.rootId })).status).toBe(200);
  });

  it('mover a alguien en el árbol combinado no lo mueve en su árbol', async () => {
    await api().patch(`/api/trees/${combo.id}/layout`).set(me.auth).send({ positions: [{ id: ana.rootId, x: 400, y: 80 }] });
    expect((await getCombo()).persons.find((p) => p.id === ana.rootId).position).toEqual({ x: 400, y: 80 });
    const anaTree = (await api().get(`/api/trees/${ana.treeId}`).set(me.auth)).body;
    expect(anaTree.persons.find((p) => p.id === ana.rootId).position).toBeNull();
    await api().patch(`/api/trees/${combo.id}/layout`).set(me.auth).send({ reset: true });
    expect((await getCombo()).persons.find((p) => p.id === ana.rootId).position).toBeNull();
  });

  it('quien no tiene acceso a un árbol incluido no ve a esa familia', async () => {
    await api().post(`/api/trees/${combo.id}/relationships`).set(me.auth).send({ type: 'partner', personAId: pedro.rootId, personBId: ana.rootId });
    const guest = await registerUser();
    await api().post(`/api/trees/${combo.id}/shares`).set(me.auth).send({ userId: guest.user.id, role: 'editor' });
    await api().post(`/api/trees/${ana.treeId}/shares`).set(me.auth).send({ userId: guest.user.id, role: 'viewer' });
    const full = await getCombo(guest.auth);
    expect(full.sources).toEqual([
      expect.objectContaining({ id: ana.treeId, accessible: true, name: 'Familia de Ana' }),
      { id: pedro.treeId, accessible: false },
    ]);
    expect(full.persons).toHaveLength(3);
    expect(full.relationships.some((r) => r.type === 'partner')).toBe(false);
    // Tampoco puede relacionar a personas que no ve
    expect((await api().post(`/api/trees/${combo.id}/persons`).set(guest.auth)
      .send({ name: 'X', sex: 'male', relation: 'child', relativeId: pedro.rootId })).status).toBe(404);
  });

  it('añadir y quitar árboles', async () => {
    const own = (await api().post('/api/trees').set(me.auth).send({ name: 'Mía', rootPerson: { name: 'Yo', sex: 'female' } })).body.tree;
    expect((await api().post(`/api/trees/${own.id}/sources`).set(me.auth).send({ sourceTreeId: own.id })).status).toBe(400);
    expect((await api().post(`/api/trees/${own.id}/sources`).set(me.auth).send({ sourceTreeId: ana.treeId })).status).toBe(201);
    expect((await api().post(`/api/trees/${own.id}/sources`).set(me.auth).send({ sourceTreeId: ana.treeId })).status).toBe(400);
    // Un árbol sin acceso no se puede incluir
    const stranger = await registerUser();
    const theirs = (await api().post('/api/trees').set(stranger.auth).send({ name: 'Ajeno', rootPerson: { name: 'Z', sex: 'male' } })).body.tree;
    expect((await api().post(`/api/trees/${own.id}/sources`).set(me.auth).send({ sourceTreeId: theirs.id })).status).toBe(400);
    expect((await api().post('/api/trees').set(me.auth).send({ name: 'Nada', sources: [theirs.id] })).status).toBe(400);
    expect((await api().post('/api/trees').set(me.auth).send({ name: 'Vacío' })).status).toBe(400);

    // Al quitar un árbol desaparecen sus personas; la pareja creada aquí vuelve si se incluye otra vez
    await api().post(`/api/trees/${combo.id}/relationships`).set(me.auth).send({ type: 'partner', personAId: pedro.rootId, personBId: ana.rootId });
    expect((await api().delete(`/api/trees/${combo.id}/sources/${pedro.treeId}`).set(me.auth)).status).toBe(204);
    let full = await getCombo();
    expect(full.persons).toHaveLength(3);
    expect(full.relationships.some((r) => r.type === 'partner')).toBe(false);
    await api().post(`/api/trees/${combo.id}/sources`).set(me.auth).send({ sourceTreeId: pedro.treeId });
    full = await getCombo();
    expect(full.relationships.some((r) => r.type === 'partner')).toBe(true);
  });
});
