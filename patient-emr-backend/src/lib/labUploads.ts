import multer from 'multer';
import path from 'path';
import fs from 'fs';
import { randomUUID } from 'crypto';

export const LAB_UPLOAD_DIR = path.resolve(
  process.env.LAB_UPLOAD_DIR || path.join(process.cwd(), 'uploads', 'lab-results')
);
fs.mkdirSync(LAB_UPLOAD_DIR, { recursive: true });

export const MAX_LAB_FILE_BYTES = 10 * 1024 * 1024;

const ALLOWED_MIME_EXT: Record<string, string> = {
  'application/pdf': '.pdf',
  'image/png': '.png',
  'image/jpeg': '.jpg',
  'image/webp': '.webp',
};

export const uploadLabFile = multer({
  storage: multer.diskStorage({
    destination: (_req, _file, cb) => cb(null, LAB_UPLOAD_DIR),
    filename: (_req, file, cb) => {
      const ext = ALLOWED_MIME_EXT[file.mimetype] || '.bin';
      cb(null, `${randomUUID()}${ext}`);
    },
  }),
  limits: { fileSize: MAX_LAB_FILE_BYTES, files: 1 },
  fileFilter: (_req, file, cb) => {
    if (ALLOWED_MIME_EXT[file.mimetype]) cb(null, true);
    else cb(new Error('Only PDF, PNG, JPEG or WebP files are accepted for lab reports.'));
  },
});

/** Resolve a stored filename to an absolute path inside the upload directory. */
export const resolveLabFilePath = (storedName: string): string =>
  path.join(LAB_UPLOAD_DIR, path.basename(storedName));

export const removeUploadedFile = (file?: Express.Multer.File | null) => {
  if (!file) return;
  fs.unlink(file.path, () => undefined);
};
