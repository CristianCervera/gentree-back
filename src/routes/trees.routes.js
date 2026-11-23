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
import { logActivity, personRef } from '../services/activity.js';
import { MAX_SOURCES, getPersonInScope, roleIn, sourceIdsOf, sourcesFor, visibleScope } from '../services/treeScope.js';

const router = Router();
router.use(requireAuth);

const treeSchema = z.object({
  name: z.string().trim().min(1, 'El nombre del árbol es obligatorio').max(120),
  description: z.string().trim().max(2000).optional().default(''),
});

const createSchema = treeSchema.extend({
  startFrom: z.enum(['self', 'other']).default('self'),
  // Árbol combinado: árboles que incluye (en ese caso la primera persona es opcional)
  sources: z.array(z.uuid()).max(MAX_SOURCES, `Puedes combinar como máximo ${MAX_SOURCES} árboles`).optional().default([]),
  rootPerson: z
    .object({
      name: z.string().trim().max(120).optional(), // con «desde mí» se toma el nombre de la cuenta
      firstSurname: z.string().trim().max(80).optional(),
      secondSurname: z.string().trim().max(80).optional(),
      sex: sexField,
      birthDate: birthDateField.optional(),
      description: z.string().trim().max(2000).optional().default(''),
    }, { error: 'Indica los datos de la primera persona del árbol' })
    .optional(),
});

/** Comprueba que el usuario puede incluir ese árbol en `treeId` (acceso, no repetido, no él mismo). */
async function checkSource(trx, treeId, sourceId, user) {
  if (sourceId === treeId) throw badRequest('Un árbol no puede incluirse a sí mismo');
  const source = await trx('trees').where({ id: sourceId }).first();
  if (!source || !(await roleIn(trx, source, user))) throw badRequest('No tienes acceso a ese árbol');
  return source;
}

