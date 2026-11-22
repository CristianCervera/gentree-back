import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { api, db, registerUser, resetDb } from './helpers.js';

beforeEach(resetDb);
afterAll(() => db.destroy());

// El sexo y la fecha de nacimiento son obligatorios: los tests que no los indican usan estos
const LIFE = { sex: 'female', birthDate: '1990-01-01' };
const withLife = (body) => ({ ...LIFE, ...body });

async function createTree(auth, body = { name: 'Familia' }) {
  const res = await api().post('/api/trees').set(auth).send({ ...body, rootPerson: withLife(body.rootPerson) });
  expect(res.status).toBe(201);
  return res.body.tree;
}

const addPerson = (auth, treeId, body) => api().post(`/api/trees/${treeId}/persons`).set(auth).send(withLife(body));

describe('árboles y personas', () => {
  it('crea un árbol partiendo de uno mismo', async () => {
    const { auth, user } = await registerUser({ displayName: 'Ana García' });
    const tree = await createTree(auth);
    const full = await api().get(`/api/trees/${tree.id}`).set(auth);
    expect(full.body.tree.role).toBe('owner');
    expect(full.body.persons).toHaveLength(1);
    expect(full.body.persons[0]).toMatchObject({ name: 'Ana', firstSurname: 'García', secondSurname: '' });
    expect(full.body.tree.rootPersonId).toBe(full.body.persons[0].id);
    expect(full.body.tree.owner.id).toBe(user.id);
  });

  it('crea un árbol partiendo de otra persona', async () => {
    const { auth } = await registerUser();
    const bad = await api().post('/api/trees').set(auth).send({ name: 'X', startFrom: 'other' });
    expect(bad.status).toBe(400);
    const tree = await createTree(auth, {
      name: 'Abuelos',
      startFrom: 'other',
      rootPerson: { name: 'Juan', firstSurname: 'de la Fuente', secondSurname: 'Ruiz', description: 'Herrero' },
    });
    const full = await api().get(`/api/trees/${tree.id}`).set(auth);
    expect(full.body.persons[0]).toMatchObject({ name: 'Juan', firstSurname: 'de la Fuente', secondSurname: 'Ruiz', description: 'Herrero' });
  });

  it('añade padres, hijos, parejas y hermanos con sus reglas', async () => {
    const { auth } = await registerUser();
    const tree = await createTree(auth);
    const rootId = tree.rootPersonId;

    const mom = (await addPerson(auth, tree.id, { name: 'Mamá', relation: 'parent', relativeId: rootId })).body.person;
    const dad = (await addPerson(auth, tree.id, { name: 'Papá', relation: 'parent', relativeId: rootId })).body.person;
    const third = await addPerson(auth, tree.id, { name: 'Otro', relation: 'parent', relativeId: rootId });
    expect(third.status).toBe(400); // máximo dos progenitores

    const partner = await api().post(`/api/trees/${tree.id}/relationships`).set(auth)
      .send({ type: 'partner', personAId: mom.id, personBId: dad.id });
    expect(partner.status).toBe(201);
    const dup = await api().post(`/api/trees/${tree.id}/relationships`).set(auth)
      .send({ type: 'partner', personAId: dad.id, personBId: mom.id });
    expect(dup.status).toBe(409);

    const sib = await addPerson(auth, tree.id, { name: 'Hermana', relation: 'sibling', relativeId: rootId });
    expect(sib.status).toBe(201);
    expect(sib.body.relationships).toHaveLength(2);

    // Sin padres en el árbol: relación de hermanos directa
    const noParents = await addPerson(auth, tree.id, { name: 'Tío', relation: 'sibling', relativeId: mom.id });
    expect(noParents.status).toBe(201);
    expect(noParents.body.relationships).toMatchObject([{ type: 'sibling' }]);

    const wife = (await addPerson(auth, tree.id, { name: 'Esposa', relation: 'partner', relativeId: rootId })).body.person;
    const kid = await addPerson(auth, tree.id, { name: 'Hijo', relation: 'child', relativeId: rootId, otherParentId: wife.id });
    expect(kid.status).toBe(201);
    expect(kid.body.relationships).toHaveLength(2);

    // ciclo: el hijo no puede ser progenitor de la madre
    const cycle = await api().post(`/api/trees/${tree.id}/relationships`).set(auth)
      .send({ type: 'parent', personAId: kid.body.person.id, personBId: mom.id });
    expect(cycle.status).toBe(400);

    const full = await api().get(`/api/trees/${tree.id}`).set(auth);
    expect(full.body.persons).toHaveLength(7);
    expect(full.body.relationships).toHaveLength(9);

    // borrar persona borra sus relaciones
    expect((await api().delete(`/api/trees/${tree.id}/persons/${mom.id}`).set(auth)).status).toBe(204);
    const after = await api().get(`/api/trees/${tree.id}`).set(auth);
    expect(after.body.relationships).toHaveLength(5);
  });

  it('sube, sustituye y elimina fotos', async () => {
    const { auth } = await registerUser();
    const tree = await createTree(auth);
    const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=', 'base64');
    const res = await api().post(`/api/trees/${tree.id}/persons`).set(auth)
      .field('name', 'Con foto').field('description', 'hola').field('sex', 'male').field('birthDate', '1950-04-01')
      .attach('photo', png, { filename: 'a.png', contentType: 'image/png' });
    expect(res.status).toBe(201);
    expect(res.body.person.photoUrl).toMatch(/^\/uploads\/.+\.png$/);
    expect((await api().get(res.body.person.photoUrl)).status).toBe(200);

    const bad = await api().post(`/api/trees/${tree.id}/persons`).set(auth)
      .field('name', 'X').field('sex', 'male').field('birthDate', '1950-04-01').attach('photo', Buffer.from('hola'), { filename: 'a.txt', contentType: 'text/plain' });
    expect(bad.status).toBe(400);

    const noName = await api().post(`/api/trees/${tree.id}/persons`).set(auth).field('name', '  ');
    expect(noName.status).toBe(400);

    const removed = await api().patch(`/api/trees/${tree.id}/persons/${res.body.person.id}`).set(auth)
      .send({ removePhoto: true, name: 'Sin foto' });
    expect(removed.body.person).toMatchObject({ photoUrl: null, name: 'Sin foto' });
    expect((await api().get(res.body.person.photoUrl)).status).toBe(404);
  });

  it('mantiene los árboles privados y permite compartirlos', async () => {
    const owner = await registerUser();
    const other = await registerUser();
    const tree = await createTree(owner.auth);

    expect((await api().get(`/api/trees/${tree.id}`).set(other.auth)).status).toBe(404);
    expect((await addPerson(other.auth, tree.id, { name: 'Intruso' })).status).toBe(404);

    const share = await api().post(`/api/trees/${tree.id}/shares`).set(owner.auth).send({ userId: other.user.id });
    expect(share.status).toBe(201);

    const list = await api().get('/api/trees').set(other.auth);
    expect(list.body.owned).toHaveLength(0);
    expect(list.body.shared[0]).toMatchObject({ id: tree.id, role: 'viewer', personCount: 1 });

    expect((await api().get(`/api/trees/${tree.id}`).set(other.auth)).body.tree.role).toBe('viewer');
    expect((await addPerson(other.auth, tree.id, { name: 'Lector' })).status).toBe(403);
    expect((await api().delete(`/api/trees/${tree.id}`).set(other.auth)).status).toBe(403);

    await api().post(`/api/trees/${tree.id}/shares`).set(owner.auth).send({ userId: other.user.id, role: 'editor' });
    expect((await addPerson(other.auth, tree.id, { name: 'Editor' })).status).toBe(201);
    expect((await api().post(`/api/trees/${tree.id}/shares`).set(other.auth).send({ userId: owner.user.id })).status).toBe(403);

    const shares = await api().get(`/api/trees/${tree.id}/shares`).set(owner.auth);
    expect(shares.body.shares).toHaveLength(1);

    // el invitado puede abandonar el árbol
    expect((await api().delete(`/api/trees/${tree.id}/shares/${other.user.id}`).set(other.auth)).status).toBe(204);
    expect((await api().get(`/api/trees/${tree.id}`).set(other.auth)).status).toBe(404);

    expect((await api().delete(`/api/trees/${tree.id}`).set(owner.auth)).status).toBe(204);
    expect((await api().get('/api/trees').set(owner.auth)).body.owned).toHaveLength(0);
  });

  it('devuelve 404 con ids mal formados', async () => {
    const { auth } = await registerUser();
    expect((await api().get('/api/trees/no-es-uuid').set(auth)).status).toBe(404);
  });
});

