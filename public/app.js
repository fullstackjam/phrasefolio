import { createDeckController } from './deck.js';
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
  setFiltersOpen(filtersOpen);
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
  const comparisons = card.querySelector('.entry-comparisons');
  for (const { title, members } of entry.comparisons ?? []) {
    comparisons.hidden = false;
    const heading = document.createElement('h3');
    heading.textContent = title;
    const group = document.createElement('dl');
    for (const member of members) {
      const item = document.createElement('div');
      const phrase = document.createElement('dt');
      phrase.lang = 'en';
      phrase.textContent = member.expression;
      const distinction = document.createElement('dd');
      distinction.textContent = member.distinction;
      const original = document.createElement('dd');
      original.lang = 'en';
      original.textContent = member.original_sentence;
      item.append(phrase, distinction, original);
      group.append(item);
    }
    comparisons.append(heading, group);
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

const deck = createDeckController({
  list,
  dock: $('deck-dock'),
  prevButton: $('deck-prev'),
  nextButton: $('deck-next'),
  counter: $('deck-counter'),
  barFill: $('deck-bar-fill'),
  isActive: isDeckMode,
  isBlocked: () => filtersOpen,
  renderEntry,
  reducedMotionQuery,
});

function showOutage(message) {
  listRequest?.abort();
  deck.clear();
  $('notebook').hidden = true;
  $('lock').hidden = true;
  $('notice').hidden = true;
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

function renderList() {
  if (!loaded) return;
  const entries = loaded.entries
    .map((entry) => ({ ...entry, known: markRequests.get(entry.id)?.known ?? entry.known }))
    .filter((entry) => !hideKnown.checked || !entry.known);
  $('summary').textContent = '显示 ' + entries.length + ' / ' + loaded.total + ' 条';
  $('empty').hidden = entries.length > 0;
  $('reset').hidden = !hasActiveFilters();
  syncChrome();
  if (isDeckMode()) {
    $('more').hidden = true;
    deck.render(entries);
    return;
  }
  deck.clear();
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
    deck.clear();
    list.replaceChildren();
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

async function changeKnown(entry, known, { focusOnSuccess = false } = {}) {
  if (markRequests.has(entry.id)) return;
  if (focusOnSuccess) deck.focusEntry(entry.id);
  const change = { known };
  markRequests.set(entry.id, change);
  renderList();
  try {
    const saved = await api('/entries/' + entry.id + '/known', { data: { known } });
    if (markRequests.get(entry.id) !== change) return;
    if (loaded) loaded.entries = loaded.entries.map((item) => item.id === saved.id ? { ...item, ...saved } : item);
    notify(known ? '已标为认识' : '已撤销认识标记', known ? saved : undefined);
  } catch (error) {
    if (markRequests.get(entry.id) !== change) return;
    if (focusOnSuccess) deck.clearPendingFocus(entry.id);
    if (error.status === 401) leaveForAccess(error);
    else notify('标记保存失败，请重试。');
  } finally {
    if (markRequests.get(entry.id) === change) {
      markRequests.delete(entry.id);
      renderList();
      await refresh();
      if (focusOnSuccess) deck.clearPendingFocus(entry.id);
    }
  }
}

function filterChanged() {
  clearTimeout(searchTimer);
  limit = PAGE_SIZE;
  deck.resetPosition();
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
  if (undoEntry) changeKnown(undoEntry, false, { focusOnSuccess: true });
});

document.addEventListener('keydown', (event) => {
  if (event.key === 'Escape' && filtersOpen) {
    setFiltersOpen(false);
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