async function treeSummaries(query) {
  return query
    .select(
      't.*',
      db.raw('(SELECT count(*)::int FROM persons p WHERE p.tree_id = t.id) AS person_count'),
      db.raw('(SELECT count(*)::int FROM tree_sources s WHERE s.tree_id = t.id) AS source_count'),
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
  sourceCount: t.source_count,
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
  const sources = [...new Set(data.sources)];
  if (!data.rootPerson && !sources.length) throw badRequest('Elige al menos un árbol para combinar o indica la primera persona');
  if (data.rootPerson && data.startFrom === 'other' && !data.rootPerson.name) throw badRequest('El nombre de la persona es obligatorio');
  for (const id of sources) await checkSource(db, null, id, req.user);

  const result = await db.transaction(async (trx) => {
    const [tree] = await trx('trees')
      .insert({ owner_id: req.user.id, name: data.name, description: data.description })
      .returning('*');
    for (const id of sources) await trx('tree_sources').insert({ tree_id: tree.id, source_tree_id: id, added_by: req.user.id });
    if (!data.rootPerson) return tree;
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
  const included = sources.length ? await db('trees').whereIn('id', sources).select('id', 'name') : [];
  await logActivity(result.id, req.user.id, 'tree.created', { name: result.name, ...(included.length && { sources: included }) });
  res.status(201).json({ tree: { ...serializeTree(result), role: 'owner' } });
});

/**
 * Árbol completo: datos, personas, relaciones y rol del usuario.
 * Si combina otros árboles, incluye en directo sus personas y relaciones (las de las fuentes que el
 * usuario puede ver): cada persona y relación lleva `treeId`, el árbol donde está guardada.
 */
router.get('/:treeId', async (req, res) => {
  const { tree, role } = await getTreeAccess(req.params.treeId, req.user);
  const sources = await sourcesFor(db, tree.id, req.user);
  const scope = [tree.id, ...sources.filter((x) => x.accessible).map((x) => x.tree.id)];
  const [persons, relationships, owner, positions] = await Promise.all([
    db('persons').whereIn('tree_id', scope).orderBy('created_at'),
    db('relationships').whereIn('tree_id', scope).orderBy('created_at'),
    db('users').where({ id: tree.owner_id }).first(),
    db('tree_positions').where({ tree_id: tree.id }),
  ]);
  // Las personas de otros árboles usan la posición guardada en este árbol, no la de su árbol
  const pos = new Map(positions.map((p) => [p.person_id, p]));
  const ids = new Set(persons.map((p) => p.id));
  const personOut = persons.map((p) => {
    if (p.tree_id === tree.id) return serializePerson(p);
    const at = pos.get(p.id);
    return serializePerson({ ...p, pos_x: at?.x ?? null, pos_y: at?.y ?? null });
  });
  // Sin relaciones con personas que este usuario no puede ver, ni duplicadas entre árboles
  const seen = new Set();
  const relOut = [];
  for (const r of relationships) {
    const key = `${r.type}:${r.person_a_id}:${r.person_b_id}`;
    if (!ids.has(r.person_a_id) || !ids.has(r.person_b_id) || seen.has(key)) continue;
    seen.add(key);
    relOut.push(serializeRelationship(r));
  }
  const counts = await db('persons').whereIn('tree_id', sources.map((x) => x.tree.id)).groupBy('tree_id').select('tree_id').count('* as n');
  const countOf = new Map(counts.map((c) => [c.tree_id, Number(c.n)]));
  res.json({
    tree: { ...serializeTree(tree), role, owner: publicUser(owner) },
    sources: sources.map((x) => ({
      id: x.tree.id,
      accessible: x.accessible,
      // De un árbol al que no tienes acceso solo se sabe que existe
      ...(x.accessible && { name: x.tree.name, ownerName: x.tree.owner_display_name, personCount: countOf.get(x.tree.id) || 0 }),
    })),
    persons: personOut,
    relationships: relOut,
  });
});

/* ---------- Árboles combinados ---------- */

/** Incluye otro árbol en este. Sus personas aparecerán aquí y siempre estarán al día. */
router.post('/:treeId/sources', async (req, res) => {
  const { tree } = await getTreeAccess(req.params.treeId, req.user, 'editor');
  const { sourceTreeId } = validate(z.object({ sourceTreeId: z.uuid() }), req.body);
  const current = await sourceIdsOf(db, tree.id);
  if (current.includes(sourceTreeId)) throw badRequest('Ese árbol ya está incluido');
  if (current.length >= MAX_SOURCES) throw badRequest(`Puedes combinar como máximo ${MAX_SOURCES} árboles`);
  const source = await checkSource(db, tree.id, sourceTreeId, req.user);
  await db('tree_sources').insert({ tree_id: tree.id, source_tree_id: source.id, added_by: req.user.id });
  await db('trees').where({ id: tree.id }).update({ updated_at: db.fn.now() });
  await logActivity(tree.id, req.user.id, 'source.added', { tree: { id: source.id, name: source.name } });
  emitTreeChanged(tree.id, req.user.id);
  res.status(201).json({ source: { id: source.id, name: source.name } });
});

/**
 * Deja de incluir un árbol. Sus personas desaparecen de este árbol; las relaciones creadas aquí con
 * ellas se conservan (ocultas) por si se vuelve a incluir.
 */
router.delete('/:treeId/sources/:sourceId', async (req, res) => {
  const { tree } = await getTreeAccess(req.params.treeId, req.user, 'editor');
  const removed = await db('trees').where({ id: req.params.sourceId }).first('id', 'name');
  const deleted = await db('tree_sources').where({ tree_id: tree.id, source_tree_id: req.params.sourceId }).del();
  if (!deleted) throw notFound('Ese árbol no está incluido');
  await logActivity(tree.id, req.user.id, 'source.removed', { tree: removed ? { id: removed.id, name: removed.name } : null });
  if (tree.root_person_id) {
    const root = await db('persons').where({ id: tree.root_person_id }).first('tree_id');
    if (root?.tree_id === req.params.sourceId) await db('trees').where({ id: tree.id }).update({ root_person_id: null });
  }
  await db('trees').where({ id: tree.id }).update({ updated_at: db.fn.now() });
  emitTreeChanged(tree.id, req.user.id);
  res.status(204).end();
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
      // Puede ser también una persona de un árbol combinado
      const scope = await visibleScope(db, tree.id, req.user);
      const p = await db('persons').where({ id: data.rootPersonId }).whereIn('tree_id', scope).first();
      if (!p) throw badRequest('La persona raíz debe pertenecer al árbol');
    }
    patch.root_person_id = data.rootPersonId;
  }
  const [updated] = await db('trees').where({ id: tree.id }).update(patch).returning('*');
  if (updated.name !== tree.name) await logActivity(tree.id, req.user.id, 'tree.renamed', { from: tree.name, to: updated.name });
  if (updated.description !== tree.description) await logActivity(tree.id, req.user.id, 'tree.description', {});
  if (updated.root_person_id !== tree.root_person_id) {
    const root = updated.root_person_id ? await db('persons').where({ id: updated.root_person_id }).first() : null;
    await logActivity(tree.id, req.user.id, 'tree.root', { person: personRef(root) });
  }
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
  const scope = await visibleScope(db, tree.id, req.user);
  await db.transaction(async (trx) => {
    if (data.reset) {
      await trx('persons').where({ tree_id: tree.id }).update({ pos_x: null, pos_y: null });
      await trx('tree_positions').where({ tree_id: tree.id }).del();
    }
    const ids = data.positions.map((p) => p.id);
    const home = new Map((ids.length ? await trx('persons').whereIn('id', ids).whereIn('tree_id', scope).select('id', 'tree_id') : []).map((p) => [p.id, p.tree_id]));
    for (const p of data.positions) {
      const manual = p.x !== null && p.y !== null;
      if (!home.has(p.id)) continue;
      if (home.get(p.id) === tree.id) {
        await trx('persons').where({ id: p.id }).update({ pos_x: manual ? p.x : null, pos_y: manual ? p.y : null });
      } else if (manual) {
        // Persona de un árbol combinado: su posición aquí se guarda aparte y no mueve su árbol original
        await trx('tree_positions').insert({ tree_id: tree.id, person_id: p.id, x: p.x, y: p.y }).onConflict(['tree_id', 'person_id']).merge();
      } else {
        await trx('tree_positions').where({ tree_id: tree.id, person_id: p.id }).del();
      }
    }
  });
  if (data.reset) await logActivity(tree.id, req.user.id, 'layout.reset', {});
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

/* ---------- Historial de cambios ---------- */

/**
 * Historial del árbol, del más reciente al más antiguo. Lo ve cualquiera con acceso al árbol.
 * Paginación: `before` (fecha ISO de la última entrada recibida) y `limit` (máx. 100).
 */
router.get('/:treeId/activity', async (req, res) => {
  const { tree } = await getTreeAccess(req.params.treeId, req.user);
  const { before, limit } = validate(
    z.object({ before: z.iso.datetime({ offset: true }).optional(), limit: z.coerce.number().int().min(1).max(100).default(30) }),
    req.query,
  );
  const rows = await db('tree_activity as a')
    .leftJoin('users as u', 'u.id', 'a.user_id')
    .where('a.tree_id', tree.id)
    .modify((q) => before && q.where('a.created_at', '<', before))
    .orderBy('a.created_at', 'desc')
    .limit(limit + 1)
    .select('a.*', 'u.username', 'u.display_name', 'u.avatar_url');
  const page = rows.slice(0, limit);
  res.json({
    items: page.map((a) => ({
      id: a.id,
      action: a.action,
      data: a.data,
      createdAt: a.created_at,
      // null si la cuenta ya no existe
      user: a.user_id ? { id: a.user_id, username: a.username, displayName: a.display_name, avatarUrl: a.avatar_url } : null,
    })),
    nextBefore: rows.length > limit ? new Date(page.at(-1).created_at).toISOString() : null,
  });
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
  await logActivity(tree.id, req.user.id, 'share.added', { user: { id: user.id, name: user.display_name }, role });
  res.status(201).json({ share: { user: publicUser(user), role } });
});

router.delete('/:treeId/shares/:userId', async (req, res) => {
  const leaving = req.params.userId === req.user.id;
  const { tree } = await getTreeAccess(req.params.treeId, req.user, leaving ? 'viewer' : 'owner');
  const deleted = await db('tree_shares').where({ tree_id: tree.id, user_id: req.params.userId }).del();
  if (!deleted) throw notFound('Ese usuario no tiene acceso a este árbol');
  if (!leaving) emitToUser(req.params.userId, 'tree:removed', { treeId: tree.id });
  if (leaving) await logActivity(tree.id, req.user.id, 'share.left', {});
  else {
    const gone = await db('users').where({ id: req.params.userId }).first('id', 'display_name');
    await logActivity(tree.id, req.user.id, 'share.removed', { user: gone ? { id: gone.id, name: gone.display_name } : null });
  }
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
  await logActivity(tree.id, req.user.id, 'invite.created', { role, expiresIn });
  res.status(201).json({ invite: serializeInvite(invite) });
});

router.delete('/:treeId/invites/:inviteId', async (req, res) => {
  const { tree } = await getTreeAccess(req.params.treeId, req.user, 'owner');
  const updated = await db('tree_invites')
    .where({ id: req.params.inviteId, tree_id: tree.id })
    .whereNull('revoked_at')
    .update({ revoked_at: db.fn.now() });
  if (!updated) throw notFound('Invitación no encontrada');
  await logActivity(tree.id, req.user.id, 'invite.revoked', {});
  res.status(204).end();
});

router.use('/:treeId', personsRouter);

export default router;
