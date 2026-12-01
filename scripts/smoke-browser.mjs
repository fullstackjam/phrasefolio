import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, resolve } from 'node:path';
import { chromium } from 'playwright-core';

const PUBLIC_DIR = resolve('public');
const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
};

const SAMPLE_ENTRIES = [
  {
    id: 1,
    expression: 'follow through',
    seen_count: 4,
    known: false,
    scene_zh: '团队评审完重构方案后，强调不仅要定计划，还要持续跟进直到每个里程碑落地验收。',
    meaning_zh: '把事情坚持做到底；把承诺落到实处',
    usage_note: '常接 on + 名词（plan / commitment / promise），也可独立使用。在项目推进或反馈闭环语境中非常高频。',
    example: 'It is easy to announce a roadmap, but real engineering discipline is following through on the boring follow-up checks.',
    original_sentence: 'We need to follow through on the migration plan and verify every binding before shifting live traffic.',
    source: [
      'Claude Code · Code review https://claude.dev/blog/code-review-with-agents-long-example-slug',
      'Thorsten Ball · How I work with Agents https://thorstenball.com/blog/how-i-work-with-agents',
      'Cloudflare · Post-quantum privacy https://blog.cloudflare.com/post-quantum-future-of-web-privacy',
    ].join(' | '),
  },
  {
    id: 2,
    expression: 'double down',
    seen_count: 2,
    known: false,
    scene_zh: '在已有方向上继续加码投入。',
    meaning_zh: '加倍投入；更加坚持原有做法',
    usage_note: '常接 on，既可褒义表示坚定投入，也可贬义表示一意孤行。',
    example: 'They doubled down on automated smoke tests after the mobile layout regression.',
    original_sentence: 'Instead of rushing another patch, we decided to double down on verification.',
    source: 'The Story of Mel https://example.com/story-of-mel',
  },
  {
    id: 3,
    expression: 'iron out',
    seen_count: 1,
    known: false,
    scene_zh: '发布前逐个收口边界问题。',
    meaning_zh: '消除细节分歧或小毛病',
    usage_note: '常搭配 details / kinks / edge cases。',
    example: 'Let us iron out the remaining gesture edge cases before merging.',
    original_sentence: 'We ironed out the scrolling edge cases on compact screens.',
    source: '',
  },
];

function startFixtureServer() {
  const server = createServer(async (req, res) => {
    const url = new URL(req.url ?? '/', 'http://127.0.0.1');

    if (url.pathname === '/api/session') {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({
        access: true,
        principal: 'human',
        logout: 'https://phrasefolio.fullstackjam.com/cdn-cgi/access/logout',
      }));
      return;
    }

    if (url.pathname === '/api/entries') {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({
        entries: SAMPLE_ENTRIES,
        total: SAMPLE_ENTRIES.length,
        count: SAMPLE_ENTRIES.length,
        sources: [
          { value: 'Claude Code · Code review https://claude.dev/blog/code-review-with-agents-long-example-slug', title: 'C · Claude Code · Code review' },
        ],
      }));
      return;
    }

    if (url.pathname === '/favicon.ico') {
      res.writeHead(204).end();
      return;
    }

    const relPath = url.pathname === '/' ? 'index.html' : url.pathname.replace(/^\/+/, '');
    const filePath = resolve(PUBLIC_DIR, relPath);
    if (!filePath.startsWith(PUBLIC_DIR)) {
      res.writeHead(403).end();
      return;
    }

    try {
      const content = await readFile(filePath);
      const mime = MIME_TYPES[extname(filePath)] ?? 'application/octet-stream';
      res.writeHead(200, { 'content-type': mime });
      res.end(content);
    } catch {
      res.writeHead(404).end();
    }
  });

  return new Promise((resolveServer, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      resolveServer({
        url: `http://127.0.0.1:${port}/`,
        close: () => new Promise((done) => server.close(done)),
      });
    });
  });
}

async function launchBrowser() {
  const executablePath = process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH;
  if (executablePath) {
    return chromium.launch({ headless: true, executablePath });
  }
  try {
    return await chromium.launch({ headless: true, channel: 'chrome' });
  } catch (chromeError) {
    try {
      return await chromium.launch({ headless: true });
    } catch {
      throw new Error(
        `Could not launch Chrome/Chromium for smoke tests. Install Google Chrome or set PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH. (${chromeError.message})`,
      );
    }
  }
}

