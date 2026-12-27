import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { expect, test } from '@playwright/test';

const DIST_DIR = path.resolve('packages/pwa-editor/dist');

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.png': 'image/png',
};

function startSubpathServer() {
  const server = http.createServer((req, res) => {
    const reqUrl = (req.url ?? '/').split('?')[0] ?? '/';
    const stripped = reqUrl.startsWith('/pmd-tools/') ? reqUrl.slice('/pmd-tools/'.length) : reqUrl;
    const relPath = stripped === '' || stripped === '/' ? 'index.html' : stripped;
    const target = path.join(DIST_DIR, relPath);

    if (!target.startsWith(DIST_DIR) || !fs.existsSync(target) || fs.statSync(target).isDirectory()) {
      res.writeHead(404);
      res.end('Not found');
      return;
    }

    const ext = path.extname(target);
    res.writeHead(200, { 'Content-Type': MIME_TYPES[ext] ?? 'application/octet-stream' });
    fs.createReadStream(target).pipe(res);
  });

  return new Promise<{ url: string; close: () => Promise<void> }>((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      const port = typeof addr === 'object' && addr ? addr.port : 4173;
      resolve({
        url: `http://127.0.0.1:${port}/pmd-tools/`,
        close: () => new Promise((done) => server.close(() => done())),
      });
    });
  });
}

test('Gate G-05: Offline PWA Boot, Edit & Export under subpath', async ({ page, context }) => {
  const server = await startSubpathServer();
  const failedRequests: string[] = [];

  page.on('requestfailed', (req) => {
    failedRequests.push(`${req.url()} (${req.failure()?.errorText ?? 'failed'})`);
  });

  try {
    await page.goto(server.url, { waitUntil: 'networkidle' });

    // Wait for service worker to take control of the page.
    await page.evaluate(async () => {
      await navigator.serviceWorker.ready;
    });

    await context.setOffline(true);
    await page.reload({ waitUntil: 'domcontentloaded' });

    await page.getByRole('button', { name: 'Author' }).click();
    const editor = page.locator('.pmd-body-editor .cm-content');
    await expect(editor).toBeVisible();

    await editor.fill('# Offline Test\n\nEdited while offline.\n');

    const [download] = await Promise.all([
      page.waitForEvent('download'),
      page.getByRole('button', { name: 'Export .pmd' }).click(),
    ]);

    const stream = await download.createReadStream();
    let downloadedText = '';
    if (stream) {
      for await (const chunk of stream) {
        downloadedText += chunk.toString();
      }
    }

    expect(downloadedText).toContain('Edited while offline.');
    expect(downloadedText.endsWith('%PMD:end\n')).toBe(true);
    expect(failedRequests).toEqual([]);
  } finally {
    await server.close();
  }
});

test('text boxes stay readable when the page is forced into dark mode', async ({ page }) => {
  const server = await startSubpathServer();
  try {
    await page.goto(server.url);
    await page.addStyleTag({ content: ':root { color-scheme: dark !important; }' });
    const dark = 'rgb(15, 23, 42)';
    const white = 'rgb(255, 255, 255)';

    for (const [mode, selector] of [
      ['Author', '.pmd-meta-field input'],
      ['Author', '.pmd-body-editor'],
      ['Raw Container', 'textarea.pmd-raw-view'],
    ] as const) {
      await page.getByRole('button', { name: mode }).click();
      const box = page.locator(selector).first();
      await expect(box).toHaveCSS('color', dark);
      await expect(box).toHaveCSS('background-color', white);
    }
  } finally {
    await server.close();
  }
});

test('the preview hides the file sections until asked', async ({ page }) => {
  const server = await startSubpathServer();
  try {
    await page.goto(server.url);
    await page.getByRole('button', { name: 'Basic Preview' }).click();
    const sections = page.getByRole('region', { name: 'PMD Container Sections' });

    await expect(page.getByText('Show file sections')).toBeVisible();
    await expect(sections).toBeHidden();
    await page.getByText('Show file sections').click();
    await expect(sections).toBeVisible();
    await page.getByText('Hide file sections').click();
    await expect(sections).toBeHidden();
  } finally {
    await server.close();
  }
});

test('form answers reach the exported file, and clearing a field removes its entry', async ({ page }) => {
  const server = await startSubpathServer();
  const exportText = async () => {
    const [download] = await Promise.all([
      page.waitForEvent('download'),
      page.getByRole('button', { name: 'Export .pmd' }).click(),
    ]);
    return fs.readFileSync(await download.path(), 'utf8');
  };
  try {
    await page.goto(server.url);
    await page.getByRole('button', { name: 'Raw Container' }).click();
    const before =
      '%PMD-0.1\n%PMD:meta\ntitle: T\n%PMD:body\nName: :field{name=full-name}\n\n:check{name=day-1} Day 1\n\n' +
      ':choice{name=lunch value=standard} Standard\n:choice{name=lunch value=none} None\n';
    await page.locator('textarea.pmd-raw-view').fill(`${before}%PMD:end\n`);
    await page.getByRole('button', { name: 'Basic Preview' }).click();

    const name = page.locator('.pmd-preview-host input[type=text]');
    await name.fill('Ada');
    await page.locator('.pmd-preview-host input[type=checkbox]').check();
    await page.locator('.pmd-preview-host input[type=radio]').nth(1).check();
    expect(await exportText()).toBe(`${before}%PMD:form\nfull-name: Ada\nday-1: yes\nlunch: none\n%PMD:end\n`);

    await name.fill('');
    expect(await exportText()).toBe(`${before}%PMD:form\nday-1: yes\nlunch: none\n%PMD:end\n`);

    await page.getByRole('button', { name: 'Author' }).click();
    await page.getByRole('button', { name: 'Basic Preview' }).click();
    await expect(page.locator('.pmd-preview-host input[type=checkbox]')).toBeChecked();
    await expect(page.locator('.pmd-preview-host input[type=radio]').nth(1)).toBeChecked();
  } finally {
    await server.close();
  }
});

