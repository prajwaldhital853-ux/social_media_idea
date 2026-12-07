import React, { useEffect, useRef, useState } from 'react';
import {
  Animated, Easing, Image, Modal, Pressable, ScrollView, StyleSheet, Text, TextInput, View,
} from 'react-native';
import Icon from './Icon';
import SelectField from './SelectField';
import { useApp } from '../lib/AppContext';
import { ApiError, api } from '../lib/api';
import { SHIPPED, fetchLimits, type Limits } from '../lib/limits';
import { mapListing, type Listing } from '../lib/market';
import { pickAttachments, type Attachment } from '../lib/pickMedia';
import useKeyboardBand from '../lib/useKeyboardBand';

/**
 * The offer a member puts on the shelf, in the same card the site raises over the
 * market: title, sentence, price and category on one line, place, then the pictures.
 *
 * Five pictures and five hundred words, which is where a description stops being one
 * on a phone. A refusal is printed inside the card, the way `.form-error` does, so the
 * words stand next to the field they are about instead of vanishing from the foot.
 */

const MAX_PHOTOS = 5;
const MAX_WORDS = 500;
const MAX_CHARS = 5000;

const wordsOf = (value: string): number => (value.trim() ? value.trim().split(/\s+/).length : 0);

/** Keep the text exactly as typed, up to the last word the limit allows. */
function capWords(value: string): string {
  if (wordsOf(value) <= MAX_WORDS) return value;
  let out = '';
  let seen = 0;
  for (const chunk of value.split(/(\s+)/)) {
    if (!chunk) continue;
    if (/^\s+$/.test(chunk)) { out += chunk; continue; }
    if (seen === MAX_WORDS) break;
    out += chunk;
    seen += 1;
  }
  return out.trimEnd();
}

interface Props {
  /** The desk's own categories, in the order the site's dropdown prints them. */
  categories: string[];
  /** The offer being rewritten. Without it the card is a new one. */
  existing?: Listing;
  onClose: () => void;
  onSaved: (row: Listing) => void;
}

