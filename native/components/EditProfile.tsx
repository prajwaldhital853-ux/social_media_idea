import React, { useEffect, useRef, useState } from 'react';
import {
  Dimensions, Image, Keyboard, Pressable, ScrollView, StyleSheet, Switch, Text, TextInput, View,
} from 'react-native';
import { StatusBar } from 'expo-status-bar';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Avatar from './Avatar';
import CityField from './CityField';
import CropSheet, { type CropSheetHandle } from './CropSheet';
import DatePicker, { todayIso } from './DatePicker';
import Icon from './Icon';
import { LiftProvider } from './AuthScreen';
import SelectField from './SelectField';
import { useApp } from '../lib/AppContext';
import { ApiError, api, mediaUrl } from '../lib/api';
import { findCity } from '../lib/cities';
import { setProfileDraft } from '../lib/draftMedia';
import { AVATAR_EDGE, COVER_EDGE, pickPicture } from '../lib/pickMedia';

/**
 * The profile editor, ported row for row from `components/EditProfileModal.tsx`:
 * the same fields in the same order, the same limits, the same refusals, and the
 * same picture door (the file is framed and zoomed on the phone, resized to the
 * web's own edge, handed to `POST /api/uploads/`, and the url is what the JSON
 * patch carries). The site opens it as a dialog over the profile; a phone screen
 * is the whole window, so it is a route the profile's own button pushes.
 */

interface ProfileEdit {
  id?: number;
  username?: string;
  name?: string;
  bio?: string;
  avatar_url?: string;
  cover_url?: string;
  dob?: string;
  country?: string;
  province?: string;
  city?: string;
  phone?: string;
  website?: string;
  links?: { label: string; url: string }[];
  is_private?: boolean;
}

interface LinkRow {
  label: string;
  url: string;
}

/** The whole country list the site sells targeting from. */
const COUNTRIES = ['Nepal'];
const countryOptions = (current?: string): string[] =>
  current && !COUNTRIES.includes(current) ? [...COUNTRIES, current] : COUNTRIES;

/** The site's `safeUrl`: a web address only, with nothing else allowed through. */
const safeUrl = (raw?: string | null): string | null => {
  const value = (raw || '').trim();
  return /^https?:\/\/[^\s]+\.[^\s]+/i.test(value) ? value : null;
};

