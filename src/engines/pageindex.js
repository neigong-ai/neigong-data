import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { extname, join } from 'node:path';
import { promisify } from 'node:util';
import yauzl from 'yauzl';
import XLSX from 'xlsx';

const execFileAsync = promisify(execFile);

export const DEFAULT_CHUNK_CONFIG = Object.freeze({
  strategy: 'semantic', // semantic | parent_child | fixed
  chunk_size: 600,
  chunk_overlap: 80,
  preserve_tables: true,
  render_pages: true,
  ocr_mode: 'auto', // auto | vlm | external | off
  external_parser_url: '',
});

export function normalizeChunkConfig(raw = {}) {
  const cfg = raw && typeof raw === 'object' ? raw : {};
  const strategy = ['semantic', 'parent_child', 'fixed'].includes(cfg.strategy) ? cfg.strategy : DEFAULT_CHUNK_CONFIG.strategy;
  const chunk_size = Math.min(2000, Math.max(200, Number(cfg.chunk_size || DEFAULT_CHUNK_CONFIG.chunk_size) || 600));
  const maxOverlap = Math.floor(chunk_size * 0.45);
  const chunk_overlap = Math.min(maxOverlap, Math.max(0, Number(cfg.chunk_overlap ?? DEFAULT_CHUNK_CONFIG.chunk_overlap) || 0));
  const ocr_mode = ['auto', 'vlm', 'external', 'off'].includes(cfg.ocr_mode) ? cfg.ocr_mode : DEFAULT_CHUNK_CONFIG.ocr_mode;
  return {
    strategy,
    chunk_size,
    chunk_overlap,
    preserve_tables: cfg.preserve_tables !== false,
    render_pages: cfg.render_pages !== false,
    ocr_mode,
    external_parser_url: String(cfg.external_parser_url || '').trim(),
  };
}

export function sha256Buffer(buffer) {
  return createHash('sha256').update(buffer).digest('hex');
}

export function persistDocumentFile({ storageDir, projectId, docId, filename, buffer }) {
  if (!storageDir) return { docDir: '', filePath: '', pagesDir: '' };
  const ext = (extname(filename || '') || '.bin').toLowerCase().replace(/[^a-z0-9.]/g, '') || '.bin';
  const docDir = join(storageDir, 'documents', String(projectId), String(docId));
  const pagesDir = join(docDir, 'pages');
  mkdirSync(pagesDir, { recursive: true });
  const filePath = join(docDir, `original${ext}`);
  writeFileSync(filePath, buffer);
  return { docDir, filePath, pagesDir };
}

function decodeXmlEntities(str) {
  return String(str || '')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_m, code) => String.fromCharCode(Number(code)))
    .replace(/&#x([0-9a-fA-F]+);/g, (_m, hex) => String.fromCharCode(parseInt(hex, 16)));
}

function readZipEntries(buffer, predicate) {
  return new Promise((resolve, reject) => {
    const out = new Map();
    yauzl.fromBuffer(buffer, { lazyEntries: true }, (err, zipfile) => {
      if (err) return reject(err);
      zipfile.readEntry();
      zipfile.on('entry', (entry) => {
        if (!predicate(entry.fileName)) {
          zipfile.readEntry();
          return;
        }
        zipfile.openReadStream(entry, (e, stream) => {
          if (e) return reject(e);
          const chunks = [];
          stream.on('data', (c) => chunks.push(c));
          stream.on('end', () => {
            out.set(entry.fileName, Buffer.concat(chunks).toString('utf8'));
            zipfile.readEntry();
          });
          stream.on('error', reject);
        });
      });
      zipfile.on('end', () => resolve(out));
      zipfile.on('error', reject);
    });
  });
}

// ==================== Deep DOCX Parser (Headings + Tables + Lists) ====================
function parseDocxStyles(stylesXml) {
  const headingMap = new Map();
  if (!stylesXml) return headingMap;
  const styleBlocks = stylesXml.match(/<w:style\b[\s\S]*?<\/w:style>/g) || [];
  for (const blk of styleBlocks) {
    const id = blk.match(/w:styleId="([^"]+)"/)?.[1];
    if (!id) continue;
    const name = blk.match(/<w:name\b[^>]*w:val="([^"]+)"/)?.[1] || '';
    const outlineLvl = blk.match(/<w:outlineLvl\b[^>]*w:val="(\d+)"/)?.[1];
    if (outlineLvl !== undefined && Number(outlineLvl) <= 3) {
      headingMap.set(id, Number(outlineLvl) + 1);
      continue;
    }
    const mEng = `${id} ${name}`.match(/(?:heading|title|标题)\s*([1-4])/i);
    if (mEng) {
      headingMap.set(id, Number(mEng[1]));
    } else if (/^(?:title|文档标题)$/i.test(name.trim())) {
      headingMap.set(id, 1);
    }
  }
  return headingMap;
}

function extractParagraphText(pXml) {
  const withBreaks = pXml
    .replace(/<w:tab\b[^>]*\/>/g, '  ')
    .replace(/<w:br\b[^>]*\/>/g, '\n');
  const runs = [...withBreaks.matchAll(/<w:t\b[^>]*>([\s\S]*?)<\/w:t>/g)].map((m) => decodeXmlEntities(m[1]));
  return runs.join('').replace(/[ \t]+/g, ' ').trim();
}

