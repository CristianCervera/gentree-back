import { OAuth2Client } from 'google-auth-library';
import { config } from '../config.js';
import { badRequest, unauthorized } from '../utils/httpError.js';

const client = new OAuth2Client();

/** Verifica un ID token de Google Identity Services y devuelve su payload. */
export async function verifyGoogleCredential(credential) {
  if (!config.googleClientId) throw badRequest('El inicio de sesión con Google no está configurado');
  try {
    const ticket = await client.verifyIdToken({ idToken: credential, audience: config.googleClientId });
    const payload = ticket.getPayload();
    if (!payload?.sub) throw new Error('payload vacío');
    return payload;
  } catch {
    throw unauthorized('Credencial de Google no válida');
  }
}
