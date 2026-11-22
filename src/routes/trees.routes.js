import { Router } from 'express';
import { randomBytes } from 'node:crypto';
import { z } from 'zod';
import { db } from '../db/knex.js';
import { requireAuth } from '../middleware/auth.js';
import { validate } from '../utils/validate.js';
import { badRequest, notFound } from '../utils/httpError.js';
import { getTreeAccess } from '../services/treeAccess.js';
import { emitToUser, emitTreeChanged } from '../realtime.js';
import { publicUser, serializePerson, serializeRelationship, serializeTree } from '../utils/serializers.js';
import { removePhoto } from '../services/storage.js';
import personsRouter, { birthDateField, birthToDb, sexField } from './persons.routes.js';
import { splitFullName } from '../utils/names.js';

const router = Router();
router.use(requireAuth);

const treeSchema = z.object({
  name: z.string().trim().min(1, 'El nombre del árbol es obligatorio').max(120),
  description: z.string().trim().max(2000).optional().default(''),
});

const createSchema = treeSchema.extend({
  startFrom: z.enum(['self', 'other']).default('self'),
  rootPerson: z
    .object({
      name: z.string().trim().max(120).optional(), // con «desde mí» se toma el nombre de la cuenta
      firstSurname: z.string().trim().max(80).optional(),
      secondSurname: z.string().trim().max(80).optional(),
      sex: sexField,
      birthDate: birthDateField.optional(),
      description: z.string().trim().max(2000).optional().default(''),
    }, { error: 'Indica los datos de la primera persona del árbol' }),
});

async function treeSummaries(query) {
  return query
    .select(
      't.*',
      db.raw('(SELECT count(*)::int FROM persons p WHERE p.tree_id = t.id) AS person_count'),
      'u.username as owner_username',
      'u.display_name as owner_display_name',
      'u.avatar_url as owner_avatar_url',
    )
    .join('users as u', 'u.id', 't.owner_id')
    .orderBy('t.updated_at', 'desc');
}

const summary = (t, role) => ({
  ...serializeTree(t),
  role,
  personCount: t.person_count,
  owner: { id: t.owner_id, username: t.owner_username, displayName: t.owner_display_name, avatarUrl: t.owner_avatar_url },
});

router.get('/', async (req, res) => {
  const owned = await treeSummaries(db('trees as t').where('t.owner_id', req.user.id));
  const shared = await treeSummaries(
    db('trees as t').join('tree_shares as s', 's.tree_id', 't.id').where('s.user_id', req.user.id).select('s.role'),
  );
  res.json({
    owned: owned.map((t) => summary(t, 'owner')),
    shared: shared.map((t) => summary(t, t.role)),
  });
});

router.post('/', async (req, res) => {
  const data = validate(createSchema, req.body);
  if (data.startFrom === 'other' && !data.rootPerson.name) throw badRequest('El nombre de la persona es obligatorio');

  const result = await db.transaction(async (trx) => {
    const [tree] = await trx('trees')
      .insert({ owner_id: req.user.id, name: data.name, description: data.description })
      .returning('*');
    // Desde uno mismo se usa el nombre de la cuenta. Si no llegan los apellidos por separado,
    // se deducen del nombre completo ("Ana García López" → Ana / García / López).
    const base = { ...data.rootPerson, name: data.rootPerson.name || req.user.display_name };
    const n =
      base.firstSurname !== undefined || base.secondSurname !== undefined
        ? { name: base.name, firstSurname: base.firstSurname ?? '', secondSurname: base.secondSurname ?? '' }
        : splitFullName(base.name);
    const root = {
      name: n.name || base.name,
      first_surname: n.firstSurname,
      second_surname: n.secondSurname,
      sex: data.rootPerson.sex,
      ...birthToDb(data.rootPerson.birthDate),
      description: data.rootPerson?.description || '',
      photo_url: data.startFrom === 'self' ? req.user.avatar_url : null,
    };
    const [person] = await trx('persons').insert({ ...root, tree_id: tree.id }).returning('*');
    const [updated] = await trx('trees').where({ id: tree.id }).update({ root_person_id: person.id }).returning('*');
    return updated;
  });
  res.status(201).json({ tree: { ...serializeTree(result), role: 'owner' } });
});