/** The label a link gets when its author left it blank, which is the host. */
const hostOf = (url: string): string =>
  url.trim().replace(/^https?:\/\//i, '').split('/')[0].split('?')[0];

export default function EditProfile() {
  const { me, mode, theme, t, readSession } = useApp();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const params = useLocalSearchParams<{ username: string }>();
  const username = decodeURIComponent(String(params.username || (me?.username as string) || ''));

  const [stage, setStage] = useState<'loading' | 'ready' | 'error'>('loading');
  const [name, setName] = useState('');
  const [bio, setBio] = useState('');
  const [country, setCountry] = useState('Nepal');
  const [province, setProvince] = useState('');
  const [city, setCity] = useState('');
  const [avatar, setAvatar] = useState('');
  const [cover, setCover] = useState('');
  const [dob, setDob] = useState('');
  const [phone, setPhone] = useState('');
  const [website, setWebsite] = useState('');
  const [links, setLinks] = useState<LinkRow[]>([]);
  const [isPrivate, setIsPrivate] = useState(false);
  const [busy, setBusy] = useState(false);
  const [uploading, setUploading] = useState(0);
  const [error, setError] = useState('');
  /** The city the row arrived with, so a name typed before the list existed stays. */
  const seedCity = useRef('');
  /** The sheet a picture is framed in before a byte leaves the phone. */
  const cropper = useRef<CropSheetHandle>(null);
  /** A picture that reached the server costs the profile page its cached shelves. */
  const movedPic = useRef(false);

  const scroll = useRef<React.ComponentRef<typeof ScrollView> | null>(null);
  const offset = useRef(0);
  const keys = useRef(0);
  const [keyboard, setKeyboard] = useState(0);

  useEffect(() => {
    const shown = Keyboard.addListener('keyboardDidShow', (e) => {
      keys.current = e.endCoordinates?.height || 0;
      setKeyboard(keys.current);
    });
    const hidden = Keyboard.addListener('keyboardDidHide', () => {
      keys.current = 0;
      setKeyboard(0);
    });
    return () => { shown.remove(); hidden.remove(); };
  }, []);

  /**
   * The same answer the sign-in screens give: a field, and the list it opens,
   * have to sit above the keys rather than under them.
   */
  const lift = (node: React.ComponentRef<typeof View> | null, room = 0) => {
    const sv = scroll.current;
    if (!node || !sv) return;
    node.measureInWindow((_x, y, _w, h) => {
      const band = Dimensions.get('window').height - keys.current;
      const needs = y + h + room;
      if (needs <= band - 16) return;
      const dy = Math.min(needs - (band - 16), Math.max(0, y - 96));
      sv.scrollTo({ y: Math.max(0, offset.current + dy), animated: true });
    });
  };

  useEffect(() => {
    if (!username) { setStage('error'); return; }
    api.get<ProfileEdit>(`/api/profiles/${username}/`)
      .then((row) => {
        setName(row.name || '');
        setBio(row.bio || '');
        setCountry(row.country || 'Nepal');
        setProvince(row.province || '');
        setCity(row.city || '');
        seedCity.current = (row.city || '').trim();
        setAvatar(row.avatar_url || '');
        setCover(row.cover_url || '');
        setDob(row.dob || '');
        setPhone(row.phone || '');
        setWebsite(row.website || '');
        setLinks((row.links || []).filter(l => l && (l.label || l.url)).map(l => ({ label: l.label || '', url: l.url || '' })));
        setIsPrivate(row.is_private === true);
        setStage('ready');
      })
      .catch(() => setStage('error'));
  }, [username]);

  const refuse = (message: string) => {
    setError(message);
  };

  const upload = async (edge: number, kind: 'avatar' | 'cover') => {
    if (busy) return;
    setBusy(true);
    setUploading(0);
    setError('');
    try {
      // The circle gets a square frame with a round hole in it; a banner is framed
      // to whatever shape the file itself has, which is what the site shows it in.
      const got = await pickPicture(edge, kind, 10, (pct) => setUploading(pct), (still) => {
        setUploading(0);
        return cropper.current?.crop(kind === 'avatar'
          ? { ...still, ratio: 1, round: true, max: AVATAR_EDGE }
          : { ...still, max: COVER_EDGE }) || Promise.resolve(null);
      });
      if (!got) return;
      movedPic.current = true;
      if (kind === 'avatar') setAvatar(got.url); else setCover(got.url);
    } catch (err) {
      refuse(err instanceof ApiError && err.detail
        ? err.detail
        : (err instanceof Error && err.message ? err.message : 'That image could not be read. Try another one.'));
    } finally {
      setBusy(false);
      setUploading(0);
    }
  };

  /** Deleting a picture is its own action, not a side effect of saving the form. */
  const removeImage = async (kind: 'avatar' | 'cover') => {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      await api.patch<ProfileEdit>(
        `/api/profiles/${username}/`,
        kind === 'avatar' ? { avatar_url: '' } : { cover_url: '' },
      );
      movedPic.current = true;
      if (kind === 'avatar') setAvatar(''); else setCover('');
      setProfileDraft<ProfileEdit>({
        username,
        row: kind === 'avatar' ? { avatar_url: '' } : { cover_url: '' },
        pictures: true,
      });
      void readSession().catch(() => undefined);
    } catch (err) {
      refuse(err instanceof ApiError && err.detail
        ? err.detail
        : (err instanceof Error && err.message ? err.message : 'That picture could not be removed.'));
    } finally {
      setBusy(false);
    }
  };

  /**
   * The profile page is the screen this one came from, and the site folds a saved
   * row into it on the spot instead of waiting for the next read: the new picture
   * paints on the frame the reader returns to, and a picture that moved takes the
   * cached shelves with it so no post card keeps showing the old banner.
   */
  const handoff = (row: ProfileEdit) => {
    setProfileDraft<ProfileEdit>({ username, row, pictures: movedPic.current });
    movedPic.current = false;
  };

  const submit = async () => {
    if (busy) return;
    if (!name.trim()) { refuse('A display name is needed before saving.'); return; }
    if (phone.trim() && !/^[+]?[0-9 ()-]{6,40}$/.test(phone.trim())) { refuse(t('phoneBad')); return; }
    if (website.trim() && !safeUrl(website)) { refuse(t('linkBad')); return; }
    const filled = links.filter(l => l.url.trim() || l.label.trim());
    for (const row of filled) {
      if (!safeUrl(row.url)) { refuse(t('linkBad')); return; }
    }
    // A city that arrived before the list existed stays where it is; anything typed
    // now has to be a place a payer can aim a campaign at.
    const untouched = city.trim() === seedCity.current;
    const settled = findCity(city) || (untouched ? city.trim() : '');
    if (city.trim() && !settled) { refuse(t('cityFromList')); return; }
    setBusy(true);
    setError('');
    try {
      const row = await api.patch<ProfileEdit>(`/api/profiles/${username}/`, {
        name: name.trim(),
        bio: bio.trim(),
        avatar_url: avatar,
        cover_url: cover,
        dob: dob || null,
        country,
        province: province.trim(),
        city: settled,
        phone: phone.trim(),
        website: website.trim(),
        links: filled.map(l => ({ label: l.label.trim() || hostOf(l.url), url: safeUrl(l.url) as string })),
        is_private: isPrivate,
      });
      handoff(row);
      void readSession().catch(() => undefined);
      if (router.canGoBack()) router.back();
      else router.replace(`/u/${username}`);
    } catch (err) {
      refuse(err instanceof ApiError && err.detail
        ? err.detail
        : (err instanceof Error && err.message ? err.message : 'Your profile could not be saved.'));
      setBusy(false);
    }
  };

  const floor = keyboard ? keyboard : insets.bottom;
  const picture = mediaUrl(avatar);
  const banner = mediaUrl(cover);
  const photoWord = uploading ? `Uploading ${uploading}%` : busy ? '…' : t('changePhoto');

  return (
    <View style={[s.screen, { backgroundColor: theme.paper, paddingBottom: floor }]}>
      <StatusBar style={mode === 'dark' ? 'light' : 'dark'} />
      <View style={[s.header, { paddingTop: insets.top, borderBottomColor: theme.line }]}>
        <Pressable accessibilityRole="button" accessibilityLabel={t('back')} onPress={() => router.back()} style={s.headerBack} hitSlop={8}>
          <Icon name="back" size={22} color={theme.ink} />
        </Pressable>
        <Text allowFontScaling={false} numberOfLines={1} style={[s.headerTitle, { color: theme.ink }]}>{t('editProfile')}</Text>
        <View style={s.headerSpacer} />
      </View>

      {stage === 'loading' ? (
        // The row is read before the boxes are drawn: half a form with empty answers
        // reads as a broken profile rather than as one still arriving.
        <View style={s.body} />
      ) : stage === 'error' ? (
        <View style={s.center}>
          <Text style={[s.muted, { color: theme.muted }]}>{t('listFailed')}</Text>
        </View>
      ) : (
        <LiftProvider value={{ lift }}>
          <ScrollView
            ref={scroll}
            contentContainerStyle={s.body}
            keyboardShouldPersistTaps="always"
            onScroll={(e) => { offset.current = e.nativeEvent.contentOffset.y; }}
            scrollEventThrottle={16}
          >
            <View style={s.avatarRow}>
              <Avatar person={{ username, name, avatar: avatar || undefined }} size={72} />
              <Pressable
                accessibilityRole="button"
                disabled={busy}
                onPress={() => { void upload(AVATAR_EDGE, 'avatar'); }}
                style={({ pressed }) => [s.pill, {
                  borderColor: theme.line,
                  backgroundColor: pressed ? theme.tint : theme.surface,
                }, busy ? s.dim : null]}
              >
                <Icon name="camera" size={15} color={theme.ink} />
                <Text allowFontScaling={false} style={[s.pillText, { color: theme.ink }]}>{photoWord}</Text>
              </Pressable>
              {!!avatar && (
                <Pressable accessibilityRole="button" disabled={busy} onPress={() => { void removeImage('avatar'); }} style={s.remove}>
                  <Icon name="x" size={15} color={theme.muted} />
                  <Text allowFontScaling={false} style={[s.removeText, { color: theme.muted }]}>{t('removePhoto')}</Text>
                </Pressable>
              )}
            </View>

            <View style={s.coverRow}>
              <View style={[s.coverBox, { borderColor: theme.line, backgroundColor: theme.surface }]}>
                {banner ? (
                  <Image source={{ uri: banner }} style={s.coverImage} resizeMode="cover" resizeMethod="resize" accessibilityLabel={t('changeCover')} />
                ) : (
                  <Icon name="photo" size={20} color={theme.muted} />
                )}
              </View>
              <Pressable
                accessibilityRole="button"
                disabled={busy}
                onPress={() => { void upload(COVER_EDGE, 'cover'); }}
                style={({ pressed }) => [s.pill, {
                  borderColor: theme.line,
                  backgroundColor: pressed ? theme.tint : theme.surface,
                }, busy ? s.dim : null]}
              >
                <Icon name="camera" size={15} color={theme.ink} />
                <Text allowFontScaling={false} style={[s.pillText, { color: theme.ink }]}>
                  {uploading ? `Uploading ${uploading}%` : busy ? '…' : t('changeCover')}
                </Text>
              </Pressable>
              {!!cover && (
                <Pressable accessibilityRole="button" disabled={busy} onPress={() => { void removeImage('cover'); }} style={s.remove}>
                  <Icon name="x" size={15} color={theme.muted} />
                  <Text allowFontScaling={false} style={[s.removeText, { color: theme.muted }]}>{t('removeCover')}</Text>
                </Pressable>
              )}
            </View>

            <Text style={[s.label, { color: theme.muted }]}>{t('fullName')}</Text>
            <Field value={name} onChangeText={setName} maxLength={60} placeholder={t('fullName')} />

            <Text style={[s.label, { color: theme.muted }]}>{t('bio')}</Text>
            <Field value={bio} onChangeText={setBio} maxLength={160} placeholder={t('bio')} multiline />
            <Text style={[s.count, { color: theme.muted }]}>{`${bio.length}/160`}</Text>

            <Text style={[s.label, { color: theme.muted }]}>{t('dob')}</Text>
            <DatePicker value={dob} onChange={setDob} max={todayIso()} />

            <View style={s.fieldRow}>
              <View style={s.half}>
                <Text style={[s.label, { color: theme.muted }]}>{t('country')}</Text>
                <SelectField label={t('country')} options={countryOptions(country)} value={country} onPick={setCountry} />
              </View>
              <View style={s.half}>
                <Text style={[s.label, { color: theme.muted }]}>{t('province')}</Text>
                <Field value={province} onChangeText={setProvince} maxLength={40} placeholder={t('province')} />
              </View>
            </View>

            <Text style={[s.label, { color: theme.muted }]}>{t('city')}</Text>
            <CityField text={city} onText={setCity} onPick={setCity} placeholder={t('cityPick')} />

            <View style={s.fieldRow}>
              <View style={s.half}>
                <Text style={[s.label, { color: theme.muted }]}>{t('phone')}</Text>
                <Field value={phone} onChangeText={setPhone} maxLength={40} placeholder="+977 98 00000000" keyboardType="phone-pad" />
              </View>
              <View style={s.half}>
                <Text style={[s.label, { color: theme.muted }]}>{t('website')}</Text>
                <Field value={website} onChangeText={setWebsite} maxLength={160} placeholder={t('linkUrl')} autoCapitalize="none" />
              </View>
            </View>

            <View style={s.links}>
              <Text style={[s.linksTitle, { color: theme.muted }]}>{t('links')}</Text>
              {links.map((row, i) => (
                <View style={s.linkRow} key={i}>
                  <View style={s.linkLabel}>
                    <TextInput
                      style={[s.input, s.tight, { borderColor: theme.line, backgroundColor: theme.paper, color: theme.ink }]}
                      value={row.label}
                      maxLength={40}
                      placeholder={t('linkLabel')}
                      placeholderTextColor={theme.muted}
                      autoComplete="off"
                      autoCapitalize="none"
                      onChangeText={(v) => setLinks(prev => prev.map((r, j) => (j === i ? { ...r, label: v } : r)))}
                    />
                  </View>
                  <View style={s.linkUrl}>
                    <TextInput
                      style={[s.input, s.tight, { borderColor: theme.line, backgroundColor: theme.paper, color: theme.ink }]}
                      value={row.url}
                      maxLength={300}
                      placeholder={t('linkUrl')}
                      placeholderTextColor={theme.muted}
                      autoComplete="off"
                      autoCapitalize="none"
                      onChangeText={(v) => setLinks(prev => prev.map((r, j) => (j === i ? { ...r, url: v } : r)))}
                    />
                  </View>
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={t('removeLink')}
                    onPress={() => setLinks(prev => prev.filter((_, j) => j !== i))}
                    style={[s.linkRemove, { borderColor: theme.line }]}
                  >
                    <Icon name="x" size={14} color={theme.muted} />
                  </Pressable>
                </View>
              ))}
              {links.length < 8 && (
                <Pressable
                  accessibilityRole="button"
                  onPress={() => setLinks(prev => [...prev, { label: '', url: '' }])}
                  style={[s.linkAdd, { borderColor: theme.line }]}
                >
                  <Icon name="plus" size={14} color={theme.muted} />
                  <Text allowFontScaling={false} style={[s.linkAddText, { color: theme.muted }]}>{t('addLink')}</Text>
                </Pressable>
              )}
            </View>

            <View style={[s.privateRow, { borderColor: theme.line, backgroundColor: theme.surface }]}>
              <View style={s.privateCopy}>
                <Text style={[s.privateTitle, { color: theme.ink }]}>{t('privateToggle')}</Text>
                <Text style={[s.privateSub, { color: theme.muted }]}>{t('privateToggleSub')}</Text>
              </View>
              <Switch
                value={isPrivate}
                onValueChange={setIsPrivate}
                trackColor={{ false: theme.line, true: theme.brandRing }}
                thumbColor={isPrivate ? theme.brand : theme.muted}
              />
            </View>

            {!!error && (
              <View style={s.errorBox}><Text style={[s.error, { color: theme.red }]}>{error}</Text></View>
            )}

            <Pressable
              accessibilityRole="button"
              disabled={busy}
              onPress={() => { void submit(); }}
              style={[s.save, { backgroundColor: theme.brand }, busy ? s.dim : null]}
            >
              <Text allowFontScaling={false} style={s.saveText}>{busy ? 'Saving…' : t('save')}</Text>
            </Pressable>
          </ScrollView>
        </LiftProvider>
      )}
      <CropSheet ref={cropper} />
    </View>
  );
}