function parseDocxTable(tblXml) {
  const trMatches = tblXml.match(/<w:tr\b[\s\S]*?<\/w:tr>/g) || [];
  const rawRows = [];
  for (const tr of trMatches) {
    const tcMatches = tr.match(/<w:tc\b[\s\S]*?<\/w:tc>/g) || [];
    const row = [];
    for (const tc of tcMatches) {
      const span = Number(tc.match(/<w:gridSpan\b[^>]*w:val="(\d+)"/)?.[1] || 1);
      const isVMergeContinue = /<w:vMerge\b(?![^>]*w:val="restart")[^>]*\/>/.test(tc);
      const pList = tc.match(/<w:p\b[\s\S]*?<\/w:p>/g) || [];
      let cellText = pList.map((p) => extractParagraphText(p)).filter(Boolean).join(' ').replace(/\|/g, '\\|');
      if (isVMergeContinue && !cellText && rawRows.length) {
        cellText = rawRows[rawRows.length - 1][row.length] || '';
      }
      for (let i = 0; i < Math.max(1, span); i++) {
        row.push(i === 0 ? cellText : cellText);
      }
    }
    if (row.some((c) => c.trim() !== '')) rawRows.push(row);
  }
  if (!rawRows.length) return '';
  const maxCols = Math.max(...rawRows.map((r) => r.length));
  const norm = rawRows.map((r) => {
    const padded = [...r];
    while (padded.length < maxCols) padded.push('');
    return `| ${padded.join(' | ')} |`;
  });
  const sep = `| ${Array(maxCols).fill('---').join(' | ')} |`;
  return [norm[0], sep, ...norm.slice(1)].join('\n');
}

async function extractDocxMarkdown(buffer) {
  const files = await readZipEntries(buffer, (name) => name === 'word/document.xml' || name === 'word/styles.xml');
  const docXml = files.get('word/document.xml') || '';
  if (!docXml) return '';
  const headingMap = parseDocxStyles(files.get('word/styles.xml') || '');
  const body = docXml.match(/<w:body>([\s\S]*)<\/w:body>/)?.[1] || docXml;

  // Walk top-level <w:p> and <w:tbl> blocks in document order
  const blocks = [];
  const tokenRe = /<w:tbl\b[\s\S]*?<\/w:tbl>|<w:p\b[\s\S]*?<\/w:p>/g;
  for (const m of body.matchAll(tokenRe)) {
    const chunk = m[0];
    if (chunk.startsWith('<w:tbl')) {
      const mdTbl = parseDocxTable(chunk);
      if (mdTbl) blocks.push(mdTbl);
      continue;
    }
    const text = extractParagraphText(chunk);
    if (!text) continue;
    const styleId = chunk.match(/<w:pStyle\b[^>]*w:val="([^"]+)"/)?.[1] || '';
    const inlineOutline = chunk.match(/<w:outlineLvl\b[^>]*w:val="(\d+)"/)?.[1];
    let hLevel = headingMap.get(styleId) || 0;
    if (!hLevel && inlineOutline !== undefined && Number(inlineOutline) <= 3) {
      hLevel = Number(inlineOutline) + 1;
    }
    if (!hLevel) {
      const mStyle = styleId.match(/(?:heading|标题|h)\s*([1-4])/i);
      if (mStyle) hLevel = Number(mStyle[1]);
    }
    if (hLevel >= 1 && hLevel <= 4) {
      blocks.push(`${'#'.repeat(hLevel)} ${text}`);
    } else if (/<w:numPr\b/.test(chunk)) {
      blocks.push(`- ${text}`);
    } else {
      blocks.push(text);
    }
  }
  return blocks.join('\n\n').trim();
}

// ==================== Deep PPTX Parser (Slides + Tables + Speaker Notes) ====================
function extractDrawingText(xml) {
  const paragraphs = xml.match(/<a:p\b[\s\S]*?<\/a:p>/g) || [];
  const lines = [];
  for (const p of paragraphs) {
    const t = [...p.matchAll(/<a:t\b[^>]*>([\s\S]*?)<\/a:t>/g)].map((m) => decodeXmlEntities(m[1])).join('').trim();
    if (t) lines.push(t);
  }
  return lines;
}

function parsePptxTable(tblXml) {
  const rows = [];
  for (const tr of tblXml.match(/<a:tr\b[\s\S]*?<\/a:tr>/g) || []) {
    const cells = (tr.match(/<a:tc\b[\s\S]*?<\/a:tc>/g) || []).map((tc) =>
      extractDrawingText(tc).join(' ').replace(/\|/g, '\\|'),
    );
    if (cells.some(Boolean)) rows.push(cells);
  }
  if (!rows.length) return '';
  const maxCols = Math.max(...rows.map((r) => r.length));
  const norm = rows.map((r) => {
    const padded = [...r];
    while (padded.length < maxCols) padded.push('');
    return `| ${padded.join(' | ')} |`;
  });
  return [norm[0], `| ${Array(maxCols).fill('---').join(' | ')} |`, ...norm.slice(1)].join('\n');
}

async function extractPptxPages(buffer) {
  const files = await readZipEntries(buffer, (name) => /^ppt\/(slides\/slide|notesSlides\/notesSlide)\d+\.xml$/.test(name));
  const slideEntries = [...files.entries()]
    .filter(([k]) => k.startsWith('ppt/slides/slide'))
    .map(([k, xml]) => ({ num: Number(k.match(/slide(\d+)\.xml$/)?.[1] || 0), xml }))
    .sort((a, b) => a.num - b.num);

  if (!slideEntries.length) return [{ page: 1, title: '第 1 页', content: '' }];

  return slideEntries.map(({ num, xml }) => {
    const parts = [];
    let slideTitle = '';
    const spMatches = xml.match(/<p:sp\b[\s\S]*?<\/p:sp>/g) || [];
    for (const sp of spMatches) {
      const isTitle = /<p:ph\b[^>]*type="(?:title|ctrTitle)"/.test(sp);
      const lines = extractDrawingText(sp);
      if (!lines.length) continue;
      if (isTitle && !slideTitle) {
        slideTitle = lines.join(' ');
        parts.push(`# ${slideTitle}`);
      } else {
        parts.push(lines.map((l) => `- ${l}`).join('\n'));
      }
    }
    for (const tbl of xml.match(/<a:tbl\b[\s\S]*?<\/a:tbl>/g) || []) {
      const md = parsePptxTable(tbl);
      if (md) parts.push(md);
    }
    const notesXml = files.get(`ppt/notesSlides/notesSlide${num}.xml`);
    if (notesXml) {
      const notes = extractDrawingText(notesXml).filter((l) => !/^\d+$/.test(l));
      if (notes.length) parts.push(`> 演讲者备注：${notes.join(' ')}`);
    }
    return {
      page: num,
      title: slideTitle || `幻灯片 ${num}`,
      content: parts.join('\n\n').trim() || `（幻灯片 ${num} 无文本内容）`,
    };
  });
}

