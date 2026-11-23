import { Router } from 'express';
import { z } from 'zod';
import { db } from '../db/knex.js';
import { validate } from '../utils/validate.js';
import { badRequest, notFound } from '../utils/httpError.js';
import { getTreeAccess } from '../services/treeAccess.js';
import { addParent, addPartner, addSibling, linkNewPerson, shareChildren, unionData } from '../services/relations.js';
import { getOwnPerson, getPersonInScope, visibleScope } from '../services/treeScope.js';
import { uploadPhoto } from '../middleware/upload.js';
import { removePhoto, savePhoto } from '../services/storage.js';
import { emitTreeChanged } from '../realtime.js';
import { serializePerson, serializeRelationship } from '../utils/serializers.js';
import { suggestSurnames } from '../utils/names.js';
import { surnameImpact } from '../services/surnames.js';
import { logActivity, personRef, personsById, relationshipRef } from '../services/activity.js';

// Montado en /api/trees/:treeId
const router = Router({ mergeParams: true });

const emptyToUndef = (v) => (v === '' || v === null ? undefined : v);

const surname = z.string().trim().max(80, 'Los apellidos no pueden superar 80 caracteres');
const emptyToNull = (v) => (v === '' || v === 'null' ? null : v);
const today = () => new Date().toISOString().slice(0, 10);
/** Sexo obligatorio: hombre o mujer. No se puede dejar en blanco. */
export const sexField = z.preprocess(
  emptyToNull,
  z.enum(['female', 'male'], { error: (iss) => (iss.input == null ? 'Indica si es hombre o mujer' : 'Sexo no válido') }),
);
/** Fecha AAAA-MM-DD real (no 30 de febrero) y no futura. Con `required`, no se puede dejar en blanco. */
const dateField = (invalid, future, required = null) => {
  const date = z
    .string({ error: (iss) => (iss.input == null && required ? required : invalid) })
    .regex(/^\d{4}-\d{2}-\d{2}$/, invalid)
    .refine((d) => !Number.isNaN(Date.parse(`${d}T00:00:00Z`)) && new Date(`${d}T00:00:00Z`).toISOString().startsWith(d), invalid)
    .refine((d) => d <= today(), future);
  return z.preprocess(emptyToNull, required ? date : date.nullable());
};
/**
 * Fecha exacta (AAAA-MM-DD) o solo el año (AAAA), no futura. Con `required` no se puede dejar en blanco.
 */
const partialDateField = (invalid, future, required = null) => {
  const date = z
    .string({ error: (iss) => (iss.input == null && required ? required : invalid) })
    .refine((v) => {
      if (/^\d{4}$/.test(v)) return Number(v) >= 1000;
      return /^\d{4}-\d{2}-\d{2}$/.test(v) && new Date(`${v}T00:00:00Z`).toISOString().startsWith(v);
    }, invalid)
    .refine((v) => (v.length === 4 ? v <= today().slice(0, 4) : v <= today()), future);
  return z.preprocess(emptyToNull, required ? date : date.nullable());
};
/** Fecha de nacimiento: exacta o solo el año. Opcional (no siempre se conoce). */
export const birthDateField = partialDateField('Fecha de nacimiento no válida', 'La fecha de nacimiento no puede ser futura');
/** Columnas de la fecha de nacimiento: con solo el año se guarda el 1 de enero y la precisión «year». */
export const birthToDb = (v) =>
  !v ? { birth_date: null, birth_precision: 'day' } : v.length === 4 ? { birth_date: `${v}-01-01`, birth_precision: 'year' } : { birth_date: v, birth_precision: 'day' };
const deathDateField = partialDateField('Fecha de fallecimiento no válida', 'La fecha de fallecimiento no puede ser futura');
/** Columnas de la fecha de fallecimiento: con solo el año se guarda el 31 de diciembre y la precisión «year». */
const deathToDb = (v) =>
  !v ? { death_date: null, death_precision: 'day' } : v.length === 4 ? { death_date: `${v}-12-31`, death_precision: 'year' } : { death_date: v, death_precision: 'day' };
