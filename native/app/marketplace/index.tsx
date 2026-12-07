import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Dimensions,
  FlatList,
  Image,
  Linking,
  Modal,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { StatusBar } from 'expo-status-bar';
import { useFocusEffect, useRouter } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { BOTTOM_BAR, BottomNav, Toast, TopBar } from '../../components/Chrome';
import Avatar from '../../components/Avatar';
import Icon from '../../components/Icon';
import ListingForm from '../../components/ListingForm';
import MenuSheet from '../../components/MenuSheet';
import { ShimmerClock, SkeletonBar } from '../../components/FeedSkeleton';
import { useApp } from '../../lib/AppContext';
import { API_BASE, api, type Page, type Query } from '../../lib/api';
import { ago } from '../../lib/feed';
import { mapListing, readCategories, rememberListings, type Listing } from '../../lib/market';
import useAppWake from '../../lib/useAppWake';

/**
 * The market, page for page from the site's /marketplace: a title bar that stays put,
 * the two shelves, the filters, and a grid two offers wide.
 *
 * The choosing is done where the rows are. The server answers `mine`, `q`, `category`,
 * `min`, `max` and `location`, and it is the one that decides whether a paid offer rides
 * along — a word somebody typed buys a search, not an advert, so this page never re-sorts.
 * The place box is the app's own addition: `location` is a door the server already keeps
 * open, matched as a substring, and a city typed here narrows the shelf to what is sold
 * there instead of what merely says so in a title.
 */

/** KeysetPagination.page_size, and the window the site opens ten rows at a time. */
const PAGE = 10;
const GAP = 10;
const SIDE = 12;
const CARD_W = (Dimensions.get('window').width - SIDE * 2 - GAP) / 2;

type Shelf = 'browse' | 'mine';

interface Filters {
  mine?: string;
  q?: string;
  category?: string;
  min?: string;
  max?: string;
  location?: string;
}

interface Grid {
  at: string;
  rows: Listing[];
  cursor: string | null;
  done: boolean;
  loaded: boolean;
  failed: boolean;
}

const EMPTY: Grid = { at: '', rows: [], cursor: null, done: false, loaded: false, failed: false };

