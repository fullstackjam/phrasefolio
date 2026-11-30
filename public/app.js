import { splitSources } from './sources.js';
import { speakExpression } from './speech.js';

const $ = (id) => document.getElementById(id);
const search = $('search');
const source = $('source');
const sort = $('sort');
const hideKnown = $('hide-known');
const list = $('entries');
const template = $('entry-template');
const PAGE_SIZE = 24;
const ACCESS_ISSUER = 'https://fullstackjam.cloudflareaccess.com';
const MOBILE_MEDIA = '(max-width: 640px)';
const mobileQuery = globalThis.matchMedia?.(MOBILE_MEDIA);
const reducedMotionQuery = globalThis.matchMedia?.('(prefers-reduced-motion: reduce)');
const markRequests = new Map();
let logoutUrl = '';
let loaded;
let listRequest;
let searchTimer;
let noticeTimer;
let undoEntry;
let limit = PAGE_SIZE;
let mobileView = 'deck';
let filtersOpen = false;
let deckIndex = 0;
let activeEntryId;
let pendingFocusEntryId;
let currentEntries = [];
let deckTrack;
let deckAnimation;
let gesture;
let suppressClickUntil = 0;

function allowedAccessUrl(value) {
  let url;
  try {
    url = new URL(value, location.origin);
  } catch {
    return '';
  }
  if (url.username || url.password) return '';
  const appLogout = url.origin === location.origin && url.pathname === '/cdn-cgi/access/logout';
  const teamLogout = url.origin === ACCESS_ISSUER && url.pathname === '/cdn-cgi/access/logout';
  const teamLogin = url.origin === ACCESS_ISSUER
    && url.pathname === '/cdn-cgi/access/login/phrasefolio.fullstackjam.com';
  return appLogout || teamLogout || teamLogin ? url.toString() : '';
}

function navigate(value) {
  const target = allowedAccessUrl(value);
  if (target) location.assign(target);
}

async function api(path, { data, signal } = {}) {
  const headers = { Accept: 'application/json' };
  if (data !== undefined) headers['Content-Type'] = 'application/json';
  const response = await fetch('/api' + path, {
    cache: 'no-store',
    credentials: 'same-origin',
    redirect: 'manual',
    headers,
    signal,
    method: data === undefined ? 'GET' : 'POST',
    body: data === undefined ? undefined : JSON.stringify(data),
  });
  if (response.type === 'opaqueredirect') {
    const error = new Error('需要通过 Cloudflare Access 登录');
    error.status = 401;
    error.redirected = true;
    throw error;
  }
  const result = await response.json().catch(() => ({}));
  if (!response.ok) {
    const error = new Error(typeof result.error === 'string' ? result.error : '笔记暂时不可用，请稍后重试');
    error.status = response.status;
    error.login = result.login;
    throw error;
  }
  return result;
}

function isMobileViewport() {
  return Boolean(mobileQuery?.matches);
}

function isDeckMode() {
  return isMobileViewport() && mobileView === 'deck' && !$('notebook').hidden;
}

function hasActiveFilters() {
  return Boolean(search.value || source.value || sort.value !== 'seen' || !hideKnown.checked);
}

function setFiltersOpen(open) {
  filtersOpen = Boolean(open) && isDeckMode();
  document.body.classList.toggle('is-filters-open', filtersOpen);
  $('controls-backdrop').hidden = !filtersOpen;
  $('toggle-filters').setAttribute('aria-expanded', String(filtersOpen));
}

function syncChrome() {
  const notebookVisible = !$('notebook').hidden;
  const mobile = isMobileViewport() && notebookVisible;
  const deck = isDeckMode();
  document.body.classList.toggle('is-deck', deck);
  const toggleView = $('toggle-view');
  toggleView.hidden = !mobile;
  toggleView.textContent = deck ? '列表' : '卡片';
  toggleView.setAttribute('aria-label', deck ? '切换到列表视图' : '切换到卡片视图');
  $('toggle-filters').hidden = !deck;
  const filtered = hasActiveFilters();
  $('filter-dot').hidden = !filtered;
  document.querySelector('.list-header')?.classList.toggle('has-filters', filtered);
  if (!deck && filtersOpen) setFiltersOpen(false);
  else {
    document.body.classList.toggle('is-filters-open', filtersOpen && deck);
    $('controls-backdrop').hidden = !(filtersOpen && deck);
    $('toggle-filters').setAttribute('aria-expanded', String(filtersOpen && deck));
  }
}