describe('storage', () => {
  it('reconoce solo las fotos de Cloudinary de GenTree', async () => {
    const { __test } = await import('../src/services/storage.js');
    const id = __test.cloudinaryPublicId;
    expect(id('https://res.cloudinary.com/demo/image/upload/v1712345678/gentree/abc-123.jpg')).toBe('gentree/abc-123');
    expect(id('https://res.cloudinary.com/demo/image/upload/c_limit,w_800/v1/gentree/x.webp')).toBe('gentree/x');
    expect(id('https://res.cloudinary.com/demo/image/upload/v1/otra/x.jpg')).toBeNull();
    expect(id('https://lh3.googleusercontent.com/a/foto.jpg')).toBeNull();
  });
});

describe('apellidos', () => {
  it('hereda los apellidos al crear familiares si no se indican', async () => {
    const { auth } = await registerUser({ displayName: 'Ana García López' });
    const tree = await createTree(auth);
    const root = (await api().get(`/api/trees/${tree.id}`).set(auth)).body.persons[0];
    expect(root).toMatchObject({ name: 'Ana', firstSurname: 'García', secondSurname: 'López' });

    const p1 = (await addPerson(auth, tree.id, { name: 'José', sex: 'male', relation: 'parent', relativeId: root.id })).body.person;
    expect(p1).toMatchObject({ firstSurname: 'García', secondSurname: '' });
    const p2 = (await addPerson(auth, tree.id, { name: 'Carmen', sex: 'female', relation: 'parent', relativeId: root.id })).body.person;
    expect(p2).toMatchObject({ firstSurname: 'López', secondSurname: '' });

    const sib = (await addPerson(auth, tree.id, { name: 'Luis', relation: 'sibling', relativeId: root.id })).body.person;
    expect(sib).toMatchObject({ firstSurname: 'García', secondSurname: 'López' });

    const partner = (await addPerson(auth, tree.id, { name: 'Marcos', firstSurname: 'Ruiz', secondSurname: 'Sanz', relation: 'partner', relativeId: root.id })).body.person;
    const kid = (await addPerson(auth, tree.id, { name: 'Lucía', relation: 'child', relativeId: partner.id, otherParentId: root.id })).body.person;
    expect(kid).toMatchObject({ firstSurname: 'Ruiz', secondSurname: 'García' });

    // Los apellidos enviados explícitamente mandan sobre la herencia
    const custom = (await addPerson(auth, tree.id, { name: 'Pablo', firstSurname: 'Otro', secondSurname: '', relation: 'sibling', relativeId: root.id })).body.person;
    expect(custom).toMatchObject({ firstSurname: 'Otro', secondSurname: '' });

    const upd = await api().patch(`/api/trees/${tree.id}/persons/${kid.id}`).set(auth).send({ secondSurname: 'Gómez' });
    expect(upd.body.person).toMatchObject({ name: 'Lucía', firstSurname: 'Ruiz', secondSurname: 'Gómez' });
    const tooLong = await api().patch(`/api/trees/${tree.id}/persons/${kid.id}`).set(auth).send({ firstSurname: 'x'.repeat(81) });
    expect(tooLong.status).toBe(400);
  });
});

