import { AppState, Platform } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import Constants from 'expo-constants';
import * as Device from 'expo-device';
import * as Notifications from 'expo-notifications';
import { API_BASE, api } from './api';
import { capWords } from './chat';
import { playChime } from './chime';
import { landingOf, landingPath, markRead, SOUND_KEY, type NoteKind } from './notifications';

/**
 * The phone's own bell: a card the operating system draws when Exposing is closed.
 *
 * Three things have to line up before a lock screen shows anything. The member
 * grants the operating system's permission, the app files the token Expo handed it
 * under the seat signed in now, and the server holds the Expo address. The first two
 * belong to the phone, so the bell is on by default: the boot after a sign-in spends
 * the one prompt and files the answer, and the switch in Settings is where the member
 * who wants quiet takes it back.
 *
 * The words on the card are written by the server (`apps/notifications/mobile.py`),
 * from the same bell row a browser is shown, which is why the preview switch, the
 * silent likes and the two buttons need no copy of the rules here. What this file
 * owns is the part only the phone can decide: which channels exist, what a tap
 * opens, and where a token goes when the seat ends.
 *
 * Expo Go cannot deliver a push at all — a card needs a build with the Firebase and
 * Apple credentials in it — so every function here answers quietly off a simulator
 * or a Go session rather than throwing at a phone that was never going to answer.
 */

/** The token this phone was last given, so signing out can unfile the right one. */
const TOKEN_KEY = 'exposing.native.push';

/** The member said no to the switch. Without a mark of its own a boot would file the
    phone again the first time the seat was read, which is a switch that turns itself
    back on. */
const REFUSED_KEY = 'exposing.native.push.off';

/** The operating system's own door has been knocked on once. The bell is on by
    default, so the first boot asks; a member who answers no there is not chased by a
    dialog at every launch, and the switch in Settings — a tap they come to on
    purpose — is the door they walk back through. */
const ASKED_KEY = 'exposing.native.push.asked';

/** The two channels the server picks between. A channel's sound cannot be changed
    once the phone has made it, so the chime switch moves the card to the quiet one
    instead of editing a channel Android would ignore. Both names are in `mobile.py`. */
const LOUD = 'exposing';
const QUIET = 'exposing-quiet';

/** The buttons iOS draws under a chat card, declared here and named by the server. */
const CATEGORY = 'exposing-message';

/**
 * The handler only consults us while the app is in the hand; a card that lands with
 * the app closed is drawn by the phone itself and never reaches this gate. So
 * `active` here is exactly "actively using the app", and holding the card then is
 * the owner's call: in-app the reader is already on the page, and the bell's own
 * dot still moves so nothing is lost.
 */
Notifications.setNotificationHandler({
  handleNotification: async () => {
    const held = AppState.currentState === 'active';
    return {
      shouldShowBanner: !held,
      shouldShowList: !held,
      // Android takes its noise off the channel the message named; saying `true` here
      // is what lets that channel be heard at all. `false` drops the card silently.
      shouldPlaySound: !held,
      shouldSetBadge: true,
    };
  },
});

/** The card's own body, as the server wrote it. */
interface CardData {
  url?: string;
  kind?: string;
  target_type?: string;
  target_id?: string;
  handle?: string;
  note?: number;
  unread?: number;
}

/**
 * The comment chime, rung the way the site rings it: the server only wakes a member
 * about a word left on their own post, and while the phone is in their hand the handler
 * above has already held the card's banner and its channel's noise, so this motif is the
 * only sound the arrival gets. Replies ring too, exactly as they do on the site, and the
 * member's own switch (`exposing-sound`, the same key the browser keeps) silences it.
 */
Notifications.addNotificationReceivedListener(res => {
  if (AppState.currentState !== 'active') return;
  const data = (res.request.content.data || {}) as CardData;
  const kind = String(data.kind || '');
  if (kind !== 'comment' && kind !== 'reply') return;
  void soundWanted().then(on => { if (on) playChime(); });
});

/** The switch's four answers, in the same words the site's own row uses. */
export type PushState = 'on' | 'off' | 'blocked' | 'unsupported';

function projectId(): string {
  const extra = (Constants.expoConfig?.extra ?? {}) as Record<string, unknown>;
  const eas = (extra.eas ?? {}) as Record<string, unknown>;
  return typeof eas.projectId === 'string' ? eas.projectId : '';
}

async function soundWanted(): Promise<boolean> {
  try {
    return (await AsyncStorage.getItem(SOUND_KEY)) !== 'off';
  } catch {
    return true;
  }
}

export async function pushToken(): Promise<string> {
  try {
    return (await AsyncStorage.getItem(TOKEN_KEY)) || '';
  } catch {
    return '';
  }
}

/** Whether the reader has already said yes at the operating system's own door. */
async function permitted(): Promise<boolean> {
  try {
    const row = await Notifications.getPermissionsAsync();
    return row.granted === true;
  } catch {
    return false;
  }
}