// ==================== Deep HTML Parser ====================
function extractHtmlMarkdown(rawHtml) {
  let html = String(rawHtml || '')
    .replace(/<script\b[\s\S]*?<\/script>/gi, '')
    .replace(/<style\b[\s\S]*?<\/style>/gi, '')
    .replace(/<!--[\s\S]*?-->/g, '');
  html = html.replace(/<table\b[\s\S]*?<\/table>/gi, (tbl) => {
    const trs = tbl.match(/<tr\b[\s\S]*?<\/tr>/gi) || [];
    const rows = trs
      .map((tr) => (tr.match(/<t[hd]\b[\s\S]*?<\/t[hd]>/gi) || []).map((td) => decodeXmlEntities(td.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim()).replace(/\|/g, '\\|')))
      .filter((r) => r.some(Boolean));
    if (!rows.length) return '\n';
    const maxCols = Math.max(...rows.map((r) => r.length));
    const norm = rows.map((r) => `| ${[...r, ...Array(maxCols - r.length).fill('')].join(' | ')} |`);
    return `\n\n${norm[0]}\n| ${Array(maxCols).fill('---').join(' | ')} |\n${norm.slice(1).join('\n')}\n\n`;
  });
  html = html
    .replace(/<h1\b[^>]*>([\s\S]*?)<\/h1>/gi, '\n\n# $1\n\n')
    .replace(/<h2\b[^>]*>([\s\S]*?)<\/h2>/gi, '\n\n## $1\n\n')
    .replace(/<h3\b[^>]*>([\s\S]*?)<\/h3>/gi, '\n\n### $1\n\n')
    .replace(/<h4\b[^>]*>([\s\S]*?)<\/h4>/gi, '\n\n#### $1\n\n')
    .replace(/<li\b[^>]*>([\s\S]*?)<\/li>/gi, '\n- $1')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(?:p|div|section|article|blockquote)>/gi, '\n\n')
    .replace(/<[^>]+>/g, '');
  return decodeXmlEntities(html).replace(/\n{3,}/g, '\n\n').trim();
}

// ==================== Office -> PDF & PDF -> PNG Visual Page Renderer ====================
async function convertOfficeToPdf(inputPath, outDir) {
  const soffice = process.env.NEIGONG_SOFFICE || 'soffice';
  const profileDir = mkdtempSync(join(tmpdir(), 'ng-lo-profile-'));
  try {
    await execFileAsync(
      soffice,
      [`-env:UserInstallation=file://${profileDir}`, '--headless', '--convert-to', 'pdf', '--outdir', outDir, inputPath],
      { timeout: 45000, maxBuffer: 16 * 1024 * 1024 },
    );
    const pdfs = readdirSync(outDir).filter((f) => f.toLowerCase().endsWith('.pdf'));
    return pdfs.length ? join(outDir, pdfs[0]) : null;
  } catch {
    return null;
  } finally {
    rmSync(profileDir, { recursive: true, force: true });
  }
}

async function renderPdfPageImages(pdfPath, pagesDir, { maxPages = 50, dpi = 144 } = {}) {
  if (!pdfPath || !pagesDir) return [];
  const pdftoppm = process.env.NEIGONG_PDFTOPPM || 'pdftoppm';
  mkdirSync(pagesDir, { recursive: true });
  // Clear stale rendered images
  for (const f of readdirSync(pagesDir)) {
    if (f.endsWith('.png')) rmSync(join(pagesDir, f), { force: true });
  }
  try {
    await execFileAsync(
      pdftoppm,
      ['-png', '-r', String(dpi), '-f', '1', '-l', String(maxPages), pdfPath, join(pagesDir, 'raw')],
      { timeout: 60000, maxBuffer: 16 * 1024 * 1024 },
    );
    const produced = readdirSync(pagesDir)
      .filter((f) => /^raw-\d+\.png$/.test(f))
      .map((f) => ({ file: f, page: Number(f.match(/raw-(\d+)\.png$/)?.[1] || 0) }))
      .sort((a, b) => a.page - b.page);
    const renderedPages = [];
    for (const item of produced) {
      const target = join(pagesDir, `page-${item.page}.png`);
      renameSync(join(pagesDir, item.file), target);
      renderedPages.push(item.page);
    }
    return renderedPages;
  } catch {
    return [];
  }
}

async function extractPdfTextPages(pdfPath, fallbackBuffer) {
  const pdftotext = process.env.NEIGONG_PDFTOTEXT || 'pdftotext';
  try {
    const { stdout } = await execFileAsync(pdftotext, ['-layout', pdfPath, '-'], {
      encoding: 'utf8',
      timeout: 30000,
      maxBuffer: 32 * 1024 * 1024,
    });
    const rawPages = stdout.split('\f');
    // Drop trailing empty split caused by final form-feed
    if (rawPages.length > 1 && !rawPages[rawPages.length - 1].trim()) rawPages.pop();
    const pages = rawPages.map((body, idx) => {
      const cleaned = body.replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
      return { page: idx + 1, title: `第 ${idx + 1} 页`, content: cleaned };
    });
    return pages.length ? pages : [{ page: 1, title: '第 1 页', content: '' }];
  } catch {
    const txt = fallbackBuffer ? fallbackBuffer.toString('utf8').replace(/[^\x20-\x7E\u4e00-\u9fa5\n\r\t]/g, ' ').slice(0, 8000) : '';
    return [{ page: 1, title: '第 1 页', content: txt.trim() }];
  }
}

