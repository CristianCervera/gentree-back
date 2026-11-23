import request from 'supertest';
import { createApp } from '../src/app.js';
import { db } from '../src/db/knex.js';

export const app = createApp();
export const api = () => request(app);

export async function resetDb() {
  await db.raw('TRUNCATE admin_actions, tree_activity, messages, tree_invites, tree_positions, tree_sources, tree_shares, relationships, persons, trees, users RESTART IDENTITY CASCADE');
}

let n = 0;
export async function registerUser(overrides = {}) {
  n += 1;
  const body = { username: `user${n}_${Date.now() % 100000}`, password: 'secreto123', displayName: `Usuario ${n}`, ...overrides };
  const res = await api().post('/api/auth/register').send(body);
  if (res.status !== 201) throw new Error(`register failed: ${JSON.stringify(res.body)}`);
  return { ...res.body, auth: { Authorization: `Bearer ${res.body.token}` } };
}

export { db };
