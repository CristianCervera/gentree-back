/**
 * Limpia y valida el valor de CLOUDINARY_URL.
 *
 * El panel de Cloudinary lo muestra como `CLOUDINARY_URL=cloudinary://<api_key>:<api_secret>@<cloud_name>`,
 * así que es fácil copiar también el prefijo, comillas, espacios o caracteres invisibles (sobre todo
 * desde el móvil). Aquí se corrigen esos casos y, si el valor sigue sin ser válido, se devuelve un
 * error que explica qué parte falla SIN mostrar la clave ni el secreto.
 */
const INVISIBLE = /[​-‍⁠﻿­]/g;

export function parseCloudinaryUrl(raw) {
  let value = String(raw ?? '').replace(INVISIBLE, '').trim();
  if (!value) return { url: '' };

  value = value.replace(/^export\s+/i, '').replace(/^CLOUDINARY_URL\s*=\s*/i, '').trim();
  value = value.replace(/^(['"`])(.*)\1$/s, '$2');
  // En una URL nunca hay espacios: cualquier espacio o salto de línea es un error al copiar
  value = value.replace(/\s+/g, '').replace(/\/+$/, '');

  if (!value.toLowerCase().startsWith('cloudinary://')) {
    return { error: 'debe empezar por "cloudinary://" (copia el valor completo de Cloudinary → Settings → API Keys)' };
  }
  value = 'cloudinary://' + value.slice('cloudinary://'.length);
  if (/[<>]/.test(value)) {
    return { error: 'todavía contiene marcadores como <your_api_key> o <your_api_secret>: sustitúyelos por tu API Key y tu API Secret reales' };
  }

  const rest = value.slice('cloudinary://'.length);
  const at = rest.lastIndexOf('@');
  if (at === -1) return { error: 'falta "@<cloud_name>" al final (el nombre de tu cloud, visible arriba en el panel de Cloudinary)' };
  const credentials = rest.slice(0, at);
  const cloudName = rest.slice(at + 1);
  const colon = credentials.indexOf(':');
  if (colon === -1) return { error: 'falta ":<api_secret>" después de la API Key (formato cloudinary://<api_key>:<api_secret>@<cloud_name>)' };
  const key = credentials.slice(0, colon);
  const secret = credentials.slice(colon + 1);
  if (!key) return { error: 'falta la API Key antes de ":"' };
  if (!secret) return { error: 'falta el API Secret entre ":" y "@"' };
  if (!cloudName) return { error: 'falta el nombre del cloud después de "@"' };
  if (!/^\d+$/.test(key)) return { error: `la API Key debe ser solo números (la recibida tiene ${key.length} caracteres y no lo es)` };
  if (!/^[\w-]+$/.test(cloudName)) return { error: `el nombre del cloud ("${cloudName}") solo puede tener letras, números, "-" y "_"` };

  return { url: value };
}
