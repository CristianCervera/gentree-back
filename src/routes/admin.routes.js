import crypto from 'node:crypto';
import { Router } from 'express';
import bcrypt from 'bcryptjs';
import { z } from 'zod';
import { db } from '../db/knex.js';
import { requireAuth, requireRole } from '../middleware/auth.js';
import { validate } from '../utils/validate.js';
import { forbidden, notFound } from '../utils/httpError.js';
import { privateUser, serializeTree } from '../utils/serializers.js';
import { removePhoto } from '../services/storage.js';
import { emitToUser } from '../realtime.js';

/**
 * API del panel de administración (/api/admin).
 * - admin: ve todo, desactiva/reactiva usuarios normales, restablece sus contraseñas y elimina árboles.
 * - superadmin: además cambia roles, gestiona a otros administradores y elimina usuarios.
 * Nadie puede desactivarse, eliminarse ni cambiar su propio rol. El contenido de los mensajes
 * privados no se expone: solo cifras.
 */
const router = Router();
router.use(requireAuth, requireRole('admin'));

const ROLES = ['user', 'admin', 'superadmin'];
const isStaff = (u) => u.role === 'admin' || u.role === 'superadmin';
const pageParams = (q) => {
  const limit = Math.min(Math.max(Number(q.limit) || 25, 1), 100);
  const page = Math.max(Number(q.page) || 1, 1);
  return { limit, page, offset: (page - 1) * limit };
};
const likeOf = (q) => `%${String(q).trim().replace(/[%_\\]/g, '\\$&')}%`;

async function audit(req, action, target = {}, details = null) {
  await db('admin_actions').insert({
    actor_id: req.user.id,
    actor_name: req.user.username,
    action,
    target_type: target.type || null,
    target_id: target.id || null,
    target_label: (target.label || '').slice(0, 200),
    details: details ? JSON.stringify(details) : null,
  });
}

/** Comprueba que quien actúa puede gestionar a ese usuario. */
function assertCanManage(actor, target) {
  if (actor.id === target.id) throw forbidden('No puedes hacer esto con tu propia cuenta');
  if (isStaff(target) && actor.role !== 'superadmin') {
    throw forbidden('Solo un superadministrador puede gestionar a otros administradores');
  }
}

const adminUser = (u) => ({
  ...privateUser(u),
  disabled: u.disabled,
  lastLoginAt: u.last_login_at,
  trees: u.tree_count !== undefined ? Number(u.tree_count) : undefined,
  persons: u.person_count !== undefined ? Number(u.person_count) : undefined,
  messages: u.message_count !== undefined ? Number(u.message_count) : undefined,
});

/* ---------- Resumen ---------- */
router.get('/stats', async (_req, res) => {
  const one = async (sql) => Number((await db.raw(sql)).rows[0].n);
  const [users, trees, persons, messages, shares, active7, new30, messages7, admins, disabled] = await Promise.all([
    one('SELECT count(*) n FROM users'),
    one('SELECT count(*) n FROM trees'),
    one('SELECT count(*) n FROM persons'),
    one('SELECT count(*) n FROM messages'),
    one('SELECT count(*) n FROM tree_shares'),
    one(`SELECT count(*) n FROM users WHERE last_login_at > now() - interval '7 days'`),
    one(`SELECT count(*) n FROM users WHERE created_at > now() - interval '30 days'`),
    one(`SELECT count(*) n FROM messages WHERE created_at > now() - interval '7 days'`),
    one(`SELECT count(*) n FROM users WHERE role IN ('admin', 'superadmin')`),
    one('SELECT count(*) n FROM users WHERE disabled'),
  ]);
  const series = async (table) =>
    (
      await db.raw(
        `SELECT to_char(d, 'YYYY-MM-DD') AS day, count(t.created_at)::int AS n
         FROM generate_series(current_date - interval '29 days', current_date, interval '1 day') d
         LEFT JOIN ${table} t ON t.created_at >= d AND t.created_at < d + interval '1 day'
         GROUP BY d ORDER BY d`,
      )
    ).rows;
  const [signups, newPersons] = await Promise.all([series('users'), series('persons')]);
  const topTrees = (
    await db.raw(
      `SELECT t.id, t.name, u.username AS owner, count(p.id)::int AS persons
       FROM trees t JOIN users u ON u.id = t.owner_id LEFT JOIN persons p ON p.tree_id = t.id
       GROUP BY t.id, u.username ORDER BY persons DESC, t.created_at LIMIT 5`,
    )
  ).rows;
  res.json({
    totals: { users, trees, persons, messages, shares, active7, new30, messages7, admins, disabled },
    signups,
    newPersons,
    topTrees,
  });
});

