const test = require('node:test');
const assert = require('node:assert/strict');
require('../public/js/supabase-storage-url.js');
const storageUrls = globalThis.IshSupabaseStorageUrl;

const projectUrl = 'https://demo-project.supabase.co';

test('builds one canonical Storage URL from raw, prefixed, and URL-encoded paths', () => {
  const expected = `${projectUrl}/storage/v1/object/public/brochure-covers/folder/A%20file.webp`;
  assert.equal(storageUrls.buildObjectUrl(projectUrl, 'brochure-covers', 'folder/A file.webp'), expected);
  assert.equal(
    storageUrls.buildObjectUrl(
      projectUrl,
      'brochure-covers',
      '/storage/v1/object/public/brochure-covers//folder/A%20file.webp'
    ),
    expected
  );
  assert.equal(
    storageUrls.buildObjectUrl(
      projectUrl,
      'brochure-covers',
      `${projectUrl}/object/public/brochure-covers/folder/A%20file.webp`
    ),
    expected
  );
});

test('builds signed, signed-upload, raw-object, and resumable URLs with the Storage prefix', () => {
  assert.equal(
    storageUrls.buildObjectUrl(projectUrl, 'brochures', 'folder/file.pdf', 'sign'),
    `${projectUrl}/storage/v1/object/sign/brochures/folder/file.pdf`
  );
  assert.equal(
    storageUrls.buildObjectUrl(projectUrl, 'brochures', 'folder/file.pdf', 'uploadSign'),
    `${projectUrl}/storage/v1/object/upload/sign/brochures/folder/file.pdf`
  );
  assert.equal(
    storageUrls.buildObjectUrl(projectUrl, 'listing-images', null, 'object'),
    `${projectUrl}/storage/v1/object/listing-images`
  );
  assert.equal(
    storageUrls.resumableUploadUrl(projectUrl),
    'https://demo-project.storage.supabase.co/storage/v1/upload/resumable'
  );
});

test('normalizes returned signed URLs without doubling the prefix and redacts token queries', () => {
  const relative = '/object/sign/brochures/folder/file.pdf?token=short-lived';
  const canonical = `${projectUrl}/storage/v1/object/sign/brochures/folder/file.pdf?token=short-lived`;
  assert.equal(storageUrls.normalizeObjectUrl(projectUrl, relative), canonical);
  assert.equal(storageUrls.normalizeObjectUrl(projectUrl, canonical), canonical);
  assert.equal(
    new URL(storageUrls.redactUrl(canonical, projectUrl)).searchParams.get('token'),
    '[redacted]'
  );
});

test('extracts object paths and rejects cross-project or traversal paths', () => {
  assert.equal(
    storageUrls.objectPathFromUrl(
      projectUrl,
      'listing-images',
      `${projectUrl}/object/public/listing-images/listings/property/photo%20one.webp`
    ),
    'listings/property/photo one.webp'
  );
  assert.equal(
    storageUrls.publicObjectUrlFromUrl(
      projectUrl,
      'listing-images',
      `${projectUrl}/object/sign/listing-images/listings/property/photo.webp?token=short-lived`
    ),
    `${projectUrl}/storage/v1/object/public/listing-images/listings/property/photo.webp`
  );
  assert.throws(() => storageUrls.objectPathFromUrl(
    projectUrl,
    'listing-images',
    'https://other-project.supabase.co/storage/v1/object/public/listing-images/photo.webp'
  ));
  assert.throws(() => storageUrls.buildObjectUrl(projectUrl, 'brochures', '../outside.pdf'));
});