export default function MarketplaceScreen() {
  const { me, lang, mode, theme, t, featureLock } = useApp();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const off = featureLock('marketplace');

  const [shelf, setShelf] = useState<Shelf>('browse');
  const [typed, setTyped] = useState('');
  const [query, setQuery] = useState('');
  const [cat, setCat] = useState('all');
  const [min, setMin] = useState('');
  const [max, setMax] = useState('');
  const [locTyped, setLocTyped] = useState('');
  const [loc, setLoc] = useState('');
  const [cats, setCats] = useState<string[]>([]);
  const [picking, setPicking] = useState(false);
  const [creating, setCreating] = useState(false);
  const [drawer, setDrawer] = useState(false);
  const [grid, setGrid] = useState<Grid>(EMPTY);
  const [filling, setFilling] = useState(true);
  const [paging, setPaging] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [toast, setToast] = useState('');

  const gen = useRef(0);
  const atRef = useRef('');
  const busy = useRef(false);
  const pulledAt = useRef(0);
  const flat = useRef<FlatList<Listing>>(null);
  const toastTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const showToast = useCallback((message: string) => {
    if (toastTimer.current) clearTimeout(toastTimer.current);
    setToast(message);
    toastTimer.current = setTimeout(() => setToast(''), 2600);
  }, []);

  useEffect(() => () => { if (toastTimer.current) clearTimeout(toastTimer.current); }, []);

  const openWeb = useCallback((path: string) => {
    showToast(t('opensWeb'));
    Linking.openURL(`${API_BASE}${path}`).catch(() => { /* the toast already said it */ });
  }, [showToast, t]);

  // Typing is immediate; the server is asked a beat later, so a whole word costs one
  // query instead of one per keystroke.
  useEffect(() => {
    const id = setTimeout(() => setQuery(typed.trim()), 350);
    return () => clearTimeout(id);
  }, [typed]);

  // The place box waits the same beat a word does.
  useEffect(() => {
    const id = setTimeout(() => setLoc(locTyped.trim()), 350);
    return () => clearTimeout(id);
  }, [locTyped]);

  useEffect(() => { void readCategories().then(list => setCats(list)); }, []);

  const at = `${shelf}|${query}|${cat}|${min}|${max}|${loc}`;
  atRef.current = at;

  const ask = useCallback(async (stamp: string, f: Filters, next: string | null) => {
    const mine = gen.current;
    busy.current = true;
    // Stamped when the wire is touched, not when it answers: arriving on this screen
    // fires the effect and the focus beat together, and two identical pulls of page
    // one is one pull too many.
    pulledAt.current = Date.now();
    if (next) setPaging(true); else setFilling(true);
    const q: Query = {};
    if (f.mine) q.mine = f.mine;
    if (f.q) q.q = f.q;
    if (f.category) q.category = f.category;
    if (f.min) q.min = f.min;
    if (f.max) q.max = f.max;
    if (f.location) q.location = f.location;
    if (next) q.cursor = next;
    try {
      const page = await api.get<Page<Record<string, unknown>>>('/api/marketplace/', q);
      if (mine !== gen.current || stamp !== atRef.current) return;
      const rows = (page.results || []).map(mapListing);
      // The detail page counts a seller's offers out of what this session read.
      rememberListings(rows);
      setGrid(prev => {
        const kept = next && prev.at === stamp ? prev.rows : [];
        const seen = new Set(kept.map(r => r.id));
        return {
          at: stamp,
          rows: [...kept, ...rows.filter(r => !seen.has(r.id))],
          cursor: page.next_cursor || null,
          done: page.has_more === false,
          loaded: true,
          failed: false,
        };
      });
    } catch {
      if (mine !== gen.current || stamp !== atRef.current) return;
      setGrid(prev => ({ ...prev, loaded: true, failed: true }));
    } finally {
      busy.current = false;
      if (next) setPaging(false);
      // Only the newest pull owns the spinner. A request that was overtaken leaves it
      // to the one that overtook it, which clears it on its own way out.
      if (mine === gen.current) {
        setFilling(false);
        setRefreshing(false);
      }
    }
  }, []);

  // A filter is a new page: the shelf, the word, the category or a price bound.
  useEffect(() => {
    const stamp = at;
    gen.current += 1;
    setGrid({ ...EMPTY, at: stamp });
    const f: Filters = {};
    if (shelf === 'mine' && me) f.mine = '1';
    if (query) f.q = query;
    if (cat !== 'all') f.category = cat;
    if (min !== '') f.min = min;
    if (max !== '') f.max = max;
    if (loc !== '') f.location = loc;
    void ask(stamp, f, null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [at, me?.id]);

  // Coming back to the market re-reads it, the way the site's list does on a tab wake.
  useFocusEffect(useCallback(() => {
    if (Date.now() - pulledAt.current < 1500) return;
    rePull();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []));

  const wokeAt = useAppWake();
  useEffect(() => {
    if (!wokeAt || Date.now() - pulledAt.current < 1500) return;
    rePull();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [wokeAt]);

  /** The quiet re-read: page one again under whatever the reader had walked. */
  function rePull(): void {
    const stamp = atRef.current;
    gen.current += 1;
    const f: Filters = {};
    if (stamp.startsWith('mine')) f.mine = '1';
    const parts = stamp.split('|');
    if (parts[1]) f.q = parts[1];
    if (parts[2] && parts[2] !== 'all') f.category = parts[2];
    if (parts[3]) f.min = parts[3];
    if (parts[4]) f.max = parts[4];
    if (parts[5]) f.location = parts[5];
    setRefreshing(true);
    void ask(stamp, f, null);
  }

  const onEndReached = () => {
    const before = grid;
    if (busy.current || before.done || !before.cursor || before.rows.length === 0) return;
    void ask(before.at, split(before.at, !!me), before.cursor);
  };

  const refresh = () => {
    flat.current?.scrollToOffset({ offset: 0, animated: false });
    rePull();
  };

  const filtersOn = typed !== '' || cat !== 'all' || min !== '' || max !== '' || locTyped !== '';
  const clearFilters = () => {
    setTyped(''); setQuery(''); setCat('all'); setMin(''); setMax(''); setLocTyped(''); setLoc('');
  };

  const create = () => {
    if (off) { showToast(off.msg); return; }
    if (!me) { router.push('/'); return; }
    setCreating(true);
  };

  /**
   * The site's own answer to a saved offer: the card closes, the shelf turns to the
   * seller's side, and the reader lands on the row they just wrote.
   */
  const created = (row: Listing) => {
    rememberListings([row]);
    setCreating(false);
    setShelf('mine');
    router.push({ pathname: '/marketplace/[id]', params: { id: String(row.id), flashed: t('listingCreated') } });
  };

  const open = (l: Listing) => {
    // The row names its own campaign, so the tap lands on the payer's figures even
    // though this app keeps no campaign cache of its own.
    if (l.promoId && l.sellerId !== me?.id) {
      void api.post(`/api/promotions/${l.promoId}/track/`, { event: 'click' })
        .catch(() => { /* the tap happened anyway */ });
    }
    router.push(`/marketplace/${l.id}`);
  };

  const card = ({ item }: { item: Listing }) => {
    const img = item.media.find(m => m.src);
    const boosted = item.promoted;
    const seller = item.sellerName || item.sellerUsername;
    return (
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={item.title}
        onPress={() => open(item)}
        style={({ pressed }) => [st.card, { borderColor: theme.line, backgroundColor: theme.paper }, pressed ? { opacity: 0.85 } : null]}
      >
        <View style={[st.media, { backgroundColor: theme.surface }]}>
          {img ? (
            <Image source={{ uri: img.src }} style={StyleSheet.absoluteFill} resizeMode="cover" resizeMethod="resize" />
          ) : (
            <View style={[StyleSheet.absoluteFill, st.noImg]}>
              <Icon name="store" size={40} color={theme.muted} />
            </View>
          )}
          {item.status === 'sold' && (
            <View style={st.sold}>
              <Text allowFontScaling={false} style={st.soldText}>{t('sold')}</Text>
            </View>
          )}
          {item.status === 'hidden' && (
            <View style={[st.sold, { backgroundColor: theme.amber }]}>
              <Text allowFontScaling={false} style={[st.soldText, { color: theme.ink }]}>{t('pending')}</Text>
            </View>
          )}
          {boosted && item.status === 'active' && (
            <View style={[st.promoted, { backgroundColor: theme.amber }]}>
              <Icon name="chart" size={12} color={theme.ink} />
              <Text allowFontScaling={false} style={[st.promotedText, { color: theme.ink }]}>{t('promoted')}</Text>
            </View>
          )}
        </View>
        <View style={st.body}>
          <Text allowFontScaling={false} style={[st.price, { color: theme.ink }]}>
            NPR {item.price.toLocaleString('en-US')}
          </Text>
          <Text allowFontScaling={false} numberOfLines={2} style={[st.title, { color: theme.ink }]}>
            {item.title}
          </Text>
          {!!item.location && (
            <View style={st.loc}>
              <Icon name="globe" size={12} color={theme.muted} />
              <Text allowFontScaling={false} numberOfLines={1} style={[st.locText, { color: theme.muted }]}>
                {item.location}
                {/* An advert carries no age, same as a promoted post. */}
                {!(boosted && item.status === 'active') ? ` · ${ago(item.ts, lang)}` : ''}
              </Text>
            </View>
          )}
          {seller && (
            <View style={st.seller}>
              <Avatar
                person={{ id: item.sellerId, name: seller, username: item.sellerUsername || '' }}
                size={22}
              />
              <Text allowFontScaling={false} numberOfLines={1} style={[st.sellerText, { color: theme.muted }]}>
                {seller}
              </Text>
            </View>
          )}
        </View>
      </Pressable>
    );
  };

  const skCard = (id: number) => (
    <View key={id} style={[st.card, { borderColor: theme.line, backgroundColor: theme.paper }]}>
      <SkeletonBar width="100%" height={CARD_W * 0.75} round={0} />
      <View style={st.body}>
        <SkeletonBar width="46%" height={14} />
        <SkeletonBar width="86%" height={11} />
      </View>
    </View>
  );

  const head = (
    <View>
      {!!off && (
        <View style={st.offWrap}>
          <View style={[st.offNote, { borderColor: theme.line, backgroundColor: theme.surface }]}>
            <Text style={[st.offText, { color: theme.muted }]}>{off.msg}</Text>
          </View>
        </View>
      )}

      {!!me && (
        <View style={[st.tabs, { borderBottomColor: theme.line }]}>
          {(['browse', 'mine'] as Shelf[]).map(key => {
            const on = shelf === key;
            return (
              <Pressable
                key={key}
                accessibilityRole="tab"
                accessibilityState={{ selected: on }}
                onPress={() => setShelf(key)}
                style={({ pressed }) => [st.tab, pressed ? { backgroundColor: theme.tint } : null]}
              >
                <Text allowFontScaling={false} style={[st.tabText, { color: on ? theme.ink : theme.muted }, on ? st.tabOn : null]}>
                  {key === 'browse' ? t('marketplace') : t('myListings')}
                </Text>
                {on && <View style={[st.tabLine, { backgroundColor: theme.brand }]} />}
              </Pressable>
            );
          })}
        </View>
      )}

      {/* `.market-filters`: 10px over the block, 12 to the sides, 8 between the parts. */}
      <View style={st.filters}>
        <View style={[st.search, { backgroundColor: theme.surface }]}>
          <Icon name="search" size={15} color={theme.muted} />
          <TextInput
            value={typed}
            onChangeText={setTyped}
            placeholder={t('search')}
            placeholderTextColor={theme.muted}
            accessibilityLabel={t('search')}
            returnKeyType="search"
            style={[st.searchInput, { color: theme.ink }]}
          />
          {!!typed && (
            <Pressable accessibilityRole="button" accessibilityLabel={t('clearFilters')} onPress={() => setTyped('')} hitSlop={8}>
              <Icon name="x" size={14} color={theme.muted} />
            </Pressable>
          )}
        </View>

        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t('category')}
          onPress={() => setPicking(true)}
          style={({ pressed }) => [st.select, { borderColor: theme.line, backgroundColor: theme.paper }, pressed ? { opacity: 0.75 } : null]}
        >
          <Text allowFontScaling={false} numberOfLines={1} style={[st.selectText, { color: theme.ink }]}>
            {cat === 'all' ? t('allCategories') : cat}
          </Text>
          <Icon name="down" size={15} color={theme.muted} />
        </Pressable>

        {/* Where the offer was written. The server matches this as a substring, so
            "Pokhara" also finds a seller who wrote "Pokhara, Gandaki". */}
        <View style={[st.locBox, { backgroundColor: theme.surface }]}>
          <Icon name="pin" size={14} color={theme.muted} />
          <TextInput
            value={locTyped}
            onChangeText={setLocTyped}
            maxLength={80}
            placeholder={t('location')}
            placeholderTextColor={theme.muted}
            accessibilityLabel={t('location')}
            style={[st.locInput, { color: theme.ink }]}
          />
          {!!locTyped && (
            <Pressable accessibilityRole="button" accessibilityLabel={t('clearFilters')} onPress={() => setLocTyped('')} hitSlop={8}>
              <Icon name="x" size={14} color={theme.muted} />
            </Pressable>
          )}
        </View>

        <TextInput
          value={min}
          onChangeText={setMin}
          keyboardType="number-pad"
          placeholder={t('minPrice')}
          placeholderTextColor={theme.muted}
          accessibilityLabel={t('minPrice')}
          style={[st.priceField, { borderColor: theme.line, backgroundColor: theme.paper, color: theme.ink }]}
        />
        <TextInput
          value={max}
          onChangeText={setMax}
          keyboardType="number-pad"
          placeholder={t('maxPrice')}
          placeholderTextColor={theme.muted}
          accessibilityLabel={t('maxPrice')}
          style={[st.priceField, { borderColor: theme.line, backgroundColor: theme.paper, color: theme.ink }]}
        />

        {filtersOn && (
          <Pressable
            accessibilityRole="button"
            onPress={clearFilters}
            style={({ pressed }) => [st.clear, pressed ? { backgroundColor: theme.brandTint } : null]}
          >
            <Icon name="x" size={13} color={theme.brand} />
            <Text allowFontScaling={false} style={[st.clearText, { color: theme.brand }]}>{t('clearFilters')}</Text>
          </Pressable>
        )}
      </View>
    </View>
  );

  const empty = () => {
    if (!grid.loaded || filling) {
      return (
        <ShimmerClock>
          <View style={st.skGrid}>
            {[0, 1, 2, 3, 4, 5].map(skCard)}
          </View>
        </ShimmerClock>
      );
    }
    if (grid.failed && grid.rows.length === 0) {
      return (
        <View style={st.empty}>
          <Text allowFontScaling={false} style={[st.emptyTitle, { color: theme.ink }]}>{t('listFailed')}</Text>
          <Pressable
            accessibilityRole="button"
            onPress={() => { gen.current += 1; void ask(atRef.current, split(atRef.current, !!me), null); }}
            style={({ pressed }) => [st.cta, pressed ? { backgroundColor: theme.brandD } : { backgroundColor: theme.brand }]}
          >
            <Text allowFontScaling={false} style={st.ctaText}>{t('retry')}</Text>
          </Pressable>
        </View>
      );
    }
    return (
      <View style={st.empty}>
        <View style={[st.emptyIcon, { backgroundColor: theme.brandTint }]}>
          <Icon name="store" size={34} color={theme.brand} />
        </View>
        <Text allowFontScaling={false} style={[st.emptyTitle, { color: theme.ink }]}>{t('noListings')}</Text>
        {filtersOn ? (
          <Pressable accessibilityRole="button" onPress={clearFilters} style={({ pressed }) => [st.cta, pressed ? { backgroundColor: theme.brandD } : { backgroundColor: theme.brand }]}>
            <Text allowFontScaling={false} style={st.ctaText}>{t('clearFilters')}</Text>
          </Pressable>
        ) : me ? (
          <Pressable accessibilityRole="button" onPress={create} style={({ pressed }) => [st.cta, off ? { opacity: 0.45 } : null, pressed ? { backgroundColor: theme.brandD } : { backgroundColor: theme.brand }]}>
            <Text allowFontScaling={false} style={st.ctaText}>{t('createListing')}</Text>
          </Pressable>
        ) : (
          <Pressable accessibilityRole="button" onPress={() => router.push('/')} style={({ pressed }) => [st.cta, pressed ? { backgroundColor: theme.brandD } : { backgroundColor: theme.brand }]}>
            <Text allowFontScaling={false} style={st.ctaText}>{t('signIn')}</Text>
          </Pressable>
        )}
      </View>
    );
  };

  const shown = grid.rows.filter(l => (shelf === 'mine' ? l.status !== 'removed' : l.status === 'active'));

  return (
    <View style={[st.screen, { backgroundColor: theme.paper }]}>
      <StatusBar style={mode === 'dark' ? 'light' : 'dark'} />
      <TopBar
        onDrawer={() => setDrawer(true)}
        onSearch={() => router.push('/search')}
        onBell={() => router.push('/notifications')}
      />

      {/* `.market-view .home-header-row` is the one header row the phone keeps, and it
          sticks under the bar the way the site's `.header` does. */}
      <View style={[st.header, { backgroundColor: theme.paper, borderBottomColor: theme.line }]}>
        <Text allowFontScaling={false} style={[st.headerTitle, { color: theme.ink }]}>{t('marketplace')}</Text>
        {!!me && (
          <Pressable
            accessibilityRole="button"
            accessibilityState={{ disabled: !!off }}
            onPress={create}
            style={({ pressed }) => [st.ghost, { borderColor: theme.line, backgroundColor: theme.paper }, off ? { opacity: 0.45 } : null, pressed ? { transform: [{ scale: 0.97 }] } : null]}
          >
            <Icon name="plus" size={15} color={theme.ink} />
            <Text allowFontScaling={false} style={[st.ghostText, { color: theme.ink }]}>{t('createListing')}</Text>
          </Pressable>
        )}
      </View>

      <FlatList
        ref={flat}
        style={st.fill}
        numColumns={2}
        data={shown}
        keyExtractor={(item) => String(item.id)}
        renderItem={card}
        columnWrapperStyle={st.columns}
        contentContainerStyle={[st.grid, { paddingBottom: BOTTOM_BAR + insets.bottom + 24 }]}
        keyboardShouldPersistTaps="always"
        ListHeaderComponent={head}
        ListEmptyComponent={empty()}
        ListFooterComponent={(
          <View>
            {paging && (
              <ShimmerClock>
                <View style={st.columns}>
                  {skCard(90)}
                </View>
              </ShimmerClock>
            )}
            {!paging && grid.failed && shown.length > 0 && (
              <Pressable
                accessibilityRole="button"
                onPress={() => { gen.current += 1; void ask(atRef.current, split(atRef.current, !!me), grid.cursor); }}
                style={st.moreRow}
              >
                <Text allowFontScaling={false} style={[st.moreText, { color: theme.brand }]}>{t('retry')}</Text>
              </Pressable>
            )}
          </View>
        )}
        onEndReached={onEndReached}
        onEndReachedThreshold={0.6}
        refreshControl={(
          <RefreshControl
            refreshing={refreshing}
            onRefresh={refresh}
            tintColor={theme.muted}
            colors={[theme.brand]}
          />
        )}
      />

      <BottomNav
        active="/marketplace"
        onTab={(key) => {
          if (key === '/') { router.push('/feed'); return; }
          if (key === '/video') { router.push('/video'); return; }
          if (key === '/me') { if (me) router.push(`/u/${me.username}`); else router.push('/feed'); return; }
          if (key === '/messages') { if (me) router.push('/messages'); else router.push('/feed'); return; }
          if (key === '/marketplace') { refresh(); return; }
          if (key !== '/marketplace') openWeb(key);
        }}
      />

      <MenuSheet open={drawer} onClose={() => setDrawer(false)} onToast={showToast} onSignedOut={() => { gen.current += 1; void ask(atRef.current, split(atRef.current, false), null); }} />

      {creating && (
        <ListingForm categories={cats} onClose={() => setCreating(false)} onSaved={created} />
      )}

      <Modal visible={picking} transparent animationType="fade" onRequestClose={() => setPicking(false)}>
        <Pressable style={[st.sheetBack, { paddingBottom: insets.bottom + 12 }]} onPress={() => setPicking(false)}>
          <Pressable
            style={[st.sheet, { backgroundColor: theme.surface, borderColor: theme.line }]}
            onPress={(e) => e.stopPropagation()}
          >
            <Text style={[st.sheetHead, { color: theme.muted }]}>{t('category')}</Text>
            <ScrollView style={st.sheetList} keyboardShouldPersistTaps="handled">
              {[t('allCategories'), ...cats].map(option => {
                const value = option === t('allCategories') ? 'all' : option;
                const on = cat === value;
                return (
                  <Pressable
                    key={option}
                    style={[st.sheetRow, on ? { backgroundColor: theme.brandTint } : null]}
                    onPress={() => { setCat(value); setPicking(false); }}
                  >
                    <Text allowFontScaling={false} style={[st.sheetText, { color: theme.ink }, on ? { fontWeight: '700' } : null]}>
                      {option}
                    </Text>
                    {on && <Icon name="check" size={17} color={theme.brand} />}
                  </Pressable>
                );
              })}
            </ScrollView>
            <Pressable style={[st.sheetFoot, { borderTopColor: theme.line }]} onPress={() => setPicking(false)}>
              <Text allowFontScaling={false} style={[st.sheetFootText, { color: theme.muted }]}>{t('close')}</Text>
            </Pressable>
          </Pressable>
        </Pressable>
      </Modal>

      <Toast message={toast} floor={BOTTOM_BAR} onClose={() => setToast('')} />
    </View>
  );
}

/** The filter row that belongs to a saved page stamp. */
function split(stamp: string, signed: boolean): Filters {
  const parts = stamp.split('|');
  const f: Filters = {};
  if (parts[0] === 'mine' && signed) f.mine = '1';
  if (parts[1]) f.q = parts[1];
  if (parts[2] && parts[2] !== 'all') f.category = parts[2];
  if (parts[3]) f.min = parts[3];
  if (parts[4]) f.max = parts[4];
  if (parts[5]) f.location = parts[5];
  return f;
}

const st = StyleSheet.create({
  screen: { flex: 1 },
  // The tab strip follows the list in the flow, so the list has to be told to hold the
  // whole gap: a short shelf otherwise parks the bar in the middle of the screen.
  fill: { flex: 1 },
  // .market-view .home-header-row: 8px over the row, 12 to the sides, 4 under.
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingVertical: 8,
    paddingHorizontal: 12,
    paddingBottom: 4,
    borderBottomWidth: 1,
  },
  headerTitle: { flex: 1, fontSize: 18, fontWeight: '800' },
  // .ghost-btn: 8px 14px of pill, 15px of mark, 13px at 650.
  ghost: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    borderWidth: 1,
    borderRadius: 9999,
    paddingVertical: 8,
    paddingHorizontal: 14,
  },
  ghostText: { fontSize: 13, fontWeight: '600' },

  tabs: { flexDirection: 'row', borderBottomWidth: 1 },
  tab: { flex: 1, alignItems: 'center', justifyContent: 'center', position: 'relative', paddingVertical: 13, paddingHorizontal: 16 },
  tabText: { fontSize: 14, fontWeight: '500' },
  tabOn: { fontWeight: '700' },
  tabLine: { position: 'absolute', bottom: 0, width: 56, height: 4, borderRadius: 2 },

  filters: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: 8,
    paddingTop: 10,
    paddingHorizontal: 12,
    paddingBottom: 2,
  },
  search: {
    flexGrow: 1,
    flexShrink: 1,
    minWidth: 170,
    height: 38,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 14,
    borderRadius: 22,
  },
  searchInput: { flex: 1, minWidth: 0, fontSize: 14, padding: 0 },
  select: {
    flexGrow: 1,
    flexShrink: 1,
    minWidth: 130,
    height: 38,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    borderWidth: 1,
    borderRadius: 10,
    paddingHorizontal: 10,
  },
  selectText: { fontSize: 13, flex: 1 },
  locBox: {
    flexGrow: 1,
    flexShrink: 1,
    minWidth: 150,
    height: 38,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 14,
    borderRadius: 22,
  },
  locInput: { flex: 1, minWidth: 0, fontSize: 14, padding: 0 },
  priceField: {
    flexGrow: 1,
    flexShrink: 1,
    minWidth: 90,
    height: 38,
    borderWidth: 1,
    borderRadius: 10,
    paddingHorizontal: 10,
    fontSize: 13,
  },
  clear: { flexDirection: 'row', alignItems: 'center', gap: 5, paddingVertical: 6, paddingHorizontal: 8, borderRadius: 8 },
  clearText: { fontSize: 12.5, fontWeight: '700' },

  grid: { flexGrow: 1 },
  columns: { gap: GAP, paddingHorizontal: SIDE },
  card: {
    width: CARD_W,
    borderWidth: 1,
    borderRadius: 14,
    overflow: 'hidden',
    marginBottom: GAP,
  },
  media: { aspectRatio: 4 / 3 },
  noImg: { alignItems: 'center', justifyContent: 'center', opacity: 0.5 },
  body: { gap: 4, paddingVertical: 8, paddingHorizontal: 10, paddingBottom: 10 },
  price: { fontSize: 14.5, fontWeight: '800' },
  title: { fontSize: 13, lineHeight: 18 },
  loc: { flexDirection: 'row', alignItems: 'center', gap: 5 },
  locText: { fontSize: 12, flexShrink: 1 },
  seller: { flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: 2 },
  sellerText: { fontSize: 12, flex: 1 },
  sold: {
    position: 'absolute',
    top: 8,
    left: 8,
    paddingVertical: 3,
    paddingHorizontal: 10,
    borderRadius: 9999,
    backgroundColor: 'rgba(16,17,20,.82)',
  },
  soldText: { color: '#FFFFFF', fontSize: 11, fontWeight: '800', textTransform: 'uppercase', letterSpacing: 0.4 },
  promoted: {
    position: 'absolute',
    bottom: 8,
    left: 8,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingVertical: 3,
    paddingHorizontal: 9,
    borderRadius: 9999,
  },
  promotedText: { fontSize: 11, fontWeight: '800' },

  skGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: GAP, paddingHorizontal: SIDE, paddingTop: 14 },

  // .empty-state: 64px of air, a 76px disc, then the brand pill.
  empty: { alignItems: 'center', gap: 14, paddingVertical: 64, paddingHorizontal: 24 },
  emptyIcon: { width: 76, height: 76, borderRadius: 38, alignItems: 'center', justifyContent: 'center' },
  emptyTitle: { fontSize: 16, fontWeight: '700', textAlign: 'center', maxWidth: 340, lineHeight: 22 },
  cta: {
    paddingVertical: 10,
    paddingHorizontal: 24,
    borderRadius: 9999,
    shadowColor: 'rgba(182,55,64,0.35)',
    shadowOpacity: 1,
    shadowRadius: 14,
    shadowOffset: { width: 0, height: 4 },
  },
  ctaText: { color: '#FFFFFF', fontSize: 14, fontWeight: '700' },

  offWrap: { paddingHorizontal: 16, paddingTop: 12 },
  offNote: { borderWidth: 1, borderRadius: 9, paddingVertical: 9, paddingHorizontal: 12, marginBottom: 12 },
  offText: { fontSize: 13, lineHeight: 20 },

  moreRow: { alignItems: 'center', paddingVertical: 12 },
  moreText: { fontSize: 13.5, fontWeight: '700' },

  sheetBack: { flex: 1, backgroundColor: 'rgba(0,0,0,0.55)', justifyContent: 'flex-end', paddingHorizontal: 20 },
  sheet: { width: '100%', maxWidth: 420, alignSelf: 'center', borderWidth: 1, borderRadius: 16, paddingVertical: 10 },
  sheetHead: { fontSize: 13, fontWeight: '700', paddingHorizontal: 16, paddingBottom: 8, paddingTop: 4 },
  sheetList: { maxHeight: 320 },
  sheetRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 16, paddingVertical: 13, gap: 10 },
  sheetText: { fontSize: 15, flex: 1 },
  sheetFoot: { paddingVertical: 12, paddingHorizontal: 16, borderTopWidth: 1 },
  sheetFootText: { fontSize: 15, textAlign: 'center' },
});
