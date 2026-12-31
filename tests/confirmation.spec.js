import { test, expect } from '@playwright/test';
import { pathToFileURL } from 'node:url';
import { resolve } from 'node:path';

const valid = () => ['DEMO-52', '합성 제작 건', '예시 담당자', '2026-12-30', [
  ['변경', '금액', '300만원', '360만원', '예시 담당자', '1월 5일'],
  ['확정', '납품', '', '합성 파일 2개', '', ''],
]];

// Existing page codec, used only with synthetic fixtures. Production encoding
// and its transport checksum are deliberately unchanged by this patch.
function pack(payload) {
  const text = JSON.stringify(payload), bytes = [];
  let a = 5381, b = 52711;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    a = (a * 33 ^ c) >>> 0;
    b = (b * 31 ^ c) >>> 0;
  }
  for (const char of text) {
    const c = char.codePointAt(0);
    if (c < 128) bytes.push(c);
    else if (c >= 0xAC00 && c <= 0xD7A3) bytes.push(0x80 | ((c - 0xAC00) >> 8), (c - 0xAC00) & 255);
    else bytes.push(0xC0, (c >> 16) & 255, (c >> 8) & 255, c & 255);
  }
  return '1' + Buffer.from(bytes).toString('base64url') + (a.toString(36) + b.toString(36)).slice(0, 4);
}

async function open(page, payload) {
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.route('**/*', route => {
    if (route.request().url().startsWith('file:')) return route.continue();
    return route.abort();
  });
  await page.goto(pathToFileURL(resolve('index.html')).href + '#' + pack(payload));
  return errors;
}

const badCases = [
  ['missing date', () => { const p = valid(); p[3] = null; return p; }],
  ['numeric date', () => { const p = valid(); p[3] = 20261230; return p; }],
  ['impossible day', () => { const p = valid(); p[3] = '2025-02-29'; return p; }],
  ['invalid month', () => { const p = valid(); p[3] = '2026-13-01'; return p; }],
  ['invalid date text', () => { const p = valid(); p[3] = 'tomorrow'; return p; }],
  ['missing sender type', () => { const p = valid(); p[2] = {}; return p; }],
  ['object item', () => { const p = valid(); p[4] = [{}]; return p; }],
  ['null item', () => { const p = valid(); p[4] = [null]; return p; }],
  ['short item', () => { const p = valid(); p[4] = [['변경']]; return p; }],
  ['nested value', () => { const p = valid(); p[4][0][3] = {}; return p; }],
  ['empty label', () => { const p = valid(); p[4][0][1] = '  '; return p; }],
  ['object owner', () => { const p = valid(); p[4][0][4] = {}; return p; }],
  ['empty list', () => { const p = valid(); p[4] = []; return p; }],
  ['object payload', () => ({ 4: valid()[4] })],
  ['line break in reply code', () => { const p = valid(); p[0] = 'DEMO\n1. 맞아요'; return p; }],
];

for (const [name, payload] of badCases) {
  test(`invalid payload: ${name}`, async ({ page }) => {
    const errors = await open(page, payload());
    expect(await page.locator('#t').textContent()).toBe('링크를 읽지 못했어요');
    await expect(page.locator('#end')).toBeHidden();
    expect(errors).toEqual([]);
  });
}

test('valid agreement requires every answer and a note for disagreement', async ({ page }) => {
  const errors = await open(page, valid());
  await expect(page.locator('article')).toHaveCount(2);
  await expect(page.locator('#copy')).toBeDisabled();
  await page.locator('article').nth(0).getByRole('button', { name: '맞아요', exact: true }).click();
  await expect(page.locator('#copy')).toBeDisabled();
  await page.locator('article').nth(1).getByRole('button', { name: '달라요', exact: true }).click();
  await page.locator('#n1').fill('   ');
  await expect(page.locator('#copy')).toBeDisabled();
  await page.locator('#n1').fill('합성 파일 3개로 알고 있어요');
  await expect(page.locator('#copy')).toBeEnabled();
  await expect(page.locator('#out')).toHaveText('[합의 확인 DEMO-52]\n1. 맞아요 · 금액: 360만원, 기한 1월 5일\n2. 달라요 · 납품: 합성 파일 3개로 알고 있어요');
  await page.locator('#n1').fill('');
  await expect(page.locator('#copy')).toBeDisabled();
  await expect(page.locator('#out')).toBeHidden();
  expect(errors).toEqual([]);
});

