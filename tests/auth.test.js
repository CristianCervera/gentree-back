import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { api, db, registerUser, resetDb } from './helpers.js';

vi.mock('../src/services/google.js', () => ({
  verifyGoogleCredential: vi.fn(async (credential) => ({
    sub: `google-${credential}`,
    email: `${credential}@gmail.com`,
    email_verified: true,
    name: `Google ${credential}`,
    picture: 'https://example.com/p.png',
  })),
}));

beforeEach(resetDb);
afterAll(() => db.destroy());

describe('auth', () => {
  it('registra, inicia sesión y devuelve el perfil', async () => {
    const reg = await api().post('/api/auth/register').send({ username: 'ana', password: 'secreto123', email: 'Ana@Mail.com' });
    expect(reg.status).toBe(201);
    expect(reg.body.user).toMatchObject({ username: 'ana', displayName: 'ana', email: 'ana@mail.com', hasPassword: true });
    expect(reg.body.user.password_hash).toBeUndefined();

    const byUser = await api().post('/api/auth/login').send({ username: 'ANA', password: 'secreto123' });
    expect(byUser.status).toBe(200);
    const byEmail = await api().post('/api/auth/login').send({ username: 'ana@mail.com', password: 'secreto123' });
    expect(byEmail.status).toBe(200);

    const me = await api().get('/api/auth/me').set('Authorization', `Bearer ${byUser.body.token}`);
    expect(me.body.user.username).toBe('ana');
  });

  it('rechaza duplicados, contraseñas cortas y credenciales erróneas', async () => {
    await registerUser({ username: 'pepe' });
    expect((await api().post('/api/auth/register').send({ username: 'PEPE', password: 'secreto123' })).status).toBe(409);
    expect((await api().post('/api/auth/register').send({ username: 'otro', password: '123' })).status).toBe(400);
    expect((await api().post('/api/auth/login').send({ username: 'pepe', password: 'malmalmal' })).status).toBe(401);
    expect((await api().get('/api/auth/me')).status).toBe(401);
    expect((await api().get('/api/auth/me').set('Authorization', 'Bearer xxx')).status).toBe(401);
  });

  it('crea o vincula cuentas con Google', async () => {
    const first = await api().post('/api/auth/google').send({ credential: 'maria' });
    expect(first.status).toBe(200);
    expect(first.body.user).toMatchObject({ username: 'maria', hasGoogle: true, hasPassword: false });
    const again = await api().post('/api/auth/google').send({ credential: 'maria' });
    expect(again.body.user.id).toBe(first.body.user.id);

    // Vincula con un usuario existente por email
    const local = await registerUser({ username: 'luis', email: 'luis@gmail.com' });
    const linked = await api().post('/api/auth/google').send({ credential: 'luis' });
    expect(linked.body.user.id).toBe(local.user.id);
    expect(linked.body.user.hasGoogle).toBe(true);
  });
});
