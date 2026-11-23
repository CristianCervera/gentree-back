import { beforeEach, describe, expect, it } from 'vitest';
import { api, registerUser, resetDb } from './helpers.js';

describe('historial de cambios del árbol', () => {
  beforeEach(resetDb);

  it('guarda quién hizo cada cambio y qué hizo', async () => {
    const owner = await registerUser({ displayName: 'Ana López' });
    const editor = await registerUser({ displayName: 'Pedro García' });
    const { body } = await api().post('/api/trees').set(owner.auth)
      .send({ name: 'Familia', startFrom: 'other', rootPerson: { name: 'Laura', firstSurname: 'García', sex: 'female' } });
    const treeId = body.tree.id;
    const laura = body.tree.rootPersonId;
    await api().post(`/api/trees/${treeId}/shares`).set(owner.auth).send({ userId: editor.user.id, role: 'editor' });

    const pedro = (await api().post(`/api/trees/${treeId}/persons`).set(editor.auth)
      .send({ name: 'Pedro', firstSurname: 'García', sex: 'male', relation: 'parent', relativeId: laura })).body.person;
    const carmen = (await api().post(`/api/trees/${treeId}/persons`).set(editor.auth)
      .send({ name: 'Carmen', sex: 'female' })).body.person;
    const rel = (await api().post(`/api/trees/${treeId}/relationships`).set(owner.auth)
      .send({ type: 'partner', personAId: pedro.id, personBId: carmen.id })).body.relationship;
    await api().patch(`/api/trees/${treeId}/relationships/${rel.id}`).set(owner.auth).send({ marriageDate: '1985-06-01' });
    await api().patch(`/api/trees/${treeId}/persons/${carmen.id}`).set(editor.auth).send({ name: 'Carmen', firstSurname: 'López', birthDate: '1962' });
    // Guardar sin cambios no deja rastro
    await api().patch(`/api/trees/${treeId}/persons/${carmen.id}`).set(editor.auth).send({ name: 'Carmen' });
    await api().delete(`/api/trees/${treeId}/relationships/${rel.id}`).set(owner.auth);
    await api().delete(`/api/trees/${treeId}/persons/${carmen.id}`).set(owner.auth);
    await api().patch(`/api/trees/${treeId}`).set(owner.auth).send({ name: 'Familia García', rootPersonId: pedro.id });

    const res = await api().get(`/api/trees/${treeId}/activity`).set(editor.auth);
    expect(res.status).toBe(200);
    const items = res.body.items.reverse();
    expect(items.map((i) => i.action)).toEqual([
      'tree.created', 'share.added', 'person.added', 'person.added', 'relationship.added', 'relationship.updated',
      'person.updated', 'relationship.removed', 'person.deleted', 'tree.renamed', 'tree.root',
    ]);
    expect(items.map((i) => i.user.displayName)).toEqual([
      'Ana López', 'Ana López', 'Pedro García', 'Pedro García', 'Ana López', 'Ana López',
      'Pedro García', 'Ana López', 'Ana López', 'Ana López', 'Ana López',
    ]);
    expect(items[2].data).toEqual({ person: { id: pedro.id, name: 'Pedro García' }, relation: 'parent', relative: { id: laura, name: 'Laura García' } });
    expect(items[4].data).toMatchObject({ type: 'partner', a: { name: expect.any(String) }, b: { name: expect.any(String) } });
    expect(items[5].data.marriageDate).toBe('1985-06-01');
    expect(items[6].data).toMatchObject({ person: { name: 'Carmen López' }, fields: ['surnames', 'birthDate'] });
    // Tras borrar a Carmen su nombre se sigue leyendo en el historial
    expect(items[8].data.person.name).toBe('Carmen López');
    expect(items[9].data).toEqual({ from: 'Familia', to: 'Familia García' });
    expect(items[10].data.person.name).toBe('Pedro García');
  });

  it('se pagina y solo lo ven quienes tienen acceso al árbol', async () => {
    const owner = await registerUser();
    const { body } = await api().post('/api/trees').set(owner.auth).send({ name: 'F', rootPerson: { name: 'Yo', sex: 'male' } });
    const treeId = body.tree.id;
    for (const name of ['A', 'B', 'C', 'D']) await api().post(`/api/trees/${treeId}/persons`).set(owner.auth).send({ name, sex: 'female' });
    const first = (await api().get(`/api/trees/${treeId}/activity?limit=3`).set(owner.auth)).body;
    expect(first.items.map((i) => i.data.person?.name)).toEqual(['D', 'C', 'B']);
    expect(first.nextBefore).toBeTruthy();
    const second = (await api().get(`/api/trees/${treeId}/activity?limit=3&before=${encodeURIComponent(first.nextBefore)}`).set(owner.auth)).body;
    expect(second.items.map((i) => i.action)).toEqual(['person.added', 'tree.created']);
    expect(second.nextBefore).toBeNull();
    const stranger = await registerUser();
    expect((await api().get(`/api/trees/${treeId}/activity`).set(stranger.auth)).status).toBe(404);
  });
});
