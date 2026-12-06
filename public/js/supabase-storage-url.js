(function (root) {
  'use strict';

  function encodePath(path) {
    return path.split('/').map(encodeURIComponent).join('/');
  }

  function decodePath(path) {
    return path.split('/').map(segment => {
      try {
        return decodeURIComponent(segment);
      } catch {
        return segment;
      }
    }).join('/');
  }

  function cleanObjectPath(projectUrl, bucket, value) {
    const raw = String(value ?? '').trim();
    if (!raw) throw new Error('A Storage object path is required.');

    let path = raw;
    if (/^[a-z][a-z\d+.-]*:\/\//i.test(raw)) {
      const url = new URL(raw);
      if (url.origin !== new URL(projectUrl).origin) {
        throw new Error('The Storage URL belongs to a different project.');
      }
      path = url.pathname;
    }

    const bucketSegment = encodeURIComponent(String(bucket));
    const objectPattern = new RegExp(
      `^/?(?:storage/v1/)?object/(?:public/|sign/|upload/sign/)?${bucketSegment}/`
    );
    if (objectPattern.test(path)) path = path.replace(objectPattern, '');
    else if (path.replace(/^\/+/, '').startsWith(`${bucket}/`)) {
      path = path.replace(/^\/+/, '').slice(String(bucket).length + 1);
    }

    const segments = path.split('/').filter(Boolean).map(segment => {
      try {
        return decodeURIComponent(segment);
      } catch {
        return segment;
      }
    });
    if (!segments.length || segments.some(segment => segment === '.' || segment === '..')) {
      throw new Error('The Storage object path is invalid.');
    }
    return segments.join('/');
  }

  function buildObjectUrl(projectUrl, bucket, value, operation = 'public') {
    const operations = {
      public: 'public/',
      sign: 'sign/',
      uploadSign: 'upload/sign/',
      object: ''
    };
    if (!Object.prototype.hasOwnProperty.call(operations, operation)) {
      throw new Error('The Storage URL operation is invalid.');
    }
    const bucketName = String(bucket ?? '').trim();
    if (!bucketName || bucketName.includes('/')) throw new Error('The Storage bucket is invalid.');
    const path = value == null || value === ''
      ? ''
      : `/${encodePath(cleanObjectPath(projectUrl, bucketName, value))}`;
    const base = new URL(projectUrl);
    base.pathname = `/storage/v1/object/${operations[operation]}${encodeURIComponent(bucketName)}${path}`;
    base.search = '';
    base.hash = '';
    return base.href;
  }

  function normalizeObjectUrl(projectUrl, value) {
    const base = new URL(projectUrl);
    const url = new URL(value, base);
    if (url.origin !== base.origin) throw new Error('Supabase returned a Storage URL for a different project.');
    const objectPath = url.pathname.match(/^\/(?:storage\/v1\/)?object\/(.+)$/);
    if (!objectPath) throw new Error('Supabase returned an invalid Storage URL.');
    url.pathname = `/storage/v1/object/${objectPath[1]}`;
    return url.href;
  }

  function objectPathFromUrl(projectUrl, bucket, value) {
    return cleanObjectPath(projectUrl, bucket, value);
  }

  function publicObjectUrlFromUrl(projectUrl, bucket, value) {
    const path = objectPathFromUrl(projectUrl, bucket, value);
    return buildObjectUrl(projectUrl, bucket, path, 'public');
  }

  function resumableUploadUrl(projectUrl) {
    const hostname = new URL(projectUrl).hostname;
    if (!/^[a-z0-9-]+\.supabase\.co$/i.test(hostname)) {
      throw new Error('The Supabase project URL cannot be used for resumable uploads.');
    }
    return `https://${hostname.replace(/\.supabase\.co$/i, '.storage.supabase.co')}/storage/v1/upload/resumable`;
  }

  function redactUrl(value, baseUrl) {
    if (!value) return '';
    try {
      const url = new URL(String(value), baseUrl);
      url.username = '';
      url.password = '';
      url.hash = '';
      for (const [key] of url.searchParams) {
        if (/token|key|signature|auth|cookie|secret|password/i.test(key)) {
          url.searchParams.set(key, '[redacted]');
        }
      }
      return url.href;
    } catch {
      return '[invalid URL]';
    }
  }

  const api = Object.freeze({
    buildObjectUrl,
    normalizeObjectUrl,
    objectPathFromUrl,
    publicObjectUrlFromUrl,
    resumableUploadUrl,
    redactUrl
  });
  root.IshSupabaseStorageUrl = api;
}(globalThis));
