import type { Page } from "playwright";
import { shot } from "./server-helpers.ts";

export const WIDTHS = [320, 390, 768, 1024, 1280, 1920];
export const problems: string[] = [];

/** Records anything that sticks out of the screen, at phone, tablet and desktop widths. */
export async function fits(page: Page, name: string) {
  for (const width of WIDTHS) {
    await page.setViewportSize({ width, height: 860 });
    await page.waitForTimeout(120);
    const wide = await page.evaluate(() => {
      const limit = document.documentElement.clientWidth;
      const scrolls = (el: Element | null): boolean =>
        el !== null && (["auto", "scroll"].includes(getComputedStyle(el).overflowX) || scrolls(el.parentElement));
      return [...document.querySelectorAll("body *")]
        .filter((el) => {
          const r = el.getBoundingClientRect();
          return r.width > 0 && r.right > limit + 1 && !scrolls(el.parentElement);
        })
        .slice(0, 3)
        .map((el) => `${el.tagName}.${el.className} "${el.textContent?.slice(0, 40)}"`);
    });
    if (width === 390 || width === 768) await shot(page, `${name}-${width}`);
    if (wide.length > 0) problems.push(`${name} at ${width}px: ${wide.join(" | ")}`);
  }
  await page.setViewportSize({ width: 1280, height: 860 });
}
