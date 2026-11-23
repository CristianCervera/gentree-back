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
 * Apellidos de un hijo: SIEMPRE el primer apellido del padre en primer lugar y el primer apellido de la
 * madre en segundo, se cree desde el padre o desde la madre. Con un solo progenitor conocido, su apellido
 * va en el lugar que le corresponde (el de la madre sola, de segundo). Si los dos progenitores son del
 * mismo sexo (o falta el sexo), primero el de la persona desde la que se añade.
 */
export function childSurnames(relative, otherParent = null) {
  const parents = [relative, otherParent].filter(Boolean);
  const father = parents.find((p) => p.sex === 'male');
  const mother = parents.find((p) => p.sex === 'female');
  if (father && mother) return { firstSurname: father.firstSurname || '', secondSurname: mother.firstSurname || '' };
  if (parents.length === 1 && mother) return { firstSurname: '', secondSurname: mother.firstSurname || '' };
  if (parents.length === 1 && father) return { firstSurname: father.firstSurname || '', secondSurname: '' };
  return { firstSurname: relative.firstSurname || '', secondSurname: otherParent?.firstSurname || '' };
}

/**
 * Apellidos sugeridos para una persona nueva según su relación con otra existente
 * (norma española: primer apellido del padre y, después, el de la madre):
 * - hijo/a: primer apellido del padre y, de segundo, el primero de la madre, se cree desde quien se cree
 *   (ver childSurnames).
 * - hermano/a: los mismos apellidos.
 * - progenitor: el padre hereda el primer apellido de la persona y la madre, el segundo.
 *   Sin sexo indicado no se sugiere nada (no se puede saber cuál le corresponde).
 * - pareja: ninguno.
 * Las personas usan las claves firstSurname, secondSurname y sex ('female' | 'male').
 */
export function suggestSurnames({ relation, relative, otherParent = null, sex = null }) {
  const none = { firstSurname: '', secondSurname: '' };
  if (!relative) return none;
  switch (relation) {
    case 'child':
      return childSurnames(relative, otherParent);
    case 'sibling':
      return { firstSurname: relative.firstSurname || '', secondSurname: relative.secondSurname || '' };
    case 'parent':
      if (sex === 'male') return { firstSurname: relative.firstSurname || '', secondSurname: '' };
      if (sex === 'female') return { firstSurname: relative.secondSurname || '', secondSurname: '' };
      return none;
    default:
      return none;
  }
}