function showOutage(message) {
  listRequest?.abort();
  finishDeckAnimation(false);
  $('notebook').hidden = true;
  $('lock').hidden = true;
  $('notice').hidden = true;
  $('deck-dock').hidden = true;
  syncChrome();
  $('status').hidden = false;
  $('status-error').textContent = message;
  $('status-error').hidden = false;
}

function leaveForAccess(error) {
  const target = allowedAccessUrl(error.login);
  if (target) navigate(target);
  else if (error.redirected) location.assign(location.href);
}

function addLinks(element, text) {
  let cursor = 0;
  for (const match of text.matchAll(/https?:\/\/[^\s<>"“”]+/gu)) {
    const url = match[0].replace(/[),.;!?\]，。；！？]+$/u, '');
    const prefix = text.slice(cursor, match.index);
    const useTitle = cursor === 0 && match.index + url.length === text.length;
    if (!useTitle) element.append(prefix);
    const link = document.createElement('a');
    link.href = url;
    link.textContent = useTitle ? prefix.trimEnd() || url : url;
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    element.append(link);
    cursor = match.index + url.length;
  }
  element.append(text.slice(cursor));
}

function renderEntry(entry) {
  const card = template.content.firstElementChild.cloneNode(true);
  card.querySelector('h2').textContent = entry.expression;
  card.querySelector('.speech').addEventListener('click', () => speakExpression(entry.expression));
  const badge = card.querySelector('.frequency');
  if (entry.seen_count > 1) {
    badge.hidden = false;
    badge.textContent = '出现 ' + entry.seen_count + ' 次';
  }
  const scene = card.querySelector('.scene');
  scene.hidden = !entry.scene_zh;
  scene.querySelector('p').textContent = entry.scene_zh;
  for (const field of card.querySelectorAll('[data-field]')) {
    const text = entry[field.dataset.field];
    field.textContent = text;
    field.parentElement.hidden = !text;
  }
  const sourceList = card.querySelector('.entry-source');
  const sourceParts = splitSources(entry.source);
  for (const text of sourceParts) {
    const item = document.createElement('li');
    addLinks(item, text);
    sourceList.append(item);
  }
  const sourceDetails = card.querySelector('.entry-sources');
  if (sourceParts.length === 0) sourceDetails.hidden = true;
  else sourceDetails.querySelector('summary').textContent = '来源 (' + sourceParts.length + ')';
  const mark = card.querySelector('.mark');
  mark.textContent = entry.known ? '✓ 已认识 · 撤销' : '已认识';
  mark.setAttribute('aria-pressed', String(entry.known));
  mark.disabled = markRequests.has(entry.id);
  mark.addEventListener('click', () => changeKnown(entry, !entry.known));
  return card;
}

function finishDeckAnimation(applyTarget = true) {
  if (!deckAnimation) return;
  const { targetIndex, cleanup } = deckAnimation;
  deckAnimation = undefined;
  cleanup();
  if (applyTarget && targetIndex !== deckIndex) {
    deckIndex = Math.max(0, Math.min(targetIndex, currentEntries.length - 1));
    activeEntryId = currentEntries[deckIndex]?.id;
    renderList();
  }
}

function createDeckSlot(entry, active) {
  const slot = document.createElement('div');
  slot.className = 'deck-slot';
  if (entry) {
    slot.append(renderEntry(entry));
  }
  if (!active) {
    slot.setAttribute('aria-hidden', 'true');
    if ('inert' in slot) slot.inert = true;
  } else {
    slot.dataset.activeSlot = 'true';
  }
  return slot;
}

function renderDeck(entries) {
  if (entries.length === 0) {
    deckIndex = 0;
    activeEntryId = undefined;
    pendingFocusEntryId = undefined;
    deckTrack = undefined;
    list.classList.remove('deck-viewport', 'is-dragging');
    list.replaceChildren();
    $('deck-dock').hidden = true;
    return;
  }

  if (pendingFocusEntryId !== undefined) {
    const found = entries.findIndex((entry) => entry.id === pendingFocusEntryId);
    if (found !== -1) {
      deckIndex = found;
      pendingFocusEntryId = undefined;
    }
  } else if (activeEntryId !== undefined) {
    const found = entries.findIndex((entry) => entry.id === activeEntryId);
    if (found !== -1) deckIndex = found;
  }

  deckIndex = Math.max(0, Math.min(deckIndex, entries.length - 1));
  activeEntryId = entries[deckIndex].id;

  const track = document.createElement('div');
  track.className = 'deck-track';
  track.append(
    createDeckSlot(entries[deckIndex - 1], false),
    createDeckSlot(entries[deckIndex], true),
    createDeckSlot(entries[deckIndex + 1], false),
  );
  track.style.transform = 'translate3d(-100%, 0, 0)';

  deckTrack = track;
  list.classList.add('deck-viewport');
  list.classList.remove('is-dragging');
  list.replaceChildren(track);

  $('deck-dock').hidden = false;
  $('deck-prev').disabled = deckIndex <= 0;
  $('deck-next').disabled = deckIndex >= entries.length - 1;
  $('deck-counter').textContent = (deckIndex + 1) + ' / ' + entries.length;
  $('deck-bar-fill').style.width = (((deckIndex + 1) / entries.length) * 100) + '%';
}