export default function ListingForm({ categories, existing, onClose, onSaved }: Props) {
  const { me, theme, t } = useApp();
  const band = useKeyboardBand();
  const pop = useRef(new Animated.Value(0)).current;

  const [limits, setLimits] = useState<Limits>(SHIPPED);
  const [title, setTitle] = useState(existing?.title || '');
  const [desc, setDesc] = useState(existing?.desc || '');
  const [price, setPrice] = useState(existing ? String(existing.price) : '');
  const [category, setCategory] = useState(existing?.category || categories[0] || 'Other');
  const [location, setLocation] = useState(
    existing?.location || (typeof me?.city === 'string' ? (me.city as string) : ''),
  );
  // The row's own pictures come back as the writer left them: the site hands the
  // absolute url it was given straight back to the same door.
  const [media, setMedia] = useState<Attachment[]>(
    (existing?.media || []).map(shot => ({
      uri: shot.src, url: shot.src, kind: 'image' as const, width: 0, height: 0, duration: 0,
    })),
  );
  const [url, setUrl] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [sending, setSending] = useState<{ name: string; pct: number } | null>(null);

  useEffect(() => {
    Animated.timing(pop, { toValue: 1, duration: 200, easing: Easing.out(Easing.ease), useNativeDriver: true }).start();
  }, [pop]);

  useEffect(() => {
    let alive = true;
    void fetchLimits().then((row) => { if (alive) setLimits(row); });
    return () => { alive = false; };
  }, []);

  // One at a time, so the bar always describes the file actually in flight.
  const attach = async () => {
    if (busy) return;
    if (media.length >= MAX_PHOTOS) { setError(t('e_photos5')); return; }
    setBusy(true);
    setError('');
    try {
      const chosen = await pickAttachments(
        {
          allow: 'images',
          photoCount: MAX_PHOTOS,
          videoCount: 0,
          photoMb: limits.photoMb,
          videoMb: limits.videoMb,
          videoSeconds: limits.videoSeconds,
          heldImages: media.length,
          heldVideos: 0,
        },
        (name, pct) => setSending({ name, pct }),
      );
      if (chosen.length) setMedia(prev => [...prev, ...chosen].slice(0, MAX_PHOTOS));
    } catch (err) {
      setError(err instanceof Error && err.message ? err.message : t('e_photos5'));
    } finally {
      setBusy(false);
      setSending(null);
    }
  };

  const addUrl = () => {
    const value = url.trim();
    if (!/^https?:\/\/\S+/i.test(value)) { setError(t('e_url')); return; }
    if (media.length >= MAX_PHOTOS) { setError(t('e_photos5')); return; }
    setMedia(prev => [...prev, { uri: value, url: value, kind: 'image' as const, width: 0, height: 0, duration: 0 }]);
    setUrl('');
    setError('');
  };

  const submit = async () => {
    if (busy) return;
    if (!title.trim()) { setError(t('e_title')); return; }
    const amount = Number(price);
    if (!Number.isFinite(amount) || amount < 1) { setError(t('e_price')); return; }
    if (!location.trim()) { setError(t('e_location')); return; }
    setBusy(true);
    setError('');
    try {
      const fields = {
        title: title.trim(),
        description: desc.trim(),
        price: Math.round(amount),
        category,
        location: location.trim(),
        images: media.filter(m => /^https?:/i.test(m.url)).map(m => ({ url: m.url })),
      };
      const row = existing
        ? await api.patch<Record<string, unknown>>(`/api/marketplace/${existing.id}/`, fields)
        : await api.post<Record<string, unknown>>('/api/marketplace/', { ...fields, currency: 'NPR' });
      onSaved(mapListing(row));
    } catch (err) {
      setError(err instanceof ApiError && err.detail ? err.detail : t('listingSaveFailed'));
      setBusy(false);
    }
  };

  const atCap = media.length >= MAX_PHOTOS;
  const canSend = !busy;

  return (
    <Modal visible transparent animationType="none" onRequestClose={() => { if (!busy) onClose(); }}>
      <Animated.View
        onLayout={band.onLayout}
        style={[s.overlay, { opacity: pop, backgroundColor: 'rgba(91,112,131,0.4)', paddingBottom: band.pad }]}
      >
        <Pressable style={s.shade} onPress={() => { if (!busy) onClose(); }} accessibilityLabel={t('close')} />
        <Animated.View style={[s.card, { backgroundColor: theme.paper, opacity: pop }]}>
          <View style={[s.head, { borderBottomColor: theme.line }]}>
            <Text allowFontScaling={false} style={[s.headText, { color: theme.ink }]}>
              {existing ? t('editListing') : t('createListing')}
            </Text>
            <Pressable
              onPress={onClose}
              disabled={busy}
              style={({ pressed }) => [s.close, pressed ? { backgroundColor: theme.tint } : null, busy ? s.dim : null]}
              accessibilityRole="button"
              accessibilityLabel={t('close')}
            >
              <Icon name="x" size={20} color={theme.ink} />
            </Pressable>
          </View>

          <ScrollView style={s.fill} contentContainerStyle={[s.form, { paddingBottom: 16 }]} keyboardShouldPersistTaps="handled">
            <View style={s.field}>
              <Text allowFontScaling={false} style={[s.label, { color: theme.muted }]}>{t('listingTitle')}</Text>
              <TextInput
                value={title}
                onChangeText={setTitle}
                maxLength={90}
                placeholder={t('listingTitle')}
                placeholderTextColor={theme.muted}
                accessibilityLabel={t('listingTitle')}
                style={[s.input, { borderColor: theme.line, backgroundColor: theme.paper, color: theme.ink }]}
              />
            </View>

            <View style={s.field}>
              <Text allowFontScaling={false} style={[s.label, { color: theme.muted }]}>{t('description')}</Text>
              <TextInput
                value={desc}
                onChangeText={(v) => setDesc(capWords(v))}
                multiline
                maxLength={MAX_CHARS}
                placeholder={t('description')}
                placeholderTextColor={theme.muted}
                accessibilityLabel={t('description')}
                style={[s.input, s.note, { borderColor: theme.line, backgroundColor: theme.paper, color: theme.ink }]}
              />
              <Text allowFontScaling={false} style={[s.count, { color: theme.muted }]}>{`${wordsOf(desc)}/${MAX_WORDS}`}</Text>
            </View>

            <View style={s.row}>
              <View style={s.cell}>
                <Text allowFontScaling={false} style={[s.label, { color: theme.muted }]}>{t('price')}</Text>
                <TextInput
                  value={price}
                  onChangeText={setPrice}
                  keyboardType="number-pad"
                  maxLength={9}
                  placeholder="0"
                  placeholderTextColor={theme.muted}
                  accessibilityLabel={t('price')}
                  style={[s.input, { borderColor: theme.line, backgroundColor: theme.paper, color: theme.ink }]}
                />
              </View>
              <View style={s.cell}>
                <Text allowFontScaling={false} style={[s.label, { color: theme.muted }]}>{t('category')}</Text>
                <SelectField label={t('category')} options={categories} value={category} onPick={setCategory} />
              </View>
            </View>

            <View style={s.field}>
              <Text allowFontScaling={false} style={[s.label, { color: theme.muted }]}>{t('location')}</Text>
              <TextInput
                value={location}
                onChangeText={setLocation}
                maxLength={80}
                placeholder={t('location')}
                placeholderTextColor={theme.muted}
                accessibilityLabel={t('location')}
                style={[s.input, { borderColor: theme.line, backgroundColor: theme.paper, color: theme.ink }]}
              />
            </View>

            <View style={s.field}>
              <View style={s.thumbs}>
                {media.map((item, i) => (
                  <View key={`${item.url}-${i}`} style={[s.thumb, { borderColor: theme.line, backgroundColor: theme.surface }]}>
                    <Image
                      source={{ uri: item.uri }}
                      accessibilityLabel={`Photo ${i + 1}`}
                      style={StyleSheet.absoluteFill}
                      resizeMode="cover"
                      resizeMethod="resize"
                    />
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel={t('del')}
                      onPress={() => setMedia(prev => prev.filter((_, n) => n !== i))}
                      style={s.thumbX}
                    >
                      <Icon name="x" size={11} color="#FFFFFF" />
                    </Pressable>
                  </View>
                ))}
                {!atCap && (
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={t('addPhotos')}
                    disabled={busy}
                    onPress={() => { void attach(); }}
                    style={({ pressed }) => {
                      const on = pressed && !busy;
                      return [
                        s.add,
                        {
                          borderColor: on ? theme.brand : theme.line,
                          backgroundColor: on ? theme.brandTint : 'transparent',
                        },
                        busy ? s.dim : null,
                      ];
                    }}
                  >
                    {({ pressed }) => {
                      const on = pressed && !busy;
                      return (
                        <>
                          <Icon name="camera" size={20} color={on ? theme.brand : theme.muted} />
                          <Text allowFontScaling={false} style={[s.addText, { color: on ? theme.brand : theme.muted }]}>
                            {sending ? `${sending.pct}%` : busy ? '…' : t('addPhotos')}
                          </Text>
                        </>
                      );
                    }}
                  </Pressable>
                )}
              </View>
              <Text allowFontScaling={false} style={[s.count, { color: theme.muted }]}>{`${media.length}/${MAX_PHOTOS}`}</Text>
            </View>

            {!!sending && (
              <View style={[s.upload, { borderColor: theme.line, backgroundColor: theme.surface }]}>
                <Text allowFontScaling={false} numberOfLines={1} style={[s.uploadName, { color: theme.muted }]}>{sending.name}</Text>
                <View style={[s.track, { backgroundColor: theme.tint }]}>
                  <View style={[s.trackFill, { width: `${sending.pct}%`, backgroundColor: theme.brand }]} />
                </View>
                <Text allowFontScaling={false} style={[s.uploadPct, { color: theme.ink }]}>{sending.pct}%</Text>
              </View>
            )}

            {!atCap && (
              <View style={s.urlRow}>
                <TextInput
                  value={url}
                  onChangeText={setUrl}
                  autoCapitalize="none"
                  autoCorrect={false}
                  keyboardType="url"
                  placeholder="https://…jpg"
                  placeholderTextColor={theme.muted}
                  accessibilityLabel={t('addImageUrl')}
                  onSubmitEditing={addUrl}
                  returnKeyType="done"
                  style={[s.urlInput, { borderColor: theme.line, backgroundColor: theme.paper, color: theme.ink }]}
                />
                <Pressable
                  accessibilityRole="button"
                  onPress={addUrl}
                  disabled={!url.trim()}
                  style={({ pressed }) => [
                    s.ghost,
                    { borderColor: theme.line, backgroundColor: pressed ? theme.tint : theme.paper },
                    !url.trim() ? s.dim : null,
                  ]}
                >
                  <Icon name="plus" size={15} color={theme.ink} />
                  <Text allowFontScaling={false} style={[s.ghostText, { color: theme.ink }]}>{t('addImageUrl')}</Text>
                </Pressable>
              </View>
            )}

            {!!error && (
              <Text allowFontScaling={false} style={[s.error, { color: theme.red, backgroundColor: 'rgba(228,1,4,0.07)', borderColor: 'rgba(228,1,4,0.25)' }]}>
                {error}
              </Text>
            )}

            <Pressable
              accessibilityRole="button"
              accessibilityState={{ disabled: !canSend, busy }}
              onPress={() => { void submit(); }}
              disabled={!canSend}
              style={({ pressed }) => [s.submit, { backgroundColor: theme.brand }, (pressed || !canSend) ? s.dim : null]}
            >
              <Icon name="store" size={16} color="#FFFFFF" />
              <Text allowFontScaling={false} style={s.submitText}>{busy ? t('listingSaving') : t('createListing')}</Text>
            </Pressable>
          </ScrollView>
        </Animated.View>
      </Animated.View>
    </Modal>
  );
}

