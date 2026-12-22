// One check for every screen of the manager game: used by road9-manager and steal.
import { expect, Page, test } from '@playwright/test';

/** Nothing scrolls (page or panel), nothing is cut off, every button is a real target and on screen. */
export async function fits(page: Page, where: string, panelMayScroll = false) {
  await page.screenshot({ path: test.info().outputPath(where + '.png') });
  const m = await page.evaluate(() => {
    const d = document.documentElement, main = document.querySelector('main')!;
    const vis = Array.from(document.querySelectorAll<HTMLElement>('.game button, .game h1:not(.sr-only), .game h2, .opt *, .offer *')).filter(e => e.getClientRects().length);
    const name = (e: Element) => `${e.tagName}.${e.className} "${(e.textContent ?? '').trim().slice(0, 30)}"`;
    return {
      page: Math.max(d.scrollHeight - innerHeight, d.scrollWidth - innerWidth), panel: main.scrollHeight - main.clientHeight, side: main.scrollWidth - main.clientWidth,
      small: vis.filter(e => e.tagName === 'BUTTON' && !e.matches('.small, .voice-btn') && e.getBoundingClientRect().height < 43.5).map(name),
      out: vis.filter(e => { const r = e.getBoundingClientRect(); return r.right > innerWidth + 1 || r.left < -1 || r.bottom > innerHeight + 1; }).map(name),
      cut: vis.filter(e => e.scrollWidth > e.clientWidth + 1 && e.clientWidth > 0 && getComputedStyle(e).display !== 'inline' && getComputedStyle(e).textOverflow !== 'ellipsis').map(name),
    };
  });
  expect.soft(m.page, `${where}: page scroll`).toBeLessThanOrEqual(0); expect.soft(m.side, `${where}: sideways`).toBeLessThanOrEqual(0);
  if (!panelMayScroll) { expect.soft(m.panel, `${where}: panel scroll`).toBeLessThanOrEqual(0); expect.soft(m.out, `${where}: off screen`).toEqual([]); }
  expect.soft(m.small, `${where}: small buttons`).toEqual([]); expect.soft(m.cut, `${where}: cut words`).toEqual([]);
}