async function ocrPageImage({ imagePath, pageNo, config, visionModel }) {
  if (!imagePath || !existsSync(imagePath) || config.ocr_mode === 'off') return null;

  // Hook 1: External Parser Service (MinerU / Docling / Custom OCR HTTP endpoint)
  if (config.external_parser_url) {
    try {
      const b64 = readFileSync(imagePath).toString('base64');
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), 30000);
      const r = await fetch(config.external_parser_url, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ page: pageNo, mime_type: 'image/png', image_base64: b64 }),
        signal: ctrl.signal,
      }).finally(() => clearTimeout(timer));
      if (r.ok) {
        const j = await r.json().catch(() => null);
        const text = j?.markdown || j?.text || j?.content || j?.data?.markdown || j?.data?.text;
        if (text && String(text).trim()) return { text: String(text).trim(), engine: 'external-ocr' };
      }
    } catch {
      // fall through
    }
  }

  // Hook 2: Configured Vision-Capable Remote LLM (OpenAI-compatible multimodal)
  if (visionModel && visionModel.api_base && visionModel.api_key && visionModel.provider !== 'local-dsh') {
    try {
      const b64 = readFileSync(imagePath).toString('base64');
      const base = String(visionModel.api_base).replace(/\/$/, '');
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), 35000);
      const r = await fetch(`${base}/chat/completions`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          authorization: `Bearer ${visionModel.api_key}`,
        },
        body: JSON.stringify({
          model: visionModel.model_name,
          temperature: 0,
          max_tokens: 2048,
          messages: [
            {
              role: 'user',
              content: [
                { type: 'text', text: '请将这一页文档图像完整、准确地还原为 Markdown 文本。保留各级标题（# / ## / ###），表格请输出标准 Markdown 表格，不要遗漏数字或条款，直接输出结果。' },
                { type: 'image_url', image_url: { url: `data:image/png;base64,${b64}` } },
              ],
            },
          ],
        }),
        signal: ctrl.signal,
      }).finally(() => clearTimeout(timer));
      if (r.ok) {
        const j = await r.json().catch(() => null);
        const text = j?.choices?.[0]?.message?.content;
        if (text && String(text).trim()) return { text: String(text).trim(), engine: `vlm:${visionModel.model_name}` };
      }
    } catch {
      // fall through
    }
  }
  return null;
}

// ==================== Excel Parser (Merged Cell Expansion + Markdown Tables) ====================
function extractXlsxPages(buffer) {
  const wb = XLSX.read(buffer, { type: 'buffer' });
  const pages = [];
  wb.SheetNames.forEach((name, idx) => {
    const ws = wb.Sheets[name];
    for (const m of ws['!merges'] || []) {
      const topLeft = ws[XLSX.utils.encode_cell(m.s)];
      if (!topLeft) continue;
      for (let r = m.s.r; r <= m.e.r; r++) {
        for (let c = m.s.c; c <= m.e.c; c++) {
          const ref = XLSX.utils.encode_cell({ r, c });
          if (!ws[ref]) ws[ref] = { ...topLeft };
        }
      }
    }
    const rows = XLSX.utils.sheet_to_json(ws, { header: 1, defval: '' })
      .filter((r) => r.some((cell) => String(cell).trim() !== ''));
    if (!rows.length) {
      pages.push({ page: idx + 1, title: `工作表：${name}`, content: `# ${name}\n\n（空工作表）` });
      return;
    }
    const maxCols = Math.max(...rows.map((r) => r.length));
    const mdRows = rows.map((r) => {
      const cells = [];
      for (let c = 0; c < maxCols; c++) {
        cells.push(String(r[c] ?? '').replace(/\s+/g, ' ').replace(/\|/g, '\\|').trim());
      }
      return `| ${cells.join(' | ')} |`;
    });
    const sep = `| ${Array(maxCols).fill('---').join(' | ')} |`;
    const tableMd = [mdRows[0], sep, ...mdRows.slice(1)].join('\n');
    pages.push({ page: idx + 1, title: `工作表：${name}`, content: `# ${name}\n\n${tableMd}` });
  });
  return pages.length ? pages : [{ page: 1, title: '空表格', content: '' }];
}

