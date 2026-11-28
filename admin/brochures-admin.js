(function () {
  'use strict';

  const MAX_PDF_BYTES = 25 * 1024 * 1024;
  const MAX_COVER_BYTES = 2 * 1024 * 1024;
  const PAGE_SIZE = 20;
  const PDFJS_VERSION = '4.10.38';
  const PDFJS_URL = `https://cdnjs.cloudflare.com/ajax/libs/pdf.js/${PDFJS_VERSION}/pdf.min.mjs`;
  const PDFJS_WORKER_URL = `https://cdnjs.cloudflare.com/ajax/libs/pdf.js/${PDFJS_VERSION}/pdf.worker.min.mjs`;
  const CATEGORIES = ['Company profile', 'Estate / development', 'Property', 'Citizenship programme', 'Other'];
  const $ = (selector, root = document) => root.querySelector(selector);
  const escapeHtml = value => String(value ?? '').replace(/[&<>"']/g, character => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  })[character]);
  const slugify = value => String(value || '').toLowerCase().trim()
    .normalize('NFKD').replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 100);
  const state = {
    session: null,
    rows: [],
    listings: [],
    selected: new Set(),
    page: 1,
    search: '',
    status: 'all',
    category: 'all',
    sort: 'newest',
    queue: [],
    duplicateSignatures: new Set(),
    queueProcessing: false,
    actionsBound: false,
    opened: false
  };
  let pdfjsPromise;

  function config() {
    return window.ISH_SUPABASE_CONFIG;
  }

  function apiUrl(pathname, query) {
    const url = new URL(pathname, config().url);
    if (query) url.search = query.toString();
    return url.href;
  }

  async function rest(pathname, options = {}) {
    const headers = {
      apikey: config().anonKey,
      Authorization: `Bearer ${state.session.access_token}`,
      ...(options.body ? { 'Content-Type': 'application/json' } : {}),
      ...(options.headers || {})
    };
    const response = await fetch(apiUrl(pathname, options.query), {
      method: options.method || 'GET',
      headers,
      body: options.body ? JSON.stringify(options.body) : undefined
    });
    const raw = await response.text();
    let data = null;
    if (raw) {
      try { data = JSON.parse(raw); } catch { data = raw; }
    }
    if (!response.ok) {
      const message = data && typeof data === 'object' ? data.message || data.error_description || data.error : '';
      throw new Error(message ? String(message) : `Supabase request failed (${response.status}).`);
    }
    return data;
  }

  function showNotice(message, type = 'success') {
    const notice = $('#notice');
    notice.textContent = message;
    notice.className = `notice show ${type}`;
    notice.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  }

  function setActiveNavigation() {
    document.querySelectorAll('#navigation [data-view]').forEach(button => {
      button.classList.toggle('active', button.dataset.view === 'brochures');
    });
    $('#view-title').textContent = 'Brochures';
  }

  function categoryOptions(selected = '') {
    return CATEGORIES.map(category =>
      `<option value="${escapeHtml(category)}"${category === selected ? ' selected' : ''}>${escapeHtml(category)}</option>`
    ).join('');
  }

  function formatSize(value) {
    const bytes = Number(value) || 0;
    if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  }

  function storageUrl(bucket, path) {
    return new URL(`/storage/v1/object/public/${bucket}/${String(path || '').split('/').map(encodeURIComponent).join('/')}`, config().url).href;
  }

  async function uploadObject(bucket, path, file, contentType, progress, signal) {
    return new Promise((resolve, reject) => {
      const xhr = new XMLHttpRequest();
      const url = new URL(`/storage/v1/object/${bucket}/${path.split('/').map(encodeURIComponent).join('/')}`, config().url);
      xhr.open('POST', url.href);
      xhr.setRequestHeader('apikey', config().anonKey);
      xhr.setRequestHeader('Authorization', `Bearer ${state.session.access_token}`);
      xhr.setRequestHeader('Content-Type', contentType);
      xhr.setRequestHeader('x-upsert', 'false');
      xhr.upload.onprogress = event => {
        if (event.lengthComputable) progress(Math.round((event.loaded / event.total) * 100));
      };
      xhr.onload = () => {
        if (xhr.status >= 200 && xhr.status < 300) resolve();
        else {
          let message = `Storage upload failed (${xhr.status}).`;
          try { message = JSON.parse(xhr.responseText).message || message; } catch {}
          reject(new Error(message));
        }
      };
      xhr.onerror = () => reject(new Error('The upload connection failed. Check your connection and retry.'));
      xhr.onabort = () => reject(new DOMException('Upload cancelled.', 'AbortError'));
      if (signal) {
        if (signal.aborted) {
          xhr.abort();
          return;
        }
        signal.addEventListener('abort', () => xhr.abort(), { once: true });
      }
      xhr.send(file);
    });
  }

  async function removeObjects(bucket, paths) {
    const unique = [...new Set(paths.filter(Boolean))];
    if (!unique.length) return;
    await rest(`/storage/v1/object/${bucket}`, { method: 'DELETE', body: { prefixes: unique } });
  }

  async function cleanupObjects(items, originalError) {
    const results = await Promise.allSettled(items);
    const failures = results.filter(result => result.status === 'rejected')
      .map(result => result.reason?.message || 'A stored file could not be removed.');
    if (failures.length) originalError.message = `${originalError.message} Cleanup also failed: ${failures.join('; ')}`;
  }

  function signature(file) {
    return `${file.size}:${sanitizeFileName(file.name).toLocaleLowerCase()}`;
  }

  function sanitizeFileName(name) {
    return String(name || '').split(/[\\/]/).pop()
      .replace(/[\u0000-\u001f\u007f]/g, '')
      .replace(/[<>:"|?*]/g, '')
      .trim().slice(0, 180) || 'brochure.pdf';
  }

  function titleFromFileName(name) {
    return sanitizeFileName(name).replace(/\.pdf$/i, '')
      .replace(/[-_]+/g, ' ').replace(/\s+/g, ' ').trim().toLocaleLowerCase()
      .replace(/(^|[\s([{])\p{L}/gu, value => value.toLocaleUpperCase()) || 'Untitled brochure';
  }

  async function validatePdf(file, ignoreId = null) {
    if (!/\.pdf$/i.test(file.name)) throw new Error('Only files with the .pdf extension are accepted.');
    if (file.size > MAX_PDF_BYTES) throw new Error('This PDF exceeds the 25 MB file-size limit.');
    if (file.size < 5) throw new Error('The file is too small to be a valid PDF.');
    const signatureBytes = new Uint8Array(await file.slice(0, 5).arrayBuffer());
    if (String.fromCharCode(...signatureBytes) !== '%PDF-') throw new Error('The file does not have a valid PDF signature.');
    const normalized = signature(file);
    const duplicate = state.rows.find(row =>
      row.id !== ignoreId && Number(row.file_size) === file.size &&
      sanitizeFileName(row.file_name).toLocaleLowerCase() === sanitizeFileName(file.name).toLocaleLowerCase()
    );
    if (duplicate) throw new Error('Duplicate refused: a brochure with this original filename and file size already exists.');
    return normalized;
  }

  async function getPdfJs() {
    if (!pdfjsPromise) {
      pdfjsPromise = import(PDFJS_URL).then(pdfjs => {
        pdfjs.GlobalWorkerOptions.workerSrc = PDFJS_WORKER_URL;
        return pdfjs;
      });
    }
    return pdfjsPromise;
  }

  async function createCover(file) {
    const pdfjs = await getPdfJs();
    const documentProxy = await pdfjs.getDocument({ data: await file.arrayBuffer() }).promise;
    const page = await documentProxy.getPage(1);
    const firstViewport = page.getViewport({ scale: 1 });
    const viewport = page.getViewport({ scale: 600 / firstViewport.width });
    const canvas = document.createElement('canvas');
    canvas.width = Math.ceil(viewport.width);
    canvas.height = Math.ceil(viewport.height);
    const context = canvas.getContext('2d', { alpha: false });
    if (!context) throw new Error('A cover image could not be generated in this browser.');
    await page.render({ canvasContext: context, viewport }).promise;
    const blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/webp', 0.84));
    if (!blob) throw new Error('A cover image could not be generated in this browser.');
    return { blob, pageCount: documentProxy.numPages };
  }

  async function uniqueSlug(title, currentId = null) {
    const base = slugify(title);
    if (!base) throw new Error('Enter a title to create a URL slug.');
    for (let suffix = 1; suffix <= 1000; suffix += 1) {
      const candidate = suffix === 1 ? base : `${base}-${suffix}`;
      const query = new URLSearchParams({ select: 'id', slug: `eq.${candidate}`, limit: '1' });
      const rows = await rest('/rest/v1/brochures', { query });
      if (!rows.length || rows[0].id === currentId) return candidate;
    }
    throw new Error('A unique brochure slug could not be generated.');
  }

  async function loadBrochures() {
    const rows = [];
    for (let offset = 0; ; offset += 1000) {
      const query = new URLSearchParams({
        select: '*',
        order: 'created_at.desc,id.asc',
        limit: '1000',
        offset: String(offset)
      });
      const page = await rest('/rest/v1/brochures', { query });
      rows.push(...page);
      if (page.length < 1000) break;
    }
    state.rows = rows;
    state.duplicateSignatures = new Set(state.rows.map(row =>
      `${Number(row.file_size) || 0}:${sanitizeFileName(row.file_name).toLocaleLowerCase()}`
    ));
  }

  async function loadListings() {
    const rows = [];
    for (let offset = 0; ; offset += 1000) {
      const query = new URLSearchParams({
        select: 'id,title,slug,status',
        order: 'title.asc,id.asc',
        limit: '1000',
        offset: String(offset)
      });
      const page = await rest('/rest/v1/listings', { query });
      rows.push(...page);
      if (page.length < 1000) break;
    }
    state.listings = rows;
  }

  function visibleRows() {
    const search = state.search.toLocaleLowerCase();
    return state.rows.filter(row =>
      (state.status === 'all' || row.status === state.status) &&
      (state.category === 'all' || row.category === state.category) &&
      (!search || `${row.title} ${row.file_name} ${row.slug}`.toLocaleLowerCase().includes(search))
    ).sort((a, b) => {
      if (state.sort === 'title') return String(a.title).localeCompare(String(b.title));
      if (state.sort === 'oldest') return new Date(a.created_at) - new Date(b.created_at);
      if (state.sort === 'order') return Number(a.sort_order) - Number(b.sort_order);
      return new Date(b.created_at) - new Date(a.created_at);
    });
  }

  function renderRows() {
    const rows = visibleRows();
    const pages = Math.max(1, Math.ceil(rows.length / PAGE_SIZE));
    state.page = Math.min(state.page, pages);
    const pageRows = rows.slice((state.page - 1) * PAGE_SIZE, state.page * PAGE_SIZE);
    const body = $('#brochure-admin-rows');
    if (!pageRows.length) {
      body.innerHTML = '<tr><td colspan="11" class="empty">No brochures match this view.</td></tr>';
    } else {
      body.innerHTML = pageRows.map(row => {
        const listing = state.listings.find(item => item.id === row.listing_id);
        const thumb = row.cover_path
          ? `<img src="${escapeHtml(storageUrl('brochure-covers', row.cover_path))}" alt="">`
          : '<span class="listing-admin-thumb-empty">PDF</span>';
        return `<tr>
          <td><input type="checkbox" aria-label="Select ${escapeHtml(row.title)}" data-select-brochure="${escapeHtml(row.id)}"${state.selected.has(row.id) ? ' checked' : ''}></td>
          <td><div class="listing-admin-property">${thumb}<div><strong>${escapeHtml(row.title)}</strong><small>/${escapeHtml(row.slug)}/</small></div></div></td>
          <td>${escapeHtml(row.category || '—')}</td><td>${escapeHtml(listing?.title || '—')}</td>
          <td>${escapeHtml(row.file_size ? formatSize(row.file_size) : '—')}</td><td>${escapeHtml(row.page_count || '—')}</td>
          <td><span class="badge ${row.status === 'published' ? 'badge-published' : 'badge-draft'}">${escapeHtml(row.status)}</span></td>
          <td>${Number(row.download_count) || 0}</td><td>${row.created_at ? escapeHtml(new Date(row.created_at).toLocaleDateString()) : '—'}</td>
          <td><div class="listing-row-actions">
            <button class="button button-outline" type="button" data-action="edit" data-id="${escapeHtml(row.id)}">Edit</button>
            <button class="button button-outline" type="button" data-action="replace" data-id="${escapeHtml(row.id)}">Replace file</button>
            <button class="button button-outline" type="button" data-action="toggle-status" data-id="${escapeHtml(row.id)}">${row.status === 'published' ? 'Unpublish' : 'Publish'}</button>
            <button class="button button-danger" type="button" data-action="delete" data-id="${escapeHtml(row.id)}">Delete</button>
            <input type="file" accept=".pdf,application/pdf" data-replace-input="${escapeHtml(row.id)}" hidden>
          </div></td>
        </tr>`;
      }).join('');
    }
    $('#brochure-pagination').innerHTML = `<span>Page ${state.page} of ${pages} · ${rows.length} brochures</span><div><button class="button button-outline" type="button" data-action="page" data-page="${Math.max(1, state.page - 1)}"${state.page <= 1 ? ' disabled' : ''}>Previous</button> <button class="button button-outline" type="button" data-action="page" data-page="${Math.min(pages, state.page + 1)}"${state.page >= pages ? ' disabled' : ''}>Next</button></div>`;
  }

  function renderQueue() {
    const container = $('#brochure-upload-queue');
    if (!container) return;
    container.innerHTML = state.queue.map(item => `<article class="array-card" data-queue-id="${escapeHtml(item.id)}">
      <div class="panel-header"><div><strong>${escapeHtml(item.file.name)}</strong><small class="muted"> · ${escapeHtml(item.statusText || item.status)}</small></div>
      ${item.status === 'uploading' || item.status === 'queued' || item.status === 'retry' ? `<button class="button button-outline" type="button" data-queue-cancel="${escapeHtml(item.id)}">Cancel</button>` : ''}
      ${(item.status === 'failed' || item.status === 'cancelled') && item.retryable !== false ? `<button class="button button-outline" type="button" data-queue-retry="${escapeHtml(item.id)}">Retry</button>` : ''}
      </div>
      <progress max="100" value="${Number(item.progress) || 0}" aria-label="Upload progress for ${escapeHtml(item.file.name)}"></progress>
      ${item.error ? `<p class="field-error" role="alert">${escapeHtml(item.error)}</p>` : ''}
    </article>`).join('');
  }

  async function insertUploadedBrochure(item) {
    const file = item.file;
    const cleanName = sanitizeFileName(file.name);
    const title = titleFromFileName(cleanName);
    const slug = await uniqueSlug(title);
    const id = crypto.randomUUID();
    const filePath = `${crypto.randomUUID()}.pdf`;
    const uploaded = { pdf: false, cover: null };
    try {
      await uploadObject('brochures', filePath, file, 'application/pdf', percent => {
        item.progress = percent;
        renderQueue();
      }, item.controller.signal);
      uploaded.pdf = true;
      let coverPath = null;
      let pageCount = null;
      try {
        const generated = await createCover(file);
        pageCount = generated.pageCount;
        coverPath = `${crypto.randomUUID()}.webp`;
        await uploadObject('brochure-covers', coverPath, generated.blob, 'image/webp', () => {}, item.controller.signal);
        uploaded.cover = coverPath;
      } catch {
        coverPath = null;
      }
      const record = {
        id, slug, title, description: null, category: 'Other', listing_id: null,
        file_path: filePath, file_name: cleanName, file_size: file.size, page_count: pageCount,
        cover_path: coverPath, is_featured: false, sort_order: 0, status: 'draft'
      };
      await rest('/rest/v1/brochures', { method: 'POST', body: record, headers: { Prefer: 'return=minimal' } });
      item.status = 'done';
      item.progress = 100;
      item.statusText = coverPath ? `Saved as draft · ${pageCount} pages` : 'Saved as draft · PDF cover unavailable';
      state.duplicateSignatures.add(signature(file));
      return true;
    } catch (error) {
      const leftovers = [];
      if (uploaded.pdf) leftovers.push(removeObjects('brochures', [filePath]));
      if (uploaded.cover) leftovers.push(removeObjects('brochure-covers', [uploaded.cover]));
      await cleanupObjects(leftovers, error);
      throw error;
    }
  }

  async function runQueueItem(item) {
    item.controller = new AbortController();
    item.status = 'uploading';
    item.statusText = 'Uploading';
    item.error = '';
    item.progress = 0;
    renderQueue();
    try {
      await validatePdf(item.file);
      await insertUploadedBrochure(item);
      await loadBrochures();
      renderRows();
    } catch (error) {
      item.status = error.name === 'AbortError' ? 'cancelled' : 'failed';
      item.statusText = item.status === 'cancelled' ? 'Cancelled' : 'Failed';
      item.error = error.message || 'This file could not be uploaded.';
    }
    renderQueue();
  }

  async function processQueue() {
    if (state.queueProcessing) return;
    const pending = state.queue.filter(item => item.status === 'queued' || item.status === 'retry');
    if (!pending.length) return;
    state.queueProcessing = true;
    const worker = async () => {
      while (pending.length) {
        const item = pending.shift();
        if (item) await runQueueItem(item);
      }
    };
    try {
      await Promise.all([worker(), worker()]);
    } finally {
      state.queueProcessing = false;
      if (state.queue.some(item => item.status === 'queued' || item.status === 'retry')) {
        void processQueue();
      }
    }
  }

  function addFiles(files) {
    for (const file of files) {
      const sig = signature(file);
      const alreadyQueued = state.queue.some(item => item.file.size === file.size &&
        sanitizeFileName(item.file.name).toLocaleLowerCase() === sanitizeFileName(file.name).toLocaleLowerCase() &&
        item.status !== 'failed' && item.status !== 'cancelled');
      if (state.duplicateSignatures.has(sig) || alreadyQueued) {
        state.queue.push({
          id: crypto.randomUUID(), file, status: 'failed', statusText: 'Duplicate',
          retryable: false, error: 'Duplicate refused: a brochure with this original filename and file size already exists.'
        });
      } else {
        state.queue.push({ id: crypto.randomUUID(), file, status: 'queued', progress: 0 });
      }
    }
    renderQueue();
    void processQueue();
  }

  async function saveBrochure(event, original) {
    event.preventDefault();
    const form = event.currentTarget;
    const values = new FormData(form);
    const title = String(values.get('title') || '').trim();
    if (!title) throw new Error('A brochure title is required.');
    const slug = await uniqueSlug(String(values.get('slug') || ''), original?.id || null);
    const feature = values.get('is_featured') === 'on';
    const pdfFile = original ? null : form.elements.pdf.files[0];
    if (!original && !pdfFile) throw new Error('Choose a PDF file for this brochure.');
    if (pdfFile) await validatePdf(pdfFile);
    const brochureId = original?.id || crypto.randomUUID();
    const filePath = original?.file_path || `${crypto.randomUUID()}.pdf`;
    let fileSize = original?.file_size || null;
    let fileName = original?.file_name || null;
    let pageCount = original?.page_count || null;
    let generatedCoverBlob = null;
    let createdPdfPath = false;
    if (pdfFile) {
      await uploadObject('brochures', filePath, pdfFile, 'application/pdf', () => {});
      createdPdfPath = true;
      fileSize = pdfFile.size;
      fileName = sanitizeFileName(pdfFile.name);
      try {
        const generated = await createCover(pdfFile);
        pageCount = generated.pageCount;
        generatedCoverBlob = generated.blob;
      } catch {
        pageCount = null;
      }
    }
    let coverPath = original?.cover_path || null;
    const coverFile = $('#brochure-cover-file').files[0];
    let newCoverPath = null;
    try {
      if (coverFile) {
        if (!['image/jpeg', 'image/png', 'image/webp'].includes(coverFile.type) || coverFile.size > MAX_COVER_BYTES) {
          throw new Error('Choose a JPG, PNG or WebP cover no larger than 2 MB.');
        }
        const bitmap = await createImageBitmap(coverFile);
        const scale = Math.min(1, 1200 / Math.max(bitmap.width, bitmap.height));
        const canvas = document.createElement('canvas');
        canvas.width = Math.max(1, Math.round(bitmap.width * scale));
        canvas.height = Math.max(1, Math.round(bitmap.height * scale));
        const context = canvas.getContext('2d');
        if (!context) throw new Error('The cover image could not be processed.');
        context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
        bitmap.close();
        const blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/webp', 0.84));
        if (!blob || blob.size > MAX_COVER_BYTES) throw new Error('The cover image could not be saved below 2 MB.');
        newCoverPath = `${crypto.randomUUID()}.webp`;
        await uploadObject('brochure-covers', newCoverPath, blob, 'image/webp', () => {});
        coverPath = newCoverPath;
      } else if (generatedCoverBlob) {
        newCoverPath = `${crypto.randomUUID()}.webp`;
        await uploadObject('brochure-covers', newCoverPath, generatedCoverBlob, 'image/webp', () => {});
        coverPath = newCoverPath;
      }
    } catch (error) {
      const cleanup = [];
      if (createdPdfPath) cleanup.push(removeObjects('brochures', [filePath]));
      if (newCoverPath) cleanup.push(removeObjects('brochure-covers', [newCoverPath]));
      await cleanupObjects(cleanup, error);
      throw error;
    }
    const record = {
      ...(original ? {} : {
        id: brochureId,
        file_path: filePath,
        file_name: fileName,
        file_size: fileSize,
        page_count: pageCount
      }),
      title,
      slug,
      description: String(values.get('description') || '').trim() || null,
      category: String(values.get('category') || 'Other'),
      listing_id: String(values.get('listing_id') || '') || null,
      is_featured: feature,
      sort_order: Number(values.get('sort_order') || 0),
      status: String(values.get('status') || 'draft'),
      cover_path: coverPath
    };
    try {
      if (feature) {
        const featureQuery = new URLSearchParams({ is_featured: 'eq.true' });
        if (original) featureQuery.set('id', `neq.${original.id}`);
        await rest('/rest/v1/brochures', {
          method: 'PATCH', query: featureQuery, body: { is_featured: false }, headers: { Prefer: 'return=minimal' }
        });
      }
      if (original) {
        const query = new URLSearchParams({ id: `eq.${original.id}` });
        await rest('/rest/v1/brochures', {
          method: 'PATCH', query, body: record, headers: { Prefer: 'return=minimal' }
        });
      } else {
        await rest('/rest/v1/brochures', {
          method: 'POST', body: record, headers: { Prefer: 'return=minimal' }
        });
      }
    } catch (error) {
      const cleanup = [];
      if (createdPdfPath) cleanup.push(removeObjects('brochures', [filePath]));
      if (newCoverPath) {
        cleanup.push(removeObjects('brochure-covers', [newCoverPath]));
      }
      await cleanupObjects(cleanup, error);
      throw error;
    }
    if (newCoverPath && original?.cover_path) await removeObjects('brochure-covers', [original.cover_path]);
    showNotice('Brochure saved.');
    await open();
  }

  async function openEditor(id = null) {
    const original = id ? state.rows.find(row => row.id === id) : null;
    if (id && !original) throw new Error('That brochure could not be found. Reload and try again.');
    const listingOptions = state.listings.map(listing =>
      `<option value="${escapeHtml(listing.id)}"${listing.id === original?.listing_id ? ' selected' : ''}>${escapeHtml(listing.title)}${listing.status !== 'published' ? ' (draft)' : ''}</option>`
    ).join('');
    $('#view-title').textContent = original ? 'Edit brochure' : 'Upload brochure';
    $('#view').innerHTML = `<form id="brochure-editor-form" class="listing-editor">
      <section class="panel"><div class="panel-header"><div><h2>${original ? 'Edit brochure details' : 'Add brochure details'}</h2><p class="muted">New brochures remain drafts until published.</p></div><span class="badge">${escapeHtml(original?.status || 'draft')}</span></div>
      <div class="form-grid">
        <div class="field"><label>Title<input name="title" required maxlength="200" value="${escapeHtml(original?.title || '')}"></label></div>
        <div class="field"><label>Unique URL slug<input name="slug" required maxlength="100" value="${escapeHtml(original?.slug || '')}"></label></div>
        ${original ? '' : '<div class="field wide"><label>PDF file<input name="pdf" type="file" accept=".pdf,application/pdf" required></label><small>PDF only, up to 25 MB. Uploads use random storage filenames.</small></div>'}
        <div class="field wide"><label>Description<textarea name="description" maxlength="4000">${escapeHtml(original?.description || '')}</textarea></label></div>
        <div class="field"><label>Category<select name="category">${categoryOptions(original?.category || 'Other')}</select></label></div>
        <div class="field"><label>Search linked properties<input id="brochure-listing-search" type="search" placeholder="Search property names" autocomplete="off"></label><label>Linked property (optional)<select name="listing_id"><option value="">No linked property</option>${listingOptions}</select></label><small>Only published properties appear publicly.</small></div>
        <div class="field"><label>Sort order<input name="sort_order" type="number" step="1" value="${Number(original?.sort_order) || 0}"></label></div>
        <div class="field"><label>Status<select name="status"><option value="draft"${original?.status !== 'published' ? ' selected' : ''}>Draft</option><option value="published"${original?.status === 'published' ? ' selected' : ''}>Published</option></select></label></div>
        <div class="field"><label class="inline-check"><input name="is_featured" type="checkbox"${original?.is_featured ? ' checked' : ''}> Featured brochure</label><small>Only one brochure can be featured at a time.</small></div>
        <div class="field"><label>Manual cover (optional)<input id="brochure-cover-file" type="file" accept="image/jpeg,image/png,image/webp"></label><small>JPG, PNG or WebP, up to 2 MB. Leave empty to keep the current cover.</small></div>
      </div>
      <div class="button-row"><button class="button button-outline" type="button" data-action="back">Cancel</button><button class="button button-primary" type="submit">Save brochure</button></div></section>
    </form>`;
    const form = $('#brochure-editor-form');
    const title = form.elements.title;
    const slug = form.elements.slug;
    const listingSearch = $('#brochure-listing-search', form);
    const listingSelect = form.elements.listing_id;
    const initialListingOptions = [...listingSelect.options].slice(1);
    listingSearch.addEventListener('input', () => {
      const term = listingSearch.value.trim().toLocaleLowerCase();
      const selectedId = listingSelect.value;
      listingSelect.replaceChildren(new Option('No linked property', ''));
      initialListingOptions.filter(option => !term || option.textContent.toLocaleLowerCase().includes(term))
        .forEach(option => listingSelect.add(option.cloneNode(true)));
      listingSelect.value = [...listingSelect.options].some(option => option.value === selectedId) ? selectedId : '';
    });
    if (!original) slug.value = slugify(title.value);
    title.addEventListener('input', () => { if (!original) slug.value = slugify(title.value); });
    form.elements['is_featured'].addEventListener('change', event => {
      if (event.target.checked && state.rows.some(row => row.is_featured && row.id !== original?.id)) {
        if (!window.confirm('Another brochure is currently featured. Save this one as featured and replace it?')) {
          event.target.checked = false;
        }
      }
    });
    form.addEventListener('submit', event => {
      const button = form.querySelector('[type="submit"]');
      button.disabled = true;
      saveBrochure(event, original).catch(error => {
        showNotice(error.message || 'The brochure could not be saved.', 'error');
        button.disabled = false;
      });
    });
  }

  async function replaceFile(id, file) {
    const original = state.rows.find(row => row.id === id);
    if (!original) throw new Error('That brochure could not be found.');
    await validatePdf(file, id);
    const path = `${crypto.randomUUID()}.pdf`;
    let coverPath = null;
    let pageCount = null;
    await uploadObject('brochures', path, file, 'application/pdf', () => {});
    try {
      const generated = await createCover(file);
      pageCount = generated.pageCount;
      coverPath = `${crypto.randomUUID()}.webp`;
      await uploadObject('brochure-covers', coverPath, generated.blob, 'image/webp', () => {});
    } catch {
      coverPath = null;
    }
    const query = new URLSearchParams({ id: `eq.${id}` });
    try {
      await rest('/rest/v1/brochures', {
        method: 'PATCH', query,
        body: {
          file_path: path,
          file_name: sanitizeFileName(file.name),
          file_size: file.size,
          page_count: pageCount,
          cover_path: coverPath
        },
        headers: { Prefer: 'return=minimal' }
      });
    } catch (error) {
      const cleanup = [removeObjects('brochures', [path])];
      if (coverPath) cleanup.push(removeObjects('brochure-covers', [coverPath]));
      await cleanupObjects(cleanup, error);
      throw error;
    }
    await removeObjects('brochures', [original.file_path]);
    if (original.cover_path) await removeObjects('brochure-covers', [original.cover_path]);
    showNotice('The PDF was replaced. Its slug and other brochure details were kept.');
    await open();
  }

  async function toggleStatus(id, status) {
    await rest('/rest/v1/brochures', {
      method: 'PATCH',
      query: new URLSearchParams({ id: `eq.${id}` }),
      body: { status },
      headers: { Prefer: 'return=minimal' }
    });
    await open();
  }

  async function deleteBrochure(id) {
    const row = state.rows.find(item => item.id === id);
    if (!row) throw new Error('That brochure could not be found.');
    await rest('/rest/v1/brochures', {
      method: 'DELETE',
      query: new URLSearchParams({ id: `eq.${id}` }),
      headers: { Prefer: 'return=minimal' }
    });
    await removeObjects('brochures', [row.file_path]);
    if (row.cover_path) await removeObjects('brochure-covers', [row.cover_path]);
    showNotice('Brochure and stored files deleted.');
    await open();
  }

  async function bulkAction(action) {
    const ids = [...state.selected];
    if (!ids.length) throw new Error('Select at least one brochure first.');
    if (action === 'bulk-delete' && !window.confirm(`Delete ${ids.length} brochures and their files? This cannot be undone.`)) return;
    if (action === 'bulk-publish' || action === 'bulk-unpublish') {
      const query = new URLSearchParams({ id: `in.(${ids.join(',')})` });
      await rest('/rest/v1/brochures', {
        method: 'PATCH', query,
        body: { status: action === 'bulk-publish' ? 'published' : 'draft' },
        headers: { Prefer: 'return=minimal' }
      });
    } else if (action === 'bulk-category') {
      const category = $('#brochure-bulk-category').value;
      if (!category) throw new Error('Choose a category for the selected brochures.');
      await rest('/rest/v1/brochures', {
        method: 'PATCH', query: new URLSearchParams({ id: `in.(${ids.join(',')})` }),
        body: { category }, headers: { Prefer: 'return=minimal' }
      });
    } else if (action === 'bulk-delete') {
      const rows = state.rows.filter(row => state.selected.has(row.id));
      await rest('/rest/v1/brochures', {
        method: 'DELETE', query: new URLSearchParams({ id: `in.(${ids.join(',')})` }),
        headers: { Prefer: 'return=minimal' }
      });
      await Promise.all([
        removeObjects('brochures', rows.map(row => row.file_path)),
        removeObjects('brochure-covers', rows.map(row => row.cover_path))
      ]);
    }
    state.selected.clear();
    showNotice('Bulk action completed.');
    await open();
  }

  function renderUploadSection() {
    return `<section class="panel"><div class="panel-header"><div><h2>Bulk upload PDFs</h2><p class="muted">Files are validated and uploaded as drafts. Uploads run two at a time.</p></div></div>
      <div id="brochure-upload-drop" class="upload-drop"><strong>Drop multiple PDF files here</strong><p>or select files · 25 MB maximum each</p><input id="brochure-upload-files" type="file" accept=".pdf,application/pdf" multiple></div>
      <div id="brochure-upload-queue"></div></section>`;
  }

  function wireUpload() {
    const drop = $('#brochure-upload-drop');
    const input = $('#brochure-upload-files');
    input.addEventListener('change', () => {
      addFiles([...input.files]);
      input.value = '';
    });
    drop.addEventListener('dragover', event => {
      event.preventDefault();
      drop.classList.add('dragging');
    });
    drop.addEventListener('dragleave', () => drop.classList.remove('dragging'));
    drop.addEventListener('drop', event => {
      event.preventDefault();
      drop.classList.remove('dragging');
      addFiles([...event.dataTransfer.files]);
    });
    $('#brochure-upload-queue').addEventListener('click', event => {
      const target = event.target instanceof Element ? event.target : null;
      const cancel = target?.closest('[data-queue-cancel]');
      const retry = target?.closest('[data-queue-retry]');
      if (cancel) {
        const item = state.queue.find(row => row.id === cancel.dataset.queueCancel);
        if (item?.controller) {
          item.controller.abort();
        } else if (item && ['queued', 'retry'].includes(item.status)) {
          item.status = 'cancelled';
          item.statusText = 'Cancelled';
          item.error = 'Upload cancelled.';
          renderQueue();
        }
      }
      if (retry) {
        const item = state.queue.find(row => row.id === retry.dataset.queueRetry);
        if (item) {
          item.status = 'retry';
          item.error = '';
          void processQueue();
        }
      }
    });
  }

  function renderList() {
    $('#view-title').textContent = 'Brochures';
    $('#view').innerHTML = `${renderUploadSection()}<section class="panel">
      <div class="panel-header"><div><h2>Manage brochures</h2><p class="muted">Draft brochures are visible only to authorized administrators.</p></div><button class="button button-primary" type="button" data-action="new">Add brochure</button></div>
      <div class="toolbar listing-toolbar"><input id="brochure-search" type="search" placeholder="Search title, slug or filename" aria-label="Search brochures" value="${escapeHtml(state.search)}">
      <label>Status<select id="brochure-status"><option value="all">All statuses</option><option value="published">Published</option><option value="draft">Drafts</option></select></label>
      <label>Category<select id="brochure-category"><option value="all">All categories</option>${categoryOptions()}</select></label>
      <label>Sort<select id="brochure-sort"><option value="newest">Newest</option><option value="oldest">Oldest</option><option value="title">Title</option><option value="order">Sort order</option></select></label></div>
      <div class="toolbar"><label>Bulk category<select id="brochure-bulk-category"><option value="">Set category…</option>${categoryOptions()}</select></label>
      <div class="button-row"><button class="button button-outline" type="button" data-action="bulk-publish">Publish selected</button><button class="button button-outline" type="button" data-action="bulk-unpublish">Unpublish selected</button><button class="button button-outline" type="button" data-action="bulk-category">Set category</button><button class="button button-danger" type="button" data-action="bulk-delete">Delete selected</button></div></div>
      <div class="table-wrap"><table class="listing-admin-table brochure-admin-table"><thead><tr><th><input type="checkbox" aria-label="Select visible brochures" data-select-all></th><th>Brochure</th><th>Category</th><th>Linked property</th><th>Size</th><th>Pages</th><th>Status</th><th>Downloads</th><th>Date</th><th>Actions</th></tr></thead><tbody id="brochure-admin-rows"></tbody></table></div>
      <div id="brochure-pagination" class="listing-pages"></div></section>`;
    $('#brochure-status').value = state.status;
    $('#brochure-category').value = state.category;
    $('#brochure-sort').value = state.sort;
    wireUpload();
    $('#brochure-search').addEventListener('input', event => {
      state.search = event.target.value.trim();
      state.page = 1;
      renderRows();
    });
    $('#brochure-status').addEventListener('change', event => {
      state.status = event.target.value;
      state.page = 1;
      renderRows();
    });
    $('#brochure-category').addEventListener('change', event => {
      state.category = event.target.value;
      state.page = 1;
      renderRows();
    });
    $('#brochure-sort').addEventListener('change', event => {
      state.sort = event.target.value;
      state.page = 1;
      renderRows();
    });
    if (!state.actionsBound) {
      state.actionsBound = true;
      $('#view').addEventListener('click', async event => {
      const target = event.target instanceof Element ? event.target : null;
      const button = target?.closest('[data-action]');
      if (!button) return;
      try {
        const action = button.dataset.action;
        const id = button.dataset.id;
        if (action === 'new') return await openEditor();
        if (action === 'edit') return await openEditor(id);
        if (action === 'back') return await open();
        if (action === 'page') {
          state.page = Number(button.dataset.page);
          renderRows();
          return;
        }
        if (action === 'toggle-status') {
          const row = state.rows.find(item => item.id === id);
          return await toggleStatus(id, row.status === 'published' ? 'draft' : 'published');
        }
        if (action === 'delete') {
          if (!window.confirm('Delete this brochure and its stored PDF and cover? This cannot be undone.')) return;
          return await deleteBrochure(id);
        }
        if (action === 'replace') return $(`[data-replace-input="${CSS.escape(id)}"]`).click();
        if (action.startsWith('bulk-')) return await bulkAction(action);
      } catch (error) {
        showNotice(error.message || 'The brochure action could not be completed.', 'error');
      }
      });
      $('#view').addEventListener('change', async event => {
      const target = event.target;
      if (target.matches('[data-select-brochure]')) {
        if (target.checked) state.selected.add(target.dataset.selectBrochure);
        else state.selected.delete(target.dataset.selectBrochure);
      }
      if (target.matches('[data-select-all]')) {
        $('#brochure-admin-rows').querySelectorAll('[data-select-brochure]').forEach(input => {
          input.checked = target.checked;
          if (target.checked) state.selected.add(input.dataset.selectBrochure);
          else state.selected.delete(input.dataset.selectBrochure);
        });
      }
      if (target.matches('[data-replace-input]') && target.files[0]) {
        const id = target.dataset.replaceInput;
        const file = target.files[0];
        target.value = '';
        try { await replaceFile(id, file); } catch (error) {
          showNotice(error.message || 'The PDF could not be replaced.', 'error');
        }
      }
    });
    }
    renderRows();
    renderQueue();
  }

  async function verifyAdmin() {
    const client = window.ISHSupabase.getClient();
    const { data: sessionData, error: sessionError } = await client.auth.getSession();
    if (sessionError) throw sessionError;
    if (!sessionData.session) throw new Error('Your Google administrator session has expired. Sign in again.');
    const { data: authorized, error: authorizationError } = await client.rpc('is_admin');
    if (authorizationError) throw authorizationError;
    if (authorized !== true) throw new Error('This Google account is not authorized to manage brochures.');
    state.session = sessionData.session;
  }

  async function open() {
    state.opened = true;
    setActiveNavigation();
    $('#view').innerHTML = '<section class="panel"><p class="muted">Loading brochures…</p></section>';
    try {
      await verifyAdmin();
      await Promise.all([loadBrochures(), loadListings()]);
      setActiveNavigation();
      renderList();
    } catch (error) {
      $('#view').innerHTML = '<section class="panel"><h2>Brochures could not be loaded</h2><p class="muted">Check the Supabase connection and your administrator permissions, then try again.</p><button class="button button-outline" type="button" data-reload-brochures>Retry</button></section>';
      $('#view').querySelector('[data-reload-brochures]').addEventListener('click', () => void open());
      showNotice(error.message || 'Brochures are temporarily unavailable.', 'error');
    }
  }

  window.BrochuresAdmin = { open };
}());
