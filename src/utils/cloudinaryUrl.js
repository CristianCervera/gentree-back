/**
 * Limpia y valida el valor de CLOUDINARY_URL.
 *
 * El panel de Cloudinary lo muestra como `CLOUDINARY_URL=cloudinary://<api_key>:<api_secret>@<cloud_name>`,
 * así que es fácil copiar también el prefijo, comillas o espacios. Aquí se corrigen esos casos
 * y, si el valor sigue sin ser válido, se devuelve un error explicativo.
 */
export function parseCloudinaryUrl(raw) {
  let value = String(raw ?? '').trim();
  if (!value) return { url: '' };

  value = value.replace(/^export\s+/i, '').replace(/^CLOUDINARY_URL\s*=\s*/i, '').trim();
  value = value.replace(/^(['"])(.*)\1$/, '$2').trim();

  if (!value.startsWith('cloudinary://')) {
    return { error: 'CLOUDINARY_URL debe empezar por "cloudinary://" (copia el valor completo de Cloudinary → Settings → API Keys)' };
  }
  if (/[<>]/.test(value)) {
    return {
      error:
        'CLOUDINARY_URL todavía contiene marcadores como <your_api_key> o <your_api_secret>: sustitúyelos por tu API Key y tu API Secret reales',
    };
  }
  if (!/^cloudinary:\/\/[^:@\s]+:[^@\s]+@[^@\s/]+$/.test(value)) {
    return { error: 'CLOUDINARY_URL no tiene el formato cloudinary://<api_key>:<api_secret>@<cloud_name>' };
  }
  return { url: value };
}