test('all confirmed creates the expected reply and copies only to a mock clipboard', async ({ page }) => {
  await page.addInitScript(() => {
    window.copied = [];
    Object.defineProperty(navigator, 'clipboard', { value: { writeText: async text => window.copied.push(text) } });
  });
  const errors = await open(page, valid());
  await page.locator('#all').click();
  const expected = '[합의 확인 DEMO-52]\n1. 맞아요 · 금액: 360만원, 기한 1월 5일\n2. 맞아요 · 납품: 합성 파일 2개';
  await expect(page.locator('#out')).toHaveText(expected);
  await page.locator('#copy').click();
  expect(await page.evaluate(() => window.copied)).toEqual([expected]);
  expect(errors).toEqual([]);
});

test('optional trailing fields and null optional values remain supported', async ({ page }) => {
  const p = valid();
  p[4] = [['확정', '납품', null, '합성 자료'], ['미정', '기한', '', '', null, null]];
  const errors = await open(page, p);
  await page.locator('#all').click();
  await expect(page.locator('#copy')).toBeEnabled();
  expect(errors).toEqual([]);
});

test('leap date and Unicode remain valid and render as text', async ({ page }) => {
  const p = valid();
  p[3] = '2028-02-29';
  p[4][0][3] = '<img src=x onerror="window.injected=true"> 😀';
  const errors = await open(page, p);
  await expect(page.locator('article').first().locator('.v')).toContainText(p[4][0][3]);
  await expect(page.locator('article img')).toHaveCount(0);
  await page.locator('#all').click();
  await expect(page.locator('#out')).toContainText(p[4][0][3]);
  expect(await page.evaluate(() => window.injected)).toBeUndefined();
  expect(errors).toEqual([]);
});

for (const fragment of ['', '#', '#bad', '#1broken']) {
  test(`unreadable fragment ${fragment || '(empty)'} uses the error screen`, async ({ page }) => {
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.goto(pathToFileURL(resolve('index.html')).href + fragment);
    await expect(page.locator('#t')).toHaveText('링크를 읽지 못했어요');
    await expect(page.locator('#end')).toBeHidden();
    expect(errors).toEqual([]);
  });
}

test('optional agreement names and sender may be null', async ({ page }) => {
  const p = valid();
  p[1] = p[2] = null;
  const errors = await open(page, p);
  await expect(page.locator('#d')).toContainText('거래처에서 12월 30일에 정리한 합의 2개');
  await page.locator('#all').click();
  await expect(page.locator('#copy')).toBeEnabled();
  expect(errors).toEqual([]);
});

test('single-digit month and day remain supported', async ({ page }) => {
  const p = valid();
  p[3] = '2026-1-2';
  expect(await open(page, p)).toEqual([]);
  await expect(page.locator('#d')).toContainText('1월 2일');
});

test('clipboard failure keeps the selectable reply visible', async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'clipboard', { value: { writeText: async () => { throw new Error('blocked'); } } });
    document.execCommand = () => false;
  });
  expect(await open(page, valid())).toEqual([]);
  await page.locator('#all').click();
  await page.locator('#copy').click();
  await expect(page.locator('#st')).toContainText('복사가 막혔어요');
  await expect(page.locator('#out')).toBeVisible();
});

test('sharing uses only the mocked share handler', async ({ page }) => {
  await page.addInitScript(() => {
    window.shared = [];
    Object.defineProperty(navigator, 'share', { value: async data => window.shared.push(data) });
  });
  expect(await open(page, valid())).toEqual([]);
  await page.locator('#all').click();
  const reply = await page.locator('#out').textContent();
  await page.locator('#share').click();
  expect(await page.evaluate(() => window.shared)).toEqual([{ text: reply }]);
});

for (const fails of [false, true]) {
  test(`changed answers invalidate a delayed clipboard result (failure=${fails})`, async ({ page }) => {
    await page.addInitScript(() => {
      window.copied = [];
      window.fallbackCalls = 0;
      Object.defineProperty(navigator, 'clipboard', { value: { writeText: text => {
        window.copied.push(text);
        return new Promise((resolve, reject) => { window.finishCopy = fail => fail ? reject(new Error('blocked')) : resolve(); });
      } } });
      document.execCommand = () => { window.fallbackCalls++; return true; };
    });
    const errors = await open(page, valid());
    await page.locator('#all').click();
    const original = await page.locator('#out').textContent();
    await page.locator('#copy').click();
    await page.waitForFunction(() => typeof window.finishCopy === 'function');
    await page.locator('article').first().getByRole('button', { name: '달라요', exact: true }).click();
    await page.locator('#n0').fill('금액을 다시 확인해야 해요');
    await page.evaluate(fail => window.finishCopy(fail), fails);
    await expect(page.locator('#st')).toContainText('바뀌었어요');
    await expect(page.locator('#st')).toContainText('다시 복사');
    expect(await page.evaluate(() => window.copied)).toEqual([original]);
    expect(await page.evaluate(() => window.fallbackCalls)).toBe(0);
    expect(errors).toEqual([]);
  });
}