/** One labelled box, at the site's `.field` metrics. */
function Field({ value, onChangeText, maxLength, placeholder, keyboardType, autoCapitalize, multiline }: {
  value: string;
  onChangeText: (next: string) => void;
  maxLength: number;
  placeholder?: string;
  keyboardType?: 'default' | 'phone-pad';
  autoCapitalize?: 'none' | 'sentences';
  multiline?: boolean;
}) {
  const { theme } = useApp();
  return (
    <TextInput
      style={[
        s.input,
        { borderColor: theme.line, backgroundColor: theme.paper, color: theme.ink },
        multiline ? s.multiline : null,
      ]}
      value={value}
      onChangeText={onChangeText}
      maxLength={maxLength}
      placeholder={placeholder}
      placeholderTextColor={theme.muted}
      keyboardType={keyboardType || 'default'}
      autoCapitalize={autoCapitalize || 'sentences'}
      autoComplete="off"
      multiline={multiline}
    />
  );
}

const s = StyleSheet.create({
  screen: { flex: 1 },
  header: {
    flexDirection: 'row', alignItems: 'center', gap: 10,
    minHeight: 56, paddingHorizontal: 14, borderBottomWidth: 1,
  },
  headerBack: { width: 36, height: 36, alignItems: 'center', justifyContent: 'center' },
  headerTitle: { flex: 1, textAlign: 'center', fontSize: 15, fontWeight: '700' },
  headerSpacer: { width: 36 },
  center: { paddingVertical: 60, alignItems: 'center' },
  muted: { fontSize: 14 },
  body: { padding: 16, paddingBottom: 40 },

  // .edit-avatar-row / .edit-cover-row
  avatarRow: { flexDirection: 'row', alignItems: 'center', gap: 14, marginBottom: 12 },
  coverRow: { flexDirection: 'row', alignItems: 'center', gap: 12, marginBottom: 12 },
  coverBox: {
    width: 132, height: 56, borderRadius: 10, borderWidth: 1, overflow: 'hidden',
    alignItems: 'center', justifyContent: 'center',
  },
  coverImage: { width: 132, height: 56 },
  pill: {
    flexDirection: 'row', alignItems: 'center', gap: 7, paddingHorizontal: 14, paddingVertical: 8,
    borderWidth: 1, borderRadius: 9999,
  },
  pillText: { fontSize: 13, fontWeight: '600' },
  remove: { flexDirection: 'row', alignItems: 'center', gap: 5, paddingHorizontal: 4, paddingVertical: 5 },
  removeText: { fontSize: 13, fontWeight: '600' },
  dim: { opacity: 0.55 },

  // .field
  label: { fontSize: 12.5, fontWeight: '700', marginBottom: 6 },
  input: {
    width: '100%', borderWidth: 1, borderRadius: 10, fontSize: 14,
    paddingHorizontal: 12, paddingVertical: 10, marginBottom: 12,
  },
  multiline: { minHeight: 60, textAlignVertical: 'top', lineHeight: 21 },
  count: { fontSize: 11.5, textAlign: 'right', marginTop: -8, marginBottom: 12 },
  fieldRow: { flexDirection: 'row', gap: 10 },
  half: { flex: 1, minWidth: 140 },

  // .edit-links
  links: { gap: 8, marginBottom: 12 },
  linksTitle: { fontSize: 12.5, fontWeight: '700' },
  linkRow: { flexDirection: 'row', gap: 8, alignItems: 'flex-start' },
  linkLabel: { width: '34%' },
  linkUrl: { flex: 1 },
  tight: { marginBottom: 0 },
  linkRemove: { width: 34, height: 34, borderRadius: 9, borderWidth: 1, alignItems: 'center', justifyContent: 'center' },
  linkAdd: {
    alignSelf: 'flex-start', flexDirection: 'row', alignItems: 'center', gap: 6,
    borderWidth: 1, borderStyle: 'dashed', borderRadius: 10, paddingHorizontal: 12, paddingVertical: 7,
  },
  linkAddText: { fontSize: 12.5, fontWeight: '700' },

  // .edit-private-row
  privateRow: { flexDirection: 'row', alignItems: 'center', gap: 12, padding: 12, borderWidth: 1, borderRadius: 12, marginBottom: 12 },
  privateCopy: { flex: 1, gap: 2 },
  privateTitle: { fontSize: 13.5, fontWeight: '700' },
  privateSub: { fontSize: 12, lineHeight: 17 },

  errorBox: {
    borderWidth: 1, borderColor: 'rgba(228,1,4,0.25)', backgroundColor: 'rgba(228,1,4,0.07)',
    borderRadius: 10, paddingHorizontal: 12, paddingVertical: 8, marginBottom: 12,
  },
  error: { fontSize: 13 },
  save: { paddingVertical: 10, borderRadius: 8, alignItems: 'center', justifyContent: 'center' },
  saveText: { fontSize: 14, fontWeight: '700', color: '#FFFFFF' },
});
