import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { api, db, registerUser, resetDb } from './helpers.js';

beforeEach(resetDb);
afterAll(() => db.destroy());

describe('mensajes', () => {
  it('envía mensajes, lista conversaciones y marca como leídos', async () => {
    const a = await registerUser({ displayName: 'Alicia' });
    const b = await registerUser({ displayName: 'Bruno' });
    const c = await registerUser({ displayName: 'Carla' });

    const search = await api().get('/api/users?q=brun').set(a.auth);
    expect(search.body.users.map((u) => u.id)).toEqual([b.user.id]);

    await api().post(`/api/messages/${b.user.id}`).set(a.auth).send({ body: 'Hola Bruno' }).expect(201);
    await api().post(`/api/messages/${a.user.id}`).set(b.auth).send({ body: 'Hola Alicia' }).expect(201);
    await api().post(`/api/messages/${b.user.id}`).set(a.auth).send({ body: '¿Qué tal?' }).expect(201);
    await api().post(`/api/messages/${b.user.id}`).set(c.auth).send({ body: 'Soy Carla' }).expect(201);
    expect((await api().post(`/api/messages/${b.user.id}`).set(a.auth).send({ body: '   ' })).status).toBe(400);
    expect((await api().post(`/api/messages/${a.user.id}`).set(a.auth).send({ body: 'yo' })).status).toBe(400);

    const convs = await api().get('/api/messages/conversations').set(b.auth);
    expect(convs.body.conversations).toHaveLength(2);
    expect(convs.body.conversations[0]).toMatchObject({ user: { id: c.user.id }, unread: 1 });
    expect(convs.body.conversations[1]).toMatchObject({ user: { id: a.user.id }, unread: 2, lastMessage: { body: '¿Qué tal?' } });

    expect((await api().get('/api/messages/unread-count').set(b.auth)).body.count).toBe(3);

    const history = await api().get(`/api/messages/${a.user.id}`).set(b.auth);
    expect(history.body.messages.map((m) => m.body)).toEqual(['Hola Bruno', 'Hola Alicia', '¿Qué tal?']);
    expect(history.body.hasMore).toBe(false);

    const read = await api().post(`/api/messages/${a.user.id}/read`).set(b.auth);
    expect(read.body.updated).toBe(2);
    expect((await api().get('/api/messages/unread-count').set(b.auth)).body.count).toBe(1);

    // Carla no ve la conversación entre Alicia y Bruno
    const cConvs = await api().get('/api/messages/conversations').set(c.auth);
    expect(cConvs.body.conversations).toHaveLength(1);
  });
});
