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
 * Apellidos sugeridos para una persona nueva según su relación con otra existente:
 * - hijo/a: primer apellido de cada progenitor (el de la persona elegida primero).
 * - hermano/a: los mismos apellidos.
 * - progenitor: el apellido de la persona que aún no aporta ningún progenitor.
 * - pareja: ninguno.
 * `relative`, `otherParent` y `parents` usan las claves firstSurname/secondSurname.
 */
export function suggestSurnames({ relation, relative, otherParent = null, parents = [] }) {
  const none = { firstSurname: '', secondSurname: '' };
  if (!relative) return none;
  switch (relation) {
    case 'child':
      return { firstSurname: relative.firstSurname || '', secondSurname: otherParent?.firstSurname || '' };
    case 'sibling':
      return { firstSurname: relative.firstSurname || '', secondSurname: relative.secondSurname || '' };
    case 'parent': {
      const used = new Set(parents.map((p) => (p.firstSurname || '').toLowerCase()).filter(Boolean));
      const candidates = [relative.firstSurname, relative.secondSurname].filter(Boolean);
      return { firstSurname: candidates.find((s) => !used.has(s.toLowerCase())) || '', secondSurname: '' };
    }
    default:
      return none;
  }
}
