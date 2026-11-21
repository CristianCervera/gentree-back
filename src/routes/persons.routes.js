import { Router } from 'express';
import { z } from 'zod';
import { db } from '../db/knex.js';
import { validate } from '../utils/validate.js';
import { notFound } from '../utils/httpError.js';
import { getTreeAccess } from '../services/treeAccess.js';
import { addParent, addPartner, getPersonInTree, linkNewPerson } from '../services/relations.js';
import { uploadPhoto } from '../middleware/upload.js';
import { removePhoto, savePhoto } from '../services/storage.js';
import { emitTreeChanged } from '../realtime.js';
import { serializePerson, serializeRelationship } from '../utils/serializers.js';
import { suggestSurnames } from '../utils/names.js';

// Montado en /api/trees/:treeId
const router = Router({ mergeParams: true });

const emptyToUndef = (v) => (v === '' || v === null ? undefined : v);

const surname = z.string().trim().max(80, 'Los apellidos no pueden superar 80 caracteres');
const emptyToNull = (v) => (v === '' || v === 'null' ? null : v);
const today = () => new Date().toISOString().slice(0, 10);
const sexField = z.preprocess(emptyToNull, z.enum(['female', 'male', 'other'], 'Sexo no válido').nullable());
const birthDateField = z.preprocess(
  emptyToNull,
  z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, 'Fecha de nacimiento no válida')
    .refine((d) => !Number.isNaN(Date.parse(`${d}T00:00:00Z`)) && new Date(`${d}T00:00:00Z`).toISOString().startsWith(d), 'Fecha de nacimiento no válida')
    .refine((d) => d <= today(), 'La fecha de nacimiento no puede ser futura')
    .nullable(),
);

const personFields = {
  name: z.string().trim().min(1, 'El nombre es obligatorio').max(120, 'El nombre no puede superar 120 caracteres'),
  firstSurname: surname,
  secondSurname: surname,
  description: z.string().trim().max(2000, 'La descripción no puede superar 2000 caracteres'),
};

const createSchema = z.object({
  name: personFields.name,
  firstSurname: personFields.firstSurname.optional(),
  secondSurname: personFields.secondSurname.optional(),
  sex: sexField.optional(),
  birthDate: birthDateField.optional(),
  description: personFields.description.optional().default(''),
  relation: z.preprocess(emptyToUndef, z.enum(['parent', 'child', 'partner', 'sibling']).optional()),
  relativeId: z.preprocess(emptyToUndef, z.uuid().optional()),
  otherParentId: z.preprocess(emptyToUndef, z.uuid().optional()),
}).refine((d) => !d.relation || d.relativeId, { message: 'Indica con quién se relaciona', path: ['relativeId'] });

const updateSchema = z.object({
  name: personFields.name.optional(),
  firstSurname: personFields.firstSurname.optional(),
  secondSurname: personFields.secondSurname.optional(),
  sex: sexField.optional(),
  birthDate: birthDateField.optional(),
  description: personFields.description.optional(),
  removePhoto: z.preprocess((v) => v === true || v === 'true', z.boolean()).optional(),
});

/** Guarda la foto recibida (si la hay) y recuerda su URL para poder limpiarla si algo falla. */
async function storeUploadedPhoto(req) {
  if (!req.file) return null;
  req.storedPhotoUrl = await savePhoto(req.file);
  return req.storedPhotoUrl;
}

/** Ejecuta `fn` y, si falla, borra la foto que se acaba de guardar. */
const cleanupOnError = (fn) => async (req, res) => {
  try {
    await fn(req, res);
  } catch (err) {
    if (req.storedPhotoUrl) await removePhoto(req.storedPhotoUrl);
    throw err;
  }
};

const toNames = (p) => p && { firstSurname: p.first_surname, secondSurname: p.second_surname, sex: p.sex };

/**
 * Apellidos de la persona nueva: los enviados o, si no se envía ninguno y se crea como familiar
 * de alguien, los heredados según la relación (ver utils/names.js).
 */
async function resolveSurnames(trx, treeId, data) {
  if (data.firstSurname !== undefined || data.secondSurname !== undefined || !data.relation || !data.relativeId) {
    return { firstSurname: data.firstSurname ?? '', secondSurname: data.secondSurname ?? '' };
  }
  const inTree = (id) => trx('persons').where({ id, tree_id: treeId }).first();
  const relative = await inTree(data.relativeId);
  const otherParent = data.otherParentId ? await inTree(data.otherParentId) : null;
  const parents = await trx('relationships as r')
    .join('persons as p', 'p.id', 'r.person_a_id')
    .where({ 'r.type': 'parent', 'r.person_b_id': data.relativeId })
    .select('p.first_surname', 'p.second_surname', 'p.sex');
  return suggestSurnames({
    relation: data.relation,
    relative: toNames(relative),
    otherParent: toNames(otherParent),
    parents: parents.map(toNames),
    sex: data.sex ?? null,
  });
}

