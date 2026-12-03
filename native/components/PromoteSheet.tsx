import React, { useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator, Animated, Easing, Modal, Pressable, ScrollView, StyleSheet, Text, TextInput, View,
} from 'react-native';
import { useRouter } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Icon from './Icon';
import SelectField from './SelectField';
import CityField from './CityField';
import ConfirmBar from './ConfirmBar';
import { ModalToast, useModalToast } from './ModalToast';
import { useApp } from '../lib/AppContext';
import { ApiError, api } from '../lib/api';
import { findCity } from '../lib/cities';
import { SHIPPED_PACKAGES, fetchPackages, type PromoPackage } from '../lib/limits';
import { addPromo, type PromoRow } from '../lib/promos';
import useKeyboardBand from '../lib/useKeyboardBand';

/**
 * The order a payer places for one of their own cards, lifted from
 * `components/PromoteModal.tsx` + `components/PromoteForm.tsx` field for field: the three
 * doors, the topic, the age pair, the country and the city list, the cost against the
 * balance, and the same question before the order leaves. Nothing is charged here — the
 * desk takes the coins the day it approves, which is what the note under the total says.
 */

/** The site's `POST_TOPICS`: a campaign is aimed at a topic, not at a hashtag. */
const TOPICS = ['General', 'Travel', 'Photography', 'Food', 'Tech', 'Sports', 'Music', 'News'];
/** `COUNTRIES`, and `countryOptions`: Nepal is the only country offered. */
const COUNTRIES = ['Nepal'];
const countryOptions = (current?: string): string[] =>
  current && !COUNTRIES.includes(current) ? [...COUNTRIES, current] : COUNTRIES;
const CITY_LIMIT = 12;

/** The two boxes are ages, so they are only ever judged as a pair. */
const ageOf = (text: string, fallback: number) => Math.max(13, Math.min(100, Math.round(Number(text) || fallback)));

interface Props {
  postId: number;
  onClose: () => void;
  onToast: (message: string) => void;
}

function Check({ label, on, onToggle }: { label: string; on: boolean; onToggle: (next: boolean) => void }) {
  const { theme } = useApp();
  return (
    <Pressable
      accessibilityRole="checkbox"
      accessibilityState={{ checked: on }}
      onPress={() => onToggle(!on)}
      style={s.check}
    >
      <View style={[s.checkBox, { borderColor: on ? theme.brand : theme.muted }, on ? s.checkBoxOn : null]}>
        {on && <Icon name="check" size={12} color="#FFFFFF" />}
      </View>
      <Text allowFontScaling={false} style={[s.checkText, { color: theme.ink }]}>{label}</Text>
    </Pressable>
  );
}

