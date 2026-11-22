import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { api, db, registerUser, resetDb } from './helpers.js';

beforeEach(resetDb);
afterAll(() => db.destroy());

async function withRole(role, overrides = {}) {
  const u = await registerUser(overrides);
  await db('users').where({ id: u.user.id }).update({ role });
  return u;
}

describe('panel de administración', () => {
  it('solo accede la administración', async () => {
    const normal = await registerUser();
    expect((await api().get('/api/admin/stats').set(normal.auth)).status).toBe(403);
    expect((await api().get('/api/admin/stats')).status).toBe(401);
    const admin = await withRole('admin');
    const stats = await api().get('/api/admin/stats').set(admin.auth);
    expect(stats.status).toBe(200);
    expect(stats.body.totals).toMatchObject({ users: 2, admins: 1 });
    expect(stats.body.signups).toHaveLength(30);
    expect(stats.body.signups.at(-1).n).toBe(2);
  });

  it('lista, busca y filtra usuarios con sus cifras', async () => {
    const admin = await withRole('admin');
    const ana = await registerUser({ displayName: 'Ana Buscable' });
    await api().post('/api/trees').set(ana.auth).send({ name: 'Árbol de Ana', rootPerson: { sex: 'female', birthDate: '1980-01-01' } });
    const res = await api().get('/api/admin/users?q=buscable').set(admin.auth);
    expect(res.body.total).toBe(1);
    expect(res.body.users[0]).toMatchObject({ displayName: 'Ana Buscable', trees: 1, persons: 1, role: 'user', disabled: false });
    expect(res.body.users[0].password_hash).toBeUndefined();
    expect((await api().get('/api/admin/users?role=admin').set(admin.auth)).body.total).toBe(1);
    const detail = await api().get(`/api/admin/users/${ana.user.id}`).set(admin.auth);
    expect(detail.body.trees[0]).toMatchObject({ name: 'Árbol de Ana', personCount: 1 });
  });

  it('desactivar una cuenta corta su acceso; reactivarla lo devuelve', async () => {
    const admin = await withRole('admin');
    const pepe = await registerUser({ username: 'pepe' });
    const off = await api().patch(`/api/admin/users/${pepe.user.id}`).set(admin.auth).send({ disabled: true });
    expect(off.body.user.disabled).toBe(true);
    expect((await api().get('/api/auth/me').set(pepe.auth)).status).toBe(401);
    const login = await api().post('/api/auth/login').send({ username: 'pepe', password: 'secreto123' });
    expect(login.status).toBe(403);
    await api().patch(`/api/admin/users/${pepe.user.id}`).set(admin.auth).send({ disabled: false });
    expect((await api().post('/api/auth/login').send({ username: 'pepe', password: 'secreto123' })).status).toBe(200);
  });

  it('protecciones: uno mismo, otros administradores y cambio de rol', async () => {
    const admin = await withRole('admin');
    const otherAdmin = await withRole('admin');
    const superA = await withRole('superadmin');
    const user = await registerUser();
    expect((await api().patch(`/api/admin/users/${admin.user.id}`).set(admin.auth).send({ disabled: true })).status).toBe(403);
    expect((await api().patch(`/api/admin/users/${otherAdmin.user.id}`).set(admin.auth).send({ disabled: true })).status).toBe(403);
    expect((await api().patch(`/api/admin/users/${user.user.id}`).set(admin.auth).send({ role: 'admin' })).status).toBe(403);
    expect((await api().delete(`/api/admin/users/${user.user.id}`).set(admin.auth)).status).toBe(403);
    // El superadministrador sí puede
    const promoted = await api().patch(`/api/admin/users/${user.user.id}`).set(superA.auth).send({ role: 'admin' });
    expect(promoted.body.user.role).toBe('admin');
    expect((await api().patch(`/api/admin/users/${superA.user.id}`).set(superA.auth).send({ role: 'user' })).status).toBe(403);
  });

  it('restablecer contraseña, eliminar usuario y árbol, y registro de actividad', async () => {
    const superA = await withRole('superadmin');
    const luis = await registerUser({ username: 'luis' });
    const tree = (await api().post('/api/trees').set(luis.auth).send({ name: 'De Luis', rootPerson: { sex: 'male', birthDate: '1980-01-01' } })).body.tree;

    const reset = await api().post(`/api/admin/users/${luis.user.id}/reset-password`).set(superA.auth);
    expect(reset.body.password).toMatch(/^[a-zA-Z2-9]{14}$/);
    expect((await api().post('/api/auth/login').send({ username: 'luis', password: reset.body.password })).status).toBe(200);

    // La administración ve cualquier árbol, solo en lectura
    const view = await api().get(`/api/trees/${tree.id}`).set(superA.auth);
    expect(view.body.tree.role).toBe('viewer');
    expect((await api().post(`/api/trees/${tree.id}/persons`).set(superA.auth).send({ name: 'X', sex: 'male', birthDate: '1980-01-01' })).status).toBe(403);

    const trees = await api().get('/api/admin/trees?q=luis').set(superA.auth);
    expect(trees.body.trees[0]).toMatchObject({ name: 'De Luis', personCount: 1, owner: { username: 'luis' } });
    expect((await api().delete(`/api/admin/trees/${tree.id}`).set(superA.auth)).status).toBe(204);
    expect((await api().delete(`/api/admin/users/${luis.user.id}`).set(superA.auth)).status).toBe(204);
    expect((await api().get(`/api/admin/users/${luis.user.id}`).set(superA.auth)).status).toBe(404);

    const log = await api().get('/api/admin/audit').set(superA.auth);
    expect(log.body.entries.map((e) => e.action)).toEqual(['user.delete', 'tree.delete', 'user.reset_password']);
  });

  it('cambiar la propia contraseña', async () => {
    const u = await registerUser({ username: 'marta' });
    expect((await api().post('/api/auth/password').set(u.auth).send({ currentPassword: 'mal', newPassword: 'nuevaclave1' })).status).toBe(400);
    expect((await api().post('/api/auth/password').set(u.auth).send({ currentPassword: 'secreto123', newPassword: 'corta' })).status).toBe(400);
    expect((await api().post('/api/auth/password').set(u.auth).send({ currentPassword: 'secreto123', newPassword: 'nuevaclave1' })).status).toBe(200);
    expect((await api().post('/api/auth/login').send({ username: 'marta', password: 'nuevaclave1' })).status).toBe(200);
  });
});
