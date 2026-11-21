/**
 * Nombres al estilo español: nombre + primer apellido + segundo apellido.
 */

// Partículas que forman parte del apellido: "de la Fuente", "del Río", "San Martín"…
const PARTICLES = new Set(['de', 'del', 'la', 'las', 'los', 'y', 'i', 'san', 'santa', 'van', 'von', 'da', 'do', 'dos', 'di']);

/**
 * Separa un nombre completo en nombre y dos apellidos (heurística):
 * "Ana García López" → Ana / García / López · "Juan de la Fuente" → Juan / de la Fuente.
 */
export function splitFullName(full) {
  const tokens = String(full ?? '').trim().split(/\s+/).filter(Boolean);
  const take = () => {
    const parts = [tokens.pop()];
    while (tokens.length > 1 && PARTICLES.has(tokens.at(-1).toLowerCase())) parts.unshift(tokens.pop());
    return parts.join(' ');
  };
  if (tokens.length <= 1) return { name: tokens.join(' '), firstSurname: '', secondSurname: '' };
  if (tokens.length === 2) return { name: tokens[0], firstSurname: tokens[1], secondSurname: '' };
  let second = take();
  let first = '';
  if (tokens.length >= 2) first = take();
  else [first, second] = [second, ''];
  return { name: tokens.join(' '), firstSurname: first, secondSurname: second };
}

export const fullName = (p) => [p.name, p.first_surname ?? p.firstSurname, p.second_surname ?? p.secondSurname].filter(Boolean).join(' ');

/**
 * Apellidos sugeridos para una persona nueva según su relación con otra existente
 * (norma española: primer apellido del padre y, después, el de la madre):
 * - hijo/a: primer apellido de cada progenitor; si se sabe quién es el padre y quién la madre,
 *   primero el del padre. Si no, primero el de la persona desde la que se añade.
 * - hermano/a: los mismos apellidos.
 * - progenitor: si es hombre, el primer apellido de la persona; si es mujer, el segundo.
 *   Sin sexo indicado, el apellido que aún no aporte ningún otro progenitor.
 * - pareja: ninguno.
 * Las personas usan las claves firstSurname, secondSurname y sex ('female' | 'male' | 'other').
 */
export function suggestSurnames({ relation, relative, otherParent = null, parents = [], sex = null }) {
  const none = { firstSurname: '', secondSurname: '' };
  if (!relative) return none;
  switch (relation) {
    case 'child': {
      let [first, second] = [relative.firstSurname || '', otherParent?.firstSurname || ''];
      if (otherParent && relative.sex === 'female' && otherParent.sex === 'male') [first, second] = [second, first];
      return { firstSurname: first, secondSurname: second };
    }
    case 'sibling':
      return { firstSurname: relative.firstSurname || '', secondSurname: relative.secondSurname || '' };
    case 'parent': {
      if (sex === 'male' && relative.firstSurname) return { firstSurname: relative.firstSurname, secondSurname: '' };
      if (sex === 'female' && relative.secondSurname) return { firstSurname: relative.secondSurname, secondSurname: '' };
      const used = new Set(parents.map((p) => (p.firstSurname || '').toLowerCase()).filter(Boolean));
      const candidates = [relative.firstSurname, relative.secondSurname].filter(Boolean);
      return { firstSurname: candidates.find((x) => !used.has(x.toLowerCase())) || '', secondSurname: '' };
    }
    default:
      return none;
  }
}