function animateDeckTo(targetIndex, direction) {
  finishDeckAnimation(true);
  const clamped = Math.max(0, Math.min(targetIndex, currentEntries.length - 1));
  if (!deckTrack || !isDeckMode()) {
    if (clamped !== deckIndex) {
      deckIndex = clamped;
      activeEntryId = currentEntries[deckIndex]?.id;
      renderList();
    }
    return;
  }

  const finalTransform = direction > 0
    ? 'translate3d(-200%, 0, 0)'
    : direction < 0
      ? 'translate3d(0%, 0, 0)'
      : 'translate3d(-100%, 0, 0)';

  const skipMotion = Boolean(reducedMotionQuery?.matches) || list.clientWidth === 0;
  if (skipMotion) {
    deckTrack.classList.remove('is-animating');
    deckTrack.style.transform = 'translate3d(-100%, 0, 0)';
    if (clamped !== deckIndex) {
      deckIndex = clamped;
      activeEntryId = currentEntries[deckIndex]?.id;
      renderList();
    }
    return;
  }

  const track = deckTrack;
  const onTransitionEnd = (event) => {
    if (event.target === track && event.propertyName === 'transform') finishDeckAnimation(true);
  };
  const timer = setTimeout(() => finishDeckAnimation(true), 320);
  const cleanup = () => {
    clearTimeout(timer);
    track.removeEventListener('transitionend', onTransitionEnd);
    track.classList.remove('is-animating');
  };
  deckAnimation = { targetIndex: clamped, cleanup };
  track.addEventListener('transitionend', onTransitionEnd);
  void track.offsetWidth;
  track.classList.add('is-animating');
  track.style.transform = finalTransform;
}

function stepDeck(delta) {
  if (!isDeckMode() || currentEntries.length === 0) return;
  finishDeckAnimation(true);
  const nextIndex = deckIndex + delta;
  if (nextIndex < 0 || nextIndex >= currentEntries.length) return;
  animateDeckTo(nextIndex, delta > 0 ? 1 : -1);
}

function renderList() {
  if (!loaded) return;
  finishDeckAnimation(false);
  gesture = undefined;
  const entries = loaded.entries
    .map((entry) => ({ ...entry, known: markRequests.get(entry.id)?.known ?? entry.known }))
    .filter((entry) => !hideKnown.checked || !entry.known);
  currentEntries = entries;
  $('summary').textContent = '显示 ' + entries.length + ' / ' + loaded.total + ' 条';
  $('empty').hidden = entries.length > 0;
  $('reset').hidden = !hasActiveFilters();
  syncChrome();
  if (isDeckMode()) {
    $('more').hidden = true;
    renderDeck(entries);
    return;
  }
  deckTrack = undefined;
  list.classList.remove('deck-viewport', 'is-dragging');
  $('deck-dock').hidden = true;
  $('more').hidden = entries.length <= limit;
  $('more').textContent = '再看 ' + Math.min(PAGE_SIZE, entries.length - limit) + ' 条';
  list.replaceChildren(...entries.slice(0, limit).map(renderEntry));
}