// ==================== Natural Heading & Page Splitter ====================
function detectHeadingLine(line) {
  const trimmed = String(line || '').trim();
  if (!trimmed || trimmed.length > 90) return null;
  const md = trimmed.match(/^(#{1,4})\s+(.+)$/);
  if (md) return { level: md[1].length, title: md[2].trim() };
  if (/^第[一二三四五六七八九十百0-9]+[章篇部分]\s*.{0,50}$/.test(trimmed)) {
    return { level: 1, title: trimmed };
  }
  if (/^第[一二三四五六七八九十百0-9]+[节条]\s*.{0,50}$/.test(trimmed)) {
    return { level: 2, title: trimmed };
  }
  if (/^[一二三四五六七八九十]+[、.]\s*[^。；，]{2,45}$/.test(trimmed)) {
    return { level: 2, title: trimmed };
  }
  const numSec = trimmed.match(/^(\d+(?:\.\d+){0,3})[\s、.]+([^\d].{1,50})$/);
  if (numSec && !/[。；]$/.test(trimmed)) {
    const depth = numSec[1].split('.').length;
    return { level: Math.min(4, depth), title: trimmed };
  }
  return null;
}

function splitMarkdownPages(rawText, pageTargetChars = 2200) {
  const text = String(rawText || '').trim();
  if (!text) return [{ page: 1, title: '第 1 页', content: '' }];
  const pageMarkerRe = /<!--\s*page:\s*(\d+)\s*-->/gi;
  if (pageMarkerRe.test(text)) {
    const tokens = text.split(/<!--\s*page:\s*(\d+)\s*-->/gi);
    const pages = [];
    for (let i = 1; i < tokens.length; i += 2) {
      const pageNo = Number(tokens[i]) || pages.length + 1;
      const body = (tokens[i + 1] || '').trim();
      const firstHeading = body.split('\n').map(detectHeadingLine).find(Boolean)?.title || `第 ${pageNo} 页`;
      pages.push({ page: pageNo, title: firstHeading, content: body });
    }
    if (pages.length) return pages;
  }
  const paragraphs = text.split(/\n{2,}/);
  const pages = [];
  let buf = [];
  let len = 0;
  for (const para of paragraphs) {
    if (len + para.length > pageTargetChars && buf.length) {
      const body = buf.join('\n\n');
      const heading = body.split('\n').map(detectHeadingLine).find(Boolean)?.title || `第 ${pages.length + 1} 页`;
      pages.push({ page: pages.length + 1, title: heading, content: body });
      buf = [];
      len = 0;
    }
    buf.push(para);
    len += para.length + 2;
  }
  if (buf.length) {
    const body = buf.join('\n\n');
    const heading = body.split('\n').map(detectHeadingLine).find(Boolean)?.title || `第 ${pages.length + 1} 页`;
    pages.push({ page: pages.length + 1, title: heading, content: body });
  }
  return pages;
}

/**
 * PageIndex-inspired hierarchical outline tree builder.
 * Recognizes Markdown headings AND Chinese/English numbered headings across PDFs, Word, PPT, and Markdown.
 */
export function buildPageIndexTree(pages, filename = 'document') {
  const rootNodes = [];
  const stack = [];
  let nodeSeq = 0;

  for (const p of pages) {
    const lines = String(p.content || '').split('\n');
    let foundHeading = false;
    for (const line of lines) {
      const h = detectHeadingLine(line);
      if (!h) continue;
      foundHeading = true;
      const summary = String(p.content || '')
        .replace(/^#+\s+.+$/gm, '')
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, 140);
      const node = {
        node_id: `n_${++nodeSeq}`,
        title: h.title,
        level: h.level,
        start_page: p.page,
        end_page: p.page,
        summary,
        children: [],
      };
      while (stack.length && stack[stack.length - 1].level >= h.level) {
        stack.pop();
      }
      if (!stack.length) {
        rootNodes.push(node);
      } else {
        const parent = stack[stack.length - 1];
        parent.children.push(node);
        parent.end_page = Math.max(parent.end_page, p.page);
      }
      stack.push(node);
    }
    if (!foundHeading) {
      const summary = String(p.content || '').replace(/\s+/g, ' ').trim().slice(0, 140);
      if (stack.length) {
        for (const s of stack) s.end_page = Math.max(s.end_page, p.page);
      } else {
        rootNodes.push({
          node_id: `n_${++nodeSeq}`,
          title: p.title || `${filename} · 第 ${p.page} 页`,
          level: 1,
          start_page: p.page,
          end_page: p.page,
          summary,
          children: [],
        });
      }
    }
  }
  return rootNodes;
}

export function extractKeywords(text) {
  const raw = String(text || '').toLowerCase();
  const latin = raw.match(/[a-z0-9_]{2,}/g) || [];
  const cjk = raw.match(/[\u4e00-\u9fa5]{2,}/g) || [];
  const bigrams = [];
  for (const seg of cjk) {
    bigrams.push(seg);
    for (let i = 0; i < seg.length - 1; i++) {
      bigrams.push(seg.slice(i, i + 2));
    }
  }
  return [...new Set([...latin, ...bigrams])].slice(0, 140).join(' ');
}

export function estimateTokenCount(text) {
  const s = String(text || '');
  const cjkCount = (s.match(/[\u4e00-\u9fa5]/g) || []).length;
  const nonCjkLen = s.length - cjkCount;
  return Math.max(1, Math.ceil(cjkCount * 0.75 + nonCjkLen / 4));
}

// ==================== Configurable Table-Aware & Breadcrumb-Preserving Chunker ====================
function isMarkdownTableBlock(block) {
  const lines = block.split('\n').map((l) => l.trim()).filter(Boolean);
  return lines.length >= 2 && lines[0].startsWith('|') && /^\|[\s:|-]+\|$/.test(lines[1]);
}

function splitMarkdownTableWithHeaders(tableBlock, maxChars) {
  const lines = tableBlock.split('\n').map((l) => l.trim()).filter(Boolean);
  if (lines.length <= 2) return [tableBlock];
  const header = `${lines[0]}\n${lines[1]}`;
  const dataLines = lines.slice(2);
  const parts = [];
  let buf = [header];
  let len = header.length;
  for (const row of dataLines) {
    if (len + row.length + 1 > maxChars && buf.length > 1) {
      parts.push(buf.join('\n'));
      buf = [header, row];
      len = header.length + row.length + 1;
    } else {
      buf.push(row);
      len += row.length + 1;
    }
  }
  if (buf.length > 1) parts.push(buf.join('\n'));
  return parts.length ? parts : [tableBlock];
}

export function chunkPages(pages, rawConfig = {}) {
  const cfg = normalizeChunkConfig(rawConfig);
  const targetSize = cfg.strategy === 'parent_child'
    ? Math.max(220, Math.floor(cfg.chunk_size * 0.55))
    : cfg.chunk_size;
  const overlap = Math.min(cfg.chunk_overlap, Math.floor(targetSize * 0.45));

  const chunks = [];
  let idx = 0;
  const headingStack = [];

  const currentSectionPath = (fallback) =>
    headingStack.length ? headingStack.map((h) => h.title).join(' > ') : (fallback || '');

  const pushChunk = ({ pageNo, heading, sectionPath, chunkType, content }) => {
    const clean = String(content || '').trim();
    if (!clean) return;
    chunks.push({
      page_no: pageNo,
      chunk_index: idx++,
      heading: heading || `第 ${pageNo} 页`,
      section_path: sectionPath || heading || `第 ${pageNo} 页`,
      chunk_type: chunkType || 'text',
      content: clean,
      token_count: estimateTokenCount(clean),
      keywords: extractKeywords(`${sectionPath || ''} ${heading || ''} ${clean}`),
    });
  };

  for (const p of pages) {
    const pageText = String(p.content || '').trim();
    if (!pageText) continue;

    // Strategy: Fixed Sliding Window
    if (cfg.strategy === 'fixed') {
      const step = Math.max(100, targetSize - overlap);
      for (let pos = 0; pos < pageText.length; pos += step) {
        const slice = pageText.slice(pos, pos + targetSize);
        const h = slice.split('\n').map(detectHeadingLine).find(Boolean);
        pushChunk({
          pageNo: p.page,
          heading: h?.title || p.title || `第 ${p.page} 页`,
          sectionPath: currentSectionPath(p.title),
          chunkType: isMarkdownTableBlock(slice) ? 'table' : 'text',
          content: slice,
        });
        if (pos + targetSize >= pageText.length) break;
      }
      continue;
    }

    // Strategy: Semantic / Parent-Child with Table Protection & Header Repetition
    const rawBlocks = pageText.split(/\n{2,}/).map((s) => s.trim()).filter(Boolean);
    let textBuf = '';
    let prevTail = '';

    const flushTextBuf = () => {
      if (!textBuf.trim()) return;
      const body = prevTail && !textBuf.startsWith(prevTail) ? `${prevTail}\n${textBuf}` : textBuf;
      const activeHeading = headingStack[headingStack.length - 1]?.title || p.title || `第 ${p.page} 页`;
      pushChunk({
        pageNo: p.page,
        heading: activeHeading,
        sectionPath: currentSectionPath(p.title),
        chunkType: 'text',
        content: body,
      });
      prevTail = overlap > 0 ? textBuf.slice(-overlap).trim() : '';
      textBuf = '';
    };

    for (const blk of rawBlocks) {
      // Update heading stack if block begins with a heading line
      const firstLine = blk.split('\n')[0];
      const h = detectHeadingLine(firstLine);
      if (h) {
        flushTextBuf();
        prevTail = '';
        while (headingStack.length && headingStack[headingStack.length - 1].level >= h.level) {
          headingStack.pop();
        }
        headingStack.push(h);
      }

      // Table protection & automatic header repetition across splits
      if (cfg.preserve_tables && isMarkdownTableBlock(blk)) {
        flushTextBuf();
        prevTail = '';
        const activeHeading = headingStack[headingStack.length - 1]?.title || p.title || `第 ${p.page} 页`;
        const tableLimit = Math.floor(targetSize * 1.45);
        const tableSlices = blk.length > tableLimit ? splitMarkdownTableWithHeaders(blk, tableLimit) : [blk];
        for (const ts of tableSlices) {
          pushChunk({
            pageNo: p.page,
            heading: activeHeading,
            sectionPath: currentSectionPath(p.title),
            chunkType: 'table',
            content: ts,
          });
        }
        continue;
      }

      if (textBuf && textBuf.length + blk.length + 2 > targetSize) {
        flushTextBuf();
      }
      if (blk.length > targetSize * 1.25) {
        // Long single paragraph split safely by sentences / window
        const step = Math.max(120, targetSize - overlap);
        for (let pos = 0; pos < blk.length; pos += step) {
          textBuf = blk.slice(pos, pos + targetSize);
          flushTextBuf();
          if (pos + targetSize >= blk.length) break;
        }
      } else {
        textBuf = textBuf ? `${textBuf}\n\n${blk}` : blk;
      }
    }
    flushTextBuf();
  }
  return chunks;
}

// ==================== Master Multi-Format Document Parser ====================
export async function parseDocument({
  buffer,
  filePath = '',
  pagesDir = '',
  filename = 'document.txt',
  mimeType = '',
  config = {},
  visionModel = null,
  onProgress = null,
}) {
  const startedAt = Date.now();
  const cfg = normalizeChunkConfig(config);
  const ext = extname(filename || '').toLowerCase();
  const report = async (stage, progress) => {
    if (typeof onProgress === 'function') await onProgress({ stage, progress });
  };

  await report('extracting', 20);

  const tmpWork = mkdtempSync(join(tmpdir(), 'ng-parse-'));
  let pages = [];
  let parserEngine = 'text-markdown';
  let renderedPages = [];
  const scannedPages = [];
  const ocrEnginesUsed = new Set();

  try {
    const workingInput = filePath && existsSync(filePath)
      ? filePath
      : (() => {
        const p = join(tmpWork, `input${ext || '.bin'}`);
        writeFileSync(p, buffer);
        return p;
      })();

    if (ext === '.pdf' || mimeType === 'application/pdf') {
      parserEngine = 'pdftotext-layout';
      pages = await extractPdfTextPages(workingInput, buffer);
      if (cfg.render_pages && pagesDir) {
        await report('rendering', 45);
        renderedPages = await renderPdfPageImages(workingInput, pagesDir);
      }
      // Scanned page detection & optional VLM/OCR fallback
      for (const p of pages) {
        const nonWsLen = String(p.content || '').replace(/\s+/g, '').length;
        const imgPath = pagesDir ? join(pagesDir, `page-${p.page}.png`) : '';
        if (nonWsLen < 30 && imgPath && existsSync(imgPath)) {
          scannedPages.push(p.page);
          const ocr = await ocrPageImage({ imagePath: imgPath, pageNo: p.page, config: cfg, visionModel });
          if (ocr?.text) {
            p.content = ocr.text;
            ocrEnginesUsed.add(ocr.engine);
          } else if (!p.content) {
            p.content = `[扫描图片页 · 第 ${p.page} 页]\n检测到该页缺少内嵌文字层，已保留原件高清页图。可在知识库「解析与检索设置」中配置视觉模型或外部 OCR/MinerU 地址自动识别文字与表格。`;
          }
        }
      }
    } else if (ext === '.docx') {
      parserEngine = 'docx-xml-structure';
      const md = await extractDocxMarkdown(buffer);
      pages = splitMarkdownPages(md);
      if (cfg.render_pages && pagesDir) {
        await report('rendering', 45);
        const convertedPdf = await convertOfficeToPdf(workingInput, tmpWork);
        if (convertedPdf) {
          renderedPages = await renderPdfPageImages(convertedPdf, pagesDir);
        }
      }
    } else if (ext === '.pptx') {
      parserEngine = 'pptx-slide-structure';
      pages = await extractPptxPages(buffer);
      if (cfg.render_pages && pagesDir) {
        await report('rendering', 45);
        const convertedPdf = await convertOfficeToPdf(workingInput, tmpWork);
        if (convertedPdf) {
          renderedPages = await renderPdfPageImages(convertedPdf, pagesDir);
        }
      }
    } else if (ext === '.doc' || ext === '.ppt') {
      parserEngine = 'libreoffice-pdf';
      const convertedPdf = await convertOfficeToPdf(workingInput, tmpWork);
      if (convertedPdf) {
        pages = await extractPdfTextPages(convertedPdf, buffer);
        if (cfg.render_pages && pagesDir) {
          await report('rendering', 45);
          renderedPages = await renderPdfPageImages(convertedPdf, pagesDir);
        }
      } else {
        pages = [{ page: 1, title: '第 1 页', content: '未检测到 LibreOffice (soffice)，无法转换旧版 Office 文档，请另存为 .docx / .pptx / .pdf 后重试。' }];
      }
    } else if (ext === '.xlsx' || ext === '.xls') {
      parserEngine = 'xlsx-merged-table';
      pages = extractXlsxPages(buffer);
    } else if (ext === '.html' || ext === '.htm') {
      parserEngine = 'html-structure';
      pages = splitMarkdownPages(extractHtmlMarkdown(buffer.toString('utf8')));
    } else {
      parserEngine = 'markdown-text';
      pages = splitMarkdownPages(buffer.toString('utf8'));
    }

    // Attach image availability flag onto each page metadata
    const renderedSet = new Set(renderedPages);
    pages = pages.map((p) => ({
      ...p,
      has_image: renderedSet.has(Number(p.page)),
    }));

    await report('chunking', 70);
    const tree = buildPageIndexTree(pages, filename);
    const chunks = chunkPages(pages, cfg);

    return {
      pages,
      tree,
      chunks,
      pageCount: pages.length,
      meta: {
        parser: parserEngine,
        rendered_pages: renderedPages,
        scanned_pages: scannedPages,
        ocr_engines: [...ocrEnginesUsed],
        chunk_config: cfg,
        duration_ms: Date.now() - startedAt,
      },
    };
  } finally {
    rmSync(tmpWork, { recursive: true, force: true });
  }
}

// ==================== Real Embedding Client + BM25 + RRF Hybrid Retrieval ====================
export async function embedTexts(texts, modelRow) {
  if (!Array.isArray(texts) || !texts.length) return { vectors: [], status: 'empty' };
  if (!modelRow || !modelRow.api_base || modelRow.provider === 'local-dsh' || String(modelRow.api_base).startsWith('local://')) {
    return { vectors: [], status: 'skipped', reason: '未配置远端 Embedding 模型' };
  }
  const base = String(modelRow.api_base).replace(/\/$/, '');
  const headers = { 'content-type': 'application/json' };
  if (modelRow.api_key) headers.authorization = `Bearer ${modelRow.api_key}`;

  const vectors = [];
  const batchSize = 16;
  try {
    for (let i = 0; i < texts.length; i += batchSize) {
      const batch = texts.slice(i, i + batchSize).map((t) => String(t || '').slice(0, 6000));
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), 10000);
      const r = await fetch(`${base}/embeddings`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ model: modelRow.model_name, input: batch }),
        signal: ctrl.signal,
      }).finally(() => clearTimeout(timer));
      if (!r.ok) {
        return { vectors: [], status: 'failed', reason: `HTTP ${r.status}` };
      }
      const j = await r.json();
      const sorted = (j?.data || []).slice().sort((a, b) => (a.index ?? 0) - (b.index ?? 0));
      if (sorted.length !== batch.length) {
        return { vectors: [], status: 'failed', reason: 'Embedding 返回条数不匹配' };
      }
      for (const item of sorted) vectors.push(item.embedding);
    }
    return { vectors, status: 'ok', model: modelRow.model_name, dimension: vectors[0]?.length || 0 };
  } catch (err) {
    return { vectors: [], status: 'failed', reason: err?.name === 'AbortError' ? '连接超时' : (err?.message || '请求失败') };
  }
}