describe('sexo y fecha de nacimiento', () => {
  it('se guardan, se editan y se validan', async () => {
    const { auth } = await registerUser();
    const tree = await createTree(auth);
    const p = (await addPerson(auth, tree.id, { name: 'Lucía', sex: 'female', birthDate: '1990-03-12' })).body.person;
    expect(p).toMatchObject({ sex: 'female', birthDate: '1990-03-12' });
    const full = await api().get(`/api/trees/${tree.id}`).set(auth);
    expect(full.body.persons.find((x) => x.id === p.id)).toMatchObject({ sex: 'female', birthDate: '1990-03-12' });

    // Son obligatorios: no se pueden dejar en blanco
    // El sexo es obligatorio; la fecha de nacimiento se puede dejar en blanco (no siempre se conoce)
    expect((await api().patch(`/api/trees/${tree.id}/persons/${p.id}`).set(auth).send({ birthDate: '' })).body.person.birthDate).toBeNull();
    await api().patch(`/api/trees/${tree.id}/persons/${p.id}`).set(auth).send({ birthDate: '2000-02-29' });
    for (const empty of [{ sex: '' }, { sex: null }]) {
      const res = await api().patch(`/api/trees/${tree.id}/persons/${p.id}`).set(auth).send(empty);
      expect(res.status, JSON.stringify(empty)).toBe(400);
    }
    const missing = await api().post(`/api/trees/${tree.id}/persons`).set(auth).send({ name: 'Sin datos' });
    expect(missing.status).toBe(400);
    expect(missing.body.error).toMatch(/hombre o mujer/);
    // Sin fecha de nacimiento ni de fallecimiento: se puede añadir igualmente
    const noDates = await api().post(`/api/trees/${tree.id}/persons`).set(auth).send({ name: 'Bisabuela', sex: 'female' });
    expect(noDates.status).toBe(201);
    expect(noDates.body.person).toMatchObject({ birthDate: null, deathDate: null });
    const deadNoDates = await api().post(`/api/trees/${tree.id}/persons`).set(auth).send({ name: 'Bisabuelo', sex: 'male', deceased: true });
    expect(deadNoDates.body.person).toMatchObject({ birthDate: null, deathDate: null, deceased: true });
    const noRoot = await api().post('/api/trees').set(auth).send({ name: 'Sin raíz' });
    expect(noRoot.status).toBe(400);
    // Se puede editar otra cosa sin reenviarlos
    expect((await api().patch(`/api/trees/${tree.id}/persons/${p.id}`).set(auth).send({ description: 'x' })).status).toBe(200);
    // multipart: llegan como texto
    const mp = await api().patch(`/api/trees/${tree.id}/persons/${p.id}`).set(auth).field('sex', 'male').field('birthDate', '2000-02-29');
    expect(mp.body.person).toMatchObject({ sex: 'male', birthDate: '2000-02-29' });

    for (const bad of [{ sex: 'x' }, { sex: 'other' }, { birthDate: '2999-01-01' }, { birthDate: '2023-02-30' }, { birthDate: '12/03/1990' }]) {
      expect((await api().patch(`/api/trees/${tree.id}/persons/${p.id}`).set(auth).send(bad)).status, JSON.stringify(bad)).toBe(400);
    }
  });

  it('la herencia de apellidos tiene en cuenta el sexo', async () => {
    const { auth } = await registerUser({ displayName: 'Ana García López' });
    const tree = await createTree(auth);
    const root = (await api().get(`/api/trees/${tree.id}`).set(auth)).body.persons[0];
    // Madre añadida primero: recibe el segundo apellido
    const mom = (await addPerson(auth, tree.id, { name: 'Carmen', sex: 'female', relation: 'parent', relativeId: root.id })).body.person;
    expect(mom.firstSurname).toBe('López');
    const dad = (await addPerson(auth, tree.id, { name: 'José', sex: 'male', relation: 'parent', relativeId: root.id })).body.person;
    expect(dad.firstSurname).toBe('García');
    // Hijo añadido desde la madre con el padre como otro progenitor: primero el del padre
    await api().patch(`/api/trees/${tree.id}/persons/${root.id}`).set(auth).send({ sex: 'female' });
    const husband = (await addPerson(auth, tree.id, { name: 'Marcos', firstSurname: 'Ruiz', sex: 'male', relation: 'partner', relativeId: root.id })).body.person;
    const kid = (await addPerson(auth, tree.id, { name: 'Lucía', relation: 'child', relativeId: root.id, otherParentId: husband.id })).body.person;
    expect(kid).toMatchObject({ firstSurname: 'Ruiz', secondSurname: 'García' });
  });
});

