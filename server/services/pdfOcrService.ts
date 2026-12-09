import { createCanvas } from '@napi-rs/canvas';
import type {
  MaterialExtractionMethod,
  PdfProcessingJob,
  StudyMaterialBlock
} from '../../src/types/index.ts';

export const MAX_PDF_UPLOAD_BYTES = 20 * 1024 * 1024; // 20 MB
export const MIN_DIGITAL_CHARS_PER_PAGE = 40;
export const LOW_CONFIDENCE_OCR_THRESHOLD = 72;

export interface PdfValidationResult {
  valid: boolean;
  code?: string;
  message?: string;
}

export function validateUploadedPdfFile(params: {
  fileName: string;
  mimeType: string;
  buffer: Buffer;
  maxBytes?: number;
}): PdfValidationResult {
  const maxBytes = params.maxBytes ?? MAX_PDF_UPLOAD_BYTES;
  const fileName = (params.fileName || '').trim();
  const mimeType = (params.mimeType || '').trim().toLowerCase();

  if (!fileName || !/\.pdf$/i.test(fileName)) {
    return {
      valid: false,
      code: 'INVALID_FILE_EXTENSION',
      message: 'শুধুমাত্র বৈধ .pdf ফাইল আপলোড করা যাবে। (Only .pdf files are supported.)'
    };
  }

  if (
    mimeType &&
    mimeType !== 'application/pdf' &&
    mimeType !== 'application/x-pdf' &&
    mimeType !== 'application/octet-stream'
  ) {
    return {
      valid: false,
      code: 'INVALID_MIME_TYPE',
      message: 'অবৈধ ফাইল ফরম্যাট। অনুগ্রহ করে application/pdf ফাইল আপলোড করুন।'
    };
  }

  if (!params.buffer || params.buffer.length < 16) {
    return {
      valid: false,
      code: 'EMPTY_OR_CORRUPT_PDF',
      message: 'আপলোড করা PDF ফাইলটি খালি বা অসম্পূর্ণ।'
    };
  }

  if (params.buffer.length > maxBytes) {
    return {
      valid: false,
      code: 'PDF_TOO_LARGE',
      message: `PDF ফাইলের আকার সর্বোচ্চ ${Math.round(maxBytes / (1024 * 1024))} MB হতে পারবে।`
    };
  }

  const headerAscii = params.buffer.subarray(0, 8).toString('ascii');
  if (!headerAscii.startsWith('%PDF-')) {
    return {
      valid: false,
      code: 'INVALID_PDF_MAGIC_BYTES',
      message: 'ফাইলটি বৈধ PDF নথি নয় (%PDF- হেডার পাওয়া যায়নি)।'
    };
  }

  return { valid: true };
}

