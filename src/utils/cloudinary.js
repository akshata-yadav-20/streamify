import crypto from 'node:crypto';
import { env } from '../config/env.js';
import { httpError } from './asyncHandler.js';

export function cloudinaryConfigured() {
  return Boolean(env.cloudinary.cloudName && env.cloudinary.apiKey && env.cloudinary.apiSecret);
}

/**
 * Upload a base64 data-URL file to Cloudinary with a signed upload.
 * Uses the REST API directly (fetch + crypto) instead of pulling in the SDK.
 * Signature = sha1(sorted params + api_secret), per Cloudinary docs.
 *
 * @param {string} dataUrl - `data:<mime>;base64,…`
 * @param {string} folder
 * @param {'image'|'auto'} resourceType
 * @returns {Promise<string>} the https URL of the uploaded file
 */
export async function uploadImage(dataUrl, folder = 'streamify/avatars', resourceType = 'image') {
  if (!cloudinaryConfigured()) {
    throw httpError(503, 'Uploads are not configured on this server (missing Cloudinary keys)');
  }

  const timestamp = Math.floor(Date.now() / 1000);
  const toSign = `folder=${folder}&timestamp=${timestamp}${env.cloudinary.apiSecret}`;
  const signature = crypto.createHash('sha1').update(toSign).digest('hex');

  const body = new URLSearchParams({
    file: dataUrl,
    api_key: env.cloudinary.apiKey,
    timestamp: String(timestamp),
    folder,
    signature,
  });

  let response;
  try {
    response = await fetch(
      `https://api.cloudinary.com/v1_1/${env.cloudinary.cloudName}/${resourceType}/upload`,
      { method: 'POST', body }
    );
  } catch {
    throw httpError(502, 'Could not reach the image service');
  }

  const payload = await response.json().catch(() => null);
  if (!response.ok || !payload?.secure_url) {
    throw httpError(502, 'Upload failed');
  }
  return payload.secure_url;
}
