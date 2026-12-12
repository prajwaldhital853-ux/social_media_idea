import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Animated, Easing, KeyboardAvoidingView, Linking, Modal, Platform,
  Pressable, ScrollView, StyleSheet, Text, TextInput, View,
} from 'react-native';
import { StatusBar } from 'expo-status-bar';
import { useFocusEffect, useRouter } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Avatar from '../components/Avatar';
import Icon, { type IconName } from '../components/Icon';
import { Toast } from '../components/Chrome';
import VerifiedBadge from '../components/VerifiedBadge';
import { useApp } from '../lib/AppContext';
import { ApiError, api } from '../lib/api';
import { mapPerson, type Person } from '../lib/feed';
import { clearGraph, clearSaves } from '../lib/graph';
import { forgetShelf } from '../lib/market';
import { clearWallet } from '../lib/wallet';
import { disablePush, enablePush, readPush, syncPushSound, type PushState } from '../lib/push';
import { playChime } from '../lib/chime';
import { toggleSound, useNotes } from '../lib/notifications';
import useAppWake from '../lib/useAppWake';

/**
 * Settings, card for card out of `app/settings/page.tsx`: appearance, language, the
 * account, security, privacy, the blocked people and the danger zone, in the site's
 * order and at the site's own `.settings-*` metrics. A flag is flipped first and
 * written second, which is what the web page does, so the row answers the tap at
 * once and only slides back when the server refuses it.
 *
 * Two rows the site has are handled differently here, because the phone is not a
 * browser. The site's web push row wakes a tab, and this app has no tab to wake, so
 * the row under it wakes the phone instead: one switch, and the card arrives with the
 * bell row's own words. The comment chime keeps the site's own switch and its words,
 * and the bell page's icon stays as the second home for it.
 */

/** The six switches this page is allowed to move, and the field each one writes. */
type FlagKey = 'twoStep' | 'private' | 'notifyEmail' | 'notifyFollowEmail' | 'notifyLoginEmail' | 'notifyMessagePreview';

const FIELD: Record<FlagKey, string> = {
  twoStep: 'two_step',
  private: 'is_private',
  notifyEmail: 'notify_email',
  notifyFollowEmail: 'notify_follow_email',
  notifyLoginEmail: 'notify_login_email',
  notifyMessagePreview: 'notify_message_preview',
};

const SERVED: Array<[string, FlagKey]> = [
  ['two_step', 'twoStep'],
  ['is_private', 'private'],
  ['notify_email', 'notifyEmail'],
  ['notify_follow_email', 'notifyFollowEmail'],
  ['notify_login_email', 'notifyLoginEmail'],
  ['notify_message_preview', 'notifyMessagePreview'],
];

/** The site's own defaults: a private account is off until the row says on, and
    every alert is on until the row says off. */
const readFlag = (row: Record<string, unknown> | null | undefined, key: FlagKey): boolean => {
  const raw = row?.[key];
  return key === 'private' ? raw === true : raw !== false;
};

const flagsFrom = (row: Record<string, unknown>): Record<string, boolean> => {
  const out: Record<string, boolean> = {};
  for (const [from, to] of SERVED) {
    const raw = row[from];
    if (raw === undefined) continue;
    out[to] = to === 'private' ? raw === true : raw !== false;
  }
  return out;
};

/** The five doors the site's Privacy card closes its list with. */
const LEGAL_ROWS: { label: 'privacy' | 'terms' | 'userPolicy' | 'cookies' | 'refundPolicy' | 'contact'; doc: string }[] = [
  { label: 'privacy', doc: 'privacy' },
  { label: 'terms', doc: 'terms' },
  { label: 'userPolicy', doc: 'user-policy' },
  { label: 'cookies', doc: 'cookies' },
  { label: 'refundPolicy', doc: 'refund-policy' },
  { label: 'contact', doc: '' },
];