describe('fallecimiento', () => {
  it('fecha, marca sin fecha y validaciones', async () => {
    const { auth } = await registerUser();
    const tree = await createTree(auth);
    const add = (body) => addPerson(auth, tree.id, { name: 'X', ...body });
    const upd = (id, body) => api().patch(`/api/trees/${tree.id}/persons/${id}`).set(auth).send(body);

    const abuelo = (await add({ birthDate: '1920-01-10', deathDate: '1998-06-02' })).body.person;
    expect(abuelo).toMatchObject({ deceased: true, deathDate: '1998-06-02' });

    const sinFecha = (await add({ deceased: 'true' })).body.person; // multipart envía texto
    expect(sinFecha).toMatchObject({ deceased: true, deathDate: null });

    const vivo = (await add({ birthDate: '1990-01-01' })).body.person;
    expect(vivo).toMatchObject({ deceased: false, deathDate: null });

    // Muerte anterior al nacimiento: al crear y al editar solo una de las dos fechas
    expect((await add({ birthDate: '1990-01-01', deathDate: '1980-01-01' })).status).toBe(400);
    expect((await upd(abuelo.id, { deathDate: '1910-01-01' })).status).toBe(400);
    expect((await upd(abuelo.id, { birthDate: '2000-01-01' })).status).toBe(400);
    expect((await add({ deathDate: '2999-01-01' })).status).toBe(400);

    // Desmarcar «ha fallecido» borra la fecha
    const revive = await upd(abuelo.id, { deceased: false });
    expect(revive.body.person).toMatchObject({ deceased: false, deathDate: null });
    // Poner solo fecha marca como fallecido
    const muere = await upd(vivo.id, { deathDate: '2020-05-05' });
    expect(muere.body.person).toMatchObject({ deceased: true, deathDate: '2020-05-05' });
  });
});