export default function PromoteSheet({ postId, onClose, onToast }: Props) {
  const { me, theme, t } = useApp();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { pad, foot, onLayout } = useKeyboardBand();
  const modal = useModalToast();
  // The shipped three stand on the form until the desk answers, as they do on the site:
  // a payer who opens the sheet in the first second still gets a campaign to buy.
  const [packages, setPackages] = useState<PromoPackage[]>(SHIPPED_PACKAGES);
  const [packageId, setPackageId] = useState(SHIPPED_PACKAGES[0].id);
  const [category, setCategory] = useState(TOPICS[0]);
  const [allAges, setAllAges] = useState(false);
  // Kept as typed text. Clamping on every keystroke turned "40" into "4" and then into
  // the floor, so the box the payer was writing in fought them.
  const [ageMin, setAgeMin] = useState('18');
  const [ageMax, setAgeMax] = useState('40');
  const [allLoc, setAllLoc] = useState(false);
  const [country, setCountry] = useState(String(me?.country || 'Nepal'));
  const [cityText, setCityText] = useState('');
  const [cities, setCities] = useState<string[]>([]);
  const [sending, setSending] = useState(false);
  const [ask, setAsk] = useState<string | null>(null);
  const pop = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    Animated.timing(pop, { toValue: 1, duration: 200, easing: Easing.out(Easing.ease), useNativeDriver: true }).start();
  }, [pop]);

  useEffect(() => {
    let alive = true;
    void fetchPackages().then((rows) => {
      if (!alive) return;
      setPackages(rows);
      setPackageId((prev) => (rows.some(p => p.id === prev) ? prev : rows[0]?.id || ''));
    });
    return () => { alive = false; };
  }, []);

  const pk = packages.find(p => p.id === packageId);
  const cost = pk?.coins || 0;
  const balance = Number(me?.coins) || 0;
  const enough = balance >= cost;
  const full = cities.length >= CITY_LIMIT;

  // Settled on blur, and low/high swap rather than vanish: a payer who types 40 into the
  // bottom box means 40, they do not mean 13.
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

  const place = async () => {
    if (sending) return;
    setSending(true);
    const lo = allAges ? 13 : ageOf(ageMin, 18);
    const hi = Math.max(allAges ? 99 : ageOf(ageMax, 40), lo);
    try {
      const row = await api.post<PromoRow>('/api/promotions/', {
        target_type: 'post',
        target_id: String(postId),
        category,
        age_min: lo,
        age_max: hi,
        country: allLoc ? '' : country,
        cities: allLoc ? [] : cities,
        package: packageId,
      });
      // The card's menu is built from these rows, so the order it just placed has to be
      // in them before the sheet is gone — otherwise the same card offers to be bought
      // again while the desk is still reading the first order.
      addPromo(row);
      onToast(t('promoRequested'));
      onClose();
    } catch (err) {
      // The desk's own sentence, the way the site hands it to its toast. The sheet is still
      // open, so the page's toast would sit under it and never be read.
      modal.say(err instanceof ApiError ? err.detail : t('listFailed'));
    } finally {
      setSending(false);
    }
  };

  return (
    <Modal visible transparent animationType="none" onRequestClose={() => { if (!sending) onClose(); }}>
      <Animated.View
        onLayout={onLayout}
        style={[s.overlay, { opacity: pop, backgroundColor: 'rgba(91,112,131,0.4)', paddingBottom: pad }]}
      >
        <Pressable style={s.shade} onPress={onClose} accessibilityLabel={t('close')} />
        <Animated.View style={[s.card, { backgroundColor: theme.paper, borderColor: theme.line }]}>
          <View style={[s.head, { borderBottomColor: theme.line }]}>
            <Text style={[s.headText, { color: theme.ink }]}>{t('promoteSection')}</Text>
            <Pressable onPress={onClose} style={s.close} accessibilityRole="button" accessibilityLabel={t('close')}>
              <Icon name="x" size={19} color={theme.ink} />
            </Pressable>
          </View>

          <ScrollView style={s.body} contentContainerStyle={s.form} keyboardShouldPersistTaps="handled">
            <Text style={[s.hint, { color: theme.muted }]}>{t('promoteHint')}</Text>

            <Text style={[s.label, { color: theme.ink }]}>{t('package')}</Text>
            <View style={s.packages}>
              {packages.map((p) => {
                const on = p.id === packageId;
                return (
                  <Pressable
                    key={p.id}
                    accessibilityRole="radio"
                    accessibilityState={{ checked: on }}
                    onPress={() => setPackageId(p.id)}
                    style={[s.pack, { borderColor: on ? theme.brand : theme.line }, on ? { backgroundColor: theme.brandTint } : null]}
                  >
                    <Text allowFontScaling={false} style={[s.packName, { color: theme.ink }]}>{p.name}</Text>
                    <Text allowFontScaling={false} style={[s.packSub, { color: theme.muted }]}>{`${p.days} days \u00b7 ${p.reach}`}</Text>
                    <View style={s.packCost}>
                      <Icon name="coin" size={13} color={theme.amberInk} />
                      <Text allowFontScaling={false} style={[s.packCostText, { color: theme.ink }]}>{p.coins}</Text>
                    </View>
                  </Pressable>
                );
              })}
            </View>

            <Text style={[s.label, { color: theme.ink }]}>{t('category')}</Text>
            <SelectField label={t('category')} options={TOPICS} value={category} onPick={setCategory} />

            <Text style={[s.label, { color: theme.ink }]}>{t('targetAge')}</Text>
            <Check label={t('allAges')} on={allAges} onToggle={setAllAges} />
            {!allAges && (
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
            )}

            <Text style={[s.label, { color: theme.ink }]}>{t('targetLocation')}</Text>
            <Check label={t('allLocations')} on={allLoc} onToggle={setAllLoc} />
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
                    <CityField
                      text={cityText}
                      onText={setCityText}
                      onPick={addCity}
                      placeholder={t('cityAdd')}
                    />
                  </View>
                  <Pressable
                    accessibilityRole="button"
                    disabled={!findCity(cityText) || full}
                    onPress={() => addCity(cityText)}
                    style={({ pressed }) => [s.cityAddBtn, {
                      borderColor: theme.line,
                      backgroundColor: theme.surface,
                      opacity: !findCity(cityText) || full ? 0.5 : pressed ? 0.85 : 1,
                    }]}
                  >
                    <Text allowFontScaling={false} style={[s.cityAddText, { color: theme.ink }]}>{t('addCity')}</Text>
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

            <View style={s.summary}>
              <View style={s.total}>
                <Icon name="coin" size={14} color={theme.amberInk} />
                <Text allowFontScaling={false} style={[s.totalText, { color: theme.ink }]}>{`${cost} ${t('coins')}`}</Text>
              </View>
              <Text allowFontScaling={false} style={[s.balance, { color: theme.muted }]}>{`${t('balance')}: ${balance}`}</Text>
            </View>
            <Text style={[s.note, { color: theme.muted }]}>{t('chargedOnApproval')}</Text>
            {!enough && (
              <Text style={[s.warn, { color: theme.ink }]}>
                {`${t('notEnoughCoins')} `}
                <Text
                  style={{ color: theme.brand, textDecorationLine: 'underline' }}
                  onPress={() => {
                    // The site's "add coins" leaves the sheet with the page: the wallet
                    // is a route here too, so the card goes and the reader arrives.
                    onClose();
                    router.push('/wallet');
                  }}
                >
                  {t('buyCoins')}
                </Text>
              </Text>
            )}

            <Pressable
              accessibilityRole="button"
              disabled={!enough || !pk || sending}
              onPress={() => setAsk(t('promoteSpendConfirm', { n: cost }))}
              style={({ pressed }) => [s.submit, {
                backgroundColor: theme.brand,
                opacity: !enough || !pk ? 0.5 : pressed ? 0.85 : 1,
              }]}
            >
              <Text style={s.submitText}>{sending ? t('sending') : t('promote')}</Text>
              {sending && <ActivityIndicator size="small" color="#FFFFFF" />}
            </Pressable>
          </ScrollView>
        </Animated.View>

        {!!ask && (
          <ConfirmBar
            text={ask}
            floor={pad + foot + 12}
            onCancel={() => setAsk(null)}
            onYes={() => void place()}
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
  card: {
    width: '92%', maxWidth: 600, maxHeight: '88%', borderRadius: 16, overflow: 'hidden',
    borderWidth: 1,
    shadowColor: '#000', shadowOpacity: 0.2, shadowRadius: 28, shadowOffset: { width: 0, height: 10 }, elevation: 16,
  },
  head: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', padding: 16, borderBottomWidth: 1 },
  headText: { fontSize: 16, fontWeight: '700' },
  close: { width: 34, height: 34, borderRadius: 999, alignItems: 'center', justifyContent: 'center' },
  body: { flexGrow: 0 },
  form: { padding: 16, gap: 12 },
  hint: { fontSize: 13 },
  label: { fontSize: 13, fontWeight: '700' },
  packages: { flexDirection: 'row', gap: 6 },
  pack: { flex: 1, borderWidth: 1, borderRadius: 8, paddingVertical: 10, paddingHorizontal: 6, gap: 5, alignItems: 'center' },
  packName: { fontSize: 12.5, fontWeight: '700' },
  packSub: { fontSize: 11, textAlign: 'center' },
  packCost: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  packCostText: { fontSize: 11.5, fontWeight: '700' },
  check: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  checkBox: {
    width: 17, height: 17, borderRadius: 4, borderWidth: 1.5,
    alignItems: 'center', justifyContent: 'center',
  },
  checkBoxOn: { backgroundColor: '#B63740', borderColor: '#B63740' },
  checkText: { fontSize: 13 },
  ages: { flexDirection: 'row', gap: 8 },
  ageBox: { flex: 1, gap: 4 },
  ageLabel: { fontSize: 12 },
  ageInput: {
    borderWidth: 1, borderRadius: 6, paddingVertical: 8, paddingHorizontal: 10,
    fontSize: 14,
  },
  sublabel: { fontSize: 12 },
  cityAdd: { flexDirection: 'row', alignItems: 'flex-start', gap: 8 },
  cityInput: { flex: 1 },
  cityAddBtn: { borderWidth: 1, borderRadius: 8, paddingVertical: 12, paddingHorizontal: 14, height: 47 },
  cityAddText: { fontSize: 12.5, fontWeight: '700' },
  cityList: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  cityChip: {
    flexDirection: 'row', alignItems: 'center', gap: 4,
    borderWidth: 1, borderRadius: 999, paddingVertical: 3, paddingLeft: 10, paddingRight: 5,
  },
  cityText: { fontSize: 12.5, fontWeight: '600' },
  cityX: { width: 18, height: 18, borderRadius: 9, alignItems: 'center', justifyContent: 'center' },
  note: { fontSize: 11.5 },
  summary: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  total: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  totalText: { fontSize: 13, fontWeight: '700' },
  balance: { fontSize: 13 },
  warn: { fontSize: 12 },
  submit: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8,
    paddingVertical: 10, borderRadius: 8,
  },
  submitText: { color: '#FFFFFF', fontSize: 14, fontWeight: '700' },
});
