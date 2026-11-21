import { Router } from 'express';
import { z } from 'zod';
import { db } from '../db/knex.js';
import { requireAuth } from '../middleware/auth.js';
import { validate } from '../utils/validate.js';
import { badRequest, notFound } from '../utils/httpError.js';
import { getTreeAccess } from '../services/treeAccess.js';
import { emitToUser, emitTreeChanged } from '../realtime.js';
import { publicUser, serializePerson, serializeRelationship, serializeTree } from '../utils/serializers.js';
import { removePhoto } from '../services/storage.js';
import personsRouter from './persons.routes.js';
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
      name: z.string().trim().min(1, 'El nombre de la persona es obligatorio').max(120),
      firstSurname: z.string().trim().max(80).optional(),
      secondSurname: z.string().trim().max(80).optional(),
      sex: z.preprocess((v) => (v === '' ? null : v), z.enum(['female', 'male', 'other']).nullable().optional()),
      birthDate: z.preprocess(
        (v) => (v === '' ? null : v),
        z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Fecha de nacimiento no válida').nullable().optional(),
      ),
      description: z.string().trim().max(2000).optional().default(''),
    })
    .optional(),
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
  if (data.startFrom === 'other' && !data.rootPerson) throw badRequest('Indica la persona con la que empieza el árbol');

  const result = await db.transaction(async (trx) => {
    const [tree] = await trx('trees')
      .insert({ owner_id: req.user.id, name: data.name, description: data.description })
      .returning('*');
    // Desde uno mismo se usa el nombre de la cuenta. Si no llegan los apellidos por separado,
    // se deducen del nombre completo ("Ana García López" → Ana / García / López).
    const base = data.startFrom === 'self' ? { name: req.user.display_name, ...data.rootPerson } : data.rootPerson;
    const n =
      base.firstSurname !== undefined || base.secondSurname !== undefined
        ? { name: base.name, firstSurname: base.firstSurname ?? '', secondSurname: base.secondSurname ?? '' }
        : splitFullName(base.name);
    const root = {
      name: n.name || base.name,
      first_surname: n.firstSurname,
      second_surname: n.secondSurname,
      sex: data.rootPerson?.sex ?? null,
      birth_date: data.rootPerson?.birthDate ?? null,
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
  const { tree, role } = await getTreeAccess(req.params.treeId, req.user.id);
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
  const { tree } = await getTreeAccess(req.params.treeId, req.user.id, 'editor');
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

router.delete('/:treeId', async (req, res) => {
  const { tree } = await getTreeAccess(req.params.treeId, req.user.id, 'owner');
  const photos = await db('persons').where({ tree_id: tree.id }).whereNotNull('photo_url').pluck('photo_url');
  const members = await db('tree_shares').where({ tree_id: tree.id }).pluck('user_id');
  await db('trees').where({ id: tree.id }).del();
  await Promise.all(photos.map(removePhoto));
  members.forEach((uid) => emitToUser(uid, 'tree:removed', { treeId: tree.id }));
  res.status(204).end();
});

/* ---------- Compartir ---------- */

router.get('/:treeId/shares', async (req, res) => {
  const { tree } = await getTreeAccess(req.params.treeId, req.user.id);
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
  const { tree } = await getTreeAccess(req.params.treeId, req.user.id, 'owner');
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
  const { tree } = await getTreeAccess(req.params.treeId, req.user.id, leaving ? 'viewer' : 'owner');
  const deleted = await db('tree_shares').where({ tree_id: tree.id, user_id: req.params.userId }).del();
  if (!deleted) throw notFound('Ese usuario no tiene acceso a este árbol');
  if (!leaving) emitToUser(req.params.userId, 'tree:removed', { treeId: tree.id });
  res.status(204).end();
});

router.use('/:treeId', personsRouter);

export default router;