describe('posiciones manuales', () => {
  it('se guardan, se quitan y se restablecen; solo editores', async () => {
    const { auth } = await registerUser();
    const tree = await createTree(auth);
    const root = (await api().get(`/api/trees/${tree.id}`).set(auth)).body.persons[0];
    expect(root.position).toBeNull();
    const kid = (await addPerson(auth, tree.id, { name: 'Hijo', relation: 'child', relativeId: root.id })).body.person;

    const move = await api().patch(`/api/trees/${tree.id}/layout`).set(auth)
      .send({ positions: [{ id: root.id, x: 120.5, y: -40 }, { id: kid.id, x: 300, y: 260 }] });
    expect(move.status).toBe(200);
    let persons = (await api().get(`/api/trees/${tree.id}`).set(auth)).body.persons;
    expect(persons.find((p) => p.id === root.id).position).toEqual({ x: 120.5, y: -40 });

    await api().patch(`/api/trees/${tree.id}/layout`).set(auth).send({ positions: [{ id: kid.id, x: null, y: null }] });
    persons = (await api().get(`/api/trees/${tree.id}`).set(auth)).body.persons;
    expect(persons.find((p) => p.id === kid.id).position).toBeNull();
    expect(persons.find((p) => p.id === root.id).position).not.toBeNull();

    await api().patch(`/api/trees/${tree.id}/layout`).set(auth).send({ reset: true });
    persons = (await api().get(`/api/trees/${tree.id}`).set(auth)).body.persons;
    expect(persons.every((p) => p.position === null)).toBe(true);

    expect((await api().patch(`/api/trees/${tree.id}/layout`).set(auth).send({ positions: [{ id: kid.id, x: 'a', y: 1 }] })).status).toBe(400);

    // Una persona de otro árbol no se toca
    const other = await createTree(auth, { name: 'Otro' });
    const otherRoot = (await api().get(`/api/trees/${other.id}`).set(auth)).body.persons[0];
    await api().patch(`/api/trees/${tree.id}/layout`).set(auth).send({ positions: [{ id: otherRoot.id, x: 1, y: 1 }] });
    expect((await api().get(`/api/trees/${other.id}`).set(auth)).body.persons[0].position).toBeNull();

    // Un lector no puede mover a nadie
    const viewer = await registerUser({ username: 'lector' });
    await api().post(`/api/trees/${tree.id}/shares`).set(auth).send({ userId: viewer.user.id, role: 'viewer' });
    expect((await api().patch(`/api/trees/${tree.id}/layout`).set(viewer.auth).send({ reset: true })).status).toBe(403);
  });
});

describe('parejas: estado, boda y divorcio', () => {
  it('se crean, se editan y se validan', async () => {
    const { auth } = await registerUser();
    const tree = await createTree(auth);
    const full = async () => (await api().get(`/api/trees/${tree.id}`).set(auth)).body;
    const root = (await full()).persons[0];

    // Pareja nueva con boda y divorcio: queda como expareja
    const ex = (await addPerson(auth, tree.id, {
      name: 'Luis', sex: 'male', relation: 'partner', relativeId: root.id, marriageDate: '2010-06-12', divorceDate: '2015-01-20',
    })).body;
    expect(ex.relationships[0]).toMatchObject({ type: 'partner', status: 'ex', marriageDate: '2010-06-12', divorceDate: '2015-01-20' });

    // Sin datos: pareja actual sin fechas
    const cur = (await addPerson(auth, tree.id, { name: 'Pedro', sex: 'male', relation: 'partner', relativeId: root.id })).body;
    const rel = cur.relationships[0];
    expect(rel).toMatchObject({ status: 'current', marriageDate: null, divorceDate: null });

    const patch = (body, id = rel.id) => api().patch(`/api/trees/${tree.id}/relationships/${id}`).set(auth).send(body);
    expect((await patch({ marriageDate: '2018-09-01' })).body.relationship).toMatchObject({ status: 'current', marriageDate: '2018-09-01' });
    expect((await patch({ unionStatus: 'ex' })).body.relationship).toMatchObject({ status: 'ex', divorceDate: null });
    expect((await patch({ divorceDate: '2020-02-02' })).body.relationship).toMatchObject({ status: 'ex', divorceDate: '2020-02-02' });
    // Volver a ser pareja borra el divorcio
    expect((await patch({ unionStatus: 'current' })).body.relationship).toMatchObject({ status: 'current', divorceDate: null, marriageDate: '2018-09-01' });
    expect((await patch({ marriageDate: '' })).body.relationship.marriageDate).toBeNull();

    // Validaciones
    await patch({ marriageDate: '2018-09-01' });
    expect((await patch({ divorceDate: '2017-01-01' })).status).toBe(400);
    expect((await patch({ marriageDate: '2999-01-01' })).status).toBe(400);
    expect((await patch({ unionStatus: 'casados' })).status).toBe(400);
    const badNew = await addPerson(auth, tree.id, { name: 'X', relation: 'partner', relativeId: root.id, marriageDate: '2010-01-01', divorceDate: '2000-01-01' });
    expect(badNew.status).toBe(400);
    expect((await full()).persons.some((p) => p.name === 'X')).toBe(false);

    // Solo para parejas
    const kid = (await addPerson(auth, tree.id, { name: 'Hijo', relation: 'child', relativeId: root.id })).body;
    expect((await patch({ unionStatus: 'ex' }, kid.relationships[0].id)).status).toBe(400);
    expect(kid.relationships[0].status).toBeUndefined();

    const rels = (await full()).relationships.filter((r) => r.type === 'partner');
    expect(rels.map((r) => r.status).sort()).toEqual(['current', 'ex']);
  });
});