const touchTree = (trx, treeId) => trx('trees').where({ id: treeId }).update({ updated_at: trx.fn.now() });

router.post(
  '/persons',
  uploadPhoto,
  cleanupOnError(async (req, res) => {
    const { tree } = await getTreeAccess(req.params.treeId, req.user.id, 'editor');
    const data = validate(createSchema, req.body);
    const photoUrl = await storeUploadedPhoto(req);

    const { person, relationships } = await db.transaction(async (trx) => {
      const surnames = await resolveSurnames(trx, tree.id, data);
      const [person] = await trx('persons')
        .insert({
          tree_id: tree.id,
          name: data.name,
          first_surname: surnames.firstSurname,
          second_surname: surnames.secondSurname,
          sex: data.sex ?? null,
          birth_date: data.birthDate ?? null,
          description: data.description,
          photo_url: photoUrl,
        })
        .returning('*');
      const relationships = data.relation
        ? await linkNewPerson(trx, tree.id, person.id, data.relation, data.relativeId, { otherParentId: data.otherParentId })
        : [];
      if (!tree.root_person_id) await trx('trees').where({ id: tree.id }).update({ root_person_id: person.id });
      await touchTree(trx, tree.id);
      return { person, relationships };
    });

    emitTreeChanged(tree.id, req.user.id);
    res.status(201).json({ person: serializePerson(person), relationships: relationships.map(serializeRelationship) });
  }),
);

router.patch(
  '/persons/:personId',
  uploadPhoto,
  cleanupOnError(async (req, res) => {
    const { tree } = await getTreeAccess(req.params.treeId, req.user.id, 'editor');
    const person = await getPersonInTree(db, tree.id, req.params.personId);
    const data = validate(updateSchema, req.body);

    const patch = { updated_at: db.fn.now() };
    if (data.name !== undefined) patch.name = data.name;
    if (data.firstSurname !== undefined) patch.first_surname = data.firstSurname;
    if (data.secondSurname !== undefined) patch.second_surname = data.secondSurname;
    if (data.sex !== undefined) patch.sex = data.sex;
    if (data.birthDate !== undefined) patch.birth_date = data.birthDate;
    if (data.description !== undefined) patch.description = data.description;
    if (req.file) patch.photo_url = await storeUploadedPhoto(req);
    else if (data.removePhoto) patch.photo_url = null;

    const [updated] = await db('persons').where({ id: person.id }).update(patch).returning('*');
    if ('photo_url' in patch && person.photo_url !== patch.photo_url) await removePhoto(person.photo_url);
    await touchTree(db, tree.id);
    emitTreeChanged(tree.id, req.user.id);
    res.json({ person: serializePerson(updated) });
  }),
);

router.delete('/persons/:personId', async (req, res) => {
  const { tree } = await getTreeAccess(req.params.treeId, req.user.id, 'editor');
  const person = await getPersonInTree(db, tree.id, req.params.personId);
  await db('persons').where({ id: person.id }).del(); // las relaciones se borran en cascada
  await removePhoto(person.photo_url);
  await touchTree(db, tree.id);
  emitTreeChanged(tree.id, req.user.id);
  res.status(204).end();
});

/* ---------- Relaciones entre personas existentes ---------- */

const relSchema = z.object({
  type: z.enum(['parent', 'partner']),
  personAId: z.uuid(),
  personBId: z.uuid(),
});

router.post('/relationships', async (req, res) => {
  const { tree } = await getTreeAccess(req.params.treeId, req.user.id, 'editor');
  const data = validate(relSchema, req.body);
  const rel = await db.transaction(async (trx) => {
    await getPersonInTree(trx, tree.id, data.personAId);
    await getPersonInTree(trx, tree.id, data.personBId);
    const r =
      data.type === 'parent'
        ? await addParent(trx, tree.id, data.personAId, data.personBId)
        : await addPartner(trx, tree.id, data.personAId, data.personBId);
    await touchTree(trx, tree.id);
    return r;
  });
  emitTreeChanged(tree.id, req.user.id);
  res.status(201).json({ relationship: serializeRelationship(rel) });
});

router.delete('/relationships/:relId', async (req, res) => {
  const { tree } = await getTreeAccess(req.params.treeId, req.user.id, 'editor');
  const deleted = await db('relationships').where({ id: req.params.relId, tree_id: tree.id }).del();
  if (!deleted) throw notFound('Relación no encontrada');
  await touchTree(db, tree.id);
  emitTreeChanged(tree.id, req.user.id);
  res.status(204).end();
});

export default router;