async function refresh() {
  listRequest?.abort();
  const controller = new AbortController();
  listRequest = controller;
  const params = new URLSearchParams({ sort: sort.value });
  if (search.value.trim()) params.set('q', search.value.trim());
  if (source.value) params.set('source_text', source.value);
  if (hideKnown.checked) params.set('known', 'false');

  try {
    const result = await api('/entries?' + params, { signal: controller.signal });
    if (controller.signal.aborted) return;
    loaded = result;
    const selectedSource = source.value;
    while (source.options.length > 1) source.remove(1);
    for (const { value, title } of result.sources) {
      source.add(new Option(title, value));
    }
    source.value = result.sources.some(({ value }) => value === selectedSource) ? selectedSource : '';
    $('list-error').hidden = true;
    $('status').hidden = true;
    $('notebook').hidden = false;
    $('lock').hidden = false;
    renderList();
  } catch (error) {
    if (controller.signal.aborted) return;
    if (error.status === 401) {
      leaveForAccess(error);
      return;
    }
    if ($('notebook').hidden) {
      showOutage('笔记暂时不可用，请稍后重试。');
      return;
    }
    loaded = undefined;
    currentEntries = [];
    deckTrack = undefined;
    list.classList.remove('deck-viewport', 'is-dragging');
    list.replaceChildren();
    $('deck-dock').hidden = true;
    $('summary').textContent = '';
    $('empty').hidden = true;
    $('more').hidden = true;
    $('list-error').textContent = '读取失败，请更改筛选或刷新重试。';
    $('list-error').hidden = false;
  }
}

function notify(message, undo) {
  clearTimeout(noticeTimer);
  undoEntry = undo;
  $('notice-text').textContent = message;
  $('undo').hidden = !undo;
  $('notice').hidden = false;
  noticeTimer = setTimeout(() => {
    $('notice').hidden = true;
    undoEntry = undefined;
  }, 8000);
}

async function changeKnown(entry, known) {
  if (markRequests.has(entry.id)) return;
  const change = { known };
  markRequests.set(entry.id, change);
  renderList();
  try {
    const saved = await api('/entries/' + entry.id + '/known', { data: { known } });
    if (markRequests.get(entry.id) !== change) return;
    if (loaded) loaded.entries = loaded.entries.map((item) => item.id === saved.id ? saved : item);
    notify(known ? '已标为认识' : '已撤销认识标记', known ? saved : undefined);
  } catch (error) {
    if (markRequests.get(entry.id) !== change) return;
    if (error.status === 401) leaveForAccess(error);
    else notify('标记保存失败，请重试。');
  } finally {
    if (markRequests.get(entry.id) === change) {
      markRequests.delete(entry.id);
      renderList();
      await refresh();
    }
  }
}

function filterChanged() {
  clearTimeout(searchTimer);
  limit = PAGE_SIZE;
  deckIndex = 0;
  activeEntryId = undefined;
  pendingFocusEntryId = undefined;
  refresh();
}

search.addEventListener('input', () => {
  clearTimeout(searchTimer);
  searchTimer = setTimeout(filterChanged, 180);
});
search.addEventListener('keydown', (event) => {
  if (event.key === 'Enter' && filtersOpen) setFiltersOpen(false);
});
for (const element of [source, sort, hideKnown]) element.addEventListener('change', filterChanged);
$('reset').addEventListener('click', () => {
  search.value = '';
  source.value = '';
  sort.value = 'seen';
  hideKnown.checked = true;
  filterChanged();
});
$('toggle-filters').addEventListener('click', () => {
  setFiltersOpen(!filtersOpen);
  if (filtersOpen) search.focus();
});
$('close-filters').addEventListener('click', () => setFiltersOpen(false));
$('controls-backdrop').addEventListener('click', () => setFiltersOpen(false));
$('toggle-view').addEventListener('click', () => {
  mobileView = mobileView === 'deck' ? 'list' : 'deck';
  setFiltersOpen(false);
  renderList();
});
$('deck-prev').addEventListener('click', () => stepDeck(-1));
$('deck-next').addEventListener('click', () => stepDeck(1));
$('more').addEventListener('click', () => {
  const previousLimit = limit;
  limit += PAGE_SIZE;
  renderList();
  const firstNew = list.children[previousLimit];
  firstNew?.querySelector('.speech').focus();
});
$('lock').addEventListener('click', () => {
  const target = allowedAccessUrl(logoutUrl) || new URL('/cdn-cgi/access/logout', location.origin).toString();
  location.assign(target);
});
$('undo').addEventListener('click', () => {
  if (undoEntry) {
    pendingFocusEntryId = undoEntry.id;
    changeKnown(undoEntry, false);
  }
});

list.addEventListener('pointerdown', (event) => {
  if (!isDeckMode() || !deckTrack || currentEntries.length === 0 || filtersOpen) return;
  if (event.pointerType === 'mouse' && event.button !== 0) return;
  if (gesture) return;
  if (event.target?.closest?.('input, select, textarea')) return;
  finishDeckAnimation(true);
  gesture = {
    pointerId: event.pointerId,
    startX: event.clientX,
    startY: event.clientY,
    startTime: performance.now(),
    dx: 0,
    mode: 'pending',
  };
});