const marriageDateField = dateField('Fecha de boda no válida', 'La fecha de boda no puede ser futura');
const divorceDateField = dateField('Fecha de divorcio no válida', 'La fecha de divorcio no puede ser futura');
const unionStatusField = z.preprocess(emptyToUndef, z.enum(['current', 'ex'], 'Estado de la relación no válido').optional());
/** Estado y fechas de una relación de pareja. */
const unionFields = {
  unionStatus: unionStatusField,
  marriageDate: marriageDateField.optional(),
  divorceDate: divorceDateField.optional(),
};
const unionOf = (d) => ({ status: d.unionStatus, marriageDate: d.marriageDate, divorceDate: d.divorceDate });
const boolField = z.preprocess((v) => (v === 'true' ? true : v === 'false' ? false : v), z.boolean());

/** Normaliza los datos de fallecimiento y comprueba que la muerte no es anterior al nacimiento. */
function lifeDates({ birthDate, deceased, deathDate }) {
  if (deceased === false) deathDate = null; // desmarcar «ha fallecido» borra la fecha
  else if (deathDate) deceased = true; // con fecha de fallecimiento, la persona ha fallecido
  // Con solo el año (de nacimiento o de fallecimiento), basta con que la muerte no sea de un año anterior
  const birthStart = birthDate && birthDate.length === 4 ? `${birthDate}-01-01` : birthDate;
  const deathEnd = deathDate && deathDate.length === 4 ? `${deathDate}-12-31` : deathDate;
  if (birthStart && deathEnd && deathEnd < birthStart) {
    throw badRequest('La fecha de fallecimiento no puede ser anterior al nacimiento');
  }
  return { deceased, deathDate };
}

const personFields = {
  name: z.string().trim().min(1, 'El nombre es obligatorio').max(120, 'El nombre no puede superar 120 caracteres'),
  firstSurname: surname,
  secondSurname: surname,
  description: z.string().trim().max(2000, 'La descripción no puede superar 2000 caracteres'),
};

/** Lista de ids (en JSON o, si llega como formulario con foto, separados por comas). */
const childIdsField = z.preprocess(
  (v) => (typeof v === 'string' ? v.split(',').map((x) => x.trim()).filter(Boolean) : v),
  z.array(z.uuid()).max(100).optional().default([]),
);

const createSchema = z.object({
  name: personFields.name,
  firstSurname: personFields.firstSurname.optional(),
  secondSurname: personFields.secondSurname.optional(),
  sex: sexField,
  birthDate: birthDateField.optional(),
  deceased: boolField.optional(),
  deathDate: deathDateField.optional(),
  extramarital: boolField.optional(),
  description: personFields.description.optional().default(''),
  relation: z.preprocess(emptyToUndef, z.enum(['parent', 'child', 'partner', 'sibling']).optional()),
  relativeId: z.preprocess(emptyToUndef, z.uuid().optional()),
  otherParentId: z.preprocess(emptyToUndef, z.uuid().optional()),
  // Al añadir una pareja: hijos de la otra persona de los que también es progenitor/a
  sharedChildIds: childIdsField,
  ...unionFields,
}).refine((d) => !d.relation || d.relativeId, { message: 'Indica con quién se relaciona', path: ['relativeId'] });