/* ---------- Usuarios ---------- */
router.get('/users', async (req, res) => {
  const { limit, page, offset } = pageParams(req.query);
  const q = db('users as u');
  if (req.query.q) {
    const like = likeOf(req.query.q);
    q.where((w) => w.whereILike('u.username', like).orWhereILike('u.display_name', like).orWhereILike('u.email', like));
  }
  if (ROLES.includes(req.query.role)) q.where('u.role', req.query.role);
  if (req.query.status === 'disabled') q.where('u.disabled', true);
  if (req.query.status === 'active') q.where('u.disabled', false);

  const [{ count }] = await q.clone().count('* as count');
  const rows = await q
    .select(
      'u.*',
      db.raw('(SELECT count(*) FROM trees t WHERE t.owner_id = u.id) AS tree_count'),
      db.raw('(SELECT count(*) FROM persons p JOIN trees t ON t.id = p.tree_id WHERE t.owner_id = u.id) AS person_count'),
      db.raw('(SELECT count(*) FROM messages m WHERE m.sender_id = u.id) AS message_count'),
    )
    .orderBy('u.created_at', 'desc')
    .limit(limit)
    .offset(offset);
  res.json({ users: rows.map(adminUser), total: Number(count), page, limit });
});

async function getUser(id) {
  const user = await db('users').where({ id }).first();
  if (!user) throw notFound('Usuario no encontrado');
  return user;
}

router.get('/users/:id', async (req, res) => {
  const user = await getUser(req.params.id);
  const trees = await db('trees as t')
    .where('t.owner_id', user.id)
    .select('t.*', db.raw('(SELECT count(*)::int FROM persons p WHERE p.tree_id = t.id) AS person_count'))
    .orderBy('t.updated_at', 'desc');
  const sharedWith = Number((await db('tree_shares').where({ user_id: user.id }).count('* as n'))[0].n);
  const messages = Number((await db('messages').where({ sender_id: user.id }).count('* as n'))[0].n);
  res.json({
    user: adminUser(user),
    trees: trees.map((t) => ({ ...serializeTree(t), personCount: t.person_count })),
    sharedWith,
    messages,
  });
});

router.patch('/users/:id', async (req, res) => {
  const target = await getUser(req.params.id);
  const data = validate(
    z.object({
      role: z.enum(ROLES).optional(),
      disabled: z.boolean().optional(),
      displayName: z.string().trim().min(1).max(100).optional(),
    }),
    req.body,
  );
  assertCanManage(req.user, target);
  if (data.role !== undefined && req.user.role !== 'superadmin') throw forbidden('Solo un superadministrador puede hacer esto');

  const patch = { updated_at: db.fn.now() };
  if (data.role !== undefined) patch.role = data.role;
  if (data.disabled !== undefined) patch.disabled = data.disabled;
  if (data.displayName !== undefined) patch.display_name = data.displayName;
  const [updated] = await db('users').where({ id: target.id }).update(patch).returning('*');

  const label = target.username;
  if (data.role !== undefined && data.role !== target.role) await audit(req, 'user.role', { type: 'user', id: target.id, label }, { from: target.role, to: data.role });
  if (data.disabled !== undefined && data.disabled !== target.disabled) {
    await audit(req, data.disabled ? 'user.disable' : 'user.enable', { type: 'user', id: target.id, label });
    if (data.disabled) emitToUser(target.id, 'account:disabled', {});
  }
  if (data.displayName !== undefined && data.displayName !== target.display_name) {
    await audit(req, 'user.rename', { type: 'user', id: target.id, label }, { from: target.display_name, to: data.displayName });
  }
  res.json({ user: adminUser(updated) });
});

