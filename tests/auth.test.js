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

describe('preferencias e idioma', () => {
  it('guarda idioma y tema en el perfil', async () => {
    const reg = await api().post('/api/auth/register').send({ username: 'eva', password: 'secreto123', locale: 'en', theme: 'dark' });
    expect(reg.body.user.preferences).toEqual({ locale: 'en', theme: 'dark', appearance: null });
    const auth = { Authorization: `Bearer ${reg.body.token}` };

    const upd = await api().patch('/api/auth/me').set(auth).send({ theme: 'light', locale: 'es' });
    expect(upd.body.user.preferences).toEqual({ locale: 'es', theme: 'light', appearance: null });
    expect((await api().get('/api/auth/me').set(auth)).body.user.preferences.theme).toBe('light');
    expect((await api().patch('/api/auth/me').set(auth).send({ theme: 'azul' })).status).toBe(400);

    const def = await registerUser();
    expect(def.user.preferences).toEqual({ locale: 'es', theme: 'system', appearance: null });
  });

  it('traduce los errores al inglés', async () => {
    const anon = await api().post('/api/auth/login').set('Accept-Language', 'en-US,en;q=0.9').send({ username: 'x', password: 'y' });
    expect(anon.body.error).toBe('Incorrect username or password');
    const es = await api().post('/api/auth/login').send({ username: 'x', password: 'y' });
    expect(es.body.error).toBe('Usuario o contraseña incorrectos');

    // Con sesión manda la preferencia del usuario
    const { auth } = await registerUser({ locale: 'en' });
    const res = await api().get('/api/trees/00000000-0000-0000-0000-000000000000').set(auth);
    expect(res.body.error).toBe('Tree not found');
    const val = await api().post('/api/trees').set(auth).send({ name: '' });
    expect(val.body.error).toBe('The tree name is required');
  });
});

describe('salud', () => {
  it('/api/health informa del estado de la base de datos', async () => {
    const res = await api().get('/api/health');
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ ok: true });
    expect(['starting', 'ok', 'error']).toContain(res.body.db);
  });
});

describe('apariencia personalizada', () => {
  it('se guarda en la cuenta, se valida y se puede restablecer', async () => {
    const { auth } = await registerUser();
    const me = async () => (await api().get('/api/auth/me').set(auth)).body.user.preferences.appearance;
    expect(await me()).toBeNull();
    const look = { accent: '#AA3366', tone: 'paper', canvas: 'grid', textSize: 'large', glass: 40 };
    const res = await api().patch('/api/auth/me').set(auth).send({ appearance: look });
    expect(res.status).toBe(200);
    expect(await me()).toEqual({ ...look, accent: '#aa3366' });
    expect((await api().patch('/api/auth/me').set(auth).send({ appearance: { accent: 'blue' } })).status).toBe(200);
    expect(await me()).toEqual({ accent: 'blue' });
    for (const bad of [{ accent: 'red; x' }, { tone: 'negro' }, { canvas: 'wood' }, { textSize: 'xl' }, { glass: 101 }, { glass: 12.5 }, { glass: '50' }, { other: 1 }]) {
      expect((await api().patch('/api/auth/me').set(auth).send({ appearance: bad })).status, JSON.stringify(bad)).toBe(400);
    }
    await api().patch('/api/auth/me').set(auth).send({ appearance: null });
    expect(await me()).toBeNull();
  });
});
