import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { api, db, registerUser, resetDb } from './helpers.js';

beforeEach(resetDb);
afterAll(() => db.destroy());

async function setup() {
  const owner = await registerUser({ username: 'duena', displayName: 'Ana Dueña' });
  const tree = (await api().post('/api/trees').set(owner.auth).send({ name: 'Familia García', rootPerson: { sex: 'female', birthDate: '1980' } })).body.tree;
  const create = (body) => api().post(`/api/trees/${tree.id}/invites`).set(owner.auth).send(body);
  return { owner, tree, create };
}

describe('invitaciones por enlace', () => {
  it('solo ver: vista previa sin sesión, aceptar con sesión y acceso de lectura', async () => {
    const { owner, tree, create } = await setup();
    const { invite } = (await create({ role: 'viewer', expiresIn: '7d' })).body;
    expect(invite.token).toMatch(/^[\w-]{32}$/);

    const preview = await api().get(`/api/invites/${invite.token}`);
    expect(preview.status).toBe(200);
    expect(preview.body.invite).toMatchObject({ treeName: 'Familia García', role: 'viewer', persons: 1, owner: { displayName: 'Ana Dueña' } });

    // Aceptar exige sesión
    expect((await api().post(`/api/invites/${invite.token}/accept`)).status).toBe(401);
    const guest = await registerUser({ username: 'invitado' });
    const acc = await api().post(`/api/invites/${invite.token}/accept`).set(guest.auth);
    expect(acc.body).toEqual({ treeId: tree.id, role: 'viewer' });
    const view = await api().get(`/api/trees/${tree.id}`).set(guest.auth);
    expect(view.body.tree.role).toBe('viewer');
    expect((await api().post(`/api/trees/${tree.id}/persons`).set(guest.auth).send({ name: 'X', sex: 'male', birthDate: '1990' })).status).toBe(403);

    // Aparece en la lista de personas con acceso y el enlace cuenta un uso
    const shares = (await api().get(`/api/trees/${tree.id}/shares`).set(owner.auth)).body.shares;
    expect(shares.map((s) => s.user.username)).toEqual(['invitado']);
    const invites = (await api().get(`/api/trees/${tree.id}/invites`).set(owner.auth)).body.invites;
    expect(invites[0].uses).toBe(1);
    // Volver a abrirlo no suma otro uso
    await api().post(`/api/invites/${invite.token}/accept`).set(guest.auth);
    expect((await api().get(`/api/trees/${tree.id}/invites`).set(owner.auth)).body.invites[0].uses).toBe(1);
  });

  it('ver y editar; nunca rebaja un permiso; la propietaria no cambia', async () => {
    const { owner, tree, create } = await setup();
    const edit = (await create({ role: 'editor' })).body.invite;
    const view = (await create({ role: 'viewer' })).body.invite;
    const guest = await registerUser({ username: 'editora' });
    expect((await api().post(`/api/invites/${edit.token}/accept`).set(guest.auth)).body.role).toBe('editor');
    expect((await api().post(`/api/trees/${tree.id}/persons`).set(guest.auth).send({ name: 'Nuevo', sex: 'male', birthDate: '1990' })).status).toBe(201);
    // Un enlace de solo ver no le quita la edición
    expect((await api().post(`/api/invites/${view.token}/accept`).set(guest.auth)).body.role).toBe('editor');
    // La propia dueña abre su enlace
    expect((await api().post(`/api/invites/${view.token}/accept`).set(owner.auth)).body.role).toBe('owner');
  });

  it('revocar, caducar y permisos', async () => {
    const { owner, tree, create } = await setup();
    const inv = (await create({ role: 'viewer' })).body.invite;
    const other = await registerUser({ username: 'otro' });
    // Solo la propietaria gestiona enlaces
    expect((await api().post(`/api/trees/${tree.id}/invites`).set(other.auth).send({})).status).toBe(404);
    expect((await api().post(`/api/trees/${tree.id}/invites`).set(owner.auth).send({ role: 'owner' })).status).toBe(400);

    expect((await api().delete(`/api/trees/${tree.id}/invites/${inv.id}`).set(owner.auth)).status).toBe(204);
    expect((await api().get(`/api/invites/${inv.token}`)).status).toBe(404);
    expect((await api().post(`/api/invites/${inv.token}/accept`).set(other.auth)).status).toBe(404);
    expect((await api().get(`/api/trees/${tree.id}/invites`).set(owner.auth)).body.invites).toHaveLength(0);

    const old = (await create({ role: 'viewer', expiresIn: '1d' })).body.invite;
    await db('tree_invites').where({ id: old.id }).update({ expires_at: new Date(Date.now() - 1000) });
    expect((await api().get(`/api/invites/${old.token}`)).status).toBe(410);
    const never = (await create({ expiresIn: 'never' })).body.invite;
    expect(never.expiresAt).toBeNull();
    expect((await api().get('/api/invites/inventado')).status).toBe(404);
  });
});