const TABLE_DOC = (total: string, tax: string, totalFormula = 'sum(above)') =>
  `%PMD-0.1\n%PMD:meta\ntitle: T\n%PMD:body\n::: table\n:: column {name=item}\n:: column {name=net type=number decimals=2}\n` +
  `| Item | Net |\n|--|--:|\n| Paper | 54.00 |\n| Ink | 46.00 |\n| Total | ${total} | {name=total for=net is="${totalFormula}"}\n` +
  `| Tax | ${tax} | {name=tax for=net is="total * 0.1"}\n:::\n%PMD:end\n`;

test('Recalculate is offered only when it helps, and fixes chained totals', async ({ page }) => {
  const server = await startSubpathServer();
  const banner = page.locator('.pmd-recalculate-banner');
  const load = async (text: string) => {
    await page.getByRole('button', { name: 'Raw Container' }).click();
    await page.locator('textarea.pmd-raw-view').fill(text);
    await page.getByRole('button', { name: 'Basic Preview' }).click();
  };
  try {
    await page.goto(server.url);
    await load(TABLE_DOC('100.00', '10.00'));
    await expect(page.locator('.pmd-preview-host table')).toBeVisible();
    await expect(banner).toHaveCount(0);

    await load(TABLE_DOC('90.00', '9.00'));
    await expect(page.locator('.pmd-preview-host .pmd-table-errors')).toHaveCSS('color', 'rgb(140, 29, 24)');
    await page.getByRole('button', { name: 'Recalculate' }).click();
    await expect(banner).toHaveCount(0);
    await page.getByRole('button', { name: 'Raw Container' }).click();
    await expect(page.locator('textarea.pmd-raw-view')).toHaveValue(TABLE_DOC('100.00', '10.00'));

    const circular = TABLE_DOC('90.00', '10.00', 'tax + 1');
    await load(circular);
    await page.getByRole('button', { name: 'Recalculate' }).click();
    await expect(banner).toContainText('Nothing was changed');
    await page.getByRole('button', { name: 'Raw Container' }).click();
    await expect(page.locator('textarea.pmd-raw-view')).toHaveValue(circular);
  } finally {
    await server.close();
  }
});

test('the tour buttons switch each part and mistake on and off, and leave no trace', async ({ page }) => {
  const server = await startSubpathServer();
  const rawText = async () => {
    await page.getByRole('button', { name: 'Raw Container' }).click();
    const text = await page.locator('textarea.pmd-raw-view').inputValue();
    await page.getByRole('button', { name: 'Basic Preview' }).click();
    return text;
  };
  const press = (name: string) => page.getByRole('button', { name, exact: true }).click();
  const errors = page.locator('.pmd-preview-host .pmd-table-errors li, .pmd-preview-host .pmd-body-errors li');
  try {
    await page.goto(server.url);
    await expect(page.locator('.pmd-preview-host #order')).toBeVisible();
    await expect(errors).toHaveCount(0);
    const original = await rawText();

    for (const [name, code] of [
      ['Wrong total', 'wrong-value'],
      ['Missing cell', 'bad-table'],
      ['Unclosed :::', 'unclosed-directive'],
      ['Repeated field', 'bad-field'],
      ['Lost picture', 'unknown-asset'],
      ['HTML code', 'raw-html'],
    ] as const) {
      await press(name);
      await expect(errors).toHaveCount(1);
      await expect(errors).toContainText(code);
      await press(name);
      expect(await rawText()).toBe(original);
    }

    const parts = ['Picture', 'Table', 'Form', 'Style'];
    for (const name of parts) await press(name);
    await expect(errors).toHaveCount(0);
    await expect(page.locator('.pmd-preview-host #order')).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Wrong total' })).toBeDisabled();
    for (const name of [...parts].reverse()) await press(name);
    expect(await rawText()).toBe(original);

    await press('Wrong total');
    await press('Recalculate');
    await expect(page.getByRole('button', { name: 'Wrong total' })).toHaveAttribute('aria-pressed', 'false');
    expect(await rawText()).toBe(original);

    await press('Form');
    await press('Start over');
    expect(await rawText()).toBe(original);
  } finally {
    await server.close();
  }
});

test('Author underlines a bad line, explains it, and clears it once fixed', async ({ page }) => {
  const server = await startSubpathServer();
  const underlined = page.locator('.pmd-invalid-line');
  const problems = page.locator('.pmd-problem-list li');
  try {
    await page.goto(server.url);
    await page.getByRole('button', { name: 'Author' }).click();
    await expect(page.locator('.cm-content')).toBeVisible();
    await expect(underlined).toHaveCount(0);
    await expect(problems).toHaveCount(0);

    await page.getByRole('button', { name: 'Missing cell' }).click();
    await expect(underlined).toBeInViewport();
    await expect(underlined).toContainText('| Ink');
    await expect(problems).toHaveText([/^Line \d+: .*3 cells, but the table has 4 columns/]);
    await underlined.first().hover();
    await expect(page.locator('.pmd-problem-tooltip')).toContainText('3 cells');

    // Typing the price back in fixes it, and the tour button follows.
    await underlined.first().click();
    await page.keyboard.press('End');
    for (let i = 0; i < ' 60.00 |'.length; i += 1) await page.keyboard.press('ArrowLeft');
    await page.keyboard.type(' 30.00 |');
    await expect(underlined).toHaveCount(0);
    await expect(problems).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Missing cell' })).toHaveAttribute('aria-pressed', 'false');
  } finally {
    await server.close();
  }
});