export default function SettingsScreen() {
  const { me, booted, theme, mode, setMode, lang, setLang, t, signOut, mergeMe } = useApp();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const [toast, setToast] = useState('');
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [blocked, setBlocked] = useState<Person[] | null>(null);
  const [asks, setAsks] = useState(0);
  const [alerts, setAlerts] = useState<PushState>('off');
  const [alertBusy, setAlertBusy] = useState(false);
  const notes = useNotes();
  const gen = useRef(0);
  const pulledAt = useRef(0);

  const showToast = useCallback((message: string) => {
    if (timer.current) clearTimeout(timer.current);
    setToast(message);
    timer.current = setTimeout(() => setToast(''), 2600);
  }, []);

  useEffect(() => () => { if (timer.current) clearTimeout(timer.current); }, []);

  /**
   * The blocked list and the pending asks both belong to the server, so they are
   * read rather than guessed, and re-read whenever the page is reached again: a
   * person unblocked from their own profile should be gone from this list the
   * moment the reader walks back to it.
   */
  const pull = useCallback((force?: boolean) => {
    if (!me) return;
    if (!force && Date.now() - pulledAt.current < 1500) return;
    const mine = ++gen.current;
    pulledAt.current = Date.now();
    api.get<{ results?: Record<string, unknown>[] }>('/api/follows/blocked/')
      .then(row => { if (mine === gen.current) setBlocked((row?.results || []).map(mapPerson)); })
      .catch(() => { if (mine === gen.current) setBlocked([]); });
    api.get<{ results?: Record<string, unknown>[] }>('/api/follows/requests/')
      .then(row => { if (mine === gen.current) setAsks((row?.results || []).length); })
      .catch(() => { if (mine === gen.current) setAsks(0); });
  }, [me?.id]);

  useEffect(() => { if (me) pull(true); }, [me?.id, pull]);
  useFocusEffect(useCallback(() => { pull(); }, [pull]));
  const woke = useAppWake();
  useEffect(() => { if (woke) pull(true); }, [woke, pull]);

  /**
   * The phone's answer lives outside this app: the member can block Exposing in the
   * phone's own settings, and the row would be a lie if it remembered the last tap.
   * A wake is the moment that changes, so the read rides on it.
   */
  useEffect(() => {
    if (!me) {
      setAlerts('off');
      return undefined;
    }
    let live = true;
    void readPush().then(row => { if (live) setAlerts(row); });
    return () => { live = false; };
  }, [me?.id, woke]);

  /**
   * The switch's own write. The bell starts on, at the boot after a sign-in, so this is
   * the member taking it back and giving it again: turning it off cannot revoke the
   * operating system's permission, which is why the write is what stops the cards
   * rather than the permission being taken away, and why a phone that answered no to
   * the prompt is only asked a second time by the person standing here.
   */
  const setAlertsOn = async (on: boolean) => {
    if (!me || alertBusy) return;
    setAlertBusy(true);
    try {
      if (!on) {
        await disablePush();
        setAlerts('off');
        showToast(t('pushOffOk'));
        return;
      }
      const out = await enablePush();
      setAlerts(out);
      showToast(out === 'on' ? t('pushOnOk') : out === 'blocked' ? t('pushBlocked') : t('pushUnavailable'));
    } finally {
      setAlertBusy(false);
    }
  };

  const setFlag = async (key: FlagKey, on: boolean) => {
    if (!me) return;
    const flip = (value: boolean) => mergeMe({ [key]: value });
    flip(on);
    try {
      const row = await api.patch<Record<string, unknown>>(`/api/profiles/${me.username}/`, { [FIELD[key]]: on });
      mergeMe(flagsFrom(row));
      showToast(t('savedOk'));
    } catch (err) {
      flip(!on);
      showToast(err instanceof ApiError && err.detail ? err.detail : 'That setting could not be saved.');
    }
  };

  const unblock = async (username: string) => {
    try {
      await api.del(`/api/blocks/${username}/`);
    } catch (err) {
      showToast(err instanceof ApiError && err.detail ? err.detail : 'That person could not be unblocked.');
      return;
    }
    pull(true);
  };

  const leave = async () => {
    try {
      await signOut();
    } catch { /* the seat ends locally either way */ }
    clearGraph();
    clearSaves();
    clearWallet();
    forgetShelf();
    router.replace('/');
  };

  const flag = (key: FlagKey) => readFlag(me, key);

  return (
    <View style={[st.screen, { backgroundColor: theme.paper }]}>
      <StatusBar style={mode === 'dark' ? 'light' : 'dark'} />
      <View style={[st.header, { paddingTop: insets.top, borderBottomColor: theme.line }]}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t('back')}
          onPress={() => (router.canGoBack() ? router.back() : router.push('/feed'))}
          style={st.headerBack}
          hitSlop={8}
        >
          <Icon name="back" size={22} color={theme.ink} />
        </Pressable>
        <View style={st.headerCopy}>
          <Text allowFontScaling={false} style={[st.headerTitle, { color: theme.ink }]}>{t('settings')}</Text>
          {!!me && (
            <Text allowFontScaling={false} numberOfLines={1} style={[st.headerSub, { color: theme.muted }]}>@{me.username}</Text>
          )}
        </View>
        <View style={st.headerSpacer} />
      </View>

      {!me ? (
        // The seat is still on its way on a cold start, so a signed-in reader is
        // not told to sign in until the app has finished asking.
        <View style={st.empty}>
          {booted && (
            <>
              <Text allowFontScaling={false} style={[st.emptyText, { color: theme.muted }]}>{t('needLogin')}</Text>
              <Pressable
                accessibilityRole="button"
                onPress={() => router.push('/')}
                style={[st.emptyCta, { backgroundColor: theme.brand }]}
              >
                <Text allowFontScaling={false} style={st.emptyCtaText}>{t('signIn')}</Text>
              </Pressable>
            </>
          )}
        </View>
      ) : (
        <ScrollView
          contentContainerStyle={[st.body, { paddingBottom: insets.bottom + 32 }]}
          keyboardShouldPersistTaps="handled"
        >
          <Card title={t('appearance')}>
            <View style={st.choices}>
              <Choice on={mode === 'light'} icon="sun" label="Light" onPress={() => setMode('light')} />
              <Choice on={mode === 'dark'} icon="moon" label="Dark" onPress={() => setMode('dark')} />
            </View>
          </Card>

          <Card title={t('language')}>
            <View style={st.choices}>
              <Choice on={lang === 'en'} mark="EN" label="English" onPress={() => setLang('en')} />
              <Choice on={lang === 'ne'} mark="ने" label="नेपाली" onPress={() => setLang('ne')} />
            </View>
          </Card>

          <Card title={t('account')}>
            <View style={st.account}>
              {/* The notebook the app writes its falls into has no labelled row any more, as
                  asked. Holding the disc is the door: nothing on the screen changes, and the
                  page that reads the notes stays reachable. */}
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={t('crashLog')}
                onLongPress={() => router.push('/problems')}
              >
                <Avatar
                  person={{ id: me.id, name: me.name || me.username, username: me.username, avatar: me.avatar }}
                  size={56}
                />
              </Pressable>
              <View style={st.meta}>
                <View style={st.metaName}>
                  <Text allowFontScaling={false} numberOfLines={1} style={[st.metaTitle, { color: theme.ink }]}>
                    {me.name || me.username}
                  </Text>
                  {me.verified === true && <VerifiedBadge size={15} />}
                </View>
                <Text allowFontScaling={false} numberOfLines={1} style={[st.metaSub, { color: theme.muted }]}>
                  {`@${me.username}${me.email ? ` · ${me.email}` : ''}`}
                </Text>
              </View>
              <Ghost label={t('editProfile')} wide onPress={() => router.push(`/u/${me.username}/edit`)} />
            </View>
            <Row title={t('followRequests')} end>
              <Ghost
                label={t('seeAll')}
                icon="user"
                count={asks}
                onPress={() => router.push(`/u/${me.username}/followers`)}
              />
            </Row>
          </Card>

          <Card title={t('security')}>
            <Row title={t('twoStep')} sub={t('twoStepHint')}>
              <Toggle on={flag('twoStep')} label={t('twoStep')} onPress={() => void setFlag('twoStep', !flag('twoStep'))} />
            </Row>
            <Row title={t('email')} sub={me.email || ''} end>
              {me.emailVerified === true
                ? <Chip kind="approved" icon="check" label={t('verified')} />
                : <Chip kind="pending" label={t('notVerified')} />}
            </Row>
          </Card>

          <Card title={t('privacy')}>
            <Row title={t('privateToggle')} sub={t('privateToggleSub')}>
              <Toggle on={flag('private')} label={t('privateToggle')} onPress={() => void setFlag('private', !flag('private'))} />
            </Row>
            <Row title={t('warnEmails')} sub={t('warnEmailsSub')}>
              <Toggle on={flag('notifyEmail')} label={t('warnEmails')} onPress={() => void setFlag('notifyEmail', !flag('notifyEmail'))} />
            </Row>
            <Row title={t('emailAlerts')} sub={t('emailAlertsSub')}>
              <Toggle
                on={flag('notifyFollowEmail')}
                label={t('emailAlerts')}
                onPress={() => void setFlag('notifyFollowEmail', !flag('notifyFollowEmail'))}
              />
            </Row>
            <Row title={t('loginEmails')} sub={t('loginEmailsSub')}>
              <Toggle
                on={flag('notifyLoginEmail')}
                label={t('loginEmails')}
                onPress={() => void setFlag('notifyLoginEmail', !flag('notifyLoginEmail'))}
              />
            </Row>
            <Row title={t('messagePreview')} sub={t('messagePreviewSub')}>
              <Toggle
                on={flag('notifyMessagePreview')}
                label={t('messagePreview')}
                onPress={() => void setFlag('notifyMessagePreview', !flag('notifyMessagePreview'))}
              />
            </Row>
            <Row
              title={t('pushAlerts')}
              sub={alerts === 'blocked' ? t('pushBlockedSub')
                : alerts === 'unsupported' ? t('pushUnavailable')
                  : t('pushAlertsSub')}
            >
              <Toggle
                on={alerts === 'on'}
                label={t('pushAlerts')}
                disabled={alerts === 'unsupported' || alertBusy}
                onPress={() => void setAlertsOn(alerts !== 'on')}
              />
            </Row>
            <Row title={t('soundAlerts')} sub={t('soundAlertsSub')}>
              <Toggle
                on={notes.sound}
                label={t('soundAlerts')}
                onPress={() => {
                  // The site plays the motif once as the switch turns on, so the reader
                  // hears what they just agreed to. The card's channel moves with the
                  // same key the bell page's icon moves it by.
                  toggleSound();
                  void syncPushSound();
                  if (!notes.sound) playChime();
                }}
              />
            </Row>
            {/* The legal list is one child of the card: the site's own gap sits above
                the block, and the rows inside it stay flush. */}
            <View>
              {LEGAL_ROWS.map((row, i) => (
                <Pressable
                  key={row.label}
                  accessibilityRole="link"
                  accessibilityLabel={t(row.label)}
                  onPress={() => {
                    if (!row.doc) { router.push('/contact'); return; }
                    router.push({ pathname: '/legal/[doc]', params: { doc: row.doc } });
                  }}
                  style={[st.legalRow, { borderBottomColor: theme.line }, i === LEGAL_ROWS.length - 1 ? st.legalEnd : null]}
                >
                  <Text allowFontScaling={false} style={[st.legalText, { color: theme.ink }]}>{t(row.label)}</Text>
                  <Text allowFontScaling={false} style={[st.legalMark, { color: theme.muted }]}>›</Text>
                </Pressable>
              ))}
            </View>
          </Card>

          {blocked && (
            <Card title={t('blockedPeople')}>
              {blocked.length === 0 ? (
                <Text allowFontScaling={false} style={[st.hint, { color: theme.muted }]}>{t('blockedNone')}</Text>
              ) : (
                <View>
                  {blocked.map((person, i) => (
                    <View
                      key={person.id || person.username}
                      style={[st.blockedRow, { borderTopColor: theme.line }, i === 0 ? st.blockedFirst : null]}
                    >
                      <Avatar person={person} size={40} />
                      <View style={st.meta}>
                        <View style={st.metaName}>
                          <Text allowFontScaling={false} numberOfLines={1} style={[st.metaTitle, { color: theme.ink }]}>
                            {person.name || person.username}
                          </Text>
                          {person.verified && <VerifiedBadge size={15} />}
                        </View>
                        <Text allowFontScaling={false} numberOfLines={1} style={[st.metaSub, { color: theme.muted }]}>
                          @{person.username}
                        </Text>
                      </View>
                      <Ghost label={t('unblock')} onPress={() => void unblock(person.username)} />
                    </View>
                  ))}
                </View>
              )}
            </Card>
          )}

          <Card title={t('dangerZone')} danger>
            <Row title={t('deleteAccount')} sub={t('deleteAccountHint')} end>
              <Ghost label={t('deleteAccount')} danger onPress={() => setDeleting(true)} />
            </Row>
          </Card>

          <Pressable
            accessibilityRole="button"
            accessibilityLabel={t('logout')}
            onPress={() => void leave()}
            style={({ pressed }) => [
              st.logout,
              { borderColor: 'rgba(228,1,4,0.35)', backgroundColor: pressed ? 'rgba(228,1,4,0.06)' : 'transparent' },
            ]}
          >
            <Icon name="logout" size={17} color={theme.red} />
            <Text allowFontScaling={false} style={[st.logoutText, { color: theme.red }]}>{t('logout')}</Text>
          </Pressable>

          <Text allowFontScaling={false} style={[st.credit, { color: theme.ink }]}>
            {'Designed and developed by '}
            <Text
              allowFontScaling={false}
              accessibilityRole="link"
              style={[st.creditLink, { color: theme.amber }]}
              onPress={() => void Linking.openURL('https://www.facebook.com/profile.php?id=61589607377897')}
            >
              NepTech Solutions
            </Text>
          </Text>
        </ScrollView>
      )}

      {deleting && me && (
        <DeleteSheet
          email={me.email || ''}
          onClose={() => setDeleting(false)}
          onToast={showToast}
        />
      )}
      <Toast message={toast} floor={0} onClose={() => setToast('')} />
    </View>
  );
}