describe('hijos fuera del matrimonio', () => {
  it('se marca al crear y se puede cambiar', async () => {
    const { auth } = await registerUser();
    const tree = await createTree(auth);
    const root = (await api().get(`/api/trees/${tree.id}`).set(auth)).body.persons[0];
    const kid = (await addPerson(auth, tree.id, { name: 'Juan', relation: 'child', relativeId: root.id, extramarital: true })).body.person;
    expect(kid.extramarital).toBe(true);
    const normal = (await addPerson(auth, tree.id, { name: 'Ana', relation: 'child', relativeId: root.id })).body.person;
    expect(normal.extramarital).toBe(false);
    const upd = await api().patch(`/api/trees/${tree.id}/persons/${kid.id}`).set(auth).field('extramarital', 'false');
    expect(upd.body.person.extramarital).toBe(false);
  });
});

describe('hermanos sin padres en el árbol', () => {
  it('se relacionan directamente y, al añadir un progenitor, lo comparten', async () => {
    const { auth } = await registerUser();
    const tree = await createTree(auth);
    const full = async () => (await api().get(`/api/trees/${tree.id}`).set(auth)).body;
    const ana = tree.rootPersonId;
    const luis = (await addPerson(auth, tree.id, { name: 'Luis', relation: 'sibling', relativeId: ana })).body.person;
    // Hermano de un hermano: forman un grupo
    const eva = (await addPerson(auth, tree.id, { name: 'Eva', relation: 'sibling', relativeId: luis.id })).body.person;
    let rels = (await full()).relationships;
    expect(rels.filter((r) => r.type === 'sibling')).toHaveLength(2);

    // Duplicado (incluso transitivo) y relaciones imposibles
    const link = (a, b) => api().post(`/api/trees/${tree.id}/relationships`).set(auth).send({ type: 'sibling', personAId: a, personBId: b });
    expect((await link(ana, eva.id)).status).toBe(409);
    expect((await link(ana, ana)).status).toBe(400);
    const wife = (await addPerson(auth, tree.id, { name: 'Esposa', relation: 'partner', relativeId: ana })).body.person;
    expect((await link(ana, wife.id)).status).toBe(400);

    // Se añade la madre de Luis: pasa a ser madre de los tres y sobran las relaciones de hermanos
    const mom = (await addPerson(auth, tree.id, { name: 'Madre', sex: 'female', relation: 'parent', relativeId: luis.id })).body.person;
    rels = (await full()).relationships;
    const kidsOfMom = rels.filter((r) => r.type === 'parent' && r.personAId === mom.id).map((r) => r.personBId).sort();
    expect(kidsOfMom).toEqual([ana, luis.id, eva.id].sort());
    expect(rels.filter((r) => r.type === 'sibling')).toHaveLength(0);
    // Y ahora un hermano nuevo hereda a la madre como siempre
    const sib = (await addPerson(auth, tree.id, { name: 'Pablo', relation: 'sibling', relativeId: ana })).body;
    expect(sib.relationships).toMatchObject([{ type: 'parent', personAId: mom.id }]);
  });

  it('si un hermano ya tiene dos progenitores, conserva la relación de hermanos', async () => {
    const { auth } = await registerUser();
    const tree = await createTree(auth);
    const ana = tree.rootPersonId;
    const luis = (await addPerson(auth, tree.id, { name: 'Luis' })).body.person;
    // Luis ya tiene sus dos progenitores; Ana, ninguno
    await addPerson(auth, tree.id, { name: 'Q1', sex: 'male', relation: 'parent', relativeId: luis.id });
    await addPerson(auth, tree.id, { name: 'Q2', sex: 'female', relation: 'parent', relativeId: luis.id });
    const link = await api().post(`/api/trees/${tree.id}/relationships`).set(auth).send({ type: 'sibling', personAId: ana, personBId: luis.id });
    expect(link.status).toBe(201);
    // Un progenitor nuevo de Ana no cabe en Luis: se queda con la relación de hermanos
    const p1 = (await addPerson(auth, tree.id, { name: 'P1', sex: 'male', relation: 'parent', relativeId: ana })).body.person;
    const rels = (await api().get(`/api/trees/${tree.id}`).set(auth)).body.relationships;
    expect(rels.filter((r) => r.type === 'sibling')).toHaveLength(1);
    expect(rels.some((r) => r.type === 'parent' && r.personAId === p1.id && r.personBId === luis.id)).toBe(false);
  });
});