export function cosineSimilarity(a, b) {
  if (!Array.isArray(a) || !Array.isArray(b) || !a.length || a.length !== b.length) return 0;
  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (let i = 0; i < a.length; i++) {
    dot += a[i] * b[i];
    normA += a[i] * a[i];
    normB += b[i] * b[i];
  }
  if (!normA || !normB) return 0;
  return dot / (Math.sqrt(normA) * Math.sqrt(normB));
}

export function scoreTextRelevance(query, haystack) {
  const q = String(query || '').toLowerCase().trim();
  const h = String(haystack || '').toLowerCase();
  if (!q || !h) return 0;
  let score = 0;
  if (h.includes(q)) score += 12;
  const terms = extractKeywords(q).split(/\s+/).filter(Boolean);
  for (const term of terms) {
    if (h.includes(term)) {
      score += term.length >= 3 ? 3 : 1.5;
    }
  }
  return score;
}

/**
 * 3-Signal Reciprocal Rank Fusion (RRF):
 *   1) BM25 Lexical + Phrase + Section Path Scoring
 *   2) Dense Vector Cosine Similarity (when embeddings are present)
 *   3) PageIndex Outline Tree Page-Span Boost
 */
export function hybridRankChunks({ chunks, treeHits = [], query, queryEmbedding = null, mode = 'pageindex_hybrid', topK = 6 }) {
  const q = String(query || '').toLowerCase().trim();
  const qTerms = extractKeywords(q).split(/\s+/).filter(Boolean);
  const N = Math.max(1, chunks.length);

  // Document frequency for BM25 IDF
  const df = new Map();
  const docTexts = chunks.map((ch) => `${ch.section_path || ''} ${ch.heading || ''} ${ch.content || ''} ${ch.keywords || ''}`.toLowerCase());
  const avgLen = docTexts.reduce((acc, s) => acc + s.length, 0) / N || 1;
  for (const term of qTerms) {
    let count = 0;
    for (const dt of docTexts) {
      if (dt.includes(term)) count++;
    }
    df.set(term, count);
  }

  // Build PageIndex tree page-span score lookup: `${docId}:${pageNo}` -> best tree score
  const treePageBoostMap = new Map();
  for (const node of treeHits || []) {
    if (!node || Number(node.score || 0) <= 0) continue;
    const sp = Number(node.start_page || 1);
    const ep = Number(node.end_page || sp);
    for (let p = sp; p <= ep; p++) {
      const key = `${node.document_id}:${p}`;
      treePageBoostMap.set(key, Math.max(treePageBoostMap.get(key) || 0, Number(node.score)));
    }
  }

  const scored = chunks.map((ch, idx) => {
    const hay = docTexts[idx];
    const headHay = `${ch.section_path || ''} ${ch.heading || ''}`.toLowerCase();
    // 1. BM25-inspired lexical score
    let lexical = 0;
    if (q && hay.includes(q)) lexical += 10;
    const k1 = 1.5;
    const b = 0.75;
    const dlNorm = 1 - b + b * (hay.length / avgLen);
    for (const term of qTerms) {
      let tf = 0;
      let pos = 0;
      while ((pos = hay.indexOf(term, pos)) !== -1) {
        tf++;
        pos += term.length;
        if (tf >= 8) break;
      }
      if (tf > 0) {
        const idf = Math.log(1 + (N - (df.get(term) || 0) + 0.5) / ((df.get(term) || 0) + 0.5));
        const weight = term.length >= 3 ? 1.4 : 1.0;
        lexical += weight * idf * ((tf * (k1 + 1)) / (tf + k1 * dlNorm));
        if (headHay.includes(term)) lexical += 0.8 * weight;
      }
    }

    // 2. Dense vector cosine similarity (0..1)
    let vectorScore = 0;
    if (queryEmbedding && Array.isArray(ch.embedding_json) && ch.embedding_json.length === queryEmbedding.length) {
      vectorScore = Math.max(0, cosineSimilarity(queryEmbedding, ch.embedding_json));
    }

    // 3. PageIndex Tree page-span boost
    const treeBoost = mode === 'chunk_only'
      ? 0
      : (treePageBoostMap.get(`${ch.document_id}:${ch.page_no}`) || 0);

    return {
      ...ch,
      lexical_score: Number(lexical.toFixed(2)),
      vector_score: Number(vectorScore.toFixed(3)),
      tree_boost: Number(treeBoost.toFixed(2)),
    };
  });

  // Compute RRF ranks for each active signal
  const lexSorted = [...scored].filter((x) => x.lexical_score > 0).sort((a, b) => b.lexical_score - a.lexical_score);
  const vecSorted = [...scored].filter((x) => x.vector_score > 0.15).sort((a, b) => b.vector_score - a.vector_score);
  const treeSorted = [...scored].filter((x) => x.tree_boost > 0).sort((a, b) => b.tree_boost - a.tree_boost);

  const lexRank = new Map(lexSorted.map((x, i) => [x.id, i + 1]));
  const vecRank = new Map(vecSorted.map((x, i) => [x.id, i + 1]));
  const treeRank = new Map(treeSorted.map((x, i) => [x.id, i + 1]));

  const RRF_K = 60;
  const fused = scored
    .map((item) => {
      let rrf = 0;
      const matchedBy = [];
      if (lexRank.has(item.id)) {
        rrf += 1.0 / (RRF_K + lexRank.get(item.id));
        matchedBy.push('bm25');
      }
      if (vecRank.has(item.id)) {
        rrf += 1.25 / (RRF_K + vecRank.get(item.id));
        matchedBy.push('vector');
      }
      if (treeRank.has(item.id)) {
        rrf += 0.65 / (RRF_K + treeRank.get(item.id));
        matchedBy.push('outline');
      }
      // Intuitive human-readable display score combining RRF rank + signal strengths
      const displayScore = rrf > 0
        ? Number((rrf * 300 + item.lexical_score * 0.35 + item.vector_score * 10 + item.tree_boost * 0.15).toFixed(2))
        : 0;
      return {
        ...item,
        score: displayScore,
        matched_by: matchedBy,
      };
    })
    .filter((item) => item.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, topK);

  return {
    hits: fused,
    used_vector: vecSorted.length > 0,
    total_candidates: chunks.length,
  };
}