export function escapeHtml(raw: string): string {
  return String(raw || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export interface RawPdfTextItem {
  str: string;
  x: number;
  y: number;
  width?: number;
  height?: number;
}

export interface PdfExtractionPageInput {
  pageNumber: number;
  textItems: RawPdfTextItem[];
  renderImagePng?: () => Promise<Buffer>;
}

export interface OcrRunnerResult {
  text: string;
  confidence: number;
}

export type OcrRunner = (imagePng: Buffer, language: string) => Promise<OcrRunnerResult>;

export interface ExtractedPdfResult {
  pageCount: number;
  digitalPages: number;
  ocrPages: number;
  extractionMethod: MaterialExtractionMethod;
  ocrLanguage: string;
  averageConfidence: number;
  lowConfidencePages: number[];
  needsManualReview: boolean;
  warnings: string[];
  blocks: StudyMaterialBlock[];
  plainText: string;
  contentHtml: string;
}

interface PositionedLine {
  y: number;
  cells: Array<{ x: number; text: string }>;
  fullText: string;
}

const SECTION_REF_REGEX =
  /^(?:ধারা|উপ-?ধারা|বিধি|অর্ডার|আদেশ|অনুচ্ছেদ|অধ্যায়|Section|Sub-?section|Rule|Order|Article|Chapter)\s+[০-৯0-9]+/i;

function groupPdfTextItemsIntoLines(items: RawPdfTextItem[]): PositionedLine[] {
  const valid = items
    .filter(item => item && typeof item.str === 'string' && item.str.trim().length > 0)
    .map(item => ({
      str: item.str.replace(/\s+/g, ' ').trim(),
      x: Number.isFinite(item.x) ? item.x : 0,
      y: Number.isFinite(item.y) ? item.y : 0
    }));

  if (valid.length === 0) return [];

  // PDF y-coordinates increase bottom-to-top, so sort descending by y
  valid.sort((a, b) => b.y - a.y || a.x - b.x);

  const lineGroups: Array<{ anchorY: number; items: typeof valid }> = [];
  for (const item of valid) {
    const last = lineGroups[lineGroups.length - 1];
    if (last && Math.abs(last.anchorY - item.y) <= 4) {
      last.items.push(item);
    } else {
      lineGroups.push({ anchorY: item.y, items: [item] });
    }
  }

  return lineGroups.map(group => {
    const sorted = [...group.items].sort((a, b) => a.x - b.x);
    const cells: Array<{ x: number; text: string }> = [];
    for (const item of sorted) {
      const prev = cells[cells.length - 1];
      if (prev && item.x - prev.x < 18) {
        // Check approximate gap; accumulate into same cell when close
        prev.text = `${prev.text} ${item.str}`.trim();
      } else if (!prev) {
        cells.push({ x: item.x, text: item.str });
      } else {
        // Compute previous segment rough end estimate (~4.5pt per char)
        const approxEnd = prev.x + prev.text.length * 4.5;
        if (item.x - approxEnd > 24) {
          cells.push({ x: item.x, text: item.str });
        } else {
          prev.text = `${prev.text} ${item.str}`.trim();
        }
      }
    }
    const fullText = cells.map(c => c.text).join(' ').replace(/\s+/g, ' ').trim();
    return {
      y: group.anchorY,
      cells,
      fullText
    };
  });
}

function classifyHeadingCandidate(line: string, prevBlank: boolean): boolean {
  if (!line || line.length > 110 || line.endsWith('।') || line.endsWith('.')) {
    return false;
  }
  if (/^(?:অধ্যায়|Chapter|Part|অংশ|তফসিল|Schedule|TITLE|অর্ডার|Order)\b/i.test(line)) {
    return true;
  }
  return prevBlank && line.length <= 75;
}

export function buildBlocksFromPageLines(
  lines: PositionedLine[],
  pageNumber: number,
  extractionMethod: 'digital' | 'ocr',
  confidence?: number
): StudyMaterialBlock[] {
  const blocks: StudyMaterialBlock[] = [];
  const lowConf = confidence !== undefined && confidence < LOW_CONFIDENCE_OCR_THRESHOLD;
  let idx = 0;

  let tableRows: string[][] = [];
  let paragraphLines: string[] = [];

  const flushParagraph = () => {
    if (paragraphLines.length === 0) return;
    const text = paragraphLines.join('\n').trim();
    paragraphLines = [];
    if (!text) return;
    idx += 1;
    const isSectionRef = SECTION_REF_REGEX.test(text);
    blocks.push({
      id: `blk_p${pageNumber}_${idx}`,
      pageNumber,
      blockType: extractionMethod === 'ocr' ? 'ocr_text' : isSectionRef ? 'section_ref' : 'paragraph',
      text,
      extractionMethod,
      ...(confidence !== undefined ? { confidence } : {}),
      ...(lowConf ? { needsReview: true } : {})
    });
  };

  const flushTable = () => {
    if (tableRows.length === 0) return;
    const rows = tableRows;
    tableRows = [];
    idx += 1;
    blocks.push({
      id: `blk_p${pageNumber}_${idx}`,
      pageNumber,
      blockType: 'table',
      text: rows.map(r => r.join(' | ')).join('\n'),
      rows,
      extractionMethod,
      ...(confidence !== undefined ? { confidence } : {}),
      ...(lowConf ? { needsReview: true } : {})
    });
  };

  let prevY: number | null = null;
  for (const line of lines) {
    const gap = prevY !== null ? Math.abs(prevY - line.y) : 18;
    const isNewParaGap = gap > 16;
    prevY = line.y;

    if (line.cells.length >= 2) {
      flushParagraph();
      tableRows.push(line.cells.map(c => c.text));
      continue;
    }

    flushTable();
    const text = line.fullText;
    if (!text) continue;

    if (classifyHeadingCandidate(text, isNewParaGap && paragraphLines.length === 0)) {
      flushParagraph();
      idx += 1;
      blocks.push({
        id: `blk_p${pageNumber}_${idx}`,
        pageNumber,
        heading: text,
        blockType: 'heading',
        text,
        extractionMethod,
        ...(confidence !== undefined ? { confidence } : {}),
        ...(lowConf ? { needsReview: true } : {})
      });
      continue;
    }

    if (isNewParaGap || SECTION_REF_REGEX.test(text)) {
      flushParagraph();
    }
    paragraphLines.push(text);
  }

  flushTable();
  flushParagraph();
  return blocks;
}

export function buildBlocksFromPlainTextLines(
  rawText: string,
  pageNumber: number,
  extractionMethod: 'digital' | 'ocr',
  confidence?: number
): StudyMaterialBlock[] {
  const normalized = String(rawText || '')
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n')
    .trim();
  if (!normalized) return [];

  const chunks = normalized
    .split(/\n{2,}/)
    .map(c => c.trim())
    .filter(Boolean);
  const lowConf = confidence !== undefined && confidence < LOW_CONFIDENCE_OCR_THRESHOLD;
  const blocks: StudyMaterialBlock[] = [];

  chunks.forEach((chunk, idx) => {
    const lines = chunk.split('\n').map(l => l.trim()).filter(Boolean);
    const hasPipeTable = lines.length >= 2 && lines.every(l => l.includes('|') || l.includes('\t'));
    if (hasPipeTable) {
      const rows = lines.map(l =>
        l
          .split(/\||\t/)
          .map(cell => cell.trim())
          .filter(Boolean)
      );
      blocks.push({
        id: `blk_p${pageNumber}_${idx + 1}`,
        pageNumber,
        blockType: 'table',
        text: chunk,
        rows,
        extractionMethod,
        ...(confidence !== undefined ? { confidence } : {}),
        ...(lowConf ? { needsReview: true } : {})
      });
      return;
    }

    const firstLine = lines[0] || chunk;
    const isHeading = lines.length === 1 && classifyHeadingCandidate(firstLine, true);
    const isSectionRef = SECTION_REF_REGEX.test(firstLine);

    blocks.push({
      id: `blk_p${pageNumber}_${idx + 1}`,
      pageNumber,
      ...(isHeading ? { heading: firstLine } : {}),
      blockType: isHeading
        ? 'heading'
        : isSectionRef
        ? 'section_ref'
        : extractionMethod === 'ocr'
        ? 'ocr_text'
        : 'paragraph',
      text: chunk,
      extractionMethod,
      ...(confidence !== undefined ? { confidence } : {}),
      ...(lowConf ? { needsReview: true } : {})
    });
  });

  return blocks;
}

export function renderStudyMaterialBlocksToHtml(blocks: StudyMaterialBlock[]): string {
  const pageMap = new Map<number, StudyMaterialBlock[]>();
  for (const blk of blocks) {
    const arr = pageMap.get(blk.pageNumber) || [];
    arr.push(blk);
    pageMap.set(blk.pageNumber, arr);
  }

  const pageSections: string[] = [];
  const sortedPages = Array.from(pageMap.keys()).sort((a, b) => a - b);

  for (const pageNo of sortedPages) {
    const pageBlocks = pageMap.get(pageNo) || [];
    const inner: string[] = [];
    inner.push(`<div class="sanad-page-marker" data-page="${pageNo}">পৃষ্ঠা ${pageNo} / Page ${pageNo}</div>`);

    for (const blk of pageBlocks) {
      if (blk.blockType === 'heading') {
        inner.push(`<h3 id="${escapeHtml(blk.id)}" class="sanad-mat-heading">${escapeHtml(blk.text)}</h3>`);
      } else if (blk.blockType === 'section_ref') {
        inner.push(
          `<div id="${escapeHtml(blk.id)}" class="sanad-mat-section-ref">${escapeHtml(blk.text).replace(/\n/g, '<br />')}</div>`
        );
      } else if (blk.blockType === 'table' && Array.isArray(blk.rows) && blk.rows.length > 0) {
        const rowsHtml = blk.rows
          .map(
            (row, rIdx) =>
              `<tr>${row
                .map(cell => (rIdx === 0 ? `<th>${escapeHtml(cell)}</th>` : `<td>${escapeHtml(cell)}</td>`))
                .join('')}</tr>`
          )
          .join('');
        inner.push(`<div id="${escapeHtml(blk.id)}" class="sanad-mat-table-wrap"><table><tbody>${rowsHtml}</tbody></table></div>`);
      } else {
        inner.push(
          `<p id="${escapeHtml(blk.id)}" data-extraction="${escapeHtml(blk.extractionMethod)}"${
            blk.needsReview ? ' data-needs-review="true"' : ''
          }>${escapeHtml(blk.text).replace(/\n/g, '<br />')}</p>`
        );
      }
    }

    pageSections.push(`<section class="sanad-mat-page" data-page="${pageNo}">${inner.join('\n')}</section>`);
  }

  return pageSections.join('\n');
}

export async function runTesseractOcrDefault(
  imagePng: Buffer,
  language = 'ben+eng'
): Promise<OcrRunnerResult> {
  const { createWorker } = await import('tesseract.js');
  const worker = await createWorker(language, 1, {
    errorHandler: () => undefined
  });
  try {
    const res = await worker.recognize(imagePng);
    const text = String(res?.data?.text || '').trim();
    const confidence = Number.isFinite(res?.data?.confidence) ? Math.round(res.data.confidence) : 0;
    return { text, confidence };
  } finally {
    await worker.terminate().catch(() => undefined);
  }
}

export async function loadPdfPagesViaPdfJs(pdfBuffer: Buffer): Promise<PdfExtractionPageInput[]> {
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const loadingTask = pdfjs.getDocument({
    data: new Uint8Array(pdfBuffer),
    useSystemFonts: true,
    disableFontFace: true
  });
  const doc = await loadingTask.promise;
  const pages: PdfExtractionPageInput[] = [];

  try {
    for (let pageNumber = 1; pageNumber <= doc.numPages; pageNumber += 1) {
      const page = await doc.getPage(pageNumber);
      const textContent = await page.getTextContent();
      const textItems: RawPdfTextItem[] = [];

      for (const rawItem of textContent.items || []) {
        if (rawItem && typeof rawItem === 'object' && 'str' in rawItem) {
          const item = rawItem as { str?: string; transform?: number[]; width?: number; height?: number };
          if (typeof item.str === 'string' && item.str.trim()) {
            const tr = Array.isArray(item.transform) ? item.transform : [1, 0, 0, 1, 0, 0];
            textItems.push({
              str: item.str,
              x: Number(tr[4] || 0),
              y: Number(tr[5] || 0),
              width: Number(item.width || 0),
              height: Number(item.height || 0)
            });
          }
        }
      }

      pages.push({
        pageNumber,
        textItems,
        renderImagePng: async () => {
          const viewport = page.getViewport({ scale: 2.0 });
          const canvas = createCanvas(Math.ceil(viewport.width), Math.ceil(viewport.height));
          const ctx = canvas.getContext('2d');
          await page.render({
            canvasContext: ctx as unknown as CanvasRenderingContext2D,
            canvas: canvas as unknown as HTMLCanvasElement,
            viewport
          }).promise;
          return canvas.toBuffer('image/png');
        }
      });
    }
  } finally {
    await (doc as unknown as { destroy?: () => Promise<void> }).destroy?.().catch(() => undefined);
  }

  return pages;
}

/**
 * Extracts original text faithfully from digital or scanned PDFs (Bengali + English).
 * NEVER uses generative AI (Gemini is strictly forbidden) and NEVER summarizes or rewrites statutory text.
 */
export async function extractPdfStudyMaterial(
  pdfBuffer: Buffer,
  options?: {
    ocrLanguage?: string;
    pagesOverride?: PdfExtractionPageInput[];
    ocrRunner?: OcrRunner;
    minDigitalCharsPerPage?: number;
  }
): Promise<ExtractedPdfResult> {
  const ocrLanguage = options?.ocrLanguage || 'ben+eng';
  const minDigitalChars = options?.minDigitalCharsPerPage ?? MIN_DIGITAL_CHARS_PER_PAGE;
  const ocrRunner = options?.ocrRunner || runTesseractOcrDefault;
  const pages = options?.pagesOverride ?? (await loadPdfPagesViaPdfJs(pdfBuffer));

  if (pages.length === 0) {
    throw new Error('PDF নথিতে কোনো পৃষ্ঠা পাওয়া যায়নি। (No readable pages found in PDF.)');
  }

  let digitalPages = 0;
  let ocrPages = 0;
  const allBlocks: StudyMaterialBlock[] = [];
  const lowConfidencePages: number[] = [];
  const warnings: string[] = [];
  const confidences: number[] = [];
  let needsManualReview = false;

  for (const page of pages) {
    const lines = groupPdfTextItemsIntoLines(page.textItems);
    const digitalText = lines.map(l => l.fullText).join('\n').trim();
    const nonSpaceChars = digitalText.replace(/\s+/g, '').length;

    if (nonSpaceChars >= minDigitalChars) {
      digitalPages += 1;
      confidences.push(100);
      allBlocks.push(...buildBlocksFromPageLines(lines, page.pageNumber, 'digital', 100));
      continue;
    }

    // Scanned or image-heavy page: run real Tesseract OCR
    ocrPages += 1;
    if (!page.renderImagePng) {
      needsManualReview = true;
      lowConfidencePages.push(page.pageNumber);
      warnings.push(
        `পৃষ্ঠা ${page.pageNumber}: স্ক্যান করা পৃষ্ঠা রেন্ডার করা যায়নি — ম্যানুয়াল রিভিউ প্রয়োজন।`
      );
      continue;
    }

    try {
      const pngBuffer = await page.renderImagePng();
      const ocrOut = await ocrRunner(pngBuffer, ocrLanguage);
      const cleanOcr = (ocrOut.text || '').trim();
      const confidence = Math.max(0, Math.min(100, Math.round(Number(ocrOut.confidence || 0))));
      confidences.push(confidence);

      if (!cleanOcr) {
        needsManualReview = true;
        lowConfidencePages.push(page.pageNumber);
        warnings.push(
          `পৃষ্ঠা ${page.pageNumber}: OCR থেকে কোনো টেক্সট পাওয়া যায়নি — ম্যানুয়াল রিভিউ প্রয়োজন।`
        );
        continue;
      }

      if (confidence < LOW_CONFIDENCE_OCR_THRESHOLD) {
        needsManualReview = true;
        lowConfidencePages.push(page.pageNumber);
        warnings.push(
          `পৃষ্ঠা ${page.pageNumber}: OCR কনফিডেন্স কম (${confidence}%) — প্রকাশের আগে Admin রিভিউ আবশ্যক।`
        );
      }

      allBlocks.push(...buildBlocksFromPlainTextLines(cleanOcr, page.pageNumber, 'ocr', confidence));
    } catch (err) {
      needsManualReview = true;
      lowConfidencePages.push(page.pageNumber);
      warnings.push(
        `পৃষ্ঠা ${page.pageNumber}: OCR প্রক্রিয়ায় ত্রুটি (${
          err instanceof Error ? err.message : 'OCR error'
        }) — ম্যানুয়াল রিভিউ প্রয়োজন।`
      );
    }
  }

  const extractionMethod: MaterialExtractionMethod =
    digitalPages > 0 && ocrPages > 0
      ? 'hybrid_pdf'
      : ocrPages > 0
      ? 'ocr_pdf'
      : 'digital_pdf';

  const averageConfidence =
    confidences.length > 0
      ? Math.round(confidences.reduce((sum, val) => sum + val, 0) / confidences.length)
      : 0;

  if (allBlocks.length === 0) {
    needsManualReview = true;
    warnings.push('PDF থেকে কোনো পাঠযোগ্য টেক্সট পাওয়া যায়নি। ম্যানুয়ালভাবে টেক্সট যোগ করে পর্যালোচনা করুন।');
  }

  const plainText = allBlocks.map(b => b.text).join('\n\n').trim();
  const contentHtml = renderStudyMaterialBlocksToHtml(allBlocks);

  return {
    pageCount: pages.length,
    digitalPages,
    ocrPages,
    extractionMethod,
    ocrLanguage,
    averageConfidence,
    lowConfidencePages: Array.from(new Set(lowConfidencePages)).sort((a, b) => a - b),
    needsManualReview,
    warnings,
    blocks: allBlocks,
    plainText,
    contentHtml
  };
}

export function deriveJobStatusFromExtraction(extraction: ExtractedPdfResult): PdfProcessingJob['status'] {
  if (extraction.blocks.length === 0) return 'needs_review';
  if (extraction.needsManualReview || extraction.lowConfidencePages.length > 0) {
    return 'needs_review';
  }
  return 'needs_review'; // Require explicit Admin review & approval before publishing
}
