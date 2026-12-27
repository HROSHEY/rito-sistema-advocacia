// Exportação nativa em Excel (.xlsx) e PDF (%PDF-1.4) sem dependências externas.
import { zip } from './pecas-doc.js';

const escXml = (s) => String(s ?? '')
  .replace(/&/g, '&amp;')
  .replace(/</g, '&lt;')
  .replace(/>/g, '&gt;')
  .replace(/"/g, '&quot;')
  .replace(/'/g, '&apos;');

function nomeAbaSeguro(nome, usados) {
  let base = String(nome || 'Planilha').replace(/[\\/*?:[\]]/g, ' ').trim().slice(0, 31) || 'Planilha';
  let cand = base;
  let i = 2;
  while (usados.has(cand.toLowerCase())) {
    const suf = ` ${i++}`;
    cand = `${base.slice(0, 31 - suf.length)}${suf}`;
  }
  usados.add(cand.toLowerCase());
  return cand;
}

function colRef(idx) {
  let n = idx + 1;
  let out = '';
  while (n > 0) {
    const r = (n - 1) % 26;
    out = String.fromCharCode(65 + r) + out;
    n = Math.floor((n - 1) / 26);
  }
  return out;
}

function worksheetXml(colunas, linhas) {
  const rows = [];
  const renderRow = (vals, rIdx, estilo) => {
    const cells = vals.map((v, cIdx) => {
      const ref = `${colRef(cIdx)}${rIdx}`;
      const sAttr = estilo ? ` s="${estilo}"` : '';
      if (typeof v === 'number' && Number.isFinite(v)) {
        return `<c r="${ref}"${sAttr}><v>${v}</v></c>`;
      }
      const txt = String(v ?? '');
      return `<c r="${ref}" t="inlineStr"${sAttr}><is><t xml:space="preserve">${escXml(txt)}</t></is></c>`;
    }).join('');
    return `<row r="${rIdx}">${cells}</row>`;
  };
  if (colunas?.length) rows.push(renderRow(colunas, 1, 1));
  const offset = colunas?.length ? 2 : 1;
  (linhas || []).forEach((l, i) => rows.push(renderRow(l, offset + i, 0)));
  return '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n'
    + '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">'
    + `<sheetData>${rows.join('')}</sheetData>`
    + '</worksheet>';
}

/**
 * Gera um arquivo .xlsx (OOXML) válido a partir de abas: [{ nome, colunas, linhas }].
 */
export function gerarXlsx(abas) {
  const lista = (abas && abas.length ? abas : [{ nome: 'Relatório', colunas: ['Informação'], linhas: [['Sem dados']] }]);
  const usados = new Set();
  const sheets = lista.map((a, idx) => ({
    id: idx + 1,
    nome: nomeAbaSeguro(a.nome, usados),
    xml: worksheetXml(a.colunas || [], a.linhas || []),
  }));

  const overrides = sheets
    .map((s) => `<Override PartName="/xl/worksheets/sheet${s.id}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`)
    .join('');
  const sheetRefs = sheets
    .map((s) => `<sheet name="${escXml(s.nome)}" sheetId="${s.id}" r:id="rId${s.id}"/>`)
    .join('');
  const wbRels = sheets
    .map((s) => `<Relationship Id="rId${s.id}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${s.id}.xml"/>`)
    .join('');

  const stylesXml = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n'
    + '<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">'
    + '<fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts>'
    + '<fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills>'
    + '<borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>'
    + '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>'
    + '<cellXfs count="2"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/></cellXfs>'
    + '</styleSheet>';

  const arquivos = [
    ['[Content_Types].xml', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n'
      + '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">'
      + '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>'
      + '<Default Extension="xml" ContentType="application/xml"/>'
      + '<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>'
      + '<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>'
      + overrides
      + '</Types>'],
    ['_rels/.rels', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n'
      + '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
      + '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>'
      + '</Relationships>'],
    ['xl/workbook.xml', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n'
      + '<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">'
      + `<sheets>${sheetRefs}</sheets></workbook>`],
    ['xl/_rels/workbook.xml.rels', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n'
      + '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
      + wbRels
      + `<Relationship Id="rId${sheets.length + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>`
      + '</Relationships>'],
    ['xl/styles.xml', stylesXml],
    ...sheets.map((s) => [`xl/worksheets/sheet${s.id}.xml`, s.xml]),
  ];
  return zip(arquivos.map(([nome, txt]) => [nome, Buffer.from(txt, 'utf8')]));
}

// ---------- PDF nativo (%PDF-1.4) ----------
function pdfTexto(s) {
  const clean = String(s ?? '')
    .replace(/[—–]/g, '-')
    .replace(/[•·]/g, '-')
    .replace(/[“”]/g, '"')
    .replace(/[‘’]/g, "'")
    .replace(/\r?\n/g, ' ');
  let out = '';
  for (let i = 0; i < clean.length; i++) {
    const code = clean.charCodeAt(i);
    const ch = clean[i];
    if (ch === '\\' || ch === '(' || ch === ')') out += `\\${ch}`;
    else if (code >= 32 && code <= 255) out += ch;
    else out += '?';
  }
  return out;
}

function cortarTexto(txt, maxChars) {
  const s = String(txt ?? '');
  return s.length > maxChars ? `${s.slice(0, Math.max(1, maxChars - 1))}...` : s;
}

/**
 * Gera um PDF A4 simples e legível a partir de { titulo, subtitulo, rodape, secoes }.
 * secoes: [{ titulo, tipo: 'kpis' | 'tabela', itens?: [[k, v]], colunas?: string[], linhas?: any[][] }]
 */
export function gerarPdfRelatorio({ titulo, subtitulo, rodape = 'Rito — Controladoria Jurídica', secoes = [] }) {
  const LARGURA = 595.28;
  const ALTURA = 841.89;
  const MARGEM = 42;
  const UTIL = LARGURA - MARGEM * 2;
  const paginas = [];
  let cmds = [];
  let y = ALTURA - MARGEM;

  const novaPagina = () => {
    if (cmds.length) paginas.push(cmds.join('\n'));
    cmds = [];
    y = ALTURA - MARGEM;
  };
  const garantirEspaco = (alt) => {
    if (y - alt < MARGEM + 24) novaPagina();
  };
  const texto = (x, yy, txt, { fonte = 'F1', tam = 10, cor = '0.11 0.13 0.15' } = {}) => {
    cmds.push(`BT /${fonte} ${tam} Tf ${cor} rg 1 0 0 1 ${x.toFixed(2)} ${yy.toFixed(2)} Tm (${pdfTexto(txt)}) Tj ET`);
  };
  const linha = (x1, y1, x2, y2, esp = 0.5, cor = '0.85 0.85 0.85') => {
    cmds.push(`${esp} w ${cor} RG ${x1.toFixed(2)} ${y1.toFixed(2)} m ${x2.toFixed(2)} ${y2.toFixed(2)} l S`);
  };

  // Cabeçalho inicial
  texto(MARGEM, y, titulo || 'Relatório Gerencial', { fonte: 'F2', tam: 16 });
  y -= 18;
  if (subtitulo) {
    texto(MARGEM, y, subtitulo, { fonte: 'F1', tam: 9.5, cor: '0.38 0.41 0.45' });
    y -= 14;
  }
  linha(MARGEM, y, LARGURA - MARGEM, y, 0.8, '0.11 0.13 0.15');
  y -= 18;

  for (const sec of secoes) {
    garantirEspaco(46);
    texto(MARGEM, y, sec.titulo || '', { fonte: 'F2', tam: 12 });
    y -= 14;

    if (sec.tipo === 'kpis' && sec.itens?.length) {
      for (const [rotulo, valor] of sec.itens) {
        garantirEspaco(16);
        texto(MARGEM, y, `${rotulo}:`, { fonte: 'F2', tam: 9.5, cor: '0.32 0.35 0.39' });
        texto(MARGEM + 190, y, String(valor ?? '—'), { fonte: 'F1', tam: 9.5 });
        y -= 14;
      }
      y -= 8;
    } else if (sec.tipo === 'tabela' && sec.colunas?.length) {
      const cols = sec.colunas;
      const colW = UTIL / cols.length;
      const maxChars = Math.max(8, Math.floor(colW / 5.2));
      garantirEspaco(24);
      cols.forEach((c, idx) => texto(MARGEM + idx * colW, y, cortarTexto(c, maxChars), { fonte: 'F2', tam: 8.5, cor: '0.25 0.28 0.32' }));
      y -= 5;
      linha(MARGEM, y, LARGURA - MARGEM, y, 0.5, '0.75 0.75 0.75');
      y -= 12;

      const linhas = sec.linhas || [];
      if (!linhas.length) {
        texto(MARGEM, y, 'Sem registros no período.', { fonte: 'F1', tam: 9, cor: '0.45 0.48 0.52' });
        y -= 14;
      } else {
        for (const l of linhas) {
          garantirEspaco(16);
          cols.forEach((_, idx) => {
            texto(MARGEM + idx * colW, y, cortarTexto(l[idx] ?? '—', maxChars), { fonte: 'F1', tam: 8.5 });
          });
          y -= 13;
        }
      }
      y -= 10;
    }
  }
  if (cmds.length) paginas.push(cmds.join('\n'));

  // Adiciona rodapé com numeração em todas as páginas
  const paginasComRodape = paginas.map((p, idx) => `${p}\n${[
    `0.4 w 0.85 0.85 0.85 RG ${MARGEM} 30 m ${(LARGURA - MARGEM).toFixed(2)} 30 l S`,
    `BT /F1 8 Tf 0.45 0.48 0.52 rg 1 0 0 1 ${MARGEM} 18 Tm (${pdfTexto(rodape)}) Tj ET`,
    `BT /F1 8 Tf 0.45 0.48 0.52 rg 1 0 0 1 ${(LARGURA - MARGEM - 58).toFixed(2)} 18 Tm (Pagina ${idx + 1}/${paginas.length}) Tj ET`,
  ].join('\n')}`);

  // Montagem dos objetos PDF
  const objetos = [];
  const addObj = (body) => { objetos.push(body); return objetos.length; };
  const font1 = addObj('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>');
  const font2 = addObj('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>');
  const pageIds = [];
  const pagesObjId = objetos.length + 1 + paginasComRodape.length * 2;

  for (const streamTxt of paginasComRodape) {
    const streamBuf = Buffer.from(streamTxt, 'latin1');
    const contentId = addObj(`<< /Length ${streamBuf.length} >>\nstream\n${streamBuf.toString('latin1')}\nendstream`);
    const pageId = addObj(`<< /Type /Page /Parent ${pagesObjId} 0 R /MediaBox [0 0 ${LARGURA} ${ALTURA}] /Resources << /Font << /F1 ${font1} 0 R /F2 ${font2} 0 R >> >> /Contents ${contentId} 0 R >>`);
    pageIds.push(pageId);
  }
  const kids = pageIds.map((id) => `${id} 0 R`).join(' ');
  const realPagesId = addObj(`<< /Type /Pages /Kids [${kids}] /Count ${pageIds.length} >>`);
  const catalogId = addObj(`<< /Type /Catalog /Pages ${realPagesId} 0 R >>`);

  const chunks = ['%PDF-1.4\n%\xFF\xFF\xFF\xFF\n'];
  const offsets = [0];
  let pos = Buffer.byteLength(chunks[0], 'latin1');
  objetos.forEach((body, idx) => {
    offsets.push(pos);
    const objStr = `${idx + 1} 0 obj\n${body}\nendobj\n`;
    chunks.push(objStr);
    pos += Buffer.byteLength(objStr, 'latin1');
  });
  const xrefPos = pos;
  chunks.push(`xref\n0 ${objetos.length + 1}\n0000000000 65535 f \n`);
  for (let i = 1; i <= objetos.length; i++) {
    chunks.push(`${String(offsets[i]).padStart(10, '0')} 00000 n \n`);
  }
  chunks.push(`trailer\n<< /Size ${objetos.length + 1} /Root ${catalogId} 0 R >>\nstartxref\n${xrefPos}\n%%EOF`);
  return Buffer.from(chunks.join(''), 'latin1');
}