function Card({ title, danger, children }: { title: string; danger?: boolean; children: React.ReactNode }) {
  const { theme, mode } = useApp();
  return (
    <View style={[st.card, {
      backgroundColor: theme.paper,
      // The site mixes 35% of the danger red into the line; RN has no color-mix,
      // so both answers are baked from the same two tokens.
      borderColor: danger ? (mode === 'dark' ? '#732F32' : '#E5979A') : theme.line,
    }]}>
      <Text allowFontScaling={false} style={[st.cardTitle, { color: theme.ink }]}>{title}</Text>
      {children}
    </View>
  );
}

function Row({ title, sub, children, end }: { title: string; sub?: string; children?: React.ReactNode; end?: boolean }) {
  const { theme } = useApp();
  return (
    <View style={[st.row, { borderBottomColor: theme.line }, end ? st.rowEnd : null]}>
      <View style={st.rowCopy}>
        <Text allowFontScaling={false} style={[st.rowTitle, { color: theme.ink }]}>{title}</Text>
        {!!sub && (
          <Text allowFontScaling={false} style={[st.rowSub, { color: theme.muted }]}>{sub}</Text>
        )}
      </View>
      {children}
    </View>
  );
}

/** The site's `.switch`: a 46x26 track, a 20px knob that travels 20px in 200ms. */
function Toggle({ on, label, onPress, disabled }: {
  on: boolean;
  label: string;
  onPress: () => void;
  disabled?: boolean;
}) {
  const { theme } = useApp();
  const knob = useRef(new Animated.Value(on ? 1 : 0)).current;

  useEffect(() => {
    Animated.timing(knob, {
      toValue: on ? 1 : 0,
      duration: 200,
      easing: Easing.out(Easing.quad),
      useNativeDriver: true,
    }).start();
  }, [on, knob]);

  return (
    <Pressable
      accessibilityRole="switch"
      accessibilityLabel={label}
      accessibilityState={{ checked: on, disabled: disabled === true }}
      onPress={disabled ? undefined : onPress}
      style={[st.switch, { backgroundColor: on ? theme.brand : theme.line }, disabled ? st.switchBusy : null]}
    >
      <Animated.View
        style={[st.knob, { transform: [{ translateX: knob.interpolate({ inputRange: [0, 1], outputRange: [0, 20] }) }] }]}
      />
    </Pressable>
  );
}

