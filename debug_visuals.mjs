export default async function run(page, ui) {
  const state = await page.evaluate(() => {
    return {
      THREE: typeof window.THREE,
      globalThisThree: typeof globalThis.THREE,
      scriptsInDom: [...document.querySelectorAll('script[src]')].map(s => s.src.split('/').pop()),
      loaded: performance.getEntriesByType('resource').filter(e => e.name.includes('three.min')).map(e => ({ n: e.name.split('/').pop(), dur: Math.round(e.duration), size: e.transferSize })),
    };
  });
  return state;
}
