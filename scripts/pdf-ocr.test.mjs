import assert from 'node:assert/strict';
import test from 'node:test';
import * as mupdf from 'mupdf';
import { degrees, PDFDocument } from 'pdf-lib';
import { appendInvisibleText, OCR_DPI } from '../electron/ocr/pdfOcr.js';

const zoom = OCR_DPI / 72;
const lines = [
  { text: '리삶에직접적인영향', x: 40, y: 120, w: 105, h: 16 },
  { text: 'Native PDF (OCR)', x: 240, y: 64, w: 100, h: 14 },
];

for (const [name, cropped, rotation] of [
  ['일반 페이지', false, 0],
  ['자른 페이지', true, 0],
  ['자르고 회전한 페이지', true, 90],
]) {
  test(`OCR 글자와 숨김 감지 상자가 같은 자리에 저장된다: ${name}`, async () => {
    const source = await PDFDocument.create();
    const sourcePage = source.addPage([450, 500]);
    sourcePage.drawRectangle({ x: 90, y: 100, width: 125, height: 45 });
    if (cropped) sourcePage.setCropBox(22, 35, 360, 390);
    sourcePage.setRotation(degrees(rotation));
    const doc = mupdf.PDFDocument.openDocument(await source.save());
    const page = doc.loadPage(0);
    const before = page.toPixmap(mupdf.Matrix.scale(zoom, zoom), mupdf.ColorSpace.DeviceRGB, false, true);

    const detected = lines.map(({ text, x, y, w, h }) => ({
      text,
      x: x * zoom - before.getX(),
      y: y * zoom - before.getY(),
      w: w * zoom,
      h: h * zoom,
      conf: 0.99,
    }));
    assert.equal(appendInvisibleText(doc, page, detected, zoom, [before.getX(), before.getY()]), lines.length);

    const reopened = mupdf.PDFDocument.openDocument(doc.saveToBuffer('compress,garbage').asUint8Array());
    const output = reopened.loadPage(0);
    const annotations = output.getAnnotations();
    assert.equal(annotations.length, lines.length);
    for (const [i, { text, x, y, w, h }] of lines.entries()) {
      const marker = annotations[i];
      assert.equal(marker.getAuthor(), 'tpe:ocr');
      assert.equal(marker.getFlags(), mupdf.PDFAnnotation.IS_HIDDEN | mupdf.PDFAnnotation.IS_NO_VIEW);
      assert.deepEqual(marker.getRect(), [x, y, x + w, y + h]);
      const quads = output.search(text).flat();
      assert.ok(quads.length > 0, `OCR 텍스트 검색 실패: ${text}`);
      for (const quad of quads) {
        for (let j = 0; j < quad.length; j += 2) {
          assert.ok(quad[j] >= x - 1 && quad[j] <= x + w + 1, `감지 상자 밖 X 좌표: ${quad[j]}`);
          // 글꼴의 위아래 여백으로 인해 감지 상자 경계와 소폭 다를 수 있다.
          assert.ok(quad[j + 1] >= y - 3 && quad[j + 1] <= y + h + 3, `감지 상자 밖 Y 좌표: ${quad[j + 1]}`);
        }
      }
    }

    const after = output.toPixmap(mupdf.Matrix.scale(zoom, zoom), mupdf.ColorSpace.DeviceRGB, false, true);
    assert.deepEqual(after.getPixels(), before.getPixels());
  });
}