/**
 * Make the two channels and the card's buttons. Android keeps these forever, so
 * this is cheap to call again and is what the chime switch re-runs.
 *
 * The buttons are registered on Android too, and not only for symmetry: a card built
 * by the notifications library looks its buttons up by name in a store the phone keeps
 * on disk, so a card that arrives with a name nothing ever registered is a card with no
 * way to answer it. (`mobile.py` names this category on every Android message.)
 */
async function prepare(): Promise<void> {
  if (Platform.OS === 'android') {
    const on = await soundWanted();
    const pattern = on ? [0, 120, 80, 120] : [0];
    await Promise.all([
      Notifications.setNotificationChannelAsync(LOUD, {
        name: 'Exposing',
        description: 'Messages, follows and everything waiting in your bell.',
        importance: Notifications.AndroidImportance.HIGH,
        vibrationPattern: pattern,
        enableVibrate: on,
        sound: 'default',
      }),
      Notifications.setNotificationChannelAsync(QUIET, {
        name: 'Exposing, silent',
        description: 'The same cards, without a sound or a buzz.',
        importance: Notifications.AndroidImportance.DEFAULT,
        vibrationPattern: [0],
        enableVibrate: false,
        sound: null,
      }),
    ]);
  }
  await Notifications.setNotificationCategoryAsync(CATEGORY, [
    // `Reply` is a box typed on the card: the words go to the thread from the shade, and
    // the app is not needed to send them. `Mark as read` empties the card without answering.
    {
      identifier: 'reply',
      buttonTitle: 'Reply',
      textInput: { submitButtonTitle: 'Send', placeholder: 'Type a reply' },
    },
    { identifier: 'read', buttonTitle: 'Mark as read' },
  ]);
}

async function mint(): Promise<string> {
  const id = projectId();
  const receipt = await Notifications.getExpoPushTokenAsync(id ? { projectId: id } : undefined);
  const token = String(receipt?.data || '');
  return token.startsWith('ExponentPushToken[') ? token : '';
}

async function file(token: string): Promise<boolean> {
  try {
    await api.post('/api/notifications/push/device/subscribe/', {
      token,
      platform: Platform.OS === 'android' ? 'android' : 'ios',
      sound: await soundWanted(),
    });
    await AsyncStorage.setItem(TOKEN_KEY, token);
    return true;
  } catch {
    // A seat that could not be written is a seat that will be asked again the next
    // time the switch is touched, rather than a switch that lights over nothing.
    return false;
  }
}

async function refused(): Promise<boolean> {
  try {
    return (await AsyncStorage.getItem(REFUSED_KEY)) === '1';
  } catch {
    return false;
  }
}

async function asked(): Promise<boolean> {
  try {
    return (await AsyncStorage.getItem(ASKED_KEY)) === '1';
  } catch {
    return false;
  }
}

/**
 * Put this phone on the bell, switched on by default.
 *
 * Run at sign-in and at boot. A phone that already carries the permission is filed
 * quietly, which is what moves the card to whoever signed in last through the account
 * switcher. A phone that has never been asked is asked here, once per install: the
 * member who installed the app expects the bell to ring without hunting for a row in
 * Settings, and the row stays there for whoever wants it quiet again.
 */
export async function registerPush(): Promise<void> {
  if (!Device.isDevice || (await refused())) return;
  try {
    if (!(await permitted())) {
      if (await asked()) return;
      try {
        await AsyncStorage.setItem(ASKED_KEY, '1');
      } catch { /* a mark that would not keep costs one more ask at the next boot */ }
      await enablePush();
      return;
    }
    await prepare();
    const token = (await pushToken()) || await mint();
    if (token) await file(token);
  } catch { /* the bell keeps working inside the app without a filed phone */ }
}

/**
 * The switch in Settings, turned on. One tap spends the operating system's prompt,
 * and only a phone that answered yes is filed.
 */
export async function enablePush(): Promise<PushState> {
  if (!Device.isDevice) return 'unsupported';
  try {
    const ask = await Notifications.requestPermissionsAsync();
    if (ask.granted !== true) return 'blocked';
    try {
      await AsyncStorage.removeItem(REFUSED_KEY);
    } catch { /* a mark that would not clear is a mark that was never there */ }
    await prepare();
    const token = await mint();
    if (!token) return 'off';
    return (await file(token)) ? 'on' : 'off';
  } catch {
    return 'off';
  }
}

/**
 * The switch, turned off: this phone stops being woken, and stays off until the
 * switch is turned on again.
 */
export async function disablePush(): Promise<void> {
  try {
    await AsyncStorage.setItem(REFUSED_KEY, '1');
  } catch { /* a mark that would not keep is re-asked at the next boot */ }
  await forgetPush();
}

