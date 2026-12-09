import type { StudyMaterialBlock } from '../types/index.ts';

export function escapeHtml(raw: string): string {
  return String(raw || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function normalizeLineKeepFidelity(line: string): string {
  return line
    .replace(/\u00a0/g, ' ')
    .replace(/[\r\t]+/g, ' ')
    .replace(/ {2,}/g, ' ')
    .trimEnd();
}

export function looksLikeHeading(line: string): boolean {
  const trimmed = line.trim();
  if (!trimmed || trimmed.length > 140) return false;
  if (/^(chapter|part|section|order|rule|article|schedule|অধ্যায়|অধ্যায়|ভাগ|ধারা|আদেশ|বিধি|অনুচ্ছেদ|তফসিল)\b/i.test(trimmed)) {
    return true;
  }
  if (/^([০-৯0-9]+|[IVXLCDM]+)\.\s+\S+/.test(trimmed) && trimmed.length < 90) {
    return true;
  }
  if (trimmed === trimmed.toUpperCase() && /[A-Z]{4,}/.test(trimmed) && trimmed.length <= 80) {
    return true;
  }
  return false;
}

export function detectSectionReference(line: string): string | undefined {
  const m = line.match(
    /\b(Section|Sec\.|Order|Rule|Article|Schedule|ধারা|আদেশ|বিধি|অনুচ্ছেদ|তফসিল)\s*[০-৯0-9]+(?:[A-Za-zঅ-হ()])*(?:\s*[-–/]\s*[০-৯0-9A-Za-z()]+)*/i
  );
  return m ? m[0].trim() : undefined;
}

export function parseTableRowCells(line: string): string[] | null {
  if (line.includes('|')) {
    const cells = line.split('|').map(c => c.trim()).filter(Boolean);
    if (cells.length >= 2) return cells;
  }
  if (/\t/.test(line) || / {3,}/.test(line.trim())) {
    const cells = line
      .split(/\t| {3,}/)
      .map(c => c.trim())
      .filter(Boolean);
    if (cells.length >= 2 && cells.length <= 8) return cells;
  }
  return null;
}

export function buildBlocksFromPlainTextLines(
  text: string,
  pageNumber: number,
  source: 'digital' | 'ocr',
  confidence?: number
): StudyMaterialBlock[] {
  const rawLines = text
    .split(/\r?\n/)
    .map(normalizeLineKeepFidelity)
    .filter(l => l.trim().length > 0);

  const blocks: StudyMaterialBlock[] = [];
  const lowConf = confidence !== undefined && confidence < 72;
  let idx = 0;

  let i = 0;
  while (i < rawLines.length) {
    const line = rawLines[i].trim();
    const tableCells = parseTableRowCells(rawLines[i]);

    if (tableCells) {
      const tableRows: string[][] = [tableCells];
      let j = i + 1;
      while (j < rawLines.length) {
        const nextCells = parseTableRowCells(rawLines[j]);
        if (!nextCells) break;
        tableRows.push(nextCells);
        j += 1;
      }
      if (tableRows.length >= 2) {
        blocks.push({
          id: `blk_p${pageNumber}_${++idx}`,
          blockType: 'table',
          pageNumber,
          text: tableRows.map(r => r.join(' | ')).join('\n'),
          rows: tableRows,
          extractionMethod: source,
          ...(confidence !== undefined ? { confidence } : {}),
          ...(lowConf ? { needsReview: true } : {})
        });
        i = j;
        continue;
      }
    }

    const secRef = detectSectionReference(line);
    const isList = /^([•\-*–]|\(?[০-৯0-9a-zA-Zক-হ]+[.)])\s+/.test(line);
    const isHeading = !isList && looksLikeHeading(line);

    blocks.push({
      id: `blk_p${pageNumber}_${++idx}`,
      blockType: isHeading
        ? 'heading'
        : secRef
        ? 'section_ref'
        : source === 'ocr'
        ? 'ocr_text'
        : 'paragraph',
      pageNumber,
      text: line,
      ...(isHeading ? { heading: line } : secRef ? { heading: secRef } : {}),
      extractionMethod: source,
      ...(confidence !== undefined ? { confidence } : {}),
      ...(lowConf ? { needsReview: true } : {})
    });
    i += 1;
  }

  return blocks;
}

export function renderStudyMaterialBlocksToHtml(blocks: StudyMaterialBlock[]): string {
  const parts: string[] = [];
  let currentPage = -1;

  for (const blk of blocks) {
    if (blk.pageNumber !== currentPage) {
      currentPage = blk.pageNumber;
      parts.push(
        `<div class="sanad-page-marker" data-page="${currentPage}">পৃষ্ঠা / Page ${currentPage}</div>`
      );
    }
    if (blk.blockType === 'heading') {
      parts.push(`<h3 id="${escapeHtml(blk.id)}" class="sanad-mat-heading">${escapeHtml(blk.text)}</h3>`);
    } else if (blk.blockType === 'section_ref') {
      parts.push(`<div id="${escapeHtml(blk.id)}" class="sanad-mat-section-ref">${escapeHtml(blk.text)}</div>`);
    } else if (blk.blockType === 'table' && Array.isArray(blk.rows) && blk.rows.length > 0) {
      const rowsHtml = blk.rows
        .map((row, rIdx) => {
          const tag = rIdx === 0 ? 'th' : 'td';
          return `<tr>${row.map(cell => `<${tag}>${escapeHtml(cell)}</${tag}>`).join('')}</tr>`;
        })
        .join('');
      parts.push(
        `<div id="${escapeHtml(blk.id)}" class="sanad-mat-table-wrap"><table class="sanad-mat-table"><tbody>${rowsHtml}</tbody></table></div>`
      );
    } else {
      parts.push(
        `<p id="${escapeHtml(blk.id)}" class="sanad-mat-paragraph" data-extraction="${escapeHtml(blk.extractionMethod)}"${
          blk.needsReview ? ' data-needs-review="true"' : ''
        }>${escapeHtml(blk.text)}</p>`
      );
    }
  }

  return parts.join('\n');
}
