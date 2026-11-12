import { badRequest } from './httpError.js';

/** Valida `data` con un esquema zod y lanza un 400 con los detalles si falla. */
export function validate(schema, data) {
  const result = schema.safeParse(data);
  if (!result.success) {
    const details = result.error.issues.map((i) => ({ field: i.path.join('.'), message: i.message }));
    throw badRequest(details[0]?.message || 'Datos no válidos', details);
  }
  return result.data;
}