describe('cambiar un apellido lo cambia en quienes lo heredan', () => {
  it('propaga por padres, hermanos, hijos, abuelos, tíos y primos; no toca lo demás', async () => {
    const { auth } = await registerUser();
    const tree = await createTree(auth, { name: 'García', rootPerson: { name: 'Laura', firstSurname: 'García', secondSurname: 'López' } });
    const laura = tree.rootPersonId;
    const add = async (body) => (await addPerson(auth, tree.id, body)).body.person;
    const link = (type, a, b) => api().post(`/api/trees/${tree.id}/relationships`).set(auth).send({ type, personAId: a, personBId: b });
    const pedro = await add({ name: 'Pedro', firstSurname: 'García', secondSurname: 'Sanz', sex: 'male', relation: 'parent', relativeId: laura });
    const carmen = await add({ name: 'Carmen', firstSurname: 'López', secondSurname: 'Vidal', sex: 'female', relation: 'parent', relativeId: laura });
    const juan = await add({ name: 'Juan', firstSurname: 'García', secondSurname: 'Pérez', sex: 'male', relation: 'parent', relativeId: pedro.id });
    const anaS = await add({ name: 'Ana', firstSurname: 'Sanz', secondSurname: 'Gil', sex: 'female', relation: 'parent', relativeId: pedro.id });
    const luis = await add({ name: 'Luis', firstSurname: 'García', secondSurname: 'Sanz', sex: 'male', relation: 'sibling', relativeId: pedro.id });
    const eva = await add({ name: 'Eva', firstSurname: 'Ruiz', secondSurname: 'Mora', relation: 'partner', relativeId: luis.id });
    const marta = await add({ name: 'Marta', firstSurname: 'García', secondSurname: 'Ruiz', relation: 'child', relativeId: luis.id, otherParentId: eva.id });
    const sara = await add({ name: 'Sara', firstSurname: 'Garcia', secondSurname: 'López', relation: 'sibling', relativeId: laura }); // sin tilde
    const raul = await add({ name: 'Raúl', firstSurname: 'Novo', secondSurname: 'López', relation: 'sibling', relativeId: laura }); // escrito a mano
    const tomas = await add({ name: 'Tomás', firstSurname: 'Martín', secondSurname: 'Gil', sex: 'male', relation: 'partner', relativeId: laura });
    const hugo = await add({ name: 'Hugo', firstSurname: 'Martín', secondSurname: 'García', relation: 'child', relativeId: laura, otherParentId: tomas.id });
    const otro = await add({ name: 'Otro', firstSurname: 'García', secondSurname: 'López' }); // sin relación
    await link('partner', pedro.id, carmen.id);

    // Vista previa: no cambia nada
    const impact = await api().post(`/api/trees/${tree.id}/persons/${laura}/surname-impact`).set(auth).send({ firstSurname: 'García de la Torre' });
    const names = impact.body.affected.map((p) => p.name).sort();
    expect(names).toEqual(['Hugo', 'Juan', 'Luis', 'Marta', 'Pedro', 'Sara'].sort());
    expect(impact.body.affected.find((p) => p.name === 'Hugo')).toMatchObject({ firstSurname: 'Martín', secondSurname: 'García de la Torre' });

    // Sin propagar: solo Laura
    await api().patch(`/api/trees/${tree.id}/persons/${laura}`).set(auth).send({ secondSurname: 'López' });
    const get = async () => Object.fromEntries((await api().get(`/api/trees/${tree.id}`).set(auth)).body.persons.map((p) => [p.name, `${p.firstSurname} ${p.secondSurname}`]));
    expect((await get()).Pedro).toBe('García Sanz');

    // Propagando el primer apellido
    const res = await api().patch(`/api/trees/${tree.id}/persons/${laura}`).set(auth).send({ firstSurname: 'García de la Torre', propagateSurnames: true });
    expect(res.body.surnamesUpdated).toBe(6);
    let all = await get();
    expect(all).toMatchObject({
      Laura: 'García de la Torre López', Pedro: 'García de la Torre Sanz', Juan: 'García de la Torre Pérez',
      Luis: 'García de la Torre Sanz', Marta: 'García de la Torre Ruiz', Sara: 'García de la Torre López',
      Hugo: 'Martín García de la Torre',
      Ana: 'Sanz Gil', Carmen: 'López Vidal', Eva: 'Ruiz Mora', Raúl: 'Novo López', Tomás: 'Martín Gil', Otro: 'García López',
    });

    // El segundo apellido viene de la madre y lo comparten los hermanos, no los hijos
    await api().patch(`/api/trees/${tree.id}/persons/${laura}`).set(auth).send({ secondSurname: 'Lopes', propagateSurnames: true });
    all = await get();
    expect(all).toMatchObject({ Laura: 'García de la Torre Lopes', Carmen: 'Lopes Vidal', Sara: 'García de la Torre Lopes', Raúl: 'Novo Lopes', Hugo: 'Martín García de la Torre' });

    // Corregir solo una tilde también se propaga
    await api().patch(`/api/trees/${tree.id}/persons/${laura}`).set(auth).send({ secondSurname: 'Lopés', propagateSurnames: true });
    expect((await get()).Carmen).toBe('Lopés Vidal');
  });
});

