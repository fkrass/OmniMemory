/** Small files for the tests, made here so that the repository has no binary files. */

import { strToU8, zipSync } from 'fflate';

const zip = (files: Record<string, string>): Uint8Array =>
  zipSync(Object.fromEntries(Object.entries(files).map(([name, xml]) => [name, strToU8(xml)])));

const relations = (entries: Array<[id: string, type: string, target: string]>) =>
  `<Relationships>${entries
    .map(([id, type, target]) => `<Relationship Id="${id}" Type="x/${type}" Target="${target}"/>`)
    .join('')}</Relationships>`;

const wordParagraph = (text: string, style?: string) =>
  `<w:p>${style ? `<w:pPr><w:pStyle w:val="${style}"/></w:pPr>` : ''}<w:r><w:t xml:space="preserve">${text}</w:t></w:r></w:p>`;

export function makeDocx(): Uint8Array {
  const cell = (text: string) => `<w:tc>${wordParagraph(text)}</w:tc>`;
  return zip({
    // The ids that a German version of Word uses.
    'word/styles.xml':
      '<w:styles><w:style w:type="paragraph" w:styleId="berschrift1"><w:name w:val="heading 1"/></w:style></w:styles>',
    'word/document.xml': `<w:document><w:body>${wordParagraph('Results', 'berschrift1')}<w:p><w:r><w:t>Price &amp; </w:t></w:r><w:del><w:r><w:delText>removed</w:delText></w:r></w:del><w:r><w:t>trust</w:t></w:r></w:p><w:tbl><w:tr>${cell('Clinic')}${cell('Rate')}</w:tr><w:tr>${cell('Köln')}${cell('31%')}</w:tr></w:tbl>${wordParagraph('The end')}</w:body></w:document>`,
  });
}

export function makePptx(): Uint8Array {
  const text = (value: string) => `<a:p><a:r><a:t>${value}</a:t></a:r></a:p>`;
  return zip({
    // The second slide was moved to the front.
    'ppt/presentation.xml': '<p:sldId id="1" r:id="rId2"/><p:sldId id="2" r:id="rId1"/>',
    'ppt/_rels/presentation.xml.rels': relations([
      ['rId1', 'slide', 'slides/slide1.xml'],
      ['rId2', 'slide', 'slides/slide2.xml'],
    ]),
    'ppt/slides/slide1.xml': text('Plan'),
    'ppt/slides/slide2.xml': text('Risks'),
    'ppt/slides/_rels/slide2.xml.rels': relations([
      ['rId1', 'notesSlide', '../notesSlides/notesSlide1.xml'],
    ]),
    'ppt/notesSlides/notesSlide1.xml': text('Ask Mina'),
  });
}

export function makeXlsx(): Uint8Array {
  return zip({
    'xl/workbook.xml': '<sheet name="Costs" sheetId="1" r:id="rId1"/>',
    'xl/_rels/workbook.xml.rels': relations([['rId1', 'worksheet', 'worksheets/sheet1.xml']]),
    'xl/sharedStrings.xml':
      '<sst><si><t>Clinic</t></si><si><r><t>Ope</t></r><r><t>ned</t></r></si><si><t>Cost</t></si><si><t>North</t></si></sst>',
    'xl/styles.xml':
      '<numFmts><numFmt numFmtId="164" formatCode="yyyy\\-mm\\-dd"/><numFmt numFmtId="165" formatCode="0.00&quot; days&quot;"/></numFmts><cellXfs><xf numFmtId="0"/><xf numFmtId="164"/><xf numFmtId="165"/></cellXfs>',
    'xl/worksheets/sheet1.xml':
      '<sheetData><row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1" t="s"><v>1</v></c><c r="C1" t="s"><v>2</v></c></row><row r="2"><c r="A2" t="s"><v>3</v></c><c r="B2" s="1" t="n"><v>46082</v></c><c r="C2" s="2"><v>1200.5</v></c></row><row r="3"><c r="A3" t="inlineStr"><is><t>South</t></is></c><c r="B3"/><c r="C3"><v>7</v></c></row></sheetData>',
  });
}

/** One page per text. */
export function makePdf(pages: string[]): Uint8Array {
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    `<< /Type /Pages /Kids [${pages.map((_, i) => `${4 + i * 2} 0 R`).join(' ')}] /Count ${pages.length} >>`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
    ...pages.flatMap((text, i) => {
      const content = `BT /F1 12 Tf 72 720 Td (${text}) Tj ET`;
      return [
        `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 3 0 R >> >> /Contents ${5 + i * 2} 0 R >>`,
        `<< /Length ${content.length} >>\nstream\n${content}\nendstream`,
      ];
    }),
  ];
  let pdf = '%PDF-1.4\n';
  const offsets = objects.map((object, index) => {
    const offset = pdf.length;
    pdf += `${index + 1} 0 obj\n${object}\nendobj\n`;
    return `${String(offset).padStart(10, '0')} 00000 n \n`;
  });
  const start = pdf.length;
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets.join('')}trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${start}\n%%EOF`;
  return strToU8(pdf, true);
}
