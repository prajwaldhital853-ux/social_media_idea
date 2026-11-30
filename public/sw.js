/* Exposing's background half.

   A push is delivered here, not to a page: the browser wakes this worker, draws
   the card from the sentence the server already wrote, and the tap opens the
   thread or bell row it came from. Nothing is fetched and nothing is read from
   storage — a worker that asks the network before it can show a message is a
   worker that shows nothing exactly when the network is the reason for the
   message.

   There is no fetch handler on purpose. This worker wakes and speaks; it does
   not sit between the site and its files, so no deploy can be served stale. */

const HOME = '/notifications';

self.addEventListener('install', () => self.skipWaiting());

self.addEventListener('activate', (event) => {
  // Take the tabs that are already open, so a redeployed worker is the one that
  // hears the tap rather than the old one still holding the page.
  event.waitUntil(self.clients.claim());
});

self.addEventListener('push', (event) => {
  let card = {};
  try {
    card = event.data ? event.data.json() : {};
  } catch (err) {
    card = {};
  }
  const options = {
    body: card.body || '',
    // One card per thread or per post, so the tenth message in a conversation
    // replaces the ninth instead of stacking ten deep over the same shelf. The
    // server re-writes the body from the thread each time, which is what makes
    // the replaced card show the newest lines and drop the oldest off the top.
    tag: card.tag || 'exposing',
    // A chat card carries the sender's own face; every other card keeps the brand
    // square. The badge stays monochrome because an avatar shrunk to one colour
    // reads as mud at the size the operating system draws it.
    icon: card.icon || '/exposing-icon.png',
    badge: '/exposing-icon.png',
    data: { url: card.url || HOME, read: card.read || '' },
  };
  // A card that replaces another is silent unless it asks to be heard again —
  // which is how a second message from the same person still makes a noise.
  if (card.renotify) options.renotify = true;
  // Buttons a tap can press without opening the site. The server only offers them
  // where a tap has somewhere to go.
  if (Array.isArray(card.actions) && card.actions.length) options.actions = card.actions;
  event.waitUntil(self.registration.showNotification(card.title || 'Exposing', options));
});

self.addEventListener('notificationclick', (event) => {
  const read = (event.notification.data && event.notification.data.read) || '';
  const url = (event.notification.data && event.notification.data.url) || HOME;
  // "Mark as read" should not be a journey. With a window already open the page is
  // told to clear its own bell, because only the page holds the seat's CSRF token —
  // a worker cannot read cookies. With no window there is nothing to tell, so the
  // thread opens instead, and arriving in a thread is what reads it.
  if (event.action === 'read' && read) {
    event.notification.close();
    event.waitUntil((async () => {
      const tabs = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
      for (const tab of tabs) {
        tab.postMessage({ read });
        return;
      }
      await self.clients.openWindow(url);
    })());
    return;
  }
  event.notification.close();
  // "Reply" and a tap on the card itself want the same place: the composer is the
  // reply. A web card cannot type into itself, so the button is a shortcut there.
  const focusReply = event.action === 'reply' || !event.action;
  event.waitUntil((async () => {
    const path = focusReply && url.startsWith('/messages/') ? `${url}?reply=1` : url;
    const tabs = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    for (const tab of tabs) {
      if (!('focus' in tab)) continue;
      await tab.focus();
      // A worker cannot navigate a window it did not open, so the page is told
      // to move itself instead of a second copy of the site being started.
      tab.postMessage({ url: path });
      return;
    }
    await self.clients.openWindow(path);
  })());
});
