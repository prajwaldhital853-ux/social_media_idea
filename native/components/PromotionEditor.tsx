import React, { useEffect, useRef, useState } from 'react';
import {
  Animated, Easing, Modal, Pressable, ScrollView, StyleSheet, Text, TextInput, View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Icon from './Icon';
import SelectField from './SelectField';
import CityField from './CityField';
import ConfirmBar from './ConfirmBar';
import { ModalToast, useModalToast } from './ModalToast';
import { useApp } from '../lib/AppContext';
import { ApiError } from '../lib/api';
import { findCity } from '../lib/cities';
import { readCategories } from '../lib/market';
import { SHIPPED_PACKAGES, fetchPackages } from '../lib/limits';
import { retarget, type Promo } from '../lib/wallet';
import useKeyboardBand from '../lib/useKeyboardBand';

/**
 * The audience of a campaign the payer still holds, field for field from
 * `components/PromotionEditor.tsx`. The package and the coin figure are read-only: on an
 * approved run that money has left the wallet, and on one still waiting for a seat the desk
 * is reading the price it was asked to approve. What is editable is who sees the card.
 */

/** The site's `POST_TOPICS`. */
const TOPICS = ['General', 'Travel', 'Photography', 'Food', 'Tech', 'Sports', 'Music', 'News'];
/** `defaultSettings().categories`, which stands in until the desk's own list arrives. */
const CATEGORIES = ['Electronics', 'Vehicles', 'Property', 'Fashion', 'Home & Garden', 'Jobs', 'Services', 'Other'];
const COUNTRIES = ['Nepal'];
const countryOptions = (current?: string): string[] =>
  current && !COUNTRIES.includes(current) ? [...COUNTRIES, current] : COUNTRIES;
const CITY_LIMIT = 12;

/** The two boxes are ages, so they are only ever judged as a pair. */
const ageOf = (text: string, fallback: number) => Math.max(13, Math.min(100, Math.round(Number(text) || fallback)));

interface Props {
  promo: Promo;
  onClose: () => void;
  /** The shell's own toast: the campaign page holds it, so the words outlive this card. */
  onToast: (message: string) => void;
}

export default function PromotionEditor({ promo, onClose, onToast }: Props) {
  const { theme, t } = useApp();
  const insets = useSafeAreaInsets();
  const { pad, foot, onLayout } = useKeyboardBand();
  const modal = useModalToast();
  const [packages, setPackages] = useState(SHIPPED_PACKAGES);
  const [categories, setCategories] = useState(CATEGORIES);
  const [category, setCategory] = useState(
    promo.category || (promo.targetType === 'listing' ? CATEGORIES[0] : TOPICS[0]),
  );
  const [ageMin, setAgeMin] = useState(String(promo.ageMin));
  const [ageMax, setAgeMax] = useState(String(promo.ageMax));
  const [country, setCountry] = useState(promo.country || 'Nepal');
  const [cityText, setCityText] = useState('');
  const [cities, setCities] = useState<string[]>(promo.cities || []);
  const [allLoc, setAllLoc] = useState(!promo.country && !(promo.cities || []).length);
  const [busy, setBusy] = useState(false);
  const [ask, setAsk] = useState<{ lo: number; hi: number } | null>(null);
  const pop = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    Animated.timing(pop, { toValue: 1, duration: 200, easing: Easing.out(Easing.ease), useNativeDriver: true }).start();
  }, [pop]);

  useEffect(() => {
    let alive = true;
    void fetchPackages().then((rows) => { if (alive) setPackages(rows); });
    if (promo.targetType === 'listing') {
      void readCategories().then((list) => {
        if (!alive || !list.length) return;
        setCategories(list);
        // A campaign placed before the desk renamed its shelf still opens on a category
        // the dropdown can answer with.
        setCategory((prev) => (list.includes(prev) ? prev : list[0]));
      });
    }
    return () => { alive = false; };
  }, [promo.targetType]);

  const pack = packages.find(p => p.id === promo.packageId);
  const full = cities.length >= CITY_LIMIT;
  const waiting = promo.status === 'pending';

  const settleAges = () => {
    let lo = ageOf(ageMin, 18);
    let hi = ageOf(ageMax, 40);
    if (lo > hi) [lo, hi] = [hi, lo];
    setAgeMin(String(lo));
    setAgeMax(String(hi));
  };

  const addCity = (name: string) => {
    const city = findCity(name);
    setCityText('');
    if (!city || full) return;
    if (cities.some(c => c.toLowerCase() === city.toLowerCase())) return;
    setCities([...cities, city]);
  };

  const send = async (lo: number, hi: number) => {
    setBusy(true);
    try {
      await retarget(promo.id, {
        category, ageMin: lo, ageMax: hi,
        country: allLoc ? '' : country,
        cities: allLoc ? [] : cities,
      });
      onToast(t('promoUpdated'));
      onClose();
    } catch (err) {
      modal.say(err instanceof ApiError ? err.detail : 'The promotion could not be saved.');
    } finally {
      setBusy(false);
    }
  };

  const submit = () => {
    if (busy) return;
    const lo = ageOf(ageMin, 18);
    const hi = Math.max(ageOf(ageMax, 40), lo);
    setAgeMin(String(lo));
    setAgeMax(String(hi));
    // The pair the payer meant is held here rather than read back off the boxes, so the
    // answer cannot land on a state update that had not settled yet.
    setAsk({ lo, hi });
  };

  return (
    <Modal visible transparent animationType="none" onRequestClose={() => { if (!busy && !ask) onClose(); }}>
      <Animated.View
        onLayout={onLayout}
        style={[s.overlay, { opacity: pop, backgroundColor: 'rgba(91,112,131,0.4)', paddingBottom: pad }]}
      >
        <Pressable style={s.shade} onPress={() => { if (!busy) onClose(); }} accessibilityLabel={t('close')} />
        <Animated.View style={[s.card, { backgroundColor: theme.paper, borderColor: theme.line }]}>
          <View style={[s.head, { borderBottomColor: theme.line }]}>
            <Text style={[s.headText, { color: theme.ink }]}>{t('editTargeting')}</Text>
            <Pressable onPress={() => { if (!busy) onClose(); }} style={s.close} accessibilityRole="button" accessibilityLabel={t('close')}>
              <Icon name="x" size={19} color={theme.ink} />
            </Pressable>
          </View>

          <ScrollView style={s.body} contentContainerStyle={s.form} keyboardShouldPersistTaps="handled">
            <View style={[s.frozen, { borderBottomColor: theme.line }]}>
              <Text allowFontScaling={false} style={[s.frozenText, { color: theme.muted }]}>
                {`${t('package')}: `}
                <Text style={[s.frozenStrong, { color: theme.ink }]}>
                  {pack?.name || promo.packageId || '-'}
                </Text>
              </Text>
              {waiting ? (
                <>
                  <Text allowFontScaling={false} style={[s.frozenPending, { color: theme.amberInk }]}>
                    {t('awaitingApproval').toUpperCase()}
                  </Text>
                  <Text allowFontScaling={false} style={[s.frozenText, { color: theme.muted }]}>
                    {t('costsCoins', { n: promo.budget || promo.coins })}
                  </Text>
                </>
              ) : (
                <Text allowFontScaling={false} style={[s.frozenText, { color: theme.muted }]}>
                  {`${t('spent')}: `}
                  <Text style={[s.frozenStrong, { color: theme.ink }]}>{promo.coins}</Text>
                  {` ${t('coins')}`}
                </Text>
              )}
              <Text allowFontScaling={false} style={[s.frozenNote, { color: theme.muted }]}>
                {waiting ? t('chargedOnApproval') : t('coinsSpentFrozen')}
              </Text>
            </View>

            <View style={s.field}>
              <Text style={[s.fieldLabel, { color: theme.muted }]}>{t('category')}</Text>
              <SelectField
                label={t('category')}
                options={promo.targetType === 'listing' ? categories : TOPICS}
                value={category}
                onPick={setCategory}
              />
            </View>

            <View style={s.field}>
              <Text style={[s.fieldLabel, { color: theme.muted }]}>{t('targetAge')}</Text>
              <View style={s.ages}>
                {[
                  { key: 'min', label: t('ageMin'), value: ageMin, set: setAgeMin },
                  { key: 'max', label: t('ageMax'), value: ageMax, set: setAgeMax },
                ].map((box) => (
                  <View key={box.key} style={s.ageBox}>
                    <Text allowFontScaling={false} style={[s.ageLabel, { color: theme.muted }]}>{box.label}</Text>
                    <TextInput
                      value={box.value}
                      onChangeText={(next) => box.set(next.replace(/[^0-9]/g, ''))}
                      onBlur={settleAges}
                      keyboardType="number-pad"
                      maxLength={3}
                      accessibilityLabel={box.label}
                      style={[s.ageInput, { borderColor: theme.line, backgroundColor: theme.surface, color: theme.ink }]}
                    />
                  </View>
                ))}
              </View>
            </View>

            <View style={s.field}>
              <Text style={[s.fieldLabel, { color: theme.muted }]}>{t('targetLocation')}</Text>
              <Pressable
                accessibilityRole="checkbox"
                accessibilityState={{ checked: allLoc }}
                onPress={() => setAllLoc(!allLoc)}
                style={s.check}
              >
                <View style={[s.checkBox, { borderColor: allLoc ? theme.brand : theme.muted }, allLoc ? s.checkBoxOn : null]}>
                  {allLoc && <Icon name="check" size={12} color="#FFFFFF" />}
                </View>
                <Text allowFontScaling={false} style={[s.checkText, { color: theme.ink }]}>{t('allLocations')}</Text>
              </Pressable>
              {!allLoc && (
                <>
                  <SelectField
                    label={t('country')}
                    options={countryOptions(country)}
                    value={country}
                    onPick={setCountry}
                  />
                  <Text style={[s.sublabel, { color: theme.muted }]}>{t('cities')}</Text>
                  <View style={s.cityAdd}>
                    <View style={s.cityInput}>
                      <CityField text={cityText} onText={setCityText} onPick={addCity} placeholder={t('cityAdd')} />
                    </View>
                    <Pressable
                      accessibilityRole="button"
                      disabled={!findCity(cityText) || full || busy}
                      onPress={() => addCity(cityText)}
                      style={({ pressed }) => [s.cityBtn, {
                        borderColor: theme.line,
                        backgroundColor: theme.paper,
                        opacity: !findCity(cityText) || full ? 0.5 : pressed ? 0.85 : 1,
                      }]}
                    >
                      <Text allowFontScaling={false} style={[s.cityBtnText, { color: theme.ink }]}>{t('addCity')}</Text>
                    </Pressable>
                  </View>
                  {!!cities.length && (
                    <View style={s.cityList}>
                      {cities.map((name) => (
                        <View key={name.toLowerCase()} style={[s.cityChip, { borderColor: theme.line, backgroundColor: theme.paper }]}>
                          <Text allowFontScaling={false} style={[s.cityText, { color: theme.ink }]}>{name}</Text>
                          <Pressable
                            accessibilityRole="button"
                            accessibilityLabel={`${t('remove')} ${name}`}
                            onPress={() => setCities(cities.filter(c => c !== name))}
                            hitSlop={6}
                            style={s.cityX}
                          >
                            <Icon name="x" size={12} color={theme.muted} />
                          </Pressable>
                        </View>
                      ))}
                    </View>
                  )}
                  <Text style={[s.note, { color: theme.muted }]}>
                    {cities.length ? t('citiesOnly') : t('cityMax', { n: CITY_LIMIT })}
                  </Text>
                </>
              )}
            </View>

            <View style={s.actions}>
              <Pressable
                accessibilityRole="button"
                disabled={busy}
                onPress={onClose}
                style={({ pressed }) => [s.ghost, {
                  borderColor: theme.line, backgroundColor: theme.paper,
                  opacity: busy ? 0.5 : pressed ? 0.9 : 1,
                }]}
              >
                <Text allowFontScaling={false} style={[s.ghostText, { color: theme.ink }]}>{t('cancel')}</Text>
              </Pressable>
              <Pressable
                accessibilityRole="button"
                disabled={busy}
                onPress={submit}
                style={({ pressed }) => [s.submit, {
                  backgroundColor: theme.brand,
                  opacity: busy ? 0.5 : pressed ? 0.85 : 1,
                }]}
              >
                <Text allowFontScaling={false} style={s.submitText}>{t('save')}</Text>
              </Pressable>
            </View>
          </ScrollView>
        </Animated.View>

        {!!ask && (
          <ConfirmBar
            text={t('saveAudienceConfirm')}
            floor={pad + foot + 12}
            onCancel={() => setAsk(null)}
            onYes={() => { const pair = ask; setAsk(null); void send(pair.lo, pair.hi); }}
          />
        )}
        <ModalToast message={modal.message} onClose={modal.close} />
      </Animated.View>
    </Modal>
  );
}

