'use client';

/**
 * Cloudflare Turnstile, loaded on demand.
 *
 * The site key comes from /api/meta/, so a server with no bot check configured runs
 * none of this and the form looks exactly as it did. The widget is deliberately drawn
 * on the card rather than run invisibly: a member who is being asked to prove they are
 * not a robot deserves to see that it happened, and to see the tick when it passes.
 */

declare global {
  interface Window {
    turnstile?: any;
  }
}

const TURNSTILE_SRC = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';

export type TurnstileHandlers = {
  token: (token: string) => void;
  error: (message: string) => void;
};

function loadTurnstile(): Promise<any> {
  if (window.turnstile?.render) return Promise.resolve(window.turnstile);
  return new Promise((resolve, reject) => {
    const done = () => (window.turnstile?.render
      ? resolve(window.turnstile)
      : reject(new Error('Turnstile loaded without its render API.')));
    const failed = () => reject(new Error('The bot check could not be loaded.'));
    const existing = document.querySelector<HTMLScriptElement>('script[data-turnstile]');
    if (existing) {
      existing.addEventListener('load', done, { once: true });
      existing.addEventListener('error', failed, { once: true });
      return;
    }
    const script = document.createElement('script');
    script.src = TURNSTILE_SRC;
    script.async = true;
    script.dataset.turnstile = '1';
    script.onload = done;
    script.onerror = failed;
    document.head.appendChild(script);
  });
}

/** Draws the widget into `box` and hands every answer back to `handlers`.
 *
 * `appearance` is left alone for a form the member is looking at, and set to
 * `interaction-only` for a page sitting inside the phone app: a box nobody has to answer
 * stays unpainted there, and Cloudflare shows one only when it genuinely needs a tap.
 *
 * Returns the wipe function. A token is good for one verification and three hundred
 * seconds, so a form that keeps its answer after a refused sign-in is a form whose
 * next press cannot work: the caller wipes, the widget re-answers, and for a person at
 * a normal keyboard that re-answer is silent.
 */
export async function renderTurnstile(
  box: HTMLElement, siteKey: string, handlers: TurnstileHandlers, theme: string,
  appearance?: string,
): Promise<() => void> {
  const api = await loadTurnstile();
  let id = api.render(box, {
    sitekey: siteKey,
    theme,
    ...(appearance ? { appearance } : {}),
    callback: (token: string) => handlers.token(token),
    'expired-callback': () => handlers.token(''),
    'timeout-callback': () => handlers.token(''),
    'error-callback': (code: unknown) => handlers.error(
      typeof code === 'string' && code ? code : 'The bot check could not be loaded.'),
  });
  return () => {
    if (id === undefined) return;
    try {
      api.remove(id);
    } catch {
      box.replaceChildren();
    }
    id = undefined;
  };
}

/**
 * Asks for the script the moment a form that needs it is parsed.
 *
 * The site key only arrives with /api/meta/, so waiting for the key before fetching the
 * library puts two round trips in front of the card: the box paints a beat after the form,
 * which is what reads as the card arriving late. Started here, the download runs alongside
 * the meta read and the widget paints as soon as it has a key to be drawn with.
 *
 * A failed fetch removes its own script tag, because the retry path waits on a load event
 * that already fired, and a card that never arrives is a locked door.
 */
if (typeof window !== 'undefined') {
  loadTurnstile().catch(() => {
    const dead = document.querySelector('script[data-turnstile]');
    if (dead) dead.remove();
  });
}