const updateSchema = z.object({
  name: personFields.name.optional(),
  firstSurname: personFields.firstSurname.optional(),
  secondSurname: personFields.secondSurname.optional(),
  sex: sexField.optional(),
  birthDate: birthDateField.optional(),
  deceased: boolField.optional(),
  deathDate: deathDateField.optional(),
  extramarital: boolField.optional(),
  description: personFields.description.optional(),
  removePhoto: z.preprocess((v) => v === true || v === 'true', z.boolean()).optional(),
  // Cambiar también el apellido en quienes lo comparten por herencia
  propagateSurnames: z.preprocess((v) => v === true || v === 'true', z.boolean()).optional(),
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
async function resolveSurnames(trx, scope, data) {
  if (data.firstSurname !== undefined || data.secondSurname !== undefined || !data.relation || !data.relativeId) {
    return { firstSurname: data.firstSurname ?? '', secondSurname: data.secondSurname ?? '' };
  }
  const inTree = (id) => trx('persons').where({ id }).whereIn('tree_id', scope).first();
  const relative = await inTree(data.relativeId);
  const otherParent = data.otherParentId ? await inTree(data.otherParentId) : null;
  return suggestSurnames({
    relation: data.relation,
    relative: toNames(relative),
    otherParent: toNames(otherParent),
    sex: data.sex ?? null,
  });
}

/** Qué datos de la persona han cambiado de verdad (para el historial). */
const FIELDS = {
  name: ['name'],
  surnames: ['first_surname', 'second_surname'],
  sex: ['sex'],
  birthDate: ['birth_date', 'birth_precision'],
  deceased: ['deceased'],
  deathDate: ['death_date', 'death_precision'],
  extramarital: ['extramarital'],
  description: ['description'],
  photo: ['photo_url'],
};
const same = (a, b) => String(a ?? '') === String(b ?? '');
function changedFields(before, after) {
  return Object.keys(FIELDS).filter((f) => FIELDS[f].some((c) => !same(before[c], after[c])));
}

const touchTree = (trx, treeId) => trx('trees').where({ id: treeId }).update({ updated_at: trx.fn.now() });

router.post(
  '/persons',
  uploadPhoto,
  cleanupOnError(async (req, res) => {
    const { tree } = await getTreeAccess(req.params.treeId, req.user, 'editor');
    const data = validate(createSchema, req.body);
    const life = lifeDates(data); // valida antes de guardar nada
    if (data.relation === 'partner') unionData(unionOf(data));
    // El familiar puede ser de este árbol o de un árbol combinado que el usuario puede ver
    const scope = await visibleScope(db, tree.id, req.user);
    if (data.relativeId) await getPersonInScope(db, scope, data.relativeId);
    if (data.otherParentId) await getPersonInScope(db, scope, data.otherParentId);
    const photoUrl = await storeUploadedPhoto(req);

    const { person, relationships } = await db.transaction(async (trx) => {
      const surnames = await resolveSurnames(trx, scope, data);
      const [person] = await trx('persons')
        .insert({
          tree_id: tree.id,
          name: data.name,
          first_surname: surnames.firstSurname,
          second_surname: surnames.secondSurname,
          sex: data.sex ?? null,
          ...birthToDb(data.birthDate),
          deceased: Boolean(life.deceased),
          ...deathToDb(life.deathDate),
          extramarital: Boolean(data.extramarital),
          description: data.description,
          photo_url: photoUrl,
        })
        .returning('*');
      const relationships = data.relation
        ? await linkNewPerson(trx, tree.id, person.id, data.relation, data.relativeId, {
            otherParentId: data.otherParentId,
            union: data.relation === 'partner' ? unionOf(data) : undefined,
          })
        : [];
      if (data.relation === 'partner' && data.sharedChildIds.length) {
        relationships.push(...(await shareChildren(trx, tree.id, data.relativeId, person.id, data.sharedChildIds)));
      }
      // La primera persona pasa a ser la raíz (salvo en un árbol combinado, que ya tiene a sus familias)
      const combined = await trx('tree_sources').where({ tree_id: tree.id }).first();
      if (!tree.root_person_id && !combined) await trx('trees').where({ id: tree.id }).update({ root_person_id: person.id });
      await touchTree(trx, tree.id);
      return { person, relationships };
    });

    const kin = await personsById(db, [data.relativeId, data.otherParentId].filter(Boolean));
    await logActivity(tree.id, req.user.id, 'person.added', {
      person: personRef(person),
      ...(data.relation && { relation: data.relation, relative: personRef(kin.get(data.relativeId)) }),
      ...(data.otherParentId && { otherParent: personRef(kin.get(data.otherParentId)) }),
    });
    // Los hijos en común que se le asignan, también en el historial
    for (const rel of relationships.filter((x) => x.type === 'parent' && x.person_a_id === person.id && data.relation === 'partner')) {
      await logActivity(tree.id, req.user.id, 'relationship.added', await relationshipRef(db, rel));
    }
    emitTreeChanged(tree.id, req.user.id);
    res.status(201).json({ person: serializePerson(person), relationships: relationships.map(serializeRelationship) });
  }),
);

router.patch(
  '/persons/:personId',
  uploadPhoto,
  cleanupOnError(async (req, res) => {
    const { tree } = await getTreeAccess(req.params.treeId, req.user, 'editor');
    const person = await getOwnPerson(db, tree.id, req.params.personId, await visibleScope(db, tree.id, req.user));
    const data = validate(updateSchema, req.body);

    const patch = { updated_at: db.fn.now() };
    if (data.name !== undefined) patch.name = data.name;
    if (data.firstSurname !== undefined) patch.first_surname = data.firstSurname;
    if (data.secondSurname !== undefined) patch.second_surname = data.secondSurname;
    if (data.sex !== undefined) patch.sex = data.sex;
    if (data.extramarital !== undefined) patch.extramarital = data.extramarital;
    if (data.birthDate !== undefined) Object.assign(patch, birthToDb(data.birthDate));
    if (data.deceased !== undefined || data.deathDate !== undefined || data.birthDate !== undefined) {
      // Se valida contra los valores finales (lo enviado o, si no, lo que ya tenía la persona)
      const life = lifeDates({
        birthDate: data.birthDate !== undefined ? data.birthDate : person.birth_date,
        deceased: data.deceased !== undefined ? data.deceased : data.deathDate ? true : person.deceased,
        deathDate: data.deathDate !== undefined ? data.deathDate : person.death_date,
      });
      patch.deceased = Boolean(life.deceased);
      // La precisión solo cambia si llega una fecha nueva (o se borra)
      if (data.deathDate !== undefined || !life.deathDate) Object.assign(patch, deathToDb(life.deathDate));
      else patch.death_date = life.deathDate;
    }
    if (data.description !== undefined) patch.description = data.description;
    if (req.file) patch.photo_url = await storeUploadedPhoto(req);
    else if (data.removePhoto) patch.photo_url = null;

    const relatives = data.propagateSurnames
      ? await surnameImpact(db, tree.id, person.id, { firstSurname: data.firstSurname, secondSurname: data.secondSurname })
      : [];
    const updated = await db.transaction(async (trx) => {
      const [row] = await trx('persons').where({ id: person.id }).update(patch).returning('*');
      for (const { id, ...fields } of relatives) {
        await trx('persons').where({ id, tree_id: tree.id }).update({ ...fields, updated_at: trx.fn.now() });
      }
      return row;
    });
    if ('photo_url' in patch && person.photo_url !== patch.photo_url) await removePhoto(person.photo_url);
    await touchTree(db, tree.id);
    const fields = changedFields(person, updated);
    if (fields.length || relatives.length) {
      await logActivity(tree.id, req.user.id, 'person.updated', {
        person: personRef(updated),
        fields,
        ...(fields.includes('name') && { from: personRef(person).name }),
        ...(relatives.length && { surnames: relatives.length }),
      });
    }
    emitTreeChanged(tree.id, req.user.id);
    res.json({ person: serializePerson(updated), surnamesUpdated: relatives.length });
  }),
);

/** Quién cambiaría de apellido (por herencia) si se cambian los de esta persona. No modifica nada. */
router.post('/persons/:personId/surname-impact', async (req, res) => {
  const { tree } = await getTreeAccess(req.params.treeId, req.user, 'editor');
  const person = await getOwnPerson(db, tree.id, req.params.personId, await visibleScope(db, tree.id, req.user));
  const data = validate(z.object({ firstSurname: surname.optional(), secondSurname: surname.optional() }), req.body);
  const impact = await surnameImpact(db, tree.id, person.id, data);
  const ids = impact.map((x) => x.id);
  const rows = ids.length ? await db('persons').whereIn('id', ids) : [];
  res.json({
    affected: rows.map((p) => {
      const u = impact.find((x) => x.id === p.id);
      return {
        id: p.id,
        name: p.name,
        firstSurname: u.first_surname ?? p.first_surname,
        secondSurname: u.second_surname ?? p.second_surname,
        before: { firstSurname: p.first_surname, secondSurname: p.second_surname },
      };
    }),
  });
});

router.delete('/persons/:personId', async (req, res) => {
  const { tree } = await getTreeAccess(req.params.treeId, req.user, 'editor');
  const person = await getOwnPerson(db, tree.id, req.params.personId, await visibleScope(db, tree.id, req.user));
  await db('persons').where({ id: person.id }).del(); // las relaciones se borran en cascada
  await removePhoto(person.photo_url);
  await touchTree(db, tree.id);
  await logActivity(tree.id, req.user.id, 'person.deleted', { person: personRef(person) });
  emitTreeChanged(tree.id, req.user.id);
  res.status(204).end();
});

/* ---------- Relaciones entre personas existentes ---------- */

const relSchema = z.object({
  type: z.enum(['parent', 'partner', 'sibling']),
  personAId: z.uuid(),
  personBId: z.uuid(),
  // Pareja: hijos que solo tenían a uno de los dos y son también del otro
  sharedChildIds: childIdsField,
  ...unionFields,
});

router.post('/relationships', async (req, res) => {
  const { tree } = await getTreeAccess(req.params.treeId, req.user, 'editor');
  const data = validate(relSchema, req.body);
  // Se pueden relacionar personas de este árbol y de los árboles combinados (p. ej. unir dos familias)
  const scope = await visibleScope(db, tree.id, req.user);
  const rel = await db.transaction(async (trx) => {
    await getPersonInScope(trx, scope, data.personAId);
    await getPersonInScope(trx, scope, data.personBId);
    const r =
      data.type === 'parent'
        ? await addParent(trx, tree.id, data.personAId, data.personBId)
        : data.type === 'sibling'
          ? await addSibling(trx, tree.id, data.personAId, data.personBId)
          : await addPartner(trx, tree.id, data.personAId, data.personBId, unionOf(data));
    const shared =
      data.type === 'partner' && data.sharedChildIds.length
        ? await shareChildren(trx, tree.id, data.personAId, data.personBId, data.sharedChildIds)
        : [];
    await touchTree(trx, tree.id);
    return Object.assign(r, { shared });
  });
  await logActivity(tree.id, req.user.id, 'relationship.added', {
    ...(await relationshipRef(db, rel)),
    ...(rel.marriage_date && { marriageDate: rel.marriage_date }),
  });
  for (const extra of rel.shared) await logActivity(tree.id, req.user.id, 'relationship.added', await relationshipRef(db, extra));
  emitTreeChanged(tree.id, req.user.id);
  res.status(201).json({ relationship: serializeRelationship(rel), relationships: rel.shared.map(serializeRelationship) });
});

/** Relación guardada en este árbol. Las que vienen de un árbol combinado se cambian en su árbol. */
async function ownRelationship(tree, relId, user) {
  const rel = await db('relationships').where({ id: relId }).whereIn('tree_id', await visibleScope(db, tree.id, user)).first();
  if (!rel) throw notFound('Relación no encontrada');
  if (rel.tree_id !== tree.id) throw badRequest('Esta relación viene de otro árbol: cámbiala desde su árbol');
  return rel;
}

/** Cambia el estado (pareja / expareja) y las fechas de boda y divorcio de una pareja. */
router.patch('/relationships/:relId', async (req, res) => {
  const { tree } = await getTreeAccess(req.params.treeId, req.user, 'editor');
  const rel = await ownRelationship(tree, req.params.relId, req.user);
  if (rel.type !== 'partner') throw badRequest('Solo las relaciones de pareja tienen estado y fechas');
  const data = validate(z.object(unionFields), req.body);
  const patch = unionData(unionOf(data), rel);
  const [updated] = Object.keys(patch).length
    ? await db('relationships').where({ id: rel.id }).update(patch).returning('*')
    : [rel];
  await touchTree(db, tree.id);
  if (Object.keys(patch).length) {
    await logActivity(tree.id, req.user.id, 'relationship.updated', {
      ...(await relationshipRef(db, updated)),
      status: updated.status || 'current',
      marriageDate: updated.marriage_date ?? null,
      divorceDate: updated.divorce_date ?? null,
    });
  }
  emitTreeChanged(tree.id, req.user.id);
  res.json({ relationship: serializeRelationship(updated) });
});

router.delete('/relationships/:relId', async (req, res) => {
  const { tree } = await getTreeAccess(req.params.treeId, req.user, 'editor');
  const rel = await ownRelationship(tree, req.params.relId, req.user);
  const ref = await relationshipRef(db, rel);
  await db('relationships').where({ id: rel.id }).del();
  await logActivity(tree.id, req.user.id, 'relationship.removed', ref);
  await touchTree(db, tree.id);
  emitTreeChanged(tree.id, req.user.id);
  res.status(204).end();
});

export default router;