const s = StyleSheet.create({
  overlay: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  shade: { ...StyleSheet.absoluteFill },
  // .modal-content.promo-edit: the same card as the order sheet, 520 wide at most.
  card: {
    width: '92%', maxWidth: 520, maxHeight: '88%', borderRadius: 16, overflow: 'hidden', borderWidth: 1,
    shadowColor: '#000', shadowOpacity: 0.2, shadowRadius: 28, shadowOffset: { width: 0, height: 10 }, elevation: 16,
  },
  head: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', padding: 16, borderBottomWidth: 1 },
  headText: { fontSize: 16, fontWeight: '700' },
  close: { width: 34, height: 34, borderRadius: 999, alignItems: 'center', justifyContent: 'center' },
  body: { flexGrow: 0 },
  // .promote-form: 12 apart, the words a touch under the page's own size.
  form: { padding: 16, gap: 12 },
  field: { gap: 6 },
  fieldLabel: { fontSize: 12, fontWeight: '700' },

  // .promo-edit-frozen: 13, muted, the figures in ink, the sentence on its own line.
  frozen: { gap: 4, paddingVertical: 10, borderBottomWidth: 1 },
  frozenText: { fontSize: 13 },
  frozenStrong: { fontSize: 13, fontWeight: '700' },
  frozenPending: { fontSize: 11.5, fontWeight: '700', letterSpacing: 0.58 },
  frozenNote: { fontSize: 12, marginTop: 2 },

  check: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  checkBox: { width: 17, height: 17, borderRadius: 4, borderWidth: 1.5, alignItems: 'center', justifyContent: 'center' },
  checkBoxOn: { backgroundColor: '#B63740', borderColor: '#B63740' },
  checkText: { fontSize: 13 },
  ages: { flexDirection: 'row', gap: 8 },
  ageBox: { flex: 1, gap: 4 },
  ageLabel: { fontSize: 12 },
  ageInput: { borderWidth: 1, borderRadius: 6, paddingVertical: 8, paddingHorizontal: 10, fontSize: 14 },
  sublabel: { fontSize: 12 },
  cityAdd: { flexDirection: 'row', alignItems: 'flex-start', gap: 8 },
  cityInput: { flex: 1 },
  // .promote-city-add .wallet-button: 8 over 12, 12.5.
  cityBtn: { borderWidth: 1, borderRadius: 9, paddingVertical: 12, paddingHorizontal: 14, height: 47 },
  cityBtnText: { fontSize: 12.5, fontWeight: '700' },
  cityList: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  cityChip: { flexDirection: 'row', alignItems: 'center', gap: 4, borderWidth: 1, borderRadius: 999, paddingVertical: 3, paddingLeft: 10, paddingRight: 5 },
  cityText: { fontSize: 12.5, fontWeight: '600' },
  cityX: { width: 18, height: 18, borderRadius: 9, alignItems: 'center', justifyContent: 'center' },
  note: { fontSize: 11.5 },

  // .promo-edit-actions: the two answers pushed to the end of the card.
  actions: { flexDirection: 'row', justifyContent: 'flex-end', alignItems: 'center', gap: 10, marginTop: 2 },
  ghost: { borderWidth: 1, borderRadius: 999, paddingVertical: 8, paddingHorizontal: 14 },
  ghostText: { fontSize: 13, fontWeight: '600' },
  submit: { paddingVertical: 10, paddingHorizontal: 18, borderRadius: 8 },
  submitText: { color: '#FFFFFF', fontSize: 14, fontWeight: '700' },
});