/** Árbol completo: datos, personas, relaciones y rol del usuario. */
router.get('/:treeId', async (req, res) => {
  const { tree, role } = await getTreeAccess(req.params.treeId, req.user);
  const [persons, relationships, owner] = await Promise.all([
    db('persons').where({ tree_id: tree.id }).orderBy('created_at'),
    db('relationships').where({ tree_id: tree.id }).orderBy('created_at'),
    db('users').where({ id: tree.owner_id }).first(),
  ]);
  res.json({
    tree: { ...serializeTree(tree), role, owner: publicUser(owner) },
    persons: persons.map(serializePerson),
    relationships: relationships.map(serializeRelationship),
  });
});

router.patch('/:treeId', async (req, res) => {
  const { tree } = await getTreeAccess(req.params.treeId, req.user, 'editor');
  const data = validate(
    treeSchema.partial().extend({ rootPersonId: z.uuid().nullable().optional() }),
    req.body,
  );
  const patch = { updated_at: db.fn.now() };
  if (data.name !== undefined) patch.name = data.name;
  if (data.description !== undefined) patch.description = data.description;
  if (data.rootPersonId !== undefined) {
    if (data.rootPersonId) {
      const p = await db('persons').where({ id: data.rootPersonId, tree_id: tree.id }).first();
      if (!p) throw badRequest('La persona raíz debe pertenecer al árbol');
    }
    patch.root_person_id = data.rootPersonId;
  }
  const [updated] = await db('trees').where({ id: tree.id }).update(patch).returning('*');
  emitTreeChanged(tree.id, req.user.id);
  res.json({ tree: serializeTree(updated) });
});

/**
 * Posiciones manuales de las personas en el lienzo (al arrastrarlas).
 * `positions`: [{ id, x, y }] fija la posición; con x/y a null vuelve a la disposición automática.
 * `reset: true` devuelve a todas a la disposición automática.
 */
const coord = z.number().finite().min(-1e6).max(1e6).nullable();
router.patch('/:treeId/layout', async (req, res) => {
  const { tree } = await getTreeAccess(req.params.treeId, req.user, 'editor');
  const data = validate(
    z.object({
      positions: z.array(z.object({ id: z.uuid(), x: coord, y: coord })).max(1000).optional().default([]),
      reset: z.boolean().optional(),
    }),
    req.body,
  );
  await db.transaction(async (trx) => {
    if (data.reset) await trx('persons').where({ tree_id: tree.id }).update({ pos_x: null, pos_y: null });
    for (const p of data.positions) {
      const manual = p.x !== null && p.y !== null;
      await trx('persons')
        .where({ id: p.id, tree_id: tree.id })
        .update({ pos_x: manual ? p.x : null, pos_y: manual ? p.y : null });
    }
  });
  emitTreeChanged(tree.id, req.user.id);
  res.json({ ok: true });
});

router.delete('/:treeId', async (req, res) => {
  const { tree } = await getTreeAccess(req.params.treeId, req.user, 'owner');
  const photos = await db('persons').where({ tree_id: tree.id }).whereNotNull('photo_url').pluck('photo_url');
  const members = await db('tree_shares').where({ tree_id: tree.id }).pluck('user_id');
  await db('trees').where({ id: tree.id }).del();
  await Promise.all(photos.map(removePhoto));
  members.forEach((uid) => emitToUser(uid, 'tree:removed', { treeId: tree.id }));
  res.status(204).end();
});

/* ---------- Compartir ---------- */