const s = StyleSheet.create({
  overlay: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  shade: { ...StyleSheet.absoluteFill },
  card: {
    width: '90%', maxWidth: 560, maxHeight: '90%', borderRadius: 16, overflow: 'hidden',
    shadowColor: '#000000', shadowOpacity: 0.2, shadowRadius: 28, shadowOffset: { width: 0, height: 10 }, elevation: 16,
  },
  fill: { flexGrow: 0 },
  head: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', padding: 16, borderBottomWidth: 1 },
  headText: { fontSize: 15, fontWeight: '700' },
  close: { width: 34, height: 34, borderRadius: 17, alignItems: 'center', justifyContent: 'center' },
  form: { padding: 16, gap: 12 },
  field: { gap: 6 },
  row: { flexDirection: 'row', gap: 10, flexWrap: 'wrap' },
  cell: { flex: 1, minWidth: 140, gap: 6 },
  label: { fontSize: 12.5, fontWeight: '700' },
  input: { borderWidth: 1, borderRadius: 10, paddingHorizontal: 12, paddingVertical: 10, fontSize: 14 },
  note: { minHeight: 60, lineHeight: 21, textAlignVertical: 'top' },
  count: { fontSize: 11.5, textAlign: 'right' },
  thumbs: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  thumb: { width: 74, height: 74, borderRadius: 10, borderWidth: 1, overflow: 'hidden' },
  thumbX: {
    position: 'absolute', top: 3, right: 3, width: 20, height: 20, borderRadius: 10,
    alignItems: 'center', justifyContent: 'center', backgroundColor: 'rgba(0,0,0,0.6)',
  },
  add: {
    width: 74, height: 74, borderRadius: 10, borderWidth: 1.5, borderStyle: 'dashed',
    alignItems: 'center', justifyContent: 'center', gap: 4,
  },
  addText: { fontSize: 10.5, fontWeight: '700', paddingHorizontal: 2 },
  upload: {
    flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 8,
    paddingHorizontal: 10, borderRadius: 12, borderWidth: 1,
  },
  uploadName: { fontSize: 13, maxWidth: '40%' },
  track: { flex: 1, height: 6, borderRadius: 999, overflow: 'hidden' },
  trackFill: { height: '100%', borderRadius: 999 },
  uploadPct: { fontSize: 13, fontWeight: '700' },
  urlRow: { flexDirection: 'row', gap: 8, alignItems: 'center' },
  urlInput: { flex: 1, borderWidth: 1, borderRadius: 10, paddingHorizontal: 12, paddingVertical: 9, fontSize: 13 },
  ghost: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 13, paddingVertical: 6, borderRadius: 999, borderWidth: 1 },
  ghostText: { fontSize: 12, fontWeight: '700' },
  error: { fontSize: 13, borderWidth: 1, paddingVertical: 8, paddingHorizontal: 12, borderRadius: 10, overflow: 'hidden' },
  submit: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 7, paddingVertical: 12, borderRadius: 999 },
  submitText: { color: '#FFFFFF', fontSize: 14, fontWeight: '700' },
  dim: { opacity: 0.5 },
});