list.addEventListener('pointermove', (event) => {
  if (!gesture || event.pointerId !== gesture.pointerId || !deckTrack) return;
  const dx = event.clientX - gesture.startX;
  const dy = event.clientY - gesture.startY;
  if (gesture.mode === 'pending') {
    if (Math.abs(dx) < 10 && Math.abs(dy) < 10) return;
    if (Math.abs(dy) > Math.abs(dx) * 1.1) {
      gesture.mode = 'scroll';
      return;
    }
    gesture.mode = 'swipe';
    list.classList.add('is-dragging');
    deckTrack.classList.remove('is-animating');
    try { list.setPointerCapture?.(event.pointerId); } catch {}
  }
  if (gesture.mode !== 'swipe') return;
  gesture.dx = dx;
  const atStart = deckIndex === 0 && dx > 0;
  const atEnd = deckIndex === currentEntries.length - 1 && dx < 0;
  const visualDx = (atStart || atEnd) ? Math.max(-84, Math.min(84, dx * 0.28)) : dx;
  deckTrack.style.transform = `translate3d(calc(-100% + ${visualDx}px), 0, 0)`;
});

function finishPointer(event, cancelled) {
  if (!gesture || event.pointerId !== gesture.pointerId) return;
  const active = gesture;
  gesture = undefined;
  list.classList.remove('is-dragging');
  try {
    if (list.hasPointerCapture?.(active.pointerId)) list.releasePointerCapture(active.pointerId);
  } catch {}
  if (active.mode !== 'swipe') return;
  suppressClickUntil = performance.now() + 320;
  if (cancelled) {
    animateDeckTo(deckIndex, 0);
    return;
  }
  const width = list.clientWidth || window.innerWidth || 375;
  const threshold = Math.min(width * 0.22, 88);
  const dt = Math.max(1, performance.now() - active.startTime);
  const velocity = active.dx / dt;
  const canNext = deckIndex < currentEntries.length - 1;
  const canPrev = deckIndex > 0;
  if (canNext && (active.dx <= -threshold || (velocity <= -0.42 && active.dx <= -24))) {
    animateDeckTo(deckIndex + 1, 1);
  } else if (canPrev && (active.dx >= threshold || (velocity >= 0.42 && active.dx >= 24))) {
    animateDeckTo(deckIndex - 1, -1);
  } else {
    animateDeckTo(deckIndex, 0);
  }
}

list.addEventListener('pointerup', (event) => finishPointer(event, false));
list.addEventListener('pointercancel', (event) => finishPointer(event, true));
list.addEventListener('click', (event) => {
  if (performance.now() < suppressClickUntil) {
    event.preventDefault();
    event.stopPropagation();
  }
}, true);

document.addEventListener('keydown', (event) => {
  if (event.key === 'Escape' && filtersOpen) {
    setFiltersOpen(false);
    return;
  }
  if (!isDeckMode() || filtersOpen || currentEntries.length === 0) return;
  if (event.target?.closest?.('input, select, textarea, [contenteditable]')) return;
  if (event.key === 'ArrowRight') {
    event.preventDefault();
    stepDeck(1);
  } else if (event.key === 'ArrowLeft') {
    event.preventDefault();
    stepDeck(-1);
  }
});

mobileQuery?.addEventListener?.('change', () => {
  if (!isMobileViewport()) setFiltersOpen(false);
  if (loaded) renderList();
  else syncChrome();
});

async function start() {
  sessionStorage.removeItem('jam-notebook-access');
  let response;
  try {
    response = await fetch('/api/session', {
      cache: 'no-store',
      credentials: 'same-origin',
      redirect: 'manual',
      headers: { Accept: 'application/json' },
    });
  } catch {
    showOutage('笔记暂时不可用，请稍后重试。');
    return;
  }
  if (response.type === 'opaqueredirect') {
    location.assign(location.href);
    return;
  }
  const body = await response.json().catch(() => ({}));
  if (response.status === 401) {
    const target = allowedAccessUrl(body.login);
    if (target) navigate(target);
    else showOutage(typeof body.error === 'string' ? body.error : '需要通过 Cloudflare Access 登录');
    return;
  }
  if (!response.ok || body.access !== true) {
    showOutage('笔记暂时不可用，请稍后重试。');
    return;
  }
  logoutUrl = typeof body.logout === 'string' ? body.logout : '';
  await refresh();
  if (!$('notebook').hidden && !isMobileViewport()) search.focus();
}

export const ready = start();
