import type { PointerEvent } from 'react';

const motionQuery = matchMedia('(prefers-reduced-motion: reduce)');
const updates = new WeakMap<HTMLElement, { frame: number; x: number; y: number }>();

export function reducedMotion() {
  return document.documentElement.dataset.motion === 'reduced' || motionQuery.matches;
}

export function followPointer(event: PointerEvent<HTMLElement>) {
  if (event.pointerType !== 'mouse' || reducedMotion()) return;
  const element = event.currentTarget;
  const pending = updates.get(element);
  if (pending) {
    pending.x = event.clientX;
    pending.y = event.clientY;
    return;
  }
  const update = { x: event.clientX, y: event.clientY, frame: requestAnimationFrame(() => {
    updates.delete(element);
    if (!element.isConnected || reducedMotion()) return;
    const box = element.getBoundingClientRect();
    if (!box.width || !box.height) return;
    const x = Math.max(0, Math.min(1, (update.x - box.left) / box.width));
    const y = Math.max(0, Math.min(1, (update.y - box.top) / box.height));
    element.style.setProperty('--pointer-x', (x * 100).toFixed(1) + '%');
    element.style.setProperty('--pointer-y', (y * 100).toFixed(1) + '%');
    element.style.setProperty('--shift-x', ((x - .5) * 12).toFixed(1) + 'px');
    element.style.setProperty('--shift-y', ((y - .5) * 10).toFixed(1) + 'px');
  }) };
  updates.set(element, update);
}

export function resetPointer(event: PointerEvent<HTMLElement>) {
  const element = event.currentTarget;
  const update = updates.get(element);
  if (update) {
    cancelAnimationFrame(update.frame);
    updates.delete(element);
  }
  element.style.removeProperty('--shift-x');
  element.style.removeProperty('--shift-y');
}