describe('fecha de nacimiento: exacta o solo el año', () => {
  it('acepta las dos formas y valida', async () => {
    const { auth } = await registerUser();
    const tree = await createTree(auth, { name: 'Años', rootPerson: { name: 'Abuelo', birthDate: '1890' } });
    const root = (await api().get(`/api/trees/${tree.id}`).set(auth)).body.persons[0];
    expect(root.birthDate).toBe('1890');

    const p = (await addPerson(auth, tree.id, { name: 'Ana', birthDate: '1950' })).body.person;
    expect(p.birthDate).toBe('1950');
    const patch = (body) => api().patch(`/api/trees/${tree.id}/persons/${p.id}`).set(auth).send(body);
    expect((await patch({ birthDate: '1950-07-14' })).body.person.birthDate).toBe('1950-07-14');
    expect((await patch({ birthDate: '1951' })).body.person.birthDate).toBe('1951');

    // Fallecida el mismo año del nacimiento: válido; año anterior: no
    expect((await patch({ deathDate: '1951-03-01' })).status).toBe(200);
    expect((await patch({ deathDate: '1950-12-31' })).status).toBe(400);

    const nextYear = String(new Date().getFullYear() + 1);
    for (const bad of ['999', '19500', nextYear, '1950-02-30', '50']) {
      expect((await patch({ birthDate: bad })).status, bad).toBe(400);
    }
    // Ordenación y edad siguen funcionando con multipart
    const mp = await api().patch(`/api/trees/${tree.id}/persons/${p.id}`).set(auth).field('birthDate', '1949');
    expect(mp.body.person.birthDate).toBe('1949');
  });
});

describe('fecha de fallecimiento: exacta o solo el año', () => {
  it('acepta las dos formas, valida y conserva la precisión', async () => {
    const { auth } = await registerUser();
    const tree = await createTree(auth);
    const p = (await addPerson(auth, tree.id, { name: 'Abuela', birthDate: '1920', deathDate: '1998' })).body.person;
    expect(p).toMatchObject({ birthDate: '1920', deathDate: '1998', deceased: true });
    const patch = (body) => api().patch(`/api/trees/${tree.id}/persons/${p.id}`).set(auth).send(body);
    // Editar otra cosa no cambia la precisión
    expect((await patch({ description: 'x' })).body.person.deathDate).toBe('1998');
    expect((await patch({ deathDate: '1998-03-04' })).body.person.deathDate).toBe('1998-03-04');
    expect((await patch({ deathDate: '1999' })).body.person.deathDate).toBe('1999');
    // Mismo año que el nacimiento, aunque el nacimiento sea una fecha exacta posterior al 1 de enero
    expect((await patch({ birthDate: '1999-11-20', deathDate: '1999' })).status).toBe(200);
    expect((await patch({ deathDate: '1998' })).status).toBe(400);
    const nextYear = String(new Date().getFullYear() + 1);
    expect((await patch({ deathDate: nextYear })).status).toBe(400);
    // Desmarcar «ha fallecido» borra la fecha
    expect((await patch({ deceased: false })).body.person).toMatchObject({ deceased: false, deathDate: null });
  });
});