function Ghost({ label, icon, count, danger, wide, onPress }: {
  label: string;
  icon?: IconName;
  count?: number;
  danger?: boolean;
  wide?: boolean;
  onPress: () => void;
}) {
  const { theme } = useApp();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={onPress}
      style={({ pressed }) => [
        st.ghost,
        { borderColor: danger ? 'rgba(228,1,4,0.4)' : theme.line },
        wide ? st.ghostWide : null,
        pressed ? { backgroundColor: theme.tint } : null,
      ]}
    >
      {!!icon && <Icon name={icon} size={15} color={theme.ink} />}
      <Text allowFontScaling={false} style={[st.ghostText, { color: danger ? theme.red : theme.ink }]}>{label}</Text>
      {!!count && (
        <View style={[st.count, { backgroundColor: theme.brand }]}>
          <Text allowFontScaling={false} style={st.countText}>{count}</Text>
        </View>
      )}
    </Pressable>
  );
}

function Chip({ kind, icon, label }: { kind: 'pending' | 'approved'; icon?: IconName; label: string }) {
  const { theme } = useApp();
  const ok = kind === 'approved';
  return (
    <View style={[st.chip, { backgroundColor: ok ? 'rgba(0,163,108,0.12)' : theme.amberTint }]}>
      {!!icon && <Icon name={icon} size={12} color={theme.green} />}
      <Text allowFontScaling={false} style={[st.chipText, { color: ok ? theme.green : theme.amberInk }]}>{label}</Text>
    </View>
  );
}

