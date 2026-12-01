/**
 * @vitest-environment happy-dom
 * @vitest-environment-options {"url":"https://phrasefolio.fullstackjam.com/"}
 */

import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it, vi } from 'vitest';

const html = readFileSync('public/index.html', 'utf8')
  .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, '')
  .replace(/<link\b[^>]*>/gi, '');
const TOKEN_KEY = 'jam-notebook-access';
const logoutUrl = 'https://phrasefolio.fullstackjam.com/cdn-cgi/access/logout';
const entries = {
  entries: [{
    id: 1,
    expression: 'follow through',
    seen_count: 2,
    known: false,
    scene_zh: '跟进工作中的迁移计划。',
    meaning_zh: '把事情做到底',
    usage_note: '',
    example: 'I will follow through.',
    original_sentence: 'We need to follow through on the plan.',
    source: '',
  }],
  total: 1,
  count: 1,
  sources: [],
};

function jsonResponse(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

async function boot(handler, { token = '', mobile = false } = {}) {
  vi.resetModules();
  window.happyDOM?.setURL('https://phrasefolio.fullstackjam.com/');
  document.open();
  document.write(html);
  document.close();
  sessionStorage.clear();
  if (token) sessionStorage.setItem(TOKEN_KEY, token);
  const assigned = [];
  vi.spyOn(location, 'assign').mockImplementation((url) => {
    assigned.push(String(url));
  });
  vi.stubGlobal('matchMedia', vi.fn((query) => ({
    matches: query === '(max-width: 640px)' ? mobile : false,
    media: query,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  })));
  const fetchMock = vi.fn(async (input, init) => handler(String(input), init ?? {}));
  vi.stubGlobal('fetch', fetchMock);
  const app = await import('../public/app.js');
  await app.ready;
  return { assigned, fetchMock };
}

function requestUrl(input) {
  return String(input);
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('human app in Access mode', () => {
  it('loads and reloads without a token prompt or bearer', async () => {
    const first = await boot(async (input, init) => {
      if (requestUrl(input).includes('/api/session')) {
        return jsonResponse({ access: true, principal: 'human', logout: logoutUrl });
      }
      expect(init.headers.Authorization).toBeUndefined();
      expect(init.credentials).toBe('same-origin');
      return jsonResponse(entries);
    }, { token: 'leftover-bearer' });
    expect(document.getElementById('login-form')).toBeNull();
    expect(document.getElementById('token')).toBeNull();
    expect(document.getElementById('status').hidden).toBe(true);
    expect(document.getElementById('notebook').hidden).toBe(false);
    expect(document.getElementById('entries').textContent).toContain('follow through');
    expect(document.getElementById('sort').value).toBe('seen');
    expect(sessionStorage.getItem(TOKEN_KEY)).toBeNull();
    expect(first.assigned).toEqual([]);
    expect(first.fetchMock.mock.calls.some(([, init]) => init.headers?.Authorization)).toBe(false);

    const second = await boot(async (input) => {
      if (requestUrl(input).includes('/api/session')) {
        return jsonResponse({ access: true, principal: 'human', logout: logoutUrl });
      }
      return jsonResponse(entries);
    });
    expect(sessionStorage.getItem(TOKEN_KEY)).toBeNull();
    expect(document.getElementById('login-form')).toBeNull();
    expect(document.getElementById('notebook').hidden).toBe(false);
    expect(second.assigned).toEqual([]);
  });

  it('logs out through the Access logout URL and ignores an off-site logout URL', async () => {
    const allowed = await boot(async (input) => {
      if (requestUrl(input).includes('/api/session')) return jsonResponse({ access: true, logout: logoutUrl });
      return jsonResponse(entries);
    });
    document.getElementById('lock').click();
    expect(allowed.assigned).toEqual([logoutUrl]);

    const hostile = await boot(async (input) => {
      if (requestUrl(input).includes('/api/session')) {
        return jsonResponse({ access: true, logout: 'https://evil.example/cdn-cgi/access/logout' });
      }
      return jsonResponse(entries);
    });
    document.getElementById('lock').click();
    expect(hostile.assigned).toEqual([logoutUrl]);
  });

  it('keeps the page in place when entries fail with 503 or the network', async () => {
    const unavailable = await boot(async (input) => {
      if (requestUrl(input).includes('/api/session')) return jsonResponse({ access: true, logout: logoutUrl });
      return jsonResponse({ error: '访问校验暂时不可用，请稍后重试' }, 503);
    }, { token: 'leftover-bearer' });
    expect(unavailable.assigned).toEqual([]);
    expect(document.getElementById('login-form')).toBeNull();
    expect(document.getElementById('status-error').hidden).toBe(false);
    expect(sessionStorage.getItem(TOKEN_KEY)).toBeNull();
    expect(location.pathname).not.toBe('/cdn-cgi/access/logout');

    const offline = await boot(async (input) => {
      if (requestUrl(input).includes('/api/session')) return jsonResponse({ access: true, logout: logoutUrl });
      throw new TypeError('Failed to fetch');
    }, { token: 'leftover-bearer' });
    expect(offline.assigned).toEqual([]);
    expect(document.getElementById('status').hidden).toBe(false);
    expect(sessionStorage.getItem(TOKEN_KEY)).toBeNull();
    expect(location.pathname).not.toBe('/cdn-cgi/access/logout');
  });
});

describe('auth is not cleared by an outage', () => {
  it('shows a retryable error when the session request fails and does not log out', async () => {
    const offline = await boot(async () => {
      throw new TypeError('Failed to fetch');
    }, { token: 'stored-token' });
    expect(sessionStorage.getItem(TOKEN_KEY)).toBeNull();
    expect(document.getElementById('status').hidden).toBe(false);
    expect(document.getElementById('notebook').hidden).toBe(true);
    expect(offline.assigned).toEqual([]);

    const unavailable = await boot(async () => jsonResponse({ error: '访问校验暂时不可用，请稍后重试' }, 503), {
      token: 'stored-token',
    });
    expect(sessionStorage.getItem(TOKEN_KEY)).toBeNull();
    expect(document.getElementById('status-error').hidden).toBe(false);
    expect(unavailable.assigned).toEqual([]);
    expect(unavailable.fetchMock.mock.calls.some(([, init]) => init.headers?.Authorization)).toBe(false);
  });

  it('follows an Access login redirect without offering a token form', async () => {
    const login = `${'https://fullstackjam.cloudflareaccess.com'}/cdn-cgi/access/login/phrasefolio.fullstackjam.com?kid=abc&redirect_url=%2F`;
    const loaded = await boot(async () => jsonResponse({ error: '需要通过 Cloudflare Access 登录', login }, 401));
    expect(loaded.assigned).toEqual([login]);
    expect(document.getElementById('login-form')).toBeNull();
    expect(document.getElementById('token')).toBeNull();
  });
});

describe('mobile swipe card deck', () => {
  const sampleEntries = [
    {
      id: 1,
      expression: 'follow through',
      seen_count: 3,
      known: false,
      scene_zh: '跟进工作中的迁移计划。',
      meaning_zh: '把事情做到底',
      usage_note: '常接 on。',
      example: 'I will follow through.',
      original_sentence: 'We need to follow through on the plan.',
      source: '',
    },
    {
      id: 2,
      expression: 'double down',
      seen_count: 2,
      known: false,
      scene_zh: '坚持原有投入并加码。',
      meaning_zh: '加倍投入',
      usage_note: '常接 on。',
      example: 'They doubled down on mobile UX.',
      original_sentence: 'We decided to double down on quality.',
      source: '',
    },
    {
      id: 3,
      expression: 'iron out',
      seen_count: 1,
      known: false,
      scene_zh: '上线前消除细节问题。',
      meaning_zh: '解决细节问题',
      usage_note: '',
      example: 'Let us iron out the remaining bugs.',
      original_sentence: 'We ironed out the edge cases.',
      source: '',
    },
  ];

  function activeTitle() {
    return document.querySelector('[data-active-slot="true"] h2')?.textContent;
  }

  function swipe(element, { startX, endX, startY = 200, endY = 200 }) {
    const EventCtor = globalThis.PointerEvent ?? MouseEvent;
    element.dispatchEvent(new EventCtor('pointerdown', {
      bubbles: true, clientX: startX, clientY: startY, pointerId: 1, pointerType: 'touch',
    }));
    element.dispatchEvent(new EventCtor('pointermove', {
      bubbles: true, clientX: endX, clientY: endY, pointerId: 1, pointerType: 'touch',
    }));
    element.dispatchEvent(new EventCtor('pointerup', {
      bubbles: true, clientX: endX, clientY: endY, pointerId: 1, pointerType: 'touch',
    }));
  }

  it('defaults to full-screen card deck on mobile and navigates via swipe, buttons, and keys', async () => {
    await boot(async (input) => {
      if (requestUrl(input).includes('/api/session')) {
        return jsonResponse({ access: true, principal: 'human', logout: logoutUrl });
      }
      return jsonResponse({ entries: sampleEntries, total: 3, count: 3, sources: [] });
    }, { mobile: true });

    expect(document.body.classList.contains('is-deck')).toBe(true);
    expect(document.getElementById('deck-dock').hidden).toBe(false);
    expect(document.getElementById('toggle-view').hidden).toBe(false);
    expect(document.getElementById('toggle-view').textContent).toBe('列表');
    expect(document.getElementById('toggle-filters').hidden).toBe(false);
    expect(document.getElementById('deck-counter').textContent).toBe('1 / 3');
    expect(document.getElementById('deck-prev').disabled).toBe(true);
    expect(document.getElementById('deck-next').disabled).toBe(false);
    expect(activeTitle()).toBe('follow through');

    const entriesEl = document.getElementById('entries');

    // Vertical scroll gesture should not change card
    swipe(entriesEl, { startX: 200, endX: 195, startY: 320, endY: 140 });
    expect(activeTitle()).toBe('follow through');

    // Swipe right on first card stays on first card
    swipe(entriesEl, { startX: 80, endX: 260 });
    expect(activeTitle()).toBe('follow through');

    // Swipe left advances to next card
    swipe(entriesEl, { startX: 280, endX: 120 });
    expect(activeTitle()).toBe('double down');
    expect(document.getElementById('deck-counter').textContent).toBe('2 / 3');
    expect(document.getElementById('deck-prev').disabled).toBe(false);

    // Next button advances to last card
    document.getElementById('deck-next').click();
    expect(activeTitle()).toBe('iron out');
    expect(document.getElementById('deck-counter').textContent).toBe('3 / 3');
    expect(document.getElementById('deck-next').disabled).toBe(true);

    // Swipe right goes back to previous card
    swipe(entriesEl, { startX: 100, endX: 260 });
    expect(activeTitle()).toBe('double down');

    // Keyboard ArrowLeft goes to first card
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true }));
    expect(activeTitle()).toBe('follow through');
  });

  it('toggles between card deck and list view and opens collapsible filters on mobile', async () => {
    await boot(async (input) => {
      if (requestUrl(input).includes('/api/session')) {
        return jsonResponse({ access: true, principal: 'human', logout: logoutUrl });
      }
      return jsonResponse({ entries: sampleEntries, total: 3, count: 3, sources: [] });
    }, { mobile: true });

    // Open and close mobile filter sheet
    document.getElementById('toggle-filters').click();
    expect(document.body.classList.contains('is-filters-open')).toBe(true);
    expect(document.getElementById('controls-backdrop').hidden).toBe(false);
    document.getElementById('close-filters').click();
    expect(document.body.classList.contains('is-filters-open')).toBe(false);

    // Switch to list view
    document.getElementById('toggle-view').click();
    expect(document.body.classList.contains('is-deck')).toBe(false);
    expect(document.getElementById('deck-dock').hidden).toBe(true);
    expect(document.getElementById('toggle-filters').hidden).toBe(true);
    expect(document.getElementById('toggle-view').textContent).toBe('卡片');
    expect(document.querySelectorAll('#entries > article.entry')).toHaveLength(3);

    // Switch back to card view
    document.getElementById('toggle-view').click();
    expect(document.body.classList.contains('is-deck')).toBe(true);
    expect(document.getElementById('deck-dock').hidden).toBe(false);
    expect(activeTitle()).toBe('follow through');
  });

  it('advances smoothly on mark known and returns to the undone card on undo', async () => {
    const store = sampleEntries.map((item) => ({ ...item }));
    await boot(async (input, init) => {
      const url = requestUrl(input);
      if (url.includes('/api/session')) {
        return jsonResponse({ access: true, principal: 'human', logout: logoutUrl });
      }
      const match = url.match(/\/api\/entries\/(\d+)\/known/);
      if (match) {
        const id = Number(match[1]);
        const body = JSON.parse(init.body);
        const item = store.find((entry) => entry.id === id);
        item.known = body.known;
        return jsonResponse(item);
      }
      const listItems = url.includes('known=false') ? store.filter((entry) => !entry.known) : store;
      return jsonResponse({ entries: listItems, total: store.length, count: listItems.length, sources: [] });
    }, { mobile: true });

    // Move to second card and mark known
    document.getElementById('deck-next').click();
    expect(activeTitle()).toBe('double down');
    document.querySelector('[data-active-slot="true"] .mark').click();
    await vi.waitFor(() => {
      expect(activeTitle()).toBe('iron out');
      expect(document.getElementById('deck-counter').textContent).toBe('2 / 2');
      expect(document.getElementById('undo').hidden).toBe(false);
    });

    // Undo should restore "double down" and focus it
    document.getElementById('undo').click();
    await vi.waitFor(() => {
      expect(activeTitle()).toBe('double down');
      expect(document.getElementById('deck-counter').textContent).toBe('2 / 3');
    });
  });

  it('recovers swipe handling when pointerup happens outside the deck container', async () => {
    await boot(async (input) => {
      if (requestUrl(input).includes('/api/session')) {
        return jsonResponse({ access: true, principal: 'human', logout: logoutUrl });
      }
      return jsonResponse({ entries: sampleEntries, total: 3, count: 3, sources: [] });
    }, { mobile: true });

    const entriesEl = document.getElementById('entries');
    const EventCtor = globalThis.PointerEvent ?? MouseEvent;

    // Start inside deck, move vertically into scroll mode (no pointer capture), release on window outside #entries
    entriesEl.dispatchEvent(new EventCtor('pointerdown', {
      bubbles: true, clientX: 200, clientY: 300, pointerId: 1, pointerType: 'mouse', button: 0,
    }));
    entriesEl.dispatchEvent(new EventCtor('pointermove', {
      bubbles: true, clientX: 198, clientY: 220, pointerId: 1, pointerType: 'mouse',
    }));
    window.dispatchEvent(new EventCtor('pointerup', {
      bubbles: true, clientX: 198, clientY: 220, pointerId: 1, pointerType: 'mouse',
    }));

    // Subsequent horizontal swipe must still work
    swipe(entriesEl, { startX: 280, endX: 120 });
    expect(activeTitle()).toBe('double down');
  });

  it('resets drag state when pointer capture is lost mid-swipe', async () => {
    await boot(async (input) => {
      if (requestUrl(input).includes('/api/session')) {
        return jsonResponse({ access: true, principal: 'human', logout: logoutUrl });
      }
      return jsonResponse({ entries: sampleEntries, total: 3, count: 3, sources: [] });
    }, { mobile: true });

    const entriesEl = document.getElementById('entries');
    const EventCtor = globalThis.PointerEvent ?? MouseEvent;

    entriesEl.dispatchEvent(new EventCtor('pointerdown', {
      bubbles: true, clientX: 280, clientY: 200, pointerId: 1, pointerType: 'touch',
    }));
    entriesEl.dispatchEvent(new EventCtor('pointermove', {
      bubbles: true, clientX: 180, clientY: 200, pointerId: 1, pointerType: 'touch',
    }));
    expect(entriesEl.classList.contains('is-dragging')).toBe(true);

    const lost = new Event('lostpointercapture', { bubbles: true });
    Object.defineProperty(lost, 'pointerId', { value: 1 });
    entriesEl.dispatchEvent(lost);

    expect(entriesEl.classList.contains('is-dragging')).toBe(false);
    expect(activeTitle()).toBe('follow through');

    // Subsequent swipe must still work
    swipe(entriesEl, { startX: 280, endX: 120 });
    expect(activeTitle()).toBe('double down');
  });

  it('ignores bubbling lostpointercapture from card descendants during touch swipe', async () => {
    await boot(async (input) => {
      if (requestUrl(input).includes('/api/session')) {
        return jsonResponse({ access: true, principal: 'human', logout: logoutUrl });
      }
      return jsonResponse({ entries: sampleEntries, total: 3, count: 3, sources: [] });
    }, { mobile: true });

    const entriesEl = document.getElementById('entries');
    const descendant = entriesEl.querySelector('[data-active-slot="true"] h2');
    const EventCtor = globalThis.PointerEvent ?? MouseEvent;

    // Touch start on a card descendant (implicit pointer capture target on touch devices)
    descendant.dispatchEvent(new EventCtor('pointerdown', {
      bubbles: true, clientX: 280, clientY: 200, pointerId: 1, pointerType: 'touch',
    }));
    // Horizontal move transfers capture to #entries, causing descendant to emit bubbling lostpointercapture
    descendant.dispatchEvent(new EventCtor('pointermove', {
      bubbles: true, clientX: 220, clientY: 200, pointerId: 1, pointerType: 'touch',
    }));
    const transferLost = new Event('lostpointercapture', { bubbles: true });
    Object.defineProperty(transferLost, 'pointerId', { value: 1 });
    descendant.dispatchEvent(transferLost);

    expect(entriesEl.classList.contains('is-dragging')).toBe(true);

    // Continuing swipe and releasing must still advance to next card
    entriesEl.dispatchEvent(new EventCtor('pointermove', {
      bubbles: true, clientX: 120, clientY: 200, pointerId: 1, pointerType: 'touch',
    }));
    window.dispatchEvent(new EventCtor('pointerup', {
      bubbles: true, clientX: 120, clientY: 200, pointerId: 1, pointerType: 'touch',
    }));
    expect(activeTitle()).toBe('double down');
  });

  it('clears pending undo focus when the undo request fails', async () => {
    const store = sampleEntries.map((item) => ({ ...item }));
    let failNextUndo = false;
    let prependExtra = false;
    const extraEntry = {
      id: 4,
      expression: 'circle back',
      seen_count: 5,
      known: false,
      scene_zh: '稍后再回来讨论。',
      meaning_zh: '回头再聊',
      usage_note: '',
      example: 'Let us circle back tomorrow.',
      original_sentence: 'We can circle back after launch.',
      source: '',
    };

    await boot(async (input, init) => {
      const url = requestUrl(input);
      if (url.includes('/api/session')) {
        return jsonResponse({ access: true, principal: 'human', logout: logoutUrl });
      }
      const match = url.match(/\/api\/entries\/(\d+)\/known/);
      if (match) {
        const id = Number(match[1]);
        const body = JSON.parse(init.body);
        if (!body.known && failNextUndo) {
          failNextUndo = false;
          prependExtra = true;
          return jsonResponse({ error: '服务暂时不可用' }, 503);
        }
        const item = store.find((entry) => entry.id === id);
        item.known = body.known;
        return jsonResponse(item);
      }
      const base = prependExtra ? [extraEntry, ...store] : store;
      const listItems = url.includes('known=false') ? base.filter((entry) => !entry.known) : base;
      return jsonResponse({ entries: listItems, total: base.length, count: listItems.length, sources: [] });
    }, { mobile: true });

    // Move to second card ("double down") and mark it known -> active becomes "iron out"
    document.getElementById('deck-next').click();
    expect(activeTitle()).toBe('double down');
    document.querySelector('[data-active-slot="true"] .mark').click();
    await vi.waitFor(() => {
      expect(activeTitle()).toBe('iron out');
      expect(document.getElementById('undo').hidden).toBe(false);
    });

    // Fail the undo; refresh returns a prepended entry shifting "iron out" from index 1 to index 2.
    // Because pendingFocusEntryId must be cleared on failure, active card stays on "iron out".
    failNextUndo = true;
    document.getElementById('undo').click();
    await vi.waitFor(() => {
      expect(document.getElementById('notice-text').textContent).toBe('标记保存失败，请重试。');
      expect(document.getElementById('deck-counter').textContent).toBe('3 / 3');
    });
    expect(activeTitle()).toBe('iron out');
  });

  it('animates deck transitions when viewport has width and handles interruption and snap-back', async () => {
    await boot(async (input) => {
      if (requestUrl(input).includes('/api/session')) {
        return jsonResponse({ access: true, principal: 'human', logout: logoutUrl });
      }
      return jsonResponse({ entries: sampleEntries, total: 3, count: 3, sources: [] });
    }, { mobile: true });

    const entriesEl = document.getElementById('entries');
    Object.defineProperty(entriesEl, 'clientWidth', { value: 390, configurable: true });

    const finishTransition = () => {
      const track = entriesEl.querySelector('.deck-track');
      const event = new Event('transitionend', { bubbles: true });
      Object.defineProperty(event, 'propertyName', { value: 'transform' });
      track.dispatchEvent(event);
    };

    // Next starts CSS transform transition instead of jumping immediately
    document.getElementById('deck-next').click();
    const firstTrack = entriesEl.querySelector('.deck-track');
    expect(firstTrack.classList.contains('is-animating')).toBe(true);
    expect(firstTrack.style.transform).toBe('translate3d(-200%, 0, 0)');
    expect(activeTitle()).toBe('follow through');

    // Completing transition advances to card 2
    finishTransition();
    expect(activeTitle()).toBe('double down');
    expect(document.getElementById('deck-counter').textContent).toBe('2 / 3');

    // Rapid interruption: start going to card 3, then press prev mid-transition
    document.getElementById('deck-next').click();
    expect(entriesEl.querySelector('.deck-track').style.transform).toBe('translate3d(-200%, 0, 0)');
    document.getElementById('deck-prev').click();
    expect(entriesEl.querySelector('.deck-track').style.transform).toBe('translate3d(0%, 0, 0)');
    finishTransition();
    expect(activeTitle()).toBe('double down');

    // Slow short drag below threshold snaps back to current card
    let now = 1000;
    vi.spyOn(performance, 'now').mockImplementation(() => now);
    const EventCtor = globalThis.PointerEvent ?? MouseEvent;
    entriesEl.dispatchEvent(new EventCtor('pointerdown', {
      bubbles: true, clientX: 250, clientY: 200, pointerId: 2, pointerType: 'touch',
    }));
    now = 1500;
    entriesEl.dispatchEvent(new EventCtor('pointermove', {
      bubbles: true, clientX: 220, clientY: 200, pointerId: 2, pointerType: 'touch',
    }));
    entriesEl.dispatchEvent(new EventCtor('pointerup', {
      bubbles: true, clientX: 220, clientY: 200, pointerId: 2, pointerType: 'touch',
    }));
    expect(entriesEl.querySelector('.deck-track').style.transform).toBe('translate3d(-100%, 0, 0)');
    finishTransition();
    expect(activeTitle()).toBe('double down');

    // Cancelled large drag also snaps back without advancing
    entriesEl.dispatchEvent(new EventCtor('pointerdown', {
      bubbles: true, clientX: 300, clientY: 200, pointerId: 3, pointerType: 'touch',
    }));
    entriesEl.dispatchEvent(new EventCtor('pointermove', {
      bubbles: true, clientX: 100, clientY: 200, pointerId: 3, pointerType: 'touch',
    }));
    entriesEl.dispatchEvent(new EventCtor('pointercancel', {
      bubbles: true, clientX: 100, clientY: 200, pointerId: 3, pointerType: 'touch',
    }));
    expect(entriesEl.querySelector('.deck-track').style.transform).toBe('translate3d(-100%, 0, 0)');
    finishTransition();
    expect(activeTitle()).toBe('double down');
  });

  it('collapses sources after the word content and keeps the mark button', async () => {
    const sourced = {
      ...sampleEntries[0],
      source: 'Claude Code https://claude.dev/blog/code-review | Thorsten Ball https://example.com/agents | The Story of Mel https://example.com/mel',
    };
    await boot(async (input) => {
      if (requestUrl(input).includes('/api/session')) {
        return jsonResponse({ access: true, principal: 'human', logout: logoutUrl });
      }
      return jsonResponse({ entries: [sourced, sampleEntries[1]], total: 2, count: 2, sources: [] });
    }, { mobile: true });

    const card = document.querySelector('[data-active-slot="true"] .entry');
    const details = card.querySelector('.entry-sources');
    const body = card.querySelector('.entry-body');
    expect(details.tagName).toBe('DETAILS');
    expect(details.open).toBe(false);
    expect(details.hidden).toBe(false);
    expect(body.contains(details)).toBe(true);
    expect(details.querySelector('summary').textContent).toBe('来源 (3)');
    expect(details.querySelectorAll('a')).toHaveLength(3);
    expect(card.querySelector('.entry-footer .entry-source')).toBeNull();
    expect(card.querySelector('.mark').textContent).toBe('已认识');
    expect(card.querySelector('.speech').textContent).toContain('美音');

    document.getElementById('deck-next').click();
    const emptySources = document.querySelector('[data-active-slot="true"] .entry-sources');
    expect(emptySources.hidden).toBe(true);
  });

  it('keeps desktop in standard list mode', async () => {
    await boot(async (input) => {
      if (requestUrl(input).includes('/api/session')) {
        return jsonResponse({ access: true, principal: 'human', logout: logoutUrl });
      }
      return jsonResponse({ entries: sampleEntries, total: 3, count: 3, sources: [] });
    }, { mobile: false });

    expect(document.body.classList.contains('is-deck')).toBe(false);
    expect(document.getElementById('deck-dock').hidden).toBe(true);
    expect(document.getElementById('toggle-view').hidden).toBe(true);
    expect(document.getElementById('toggle-filters').hidden).toBe(true);
    expect(document.querySelectorAll('#entries > article.entry')).toHaveLength(3);
  });
});
