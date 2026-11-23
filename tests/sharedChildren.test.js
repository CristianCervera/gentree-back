import { beforeEach, describe, expect, it } from 'vitest';
import { api, registerUser, resetDb } from './helpers.js';

describe('pareja de un progenitor: hijos en común', () => {
  let auth;
  let treeId;
  let laura;
  let pedro;
  const add = async (b) => (await api().post(`/api/trees/${treeId}/persons`).set(auth).send(b)).body;
  const parentsOf = async (id) => {
    const full = (await api().get(`/api/trees/${treeId}`).set(auth)).body;
    return full.relationships.filter((r) => r.type === 'parent' && r.personBId === id).map((r) => r.personAId).sort();
  };
  beforeEach(async () => {
    await resetDb();
    ({ auth } = await registerUser());
    const { body } = await api().post('/api/trees').set(auth).send({ name: 'F', rootPerson: { name: 'Laura', sex: 'female' } });
    treeId = body.tree.id;
    laura = body.tree.rootPersonId;
    pedro = (await add({ name: 'Pedro', sex: 'male', relation: 'parent', relativeId: laura })).person.id;
  });

  it('al crear la pareja del progenitor, pasa a ser también progenitor de los hijos elegidos', async () => {
    const res = await add({ name: 'Carmen', sex: 'female', relation: 'partner', relativeId: pedro, sharedChildIds: [laura] });
    expect(res.relationships.map((r) => r.type).sort()).toEqual(['parent', 'partner']);
    expect(await parentsOf(laura)).toEqual([pedro, res.person.id].sort());
  });

  it('sin elegir hijos (madrastra) no se enlaza', async () => {
    const res = await add({ name: 'Marta', sex: 'female', relation: 'partner', relativeId: pedro });
    expect(await parentsOf(laura)).toEqual([pedro]);
    expect(res.relationships).toHaveLength(1);
  });

  it('también al relacionar a dos personas que ya estaban en el árbol', async () => {
    const carmen = (await add({ name: 'Carmen', sex: 'female' })).person.id;
    const res = await api().post(`/api/trees/${treeId}/relationships`).set(auth)
      .send({ type: 'partner', personAId: carmen, personBId: pedro, sharedChildIds: [laura] });
    expect(res.status).toBe(201);
    expect(res.body.relationships).toHaveLength(1);
    expect(await parentsOf(laura)).toEqual([pedro, carmen].sort());
  });

  it('se ignoran los hijos que ya tienen dos progenitores o no son de la pareja', async () => {
    const carmen = (await add({ name: 'Carmen', sex: 'female', relation: 'parent', relativeId: laura })).person.id;
    const otro = (await add({ name: 'Otro', sex: 'male' })).person.id;
    const res = await add({ name: 'Rosa', sex: 'female', relation: 'partner', relativeId: pedro, sharedChildIds: [laura, otro] });
    expect(res.relationships).toHaveLength(1);
    expect(await parentsOf(laura)).toEqual([pedro, carmen].sort());
  });

  it('con foto (formulario) los ids llegan separados por comas', async () => {
    const res = await api().post(`/api/trees/${treeId}/persons`).set(auth)
      .field('name', 'Carmen').field('sex', 'female').field('relation', 'partner').field('relativeId', pedro)
      .field('sharedChildIds', laura);
    expect(res.status).toBe(201);
    expect(await parentsOf(laura)).toHaveLength(2);
  });
});