async function runViewportCheck(browser, baseUrl, { name, width, height, mobile }) {
  const context = await browser.newContext({
    viewport: { width, height },
    hasTouch: mobile,
    isMobile: mobile,
  });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (err) => errors.push(`pageerror: ${err.message}`));
  page.on('console', (msg) => {
    if (msg.type() === 'error') errors.push(`console.error: ${msg.text()}`);
  });

  try {
    await page.goto(baseUrl, { waitUntil: 'networkidle' });
    await page.waitForSelector('#notebook:not([hidden])');

    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    assert.ok(overflow <= 0, `[${name}] unexpected horizontal overflow: ${overflow}px`);

    if (mobile) {
      await page.waitForSelector('body.is-deck');
      const layout = await page.evaluate(() => {
        const dock = document.getElementById('deck-dock');
        const dockRect = dock.getBoundingClientRect();
        const slot = document.querySelector('[data-active-slot="true"]');
        const body = slot.querySelector('.entry-body');
        const details = slot.querySelector('.entry-sources');
        const mark = slot.querySelector('.mark');
        return {
          dockHidden: dock.hidden,
          dockTop: dockRect.top,
          dockBottom: dockRect.bottom,
          dockHeight: dockRect.height,
          bodyOverflowY: getComputedStyle(body).overflowY,
          bodyInnerScrollDelta: body.scrollHeight - body.clientHeight,
          slotOverflowY: getComputedStyle(slot).overflowY,
          detailsOpen: details.open,
          summaryText: details.querySelector('summary').textContent,
          markHeight: mark.getBoundingClientRect().height,
        };
      });

      assert.equal(layout.dockHidden, false, `[${name}] deck dock should be visible`);
      assert.ok(layout.dockHeight > 0 && layout.dockBottom <= height + 1, `[${name}] deck dock outside viewport: bottom=${layout.dockBottom}, height=${height}`);
      assert.equal(layout.bodyOverflowY, 'visible', `[${name}] .entry-body should not be a nested scroller`);
      assert.ok(layout.bodyInnerScrollDelta <= 2, `[${name}] .entry-body unexpectedly clipped/scrolling: delta=${layout.bodyInnerScrollDelta}`);
      assert.equal(layout.slotOverflowY, 'auto', `[${name}] .deck-slot should own vertical scrolling`);
      assert.equal(layout.detailsOpen, false, `[${name}] sources details should start collapsed`);
      assert.equal(layout.summaryText, '来源 (3)', `[${name}] unexpected source summary`);
      assert.ok(layout.markHeight > 0, `[${name}] mark button must render`);

      // Expand sources summary and verify links become visible while dock stays pinned
      await page.click('[data-active-slot="true"] .entry-sources summary');
      const expanded = await page.evaluate(() => {
        const slot = document.querySelector('[data-active-slot="true"]');
        const details = slot.querySelector('.entry-sources');
        const links = [...details.querySelectorAll('a')].map((a) => a.getBoundingClientRect().height);
        const dockBottom = document.getElementById('deck-dock').getBoundingClientRect().bottom;
        return { open: details.open, linkHeights: links, dockBottom };
      });
      assert.equal(expanded.open, true, `[${name}] sources details should open on click`);
      assert.equal(expanded.linkHeights.length, 3, `[${name}] expected 3 source links`);
      assert.ok(expanded.linkHeights.every((h) => h > 0), `[${name}] all source links should have visible height`);
      assert.ok(expanded.dockBottom <= height + 1, `[${name}] deck dock pushed out of viewport after expanding sources`);

      // Navigate with real CSS transition and verify card 2 becomes active
      await page.click('#deck-next');
      await page.waitForFunction(() => document.getElementById('deck-counter')?.textContent === '2 / 3');
      const secondTitle = await page.textContent('[data-active-slot="true"] h2');
      assert.equal(secondTitle, 'double down', `[${name}] next button should advance to card 2`);

      // Real touch swipe starting on a card descendant (verifies implicit capture transfer)
      const swipeStart = await page.locator('[data-active-slot="true"] .scene p').boundingBox();
      assert.ok(swipeStart, `[${name}] expected visible card text to start touch swipe`);
      const cdp = await context.newCDPSession(page);
      const startX = Math.round(swipeStart.x + swipeStart.width * 0.8);
      const startY = Math.round(swipeStart.y + swipeStart.height * 0.5);
      await cdp.send('Input.dispatchTouchEvent', {
        type: 'touchStart',
        touchPoints: [{ x: startX, y: startY, id: 1 }],
      });
      for (const offset of [20, 60, 120, 180]) {
        await cdp.send('Input.dispatchTouchEvent', {
          type: 'touchMove',
          touchPoints: [{ x: Math.max(10, startX - offset), y: startY, id: 1 }],
        });
      }
      await cdp.send('Input.dispatchTouchEvent', {
        type: 'touchEnd',
        touchPoints: [],
      });
      await page.waitForFunction(
        () => document.getElementById('deck-counter')?.textContent === '3 / 3',
        undefined,
        { timeout: 3000 },
      );
      const thirdTitle = await page.textContent('[data-active-slot="true"] h2');
      assert.equal(thirdTitle, 'iron out', `[${name}] touch swipe from card descendant should advance to card 3`);

      // Open/close filter sheet and toggle list/card view
      await page.click('#toggle-filters');
      await page.waitForSelector('body.is-filters-open');
      await page.click('#close-filters');
      await page.waitForFunction(() => !document.body.classList.contains('is-filters-open'));

      await page.click('#toggle-view');
      await page.waitForFunction(() => !document.body.classList.contains('is-deck'));
      const listCount = await page.locator('#entries > article.entry').count();
      assert.equal(listCount, 3, `[${name}] list view should show all 3 cards`);

      await page.click('#toggle-view');
      await page.waitForSelector('body.is-deck');
      const restoredCounter = await page.textContent('#deck-counter');
      assert.equal(restoredCounter, '3 / 3', `[${name}] switching back to deck should preserve active card`);
    } else {
      const desktop = await page.evaluate(() => ({
        isDeck: document.body.classList.contains('is-deck'),
        dockHidden: document.getElementById('deck-dock').hidden,
        toggleViewHidden: document.getElementById('toggle-view').hidden,
        toggleFiltersHidden: document.getElementById('toggle-filters').hidden,
        cardCount: document.querySelectorAll('#entries > article.entry').length,
        firstDetailsOpen: document.querySelector('#entries article.entry .entry-sources').open,
      }));
      assert.equal(desktop.isDeck, false, `[${name}] desktop must not enter deck mode`);
      assert.equal(desktop.dockHidden, true, `[${name}] deck dock must stay hidden on desktop`);
      assert.equal(desktop.toggleViewHidden, true, `[${name}] view toggle must stay hidden on desktop`);
      assert.equal(desktop.toggleFiltersHidden, true, `[${name}] filter toggle must stay hidden on desktop`);
      assert.equal(desktop.cardCount, 3, `[${name}] desktop should render all 3 entries`);
      assert.equal(desktop.firstDetailsOpen, false, `[${name}] desktop sources should start collapsed`);

      await page.click('#entries article.entry:first-child .entry-sources summary');
      const open = await page.evaluate(() => document.querySelector('#entries article.entry .entry-sources').open);
      assert.equal(open, true, `[${name}] desktop sources should expand on click`);
    }

    assert.deepEqual(errors, [], `[${name}] unexpected browser errors: ${errors.join('; ')}`);
    console.log(`✓ smoke [${name}] (${width}x${height})`);
  } finally {
    await context.close();
  }
}

const server = await startFixtureServer();
let browser;
try {
  browser = await launchBrowser();
  await runViewportCheck(browser, server.url, { name: 'mobile-standard', width: 390, height: 844, mobile: true });
  await runViewportCheck(browser, server.url, { name: 'mobile-compact', width: 390, height: 667, mobile: true });
  await runViewportCheck(browser, server.url, { name: 'desktop-list', width: 1100, height: 800, mobile: false });
} finally {
  await browser?.close();
  await server.close();
}