router.get('/:treeId/shares', async (req, res) => {
  const { tree } = await getTreeAccess(req.params.treeId, req.user);
  const rows = await db('tree_shares as s')
    .join('users as u', 'u.id', 's.user_id')
    .where('s.tree_id', tree.id)
    .select('u.*', 's.role', 's.created_at as shared_at')
    .orderBy('s.created_at');
  res.json({ shares: rows.map((r) => ({ user: publicUser(r), role: r.role, sharedAt: r.shared_at })) });
});

const shareSchema = z.object({
  userId: z.uuid('Usuario no válido'),
  role: z.enum(['viewer', 'editor']).default('viewer'),
});

router.post('/:treeId/shares', async (req, res) => {
  const { tree } = await getTreeAccess(req.params.treeId, req.user, 'owner');
  const { userId, role } = validate(shareSchema, req.body);
  if (userId === req.user.id) throw badRequest('No puedes compartir un árbol contigo mismo');
  const user = await db('users').where({ id: userId }).first();
  if (!user) throw notFound('Usuario no encontrado');

  await db('tree_shares')
    .insert({ tree_id: tree.id, user_id: userId, role })
    .onConflict(['tree_id', 'user_id'])
    .merge({ role });
  emitToUser(userId, 'tree:shared', { treeId: tree.id, name: tree.name, by: publicUser(req.user), role });
  res.status(201).json({ share: { user: publicUser(user), role } });
});

router.delete('/:treeId/shares/:userId', async (req, res) => {
  const leaving = req.params.userId === req.user.id;
  const { tree } = await getTreeAccess(req.params.treeId, req.user, leaving ? 'viewer' : 'owner');
  const deleted = await db('tree_shares').where({ tree_id: tree.id, user_id: req.params.userId }).del();
  if (!deleted) throw notFound('Ese usuario no tiene acceso a este árbol');
  if (!leaving) emitToUser(req.params.userId, 'tree:removed', { treeId: tree.id });
  res.status(204).end();
});

/* ---------- Enlaces de invitación (solo el propietario) ---------- */
const EXPIRY_DAYS = { '1d': 1, '7d': 7, '30d': 30, never: null };
const serializeInvite = (i) => ({
  id: i.id,
  token: i.token,
  role: i.role,
  expiresAt: i.expires_at,
  uses: i.uses,
  createdAt: i.created_at,
});

router.get('/:treeId/invites', async (req, res) => {
  const { tree } = await getTreeAccess(req.params.treeId, req.user, 'owner');
  const rows = await db('tree_invites')
    .where({ tree_id: tree.id })
    .whereNull('revoked_at')
    .andWhere((q) => q.whereNull('expires_at').orWhere('expires_at', '>', db.fn.now()))
    .orderBy('created_at', 'desc');
  res.json({ invites: rows.map(serializeInvite) });
});

router.post('/:treeId/invites', async (req, res) => {
  const { tree } = await getTreeAccess(req.params.treeId, req.user, 'owner');
  const { role, expiresIn } = validate(
    z.object({ role: z.enum(['viewer', 'editor']).default('viewer'), expiresIn: z.enum(Object.keys(EXPIRY_DAYS)).default('30d') }),
    req.body,
  );
  const days = EXPIRY_DAYS[expiresIn];
  const [invite] = await db('tree_invites')
    .insert({
      tree_id: tree.id,
      token: randomBytes(24).toString('base64url'),
      role,
      created_by: req.user.id,
      expires_at: days ? new Date(Date.now() + days * 86400_000) : null,
    })
    .returning('*');
  res.status(201).json({ invite: serializeInvite(invite) });
});

router.delete('/:treeId/invites/:inviteId', async (req, res) => {
  const { tree } = await getTreeAccess(req.params.treeId, req.user, 'owner');
  const updated = await db('tree_invites')
    .where({ id: req.params.inviteId, tree_id: tree.id })
    .whereNull('revoked_at')
    .update({ revoked_at: db.fn.now() });
  if (!updated) throw notFound('Invitación no encontrada');
  res.status(204).end();
});

router.use('/:treeId', personsRouter);

export default router;
