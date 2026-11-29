import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.mjs';
import { MAX_PDF_BYTES } from './brochure-limits.mjs';

export async function inspectPdf(fileName, bytes) {
  if (!/\.pdf$/i.test(fileName)) {
    throw new Error('Only files with the .pdf extension are accepted.');
  }
  if (bytes.byteLength > MAX_PDF_BYTES) {
    throw new Error(`This PDF exceeds the ${MAX_PDF_BYTES / (1024 * 1024)} MB file-size limit.`);
  }
  if (bytes.byteLength < 5) {
    throw new Error('The file is empty or too small to be a PDF.');
  }
  if (new TextDecoder().decode(bytes.subarray(0, 5)) !== '%PDF-') {
    throw new Error('The file does not have a valid PDF signature.');
  }

  let document;
  try {
    document = await pdfjs.getDocument({ data: bytes, disableAutoFetch: true, isEvalSupported: false }).promise;
    if (!Number.isInteger(document.numPages) || document.numPages < 1) {
      throw new Error('The PDF has no readable pages.');
    }
    return document.numPages;
  } catch (error) {
    if (/password|encrypt/i.test(error?.message || '')) {
      throw new Error('Encrypted PDFs are not supported. Remove the password and try again.');
    }
    throw new Error('This PDF is corrupt or unreadable. Please choose a valid PDF.');
  } finally {
    if (document) await document.destroy();
  }
}