function Choice({ on, label, icon, mark, onPress }: {
  on: boolean;
  label: string;
  icon?: IconName;
  mark?: string;
  onPress: () => void;
}) {
  const { theme } = useApp();
  const tone = on ? theme.brand : theme.ink;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ selected: on }}
      onPress={onPress}
      style={({ pressed }) => [
        st.choice,
        {
          borderColor: on ? theme.brand : theme.line,
          backgroundColor: on ? theme.brandTint : theme.paper,
        },
        pressed && !on ? { backgroundColor: theme.tint } : null,
      ]}
    >
      {!!mark && (
        <Text
          allowFontScaling={false}
          style={[st.mark, {
            backgroundColor: on ? theme.brand : theme.tint,
            color: on ? theme.onBrand : theme.muted,
          }]}
        >
          {mark}
        </Text>
      )}
      {!!icon && <Icon name={icon} size={16} color={tone} />}
      <Text allowFontScaling={false} style={[st.choiceText, { color: tone }]}>{label}</Text>
    </Pressable>
  );
}

/**
 * The two questions the site asks before it deletes an account: the word that
 * unlocks the next step, and the code it mails to the address on file. Nothing is
 * removed until the second answer lands.
 */
function DeleteSheet({ email, onClose, onToast }: {
  email: string;
  onClose: () => void;
  onToast: (message: string) => void;
}) {
  const { theme, t, signOut } = useApp();
  const router = useRouter();
  const [word, setWord] = useState('');
  const [step, setStep] = useState<'word' | 'code'>('word');
  const [challenge, setChallenge] = useState(0);
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const pop = useRef(new Animated.Value(0)).current;
  const box = useRef<React.ComponentRef<typeof TextInput> | null>(null);

  useEffect(() => {
    Animated.timing(pop, { toValue: 1, duration: 200, easing: Easing.out(Easing.ease), useNativeDriver: true }).start();
  }, [pop]);

  const armed = word.trim().toUpperCase() === 'DELETE';

  const askForCode = async () => {
    if (!armed || busy) return;
    setBusy(true);
    setError('');
    try {
      const row = await api.post<{ challenge?: number; detail?: string }>('/api/auth/delete/request/', { confirm: 'DELETE' });
      if (!row?.challenge) {
        setError(row?.detail || 'The server did not start the deletion. Try again.');
        return;
      }
      setChallenge(Number(row.challenge));
      setStep('code');
      onToast(t('deleteCodeSent', { email }));
      setTimeout(() => box.current?.focus(), 60);
    } catch (err) {
      setError(err instanceof ApiError && err.detail ? err.detail : 'The deletion could not be started.');
    } finally {
      setBusy(false);
    }
  };

  const finish = async () => {
    if (busy) return;
    if (code.trim().length < 4) {
      setError('Enter the code from the email.');
      return;
    }
    setBusy(true);
    setError('');
    try {
      await api.post('/api/auth/delete/confirm/', { challenge, code: code.trim() });
      // The account is gone, so the seat is dropped here instead of re-read: the
      // door would only answer that there is nobody left to stand up for.
      try {
        await signOut();
      } catch { /* nothing left to sign out of */ }
      clearGraph();
      clearSaves();
      clearWallet();
      forgetShelf();
      onClose();
      router.replace({ pathname: '/', params: { flashed: t('accountDeleted') } });
    } catch (err) {
      setError(err instanceof ApiError && err.detail ? err.detail : 'That code did not go through.');
      setBusy(false);
    }
  };

  return (
    <Modal visible transparent animationType="none" onRequestClose={() => (busy ? undefined : onClose())}>
      <KeyboardAvoidingView
        behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
        style={st.overlayWrap}
      >
        <View style={st.overlay}>
          <Pressable style={StyleSheet.absoluteFill} accessibilityLabel={t('close')} onPress={() => (busy ? undefined : onClose())} />
          <Animated.View
            accessibilityViewIsModal
            style={[st.sheet, {
              backgroundColor: theme.paper,
              opacity: pop,
              transform: [{ scale: pop.interpolate({ inputRange: [0, 1], outputRange: [0.94, 1] }) }],
            }]}
          >
            <View style={[st.sheetHead, { borderBottomColor: theme.line }]}>
              <Text allowFontScaling={false} style={[st.sheetTitle, { color: theme.ink }]}>{t('deleteAccount')}</Text>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={t('close')}
                disabled={busy}
                onPress={onClose}
                style={({ pressed }) => [st.sheetClose, pressed ? { backgroundColor: theme.tint } : null]}
              >
                <Icon name="x" size={20} color={theme.ink} />
              </Pressable>
            </View>

            <View style={st.sheetBody}>
              {step === 'word' ? (
                <>
                  <Text allowFontScaling={false} style={[st.warn, { color: theme.muted }]}>{t('deleteAccountHint')}</Text>
                  <Text allowFontScaling={false} style={[st.fieldLabel, { color: theme.muted }]}>{t('deleteTypeHint')}</Text>
                  <TextInput
                    style={[st.input, { borderColor: theme.line, backgroundColor: theme.paper, color: theme.ink }]}
                    value={word}
                    onChangeText={setWord}
                    autoCapitalize="characters"
                    autoCorrect={false}
                    autoComplete="off"
                    placeholder="DELETE"
                    placeholderTextColor={theme.muted}
                    onSubmitEditing={() => void askForCode()}
                  />
                </>
              ) : (
                <>
                  <Text allowFontScaling={false} style={[st.warn, { color: theme.muted }]}>{t('deleteCodeSent', { email })}</Text>
                  <Text allowFontScaling={false} style={[st.fieldLabel, { color: theme.muted }]}>{t('deleteCodeTitle')}</Text>
                  <TextInput
                    ref={box}
                    style={[st.input, { borderColor: theme.line, backgroundColor: theme.paper, color: theme.ink }]}
                    value={code}
                    onChangeText={(next) => setCode(next.replace(/\D/g, ''))}
                    keyboardType="number-pad"
                    maxLength={6}
                    autoComplete="one-time-code"
                    textContentType="oneTimeCode"
                    placeholder="000000"
                    placeholderTextColor={theme.muted}
                    onSubmitEditing={() => void finish()}
                  />
                  <Text allowFontScaling={false} style={[st.fieldCount, { color: theme.muted }]}>{t('deleteCodeHint')}</Text>
                </>
              )}

              {!!error && (
                <Text allowFontScaling={false} style={[st.error, { color: theme.red }]}>{error}</Text>
              )}

              <Pressable
                accessibilityRole="button"
                disabled={busy || (step === 'word' && !armed)}
                onPress={() => {
                  if (step === 'word') void askForCode();
                  else void finish();
                }}
                style={({ pressed }) => [
                  st.submit,
                  { backgroundColor: theme.red, opacity: busy || (step === 'word' && !armed) ? 0.5 : 1 },
                  pressed ? { backgroundColor: '#B42318' } : null,
                ]}
              >
                <Text allowFontScaling={false} style={st.submitText}>{busy ? '…' : t('deleteConfirm')}</Text>
              </Pressable>
            </View>
          </Animated.View>
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

const st = StyleSheet.create({
  screen: { flex: 1 },
  header: {
    flexDirection: 'row', alignItems: 'center', gap: 10,
    minHeight: 56, paddingHorizontal: 14, borderBottomWidth: 1,
  },
  headerBack: { width: 36, height: 36, alignItems: 'center', justifyContent: 'center' },
  headerCopy: { flex: 1 },
  headerTitle: { fontSize: 17, fontWeight: '800' },
  headerSub: { fontSize: 12.5, marginTop: 1 },
  headerSpacer: { width: 36 },

  // .settings-body
  body: { gap: 14, padding: 16 },
  // .settings-card
  card: { borderWidth: 1, borderRadius: 16, padding: 16, gap: 12 },
  cardTitle: { fontSize: 15, fontWeight: '800' },
  // .settings-choices / .settings-choice
  choices: { flexDirection: 'row', gap: 8 },
  choice: {
    flex: 1, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 7,
    paddingVertical: 11, paddingHorizontal: 10, borderWidth: 1, borderRadius: 12,
  },
  choiceText: { fontSize: 13.5, fontWeight: '600' },
  mark: { fontSize: 11, fontWeight: '800', paddingHorizontal: 7, paddingVertical: 2, borderRadius: 6, overflow: 'hidden' },

  // .settings-account (+ its phone rule: the button takes the whole next line)
  account: { flexDirection: 'row', alignItems: 'center', gap: 12, flexWrap: 'wrap' },
  meta: { flex: 1, gap: 2, minWidth: 0 },
  metaName: { flexDirection: 'row', alignItems: 'center', gap: 5 },
  metaTitle: { fontSize: 15, fontWeight: '700' },
  metaSub: { fontSize: 12.5 },

  // .settings-row
  row: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 10, borderBottomWidth: 1 },
  rowEnd: { borderBottomWidth: 0, paddingBottom: 0 },
  rowCopy: { flex: 1, gap: 2, minWidth: 0 },
  rowTitle: { fontSize: 14, fontWeight: '700' },
  rowSub: { fontSize: 12, lineHeight: 17 },

  count: { minWidth: 18, height: 18, borderRadius: 9, paddingHorizontal: 5, alignItems: 'center', justifyContent: 'center' },
  countText: { fontSize: 11, fontWeight: '700', color: '#FFFFFF' },
  hint: { fontSize: 12.5, lineHeight: 19 },

  // .settings-blocked-row
  blockedRow: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 8, borderTopWidth: 1 },
  blockedFirst: { borderTopWidth: 0 },

  // .settings-legal a
  legalRow: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
    paddingVertical: 11, paddingHorizontal: 2, borderBottomWidth: 1,
  },
  legalEnd: { borderBottomWidth: 0 },
  legalText: { fontSize: 14 },
  legalMark: { fontSize: 18 },

  // .settings-logout
  logout: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8,
    paddingVertical: 13, borderRadius: 12, borderWidth: 1,
  },
  logoutText: { fontSize: 14, fontWeight: '700' },

  credit: { fontSize: 12, fontWeight: '700', textAlign: 'right', marginTop: 14 },
  creditLink: { textDecorationLine: 'underline' },

  // .switch / .switch-knob
  switch: { width: 46, height: 26, borderRadius: 13, justifyContent: 'center', flexShrink: 0 },
  // A switch the phone cannot move stays on the page and goes grey, the way a closed
  // door is greyed rather than taken off the rail.
  switchBusy: { opacity: 0.55 },
  knob: {
    position: 'absolute', left: 3, top: 3, width: 20, height: 20, borderRadius: 10,
    backgroundColor: '#FFFFFF',
    shadowColor: '#000000', shadowOpacity: 0.25, shadowRadius: 4, shadowOffset: { width: 0, height: 1 },
    elevation: 2,
  },

  // .ghost-btn
  ghost: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6,
    paddingHorizontal: 14, paddingVertical: 8, borderWidth: 1, borderRadius: 9999, flexShrink: 0,
  },
  ghostWide: { width: '100%' },
  ghostText: { fontSize: 13, fontWeight: '600' },

  // .status-chip
  chip: {
    flexDirection: 'row', alignItems: 'center', gap: 4, paddingHorizontal: 10, paddingVertical: 3,
    borderRadius: 9999, flexShrink: 0,
  },
  chipText: { fontSize: 11.5, fontWeight: '700', textTransform: 'capitalize' },

  // .feed-empty
  empty: { paddingVertical: 60, paddingHorizontal: 24, alignItems: 'center', gap: 12 },
  emptyText: { fontSize: 14, textAlign: 'center' },
  emptyCta: { paddingHorizontal: 18, paddingVertical: 10, borderRadius: 9999 },
  emptyCtaText: { fontSize: 14, fontWeight: '700', color: '#FFFFFF' },

  // .delete-account-modal
  overlayWrap: { flex: 1 },
  overlay: {
    flex: 1, alignItems: 'center', justifyContent: 'center', padding: 20,
    backgroundColor: 'rgba(15,20,25,0.4)',
  },
  sheet: { width: '100%', maxWidth: 440, borderRadius: 16, overflow: 'hidden' },
  sheetHead: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', padding: 16, borderBottomWidth: 1 },
  sheetTitle: { fontSize: 15, fontWeight: '800' },
  sheetClose: { width: 34, height: 34, borderRadius: 17, alignItems: 'center', justifyContent: 'center' },
  sheetBody: { gap: 14, paddingTop: 14, paddingHorizontal: 18, paddingBottom: 20 },
  warn: { fontSize: 14, lineHeight: 21 },
  fieldLabel: { fontSize: 12.5, fontWeight: '700' },
  input: { borderWidth: 1, borderRadius: 10, paddingHorizontal: 12, paddingVertical: 10, fontSize: 14 },
  fieldCount: { fontSize: 11.5, textAlign: 'right' },
  error: { fontSize: 13 },
  submit: { paddingVertical: 10, borderRadius: 8, alignItems: 'center', justifyContent: 'center' },
  submitText: { fontSize: 14, fontWeight: '700', color: '#FFFFFF' },
});
