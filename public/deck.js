export function createDeckController({
  list,
  dock,
  prevButton,
  nextButton,
  counter,
  barFill,
  isActive,
  isBlocked,
  renderEntry,
  reducedMotionQuery,
}) {
  let deckIndex = 0;
  let activeEntryId;
  let pendingFocusEntryId;
  let currentEntries = [];
  let deckTrack;
  let deckAnimation;
  let gesture;
  let gestureAbort;
  let suppressClickUntil = 0;

  function clearGesture() {
    const active = gesture;
    gesture = undefined;
    gestureAbort?.abort();
    gestureAbort = undefined;
    list.classList.remove('is-dragging');
    if (active) {
      try {
        if (list.hasPointerCapture?.(active.pointerId)) {
          list.releasePointerCapture(active.pointerId);
        }
      } catch {}
    }
    return active;
  }

  function finishAnimation(applyTarget = true) {
    if (!deckAnimation) return;
    const { targetIndex, cleanup } = deckAnimation;
    deckAnimation = undefined;
    cleanup();
    if (applyTarget && targetIndex !== deckIndex && currentEntries.length > 0) {
      deckIndex = Math.max(0, Math.min(targetIndex, currentEntries.length - 1));
      activeEntryId = currentEntries[deckIndex]?.id;
      pendingFocusEntryId = undefined;
      render(currentEntries);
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

  function render(entries) {
    finishAnimation(false);
    clearGesture();
    currentEntries = entries;

    if (entries.length === 0) {
      deckIndex = 0;
      activeEntryId = undefined;
      pendingFocusEntryId = undefined;
      deckTrack = undefined;
      list.classList.remove('deck-viewport', 'is-dragging');
      list.replaceChildren();
      dock.hidden = true;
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

    dock.hidden = false;
    prevButton.disabled = deckIndex <= 0;
    nextButton.disabled = deckIndex >= entries.length - 1;
    counter.textContent = `${deckIndex + 1} / ${entries.length}`;
    barFill.style.width = `${((deckIndex + 1) / entries.length) * 100}%`;
  }

  function animateTo(targetIndex, direction) {
    finishAnimation(true);
    const clamped = Math.max(0, Math.min(targetIndex, currentEntries.length - 1));
    if (!deckTrack || !isActive()) {
      if (clamped !== deckIndex) {
        deckIndex = clamped;
        activeEntryId = currentEntries[deckIndex]?.id;
        pendingFocusEntryId = undefined;
        render(currentEntries);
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
        pendingFocusEntryId = undefined;
        render(currentEntries);
      }
      return;
    }

    const track = deckTrack;
    const onTransitionEnd = (event) => {
      if (event.target === track && event.propertyName === 'transform') finishAnimation(true);
    };
    const timer = setTimeout(() => finishAnimation(true), 320);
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

  function step(delta) {
    if (!isActive() || currentEntries.length === 0) return;
    finishAnimation(true);
    const nextIndex = deckIndex + delta;
    if (nextIndex < 0 || nextIndex >= currentEntries.length) return;
    animateTo(nextIndex, delta > 0 ? 1 : -1);
  }

  function clear() {
    finishAnimation(false);
    clearGesture();
    currentEntries = [];
    deckTrack = undefined;
    list.classList.remove('deck-viewport', 'is-dragging');
    dock.hidden = true;
  }

  function resetPosition() {
    deckIndex = 0;
    activeEntryId = undefined;
    pendingFocusEntryId = undefined;
  }

  function focusEntry(id) {
    pendingFocusEntryId = id;
  }

  function clearPendingFocus(id) {
    if (id === undefined || pendingFocusEntryId === id) {
      pendingFocusEntryId = undefined;
    }
  }

  function finishPointer(event, cancelled) {
    if (!gesture) return;
    if (event.pointerId !== undefined && event.pointerId !== gesture.pointerId) return;
    const active = clearGesture();
    if (active?.mode !== 'swipe') return;
    suppressClickUntil = performance.now() + 320;
    if (cancelled) {
      animateTo(deckIndex, 0);
      return;
    }
    const width = list.clientWidth || window.innerWidth || 375;
    const threshold = Math.min(width * 0.22, 88);
    const dt = Math.max(1, performance.now() - active.startTime);
    const velocity = active.dx / dt;
    const canNext = deckIndex < currentEntries.length - 1;
    const canPrev = deckIndex > 0;
    if (canNext && (active.dx <= -threshold || (velocity <= -0.42 && active.dx <= -24))) {
      animateTo(deckIndex + 1, 1);
    } else if (canPrev && (active.dx >= threshold || (velocity >= 0.42 && active.dx >= 24))) {
      animateTo(deckIndex - 1, -1);
    } else {
      animateTo(deckIndex, 0);
    }
  }

  prevButton.addEventListener('click', () => step(-1));
  nextButton.addEventListener('click', () => step(1));

  list.addEventListener('pointerdown', (event) => {
    if (!isActive() || !deckTrack || currentEntries.length === 0 || isBlocked()) return;
    if (event.pointerType === 'mouse' && event.button !== 0) return;
    if (gesture) return;
    if (event.target?.closest?.('input, select, textarea')) return;
    finishAnimation(true);
    gesture = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      startTime: performance.now(),
      dx: 0,
      mode: 'pending',
    };
    gestureAbort = new AbortController();
    const { signal } = gestureAbort;
    window.addEventListener('pointerup', (upEvent) => finishPointer(upEvent, false), { signal });
    window.addEventListener('pointercancel', (cancelEvent) => finishPointer(cancelEvent, true), { signal });
    list.addEventListener('lostpointercapture', (lostEvent) => {
      if (lostEvent.target === list) finishPointer(lostEvent, true);
    }, { signal });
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
      try {
        list.setPointerCapture?.(event.pointerId);
      } catch {}
    }
    if (gesture.mode !== 'swipe') return;
    gesture.dx = dx;
    const atStart = deckIndex === 0 && dx > 0;
    const atEnd = deckIndex === currentEntries.length - 1 && dx < 0;
    const visualDx = atStart || atEnd ? Math.max(-84, Math.min(84, dx * 0.28)) : dx;
    deckTrack.style.transform = `translate3d(calc(-100% + ${visualDx}px), 0, 0)`;
  });

  list.addEventListener('click', (event) => {
    if (performance.now() < suppressClickUntil) {
      event.preventDefault();
      event.stopPropagation();
    }
  }, true);

  document.addEventListener('keydown', (event) => {
    if (!isActive() || isBlocked() || currentEntries.length === 0) return;
    if (event.target?.closest?.('input, select, textarea, [contenteditable]')) return;
    if (event.key === 'ArrowRight') {
      event.preventDefault();
      step(1);
    } else if (event.key === 'ArrowLeft') {
      event.preventDefault();
      step(-1);
    }
  });

  return {
    render,
    clear,
    resetPosition,
    focusEntry,
    clearPendingFocus,
    step,
    finishAnimation,
  };
}