/**
 * Unfile this phone. The operating system's permission stays granted — no app can
 * take it back, which is why the switch reads off the server's answer and not off
 * the permission, and why a card stops arriving the moment this write lands.
 */
export async function forgetPush(): Promise<void> {
  const token = await pushToken();
  if (!token) return;
  try {
    await api.post('/api/notifications/push/device/unsubscribe/', { token });
  } catch { /* the seat is ending anyway; the token is worthless to a stranger */ }
  try {
    await AsyncStorage.removeItem(TOKEN_KEY);
  } catch { /* nothing kept is the same as forgotten */ }
}

/**
 * The chime switch moved, so the phone and the server have to agree on which
 * channel the next card names. Android cannot edit a live channel's sound, which is
 * the whole reason there are two of them.
 */
export async function syncPushSound(): Promise<void> {
  await prepare();
  const token = await pushToken();
  if (token) await file(token);
}

/** Where a card's tap lands, in this app's own routes. */
function landingOfCard(data: CardData): string {
  const kind = (data.kind || 'system') as NoteKind;
  // A warning is the notice itself, and the page that quotes it is one this app
  // does not carry, exactly as in `mapNote`.
  if (kind === 'warning') return '';
  const to = landingOf(kind, data.target_type || '', String(data.target_id || ''), data.handle || '');
  return landingPath(to);
}

/**
 * The reply typed into the card, posted to the same door the thread's own box uses.
 *
 * Nothing here is held for the app to send later: a card answered on a lock screen is
 * answered now, and the two doors differ only in whether the words go to a room or to a
 * person. A send that fails leaves the card where it was, and the tap that opens the
 * thread is still the honest way to answer.
 */
async function answerFromCard(data: CardData, text: string): Promise<void> {
  const body = capWords(text.trim());
  if (!body) return;
  const room = data.target_type === 'group' ? String(data.target_id || '') : '';
  try {
    if (room) await api.post(`/api/messages/groups/${room}/`, { text: body });
    else if (data.handle) await api.post(`/api/messages/${data.handle}/`, { text: body });
    else return;
    if (data.note) await markRead(Number(data.note));
  } catch { /* the card stays, and a card is a reminder that works */ }
}

/**
 * One tap on a card, from wherever the phone was. `open` is the router of the page
 * that hosts this, and `web` is the site's own door for the notice a warning is.
 */
export function watchTaps(handlers: {
  open: (path: string) => void;
  web: (path: string) => void;
}): () => void {
  let seen = '';
  const take = (res: Notifications.NotificationResponse) => {
    const data = (res.notification.request.content.data || {}) as CardData;
    const id = `${res.notification.request.identifier}:${data.note ?? ''}`;
    // The cold-start read and the live listener can hand the same tap over twice,
    // and a thread pushed onto itself reads as a screen that will not go back.
    if (seen === id) return;
    seen = id;
    if (res.actionIdentifier === 'read' && data.note) {
      void markRead(Number(data.note));
      return;
    }
    if (res.actionIdentifier === 'reply') {
      const typed = res.userText;
      if (typed && typed.trim()) {
        void answerFromCard(data, typed);
        return;
      }
    }
    const path = landingOfCard(data);
    if (path) {
      handlers.open(path);
      return;
    }
    if (data.url) handlers.web(`${API_BASE}${data.url}`);
  };
  const sub = Notifications.addNotificationResponseReceivedListener(take);
  void Notifications.getLastNotificationResponseAsync().then(res => {
    if (res) take(res);
  }).catch(() => { /* a launch that never carried a card is the normal case */ });
  return () => sub.remove();
}

/**
 * What the switch reads, off the server's answer rather than off the phone's. The
 * site asks the same question for a browser for the same reason: a token this phone
 * still holds may have been moved to whoever signed in on it last, and a switch that
 * only asked the phone would stay lit over an address somebody else is waking.
 */
export async function readPush(): Promise<PushState> {
  if (!Device.isDevice) return 'unsupported';
  if (await refused()) return 'off';
  if (!(await permitted())) return 'blocked';
  const token = await pushToken();
  if (!token) return 'off';
  try {
    const row = await api.get<{ filed?: boolean; enabled?: boolean }>(
      '/api/notifications/push/device/config/', { token },
    );
    // A server that has turned the doors off has no use for a permission prompt.
    if (row?.enabled === false) return 'unsupported';
    return row?.filed === true ? 'on' : 'off';
  } catch {
    // A read that never happened is a switch at off: the member can always reach the
    // card again by turning it on, and nothing was lost by the silence.
    return 'off';
  }
}

/** The icon's number, kept in step with what the bar paints. */
export async function syncBadge(count: number): Promise<void> {
  try {
    await Notifications.setBadgeCountAsync(Math.max(0, Math.min(99, count || 0)));
  } catch { /* a badge the phone refused is not worth a retry */ }
}