/** Genera una contraseña temporal legible (sin caracteres ambiguos) y la devuelve una única vez. */
router.post('/users/:id/reset-password', async (req, res) => {
  const target = await getUser(req.params.id);
  assertCanManage(req.user, target);
  const alphabet = 'abcdefghijkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const password = Array.from(crypto.randomBytes(14), (b) => alphabet[b % alphabet.length]).join('');
  await db('users').where({ id: target.id }).update({ password_hash: await bcrypt.hash(password, 10), updated_at: db.fn.now() });
  await audit(req, 'user.reset_password', { type: 'user', id: target.id, label: target.username });
  res.json({ password });
});

router.delete('/users/:id', requireRole('superadmin'), async (req, res) => {
  const target = await getUser(req.params.id);
  assertCanManage(req.user, target);
  const photos = await db('persons as p')
    .join('trees as t', 't.id', 'p.tree_id')
    .where('t.owner_id', target.id)
    .whereNotNull('p.photo_url')
    .pluck('p.photo_url');
  await db('users').where({ id: target.id }).del(); // árboles, personas, mensajes… en cascada
  await Promise.all(photos.map(removePhoto));
  await audit(req, 'user.delete', { type: 'user', id: target.id, label: target.username });
  res.status(204).end();
});

/* ---------- Árboles ---------- */
router.get('/trees', async (req, res) => {
  const { limit, page, offset } = pageParams(req.query);
  const q = db('trees as t').join('users as u', 'u.id', 't.owner_id');
  if (req.query.q) {
    const like = likeOf(req.query.q);
    q.where((w) => w.whereILike('t.name', like).orWhereILike('u.username', like).orWhereILike('u.display_name', like));
  }
  const [{ count }] = await q.clone().count('* as count');
  const rows = await q
    .select(
      't.*',
      'u.username as owner_username',
      'u.display_name as owner_display_name',
      db.raw('(SELECT count(*)::int FROM persons p WHERE p.tree_id = t.id) AS person_count'),
      db.raw('(SELECT count(*)::int FROM tree_shares s WHERE s.tree_id = t.id) AS share_count'),
    )
    .orderBy('t.updated_at', 'desc')
    .limit(limit)
    .offset(offset);
  res.json({
    trees: rows.map((t) => ({
      ...serializeTree(t),
      owner: { id: t.owner_id, username: t.owner_username, displayName: t.owner_display_name },
      personCount: t.person_count,
      shareCount: t.share_count,
    })),
    total: Number(count),
    page,
    limit,
  });
});

router.delete('/trees/:id', async (req, res) => {
  const tree = await db('trees').where({ id: req.params.id }).first();
  if (!tree) throw notFound('Árbol no encontrado');
  const photos = await db('persons').where({ tree_id: tree.id }).whereNotNull('photo_url').pluck('photo_url');
  const members = await db('tree_shares').where({ tree_id: tree.id }).pluck('user_id');
  await db('trees').where({ id: tree.id }).del();
  await Promise.all(photos.map(removePhoto));
  [tree.owner_id, ...members].forEach((uid) => emitToUser(uid, 'tree:removed', { treeId: tree.id }));
  await audit(req, 'tree.delete', { type: 'tree', id: tree.id, label: tree.name });
  res.status(204).end();
});

/* ---------- Registro de actividad ---------- */
router.get('/audit', async (req, res) => {
  const { limit, page, offset } = pageParams(req.query);
  const [{ count }] = await db('admin_actions').count('* as count');
  const rows = await db('admin_actions').orderBy('created_at', 'desc').limit(limit).offset(offset);
  res.json({
    entries: rows.map((r) => ({
      id: r.id,
      actor: r.actor_name,
      action: r.action,
      targetType: r.target_type,
      targetLabel: r.target_label,
      details: r.details,
      createdAt: r.created_at,
    })),
    total: Number(count),
    page,
    limit,
  });
});

export default router;
