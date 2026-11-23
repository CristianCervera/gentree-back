/**
 * Traducción de los mensajes de la API. Los mensajes se escriben en español en el código
 * y se traducen al responder según el idioma del usuario (o la cabecera Accept-Language).
 */
export const LOCALES = ['es', 'en'];

const en = {
  'Credencial de Google no válida': 'Invalid Google credential',
  'Datos no válidos': 'Invalid data',
  'Demasiados intentos, inténtalo más tarde': 'Too many attempts, please try again later',
  'El inicio de sesión con Google no está configurado': 'Google sign-in is not configured',
  'El mensaje es demasiado largo': 'The message is too long',
  'El mensaje está vacío': 'The message is empty',
  'El nombre de la persona es obligatorio': "The person's name is required",
  'El nombre del árbol es obligatorio': 'The tree name is required',
  'El nombre es obligatorio': 'The name is required',
  'El nombre no puede superar 120 caracteres': 'The name cannot exceed 120 characters',
  'El usuario debe tener al menos 3 caracteres': 'The username must be at least 3 characters long',
  'El usuario no puede superar 40 caracteres': 'The username cannot exceed 40 characters',
  'El usuario solo puede contener letras, números, puntos, guiones y guiones bajos':
    'The username can only contain letters, numbers, dots, hyphens and underscores',
  'El usuario ya no existe': 'The user no longer exists',
  'Email no válido': 'Invalid email',
  'Error interno del servidor': 'Internal server error',
  'Esa relación ya existe': 'That relationship already exists',
  'Ese email ya está registrado': 'That email is already registered',
  'Ese nombre de usuario ya está en uso': 'That username is already taken',
  'Ese usuario no tiene acceso a este árbol': 'That user does not have access to this tree',
  'Esta persona ya tiene dos progenitores': 'This person already has two parents',
  'Indica con quién se relaciona': 'Specify who this person is related to',
  'Indica la persona con la que empieza el árbol': 'Specify the person the tree starts with',
  'Introduce tu contraseña': 'Enter your password',
  'Introduce tu usuario o email': 'Enter your username or email',
  'JSON no válido': 'Invalid JSON',
  'La contraseña debe tener al menos 8 caracteres': 'The password must be at least 8 characters long',
  'La descripción no puede superar 2000 caracteres': 'The description cannot exceed 2000 characters',
  'La foto debe ser JPG, PNG, WEBP o GIF': 'The photo must be JPG, PNG, WEBP or GIF',
  'La foto supera el tamaño máximo (5 MB)': 'The photo exceeds the maximum size (5 MB)',
  'La persona raíz debe pertenecer al árbol': 'The root person must belong to the tree',
  'Esta persona viene de otro árbol: edítala desde su árbol': 'This person comes from another tree: edit them from their tree',
  'Esta relación viene de otro árbol: cámbiala desde su árbol': 'This relationship comes from another tree: change it from its tree',
  'No tienes acceso a ese árbol': 'You do not have access to that tree',
  'Ese árbol ya está incluido': 'That tree is already included',
  'Un árbol no puede incluirse a sí mismo': 'A tree cannot include itself',
  'Puedes combinar como máximo 10 árboles': 'You can combine at most 10 trees',
  'Elige al menos un árbol para combinar o indica la primera persona': 'Choose at least one tree to combine or enter the first person',
  'Ese árbol no está incluido': 'That tree is not included',
  'No autenticado': 'Not authenticated',
  'No puedes compartir un árbol contigo mismo': 'You cannot share a tree with yourself',
  'No puedes enviarte mensajes a ti mismo': 'You cannot send messages to yourself',
  'No tienes permiso de edición en este árbol': 'You do not have edit permission on this tree',
  'No tienes permiso para realizar esta acción': 'You are not allowed to perform this action',
  'Para añadir un hermano/a, primero añade al menos un progenitor a esta persona':
    'To add a sibling, first add at least one parent to this person',
  'Parámetro before no válido': 'Invalid "before" parameter',
  'Persona no encontrada en este árbol': 'Person not found in this tree',
  'Recurso no encontrado': 'Resource not found',
  'Relación imposible: un descendiente no puede ser también antepasado':
    'Impossible relationship: a descendant cannot also be an ancestor',
  'Relación no encontrada': 'Relationship not found',
  'Ruta no encontrada': 'Route not found',
  'Sesión caducada o no válida': 'Session expired or invalid',
  'Solo el propietario puede hacer esto': 'Only the owner can do this',
  'Tipo de relación no válido': 'Invalid relationship type',
  'Un progenitor y su hijo/a no pueden ser pareja': 'A parent and their child cannot be partners',
  'Una persona no puede ser pareja de sí misma': 'A person cannot be their own partner',
  'Una persona no puede ser su propio progenitor': 'A person cannot be their own parent',
  'Usuario no encontrado': 'User not found',
  'Usuario no válido': 'Invalid user',
  'Usuario o contraseña incorrectos': 'Incorrect username or password',
  'Árbol no encontrado': 'Tree not found',
  'Tu cuenta está desactivada': 'Your account is disabled',
  'Tu cuenta está desactivada. Contacta con la administración.': 'Your account is disabled. Please contact the administrators.',
  'Necesitas permisos de administración': 'You need administrator permissions',
  'Solo un superadministrador puede hacer esto': 'Only a super administrator can do this',
  'La contraseña actual no es correcta': 'The current password is incorrect',
  'No puedes hacer esto con tu propia cuenta': 'You cannot do this with your own account',
  'Solo un superadministrador puede gestionar a otros administradores': 'Only a super administrator can manage other administrators',
  'Sexo no válido': 'Invalid sex',
  'Esta invitación no existe o ya no es válida': 'This invitation doesn’t exist or is no longer valid',
  'Esta invitación ha caducado': 'This invitation has expired',
  'Invitación no encontrada': 'Invitation not found',
  'Una persona no puede ser hermana de sí misma': 'A person can’t be their own sibling',
  'Ya son hermanos': 'They are already siblings',
  'Esas personas ya están relacionadas de otra forma': 'Those people are already related in another way',
  'Color no válido': 'Invalid color',
  'Fecha de boda no válida': 'Invalid wedding date',
  'La fecha de boda no puede ser futura': 'The wedding date can’t be in the future',
  'Fecha de divorcio no válida': 'Invalid divorce date',
  'La fecha de divorcio no puede ser futura': 'The divorce date can’t be in the future',
  'La fecha de divorcio no puede ser anterior a la boda': 'The divorce date can’t be before the wedding',
  'Estado de la relación no válido': 'Invalid relationship status',
  'Solo las relaciones de pareja tienen estado y fechas': 'Only partner relationships have a status and dates',
  'Indica si es hombre o mujer': 'Choose male or female',
  'La fecha de nacimiento es obligatoria': 'Date of birth is required',
  'Indica los datos de la primera persona del árbol': 'Enter the details of the tree’s first person',
  'Fecha de nacimiento no válida': 'Invalid date of birth',
  'La fecha de nacimiento no puede ser futura': 'The date of birth cannot be in the future',
  'Fecha de fallecimiento no válida': 'Invalid date of death',
  'La fecha de fallecimiento no puede ser futura': 'The date of death cannot be in the future',
  'La fecha de fallecimiento no puede ser anterior al nacimiento': 'The date of death cannot be earlier than the date of birth',
  'La base de datos no está disponible en este momento, inténtalo en unos minutos':
    'The database is not available right now, please try again in a few minutes',
  'Los apellidos no pueden superar 80 caracteres': 'Surnames cannot exceed 80 characters',
  'La subida de fotos no está disponible: falta configurar Cloudinary en el servidor':
    'Photo uploads are unavailable: Cloudinary is not configured on the server',
};

const dictionaries = { en };

/** Idioma de la petición: preferencia guardada del usuario o, si no hay sesión, Accept-Language. */
export function requestLocale(req) {
  if (req.user?.locale && LOCALES.includes(req.user.locale)) return req.user.locale;
  const header = String(req.headers['accept-language'] || '').toLowerCase();
  const lang = header.split(',')[0].trim().slice(0, 2);
  return LOCALES.includes(lang) ? lang : 'es';
}

export function translate(message, locale) {
  return dictionaries[locale]?.[message] ?? message;
}
