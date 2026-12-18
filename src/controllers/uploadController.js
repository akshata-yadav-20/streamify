import { httpError } from '../utils/asyncHandler.js';
import { uploadImage, cloudinaryConfigured } from '../utils/cloudinary.js';

/** MIME whitelist with per-type size caps (bytes). */
const ALLOWED_TYPES = [
  { pattern: /^image\/(png|jpeg|webp|gif)$/, maxBytes: 10 * 1024 * 1024 },
  { pattern: /^application\/pdf$/, maxBytes: 10 * 1024 * 1024 },
  { pattern: /^text\/plain$/, maxBytes: 10 * 1024 * 1024 },
];

const DATA_URL = /^data:([\w.+-]+\/[\w.+-]+);base64,[A-Za-z0-9+/=]+$/;

/**
 * POST /api/uploads { dataUrl, name }
 * Validates the MIME type and size, then forwards the file to Cloudinary.
 * Returns an attachment descriptor ready for `message:send`.
 */
export async function uploadAttachment(req, res) {
  const { dataUrl, name = 'file' } = req.body;

  if (!cloudinaryConfigured()) {
    throw httpError(
      503,
      'File uploads are not configured on this server (missing Cloudinary keys)'
    );
  }

  const match = typeof dataUrl === 'string' ? dataUrl.match(DATA_URL) : null;
  if (!match) throw httpError(400, 'Invalid file payload');

  const mime = match[1].toLowerCase();
  const rule = ALLOWED_TYPES.find(({ pattern }) => pattern.test(mime));
  if (!rule) throw httpError(400, 'File type not allowed (images, PDF or plain text only)');

  // base64 is ~4/3 of the raw size.
  const size = Math.floor((dataUrl.length * 3) / 4);
  if (size > rule.maxBytes) throw httpError(413, 'File is too large (max 10 MB)');

  const resourceType = mime.startsWith('image/') ? 'image' : 'auto';
  const url = await uploadImage(dataUrl, 'streamify/files', resourceType);

  res.status(201).json({
    success: true,
    data: {
      attachment: {
        url,
        type: mime,
        name: String(name).slice(0, 120),
        size,
      },
    },
  });
}
