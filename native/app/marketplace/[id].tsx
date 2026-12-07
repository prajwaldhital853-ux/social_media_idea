import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Image,
  Linking,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { StatusBar } from 'expo-status-bar';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { BOTTOM_BAR, BottomNav, Toast, TopBar } from '../../components/Chrome';
import Avatar from '../../components/Avatar';
import FeedSkeleton, { ShimmerClock } from '../../components/FeedSkeleton';
import Icon from '../../components/Icon';
import ListingForm from '../../components/ListingForm';
import MenuSheet from '../../components/MenuSheet';
import NoticeBanner from '../../components/NoticeBanner';
import ReportSheet from '../../components/ReportSheet';
import ShotViewer from '../../components/ShotViewer';
import VerifiedBadge from '../../components/VerifiedBadge';
import { useApp } from '../../lib/AppContext';
import { API_BASE, ApiError, api } from '../../lib/api';
import { ago } from '../../lib/feed';
import {
  cachedListing,
  flipListingSave,
  isListingSaved,
  mapListing,
  readCategories,
  readListingSaves,
  rememberListings,
  sellerShelfCount,
  type Listing,
} from '../../lib/market';
import { useShare } from '../../lib/ShareHost';

/**
 * One offer on its own page, the way the site's /marketplace/[id] reads: the pictures
 * first, then the price, the sentence, the doors, and the person who is selling.
 *
 * Nothing here chooses for the reader. The server decides which paid offers a person is
 * shown, whether this row is still on the table, and whether a write is allowed, so the
 * page paints what comes back and hands every refusal to the bar at the foot.
 */

/** The campaigns that hold a row's doors shut: bought, waiting, or parked. */
const HELD = ['pending', 'active', 'paused'];

interface Seller {
  id: number;
  name: string;
  username: string;
  avatar?: string;
  verified: boolean;
  city?: string;
}

export default function ListingDetailScreen() {
  const { me, lang, mode, theme, t, featureLock, suspensionLock } = useApp();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const params = useLocalSearchParams<{ id: string; flashed?: string }>();
  const id = Number(params.id || 0);
  const share = useShare();

  const marketOff = featureLock('marketplace');
  const chatOff = featureLock('messages');
  const promoOff = featureLock('promotion');
  // Contacting a seller needs both the market and the thread open, and the first closed
  // one names itself.
  const contactOff = marketOff || chatOff;

  // A row the market already handed over is painted at once, the way the site reads its
  // own cache; only a row this session never met is asked for.
  const [row, setRow] = useState<Listing | null>(() => cachedListing(id) || null);
  const [state, setState] = useState<'loading' | 'ready' | 'missing' | 'error'>(
    cachedListing(id) ? 'ready' : 'loading',
  );
  const [seller, setSeller] = useState<Seller | null>(null);
  const [photo, setPhoto] = useState(0);
  const [zoom, setZoom] = useState<string | null>(null);
  const [descOpen, setDescOpen] = useState(false);
  const [descTall, setDescTall] = useState(false);
  const [saved, setSaved] = useState(false);
  const [drawer, setDrawer] = useState(false);
  const [report, setReport] = useState(false);
  const [ask, setAsk] = useState<{ text: string; onYes: () => void } | null>(null);
  const [writing, setWriting] = useState(false);
  const [editing, setEditing] = useState(false);
  const [cats, setCats] = useState<string[]>([]);
  const [toast, setToast] = useState('');

  const rowGen = useRef(0);
  const profileGen = useRef(0);
  const toastTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const showToast = useCallback((message: string) => {
    if (toastTimer.current) clearTimeout(toastTimer.current);
    setToast(message);
    toastTimer.current = setTimeout(() => setToast(''), 2600);
  }, []);

  useEffect(() => () => { if (toastTimer.current) clearTimeout(toastTimer.current); }, []);

  // The card that wrote this row hands the line over on the way in, since the toast
  // belongs to whichever screen is left on top.
  useEffect(() => {
    if (params.flashed) showToast(String(params.flashed));
  }, [params.flashed, showToast]);

  const openWeb = useCallback((path: string) => {
    showToast(t('opensWeb'));
    Linking.openURL(`${API_BASE}${path}`).catch(() => { /* the toast already said it */ });
  }, [showToast, t]);

  const pull = useCallback(() => {
    if (!id) { setState('missing'); return; }
    const mine = ++rowGen.current;
    // A row already in hand keeps painting while its fresh copy is on the wire; only a
    // page with nothing to show falls back to the shimmer. The site paints its cache and
    // re-reads quietly, and the shimmer was never meant to answer a row it already has.
    setState(prev => (prev === 'ready' ? prev : 'loading'));
    api.get<Record<string, unknown>>(`/api/marketplace/${id}/`)
      .then((raw) => {
        if (mine !== rowGen.current) return;
        const next = mapListing(raw);
        // The seller's count is read off the rows this session has seen.
        rememberListings([next]);
        setRow(next);
        setState('ready');
      })
      .catch((err) => {
        if (mine !== rowGen.current) return;
        setState(err instanceof ApiError && err.status === 404 ? 'missing' : 'error');
      });
  }, [id]);

  useEffect(() => {
    pull();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id]);

  // The bookmark shelf is one read per seat; this row only asks which end of it it sits on.
  useEffect(() => {
    if (!me) { setSaved(false); return; }
    let live = true;
    void readListingSaves().then(() => { if (live) setSaved(isListingSaved(id)); });
    return () => { live = false; };
  }, [me, id]);

  // The row names the seller but carries no picture, so the card is read on its own.
  // It gets its own counter: this answer arrives after the row's and must not be read
  // as the row going stale.
  const sellerHandle = row?.sellerUsername || '';
  useEffect(() => {
    if (!sellerHandle) { setSeller(null); return; }
    const mine = ++profileGen.current;
    api.get<Record<string, unknown>>(`/api/profiles/${sellerHandle}/`)
      .then((p) => {
        if (mine !== profileGen.current) return;
        setSeller({
          id: Number(p.id) || 0,
          username: String(p.username || sellerHandle),
          name: String(p.name || sellerHandle),
          avatar: typeof p.avatar_url === 'string' ? p.avatar_url : undefined,
          verified: p.verified === true,
          city: typeof p.city === 'string' && p.city ? p.city : undefined,
        });
      })
      .catch(() => { setSeller(null); });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sellerHandle]);

  useEffect(() => { setPhoto(0); setDescOpen(false); setDescTall(false); }, [id]);

  const suspended = !!row && (row.status === 'removed' || row.status === 'hidden');
  const ownHeld = suspended && !!me && me.id === row?.sellerId;
  const mine = !!me && !!row && me.id === row.sellerId;
  const boosted = row?.promoted === true;
  const promoId = row?.promoId;
  const held = mine && !!row?.promoId && !!row?.promoStatus && HELD.includes(row.promoStatus)
    && (!row.promoEnds || row.promoEnds > Date.now());
  const waiting = held && row?.promoStatus === 'pending';
  // The campaign that closes the promote door closes this row's own doors too.
  const holdOff = held ? { msg: t('promoEditHold', { what: t('dlisting') }) } : null;
  const suspOff = row ? suspensionLock('listing', row.status) : null;
  const editOff = marketOff || holdOff || suspOff;

  // The card's dropdown is the desk's own list, so the page that can open the card
  // keeps a copy of it. Only a seller needs the answer.
  useEffect(() => {
    if (!mine || cats.length) return;
    let alive = true;
    void readCategories().then((list) => { if (alive) setCats(list); });
    return () => { alive = false; };
  }, [mine, cats.length]);

  /**
   * The site's answer to a rewritten offer: the row on screen is the row the server
   * sent back, and the card closes under it.
   */
  const edited = (next: Listing) => {
    rememberListings([next]);
    setRow(next);
    setState('ready');
    setEditing(false);
    showToast(t('listingUpdated'));
  };

  const images = row ? row.media.filter(m => m.src) : [];
  const shown = Math.min(photo, Math.max(0, images.length - 1));
  const current = images[shown];

  const back = () => {
    if (router.canGoBack()) router.back();
    else router.replace('/marketplace');
  };

  const paint = useCallback((status: Listing['status']) => {
    setRow(prev => {
      if (!prev) return prev;
      const next = { ...prev, status };
      rememberListings([next]);
      return next;
    });
  }, []);

  const setStatus = async (status: 'active' | 'sold' | 'removed') => {
    if (!row || writing) return;
    const action = status === 'removed' ? 'remove' : status === 'sold' ? 'sold' : 'relist';
    const before = row.status;
    const listingId = row.id;
    paint(status);
    setWriting(true);
    try {
      await api.post(`/api/marketplace/${listingId}/${action}/`, {});
      if (status === 'removed') {
        showToast(t('deleted'));
        // The market re-reads on arrival, so the row is gone from the grid too.
        back();
        return;
      }
      showToast(status === 'sold' ? t('sold') : t('relist'));
    } catch (err) {
      paint(before);
      showToast(err instanceof ApiError && err.detail ? err.detail : t('listingSaveFailed'));
    } finally {
      setWriting(false);
    }
  };

  const contact = () => {
    if (contactOff) { showToast(contactOff.msg); return; }
    if (!me) { router.push('/'); return; }
    if (!row) return;
    // The thread opens with the question already asked and the offer named inside it, and
    // the campaign id rides along so a message written out of an advertised listing is
    // credited to that listing's own run.
    const link = `${API_BASE}/marketplace/${row.id}`;
    const asked = `${t('listingAsk', { title: row.title })} ${link}`;
    const handle = seller?.username || row.sellerUsername || String(row.sellerId);
    router.push(`/messages/${handle}?seed=${encodeURIComponent(asked)}${promoId ? `&promo=${promoId}` : ''}`);
  };

  /** Reading the seller's own page off a paid listing is the answer the payer bought. */
  const visitSeller = () => {
    if (promoId && !mine) {
      void api.post(`/api/promotions/${promoId}/track/`, { event: 'profile' })
        .catch(() => { /* the visit happened anyway */ });
    }
    if (seller) router.push(`/u/${seller.username}`);
  };

  const save = async () => {
    if (marketOff) { showToast(marketOff.msg); return; }
    if (!me) { router.push('/'); return; }
    if (!row) return;
    const next = await flipListingSave(row.id, (message) => showToast(message));
    setSaved(next);
  };

  const body = () => {
    if (state === 'loading') {
      return (
        <ShimmerClock>
          <View style={st.skeleton}>
            <FeedSkeleton />
          </View>
        </ShimmerClock>
      );
    }
    if (!row || (suspended && !ownHeld)) {
      const failed = state === 'error';
      return (
        <View style={st.empty}>
          <View style={[st.emptyIcon, { backgroundColor: theme.brandTint }]}>
            <Icon name="store" size={34} color={theme.brand} />
          </View>
          <Text allowFontScaling={false} style={[st.emptyTitle, { color: theme.ink }]}>
            {failed ? t('listingFailed') : t('noListings')}
          </Text>
          <Pressable
            accessibilityRole="button"
            onPress={failed ? () => pull() : () => router.replace('/marketplace')}
            style={({ pressed }) => [st.cta, pressed ? { backgroundColor: theme.brandD } : { backgroundColor: theme.brand }]}
          >
            <Text allowFontScaling={false} style={st.ctaText}>{failed ? t('retry') : t('backFeed')}</Text>
          </Pressable>
        </View>
      );
    }
    return (
      <ScrollView
        style={st.fill}
        contentContainerStyle={[st.layout, { paddingBottom: BOTTOM_BAR + insets.bottom + 36 }]}
        keyboardShouldPersistTaps="handled"
      >
        {/* ---------- the pictures ---------- */}
        <View style={st.media}>
          <View style={[st.mediaMain, { borderColor: theme.line }]}>
            {current ? (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={t('viewFull')}
                onPress={() => setZoom(current.src)}
                style={StyleSheet.absoluteFill}
              >
                <Image
                  source={{ uri: current.src }}
                  accessibilityLabel={row.title}
                  resizeMode="cover"
                  resizeMethod="resize"
                  style={[StyleSheet.absoluteFill, suspended ? st.heldShot : null]}
                />
              </Pressable>
            ) : (
              <View style={[StyleSheet.absoluteFill, st.noShot]}>
                <Icon name="store" size={48} color={theme.muted} />
              </View>
            )}
            {/* The app has no grey filter, so a taken-down picture is quieted the only way
                it can be: the shot dimmed under the page's own paper. */}
            {suspended && !!current && (
              <View style={[StyleSheet.absoluteFill, st.heldScrim, { backgroundColor: theme.paper }]} pointerEvents="none" />
            )}
            {row.status === 'sold' && (
              <View style={st.soldFlag} pointerEvents="none">
                <Text allowFontScaling={false} style={st.soldText}>{t('sold')}</Text>
              </View>
            )}
            {suspended && (
              <View style={[st.heldFlag, { backgroundColor: theme.brand }]} pointerEvents="none">
                <Icon name="flag" size={12} color={theme.onBrand} />
                <Text allowFontScaling={false} style={[st.heldText, { color: theme.onBrand }]}>{t('suspended')}</Text>
              </View>
            )}
            {boosted && row.status === 'active' && (
              <View style={st.promotedFlag} pointerEvents="none">
                <Icon name="chart" size={12} color={theme.amber} />
                <Text allowFontScaling={false} style={[st.promotedText, { color: theme.amber }]}>{t('promoted')}</Text>
              </View>
            )}
            {images.length > 1 && (
              <View style={st.navRail}>
                <View style={st.photosNav}>
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={t('back')}
                    disabled={shown === 0}
                    onPress={() => setPhoto(p => Math.max(0, p - 1))}
                    style={[st.navBtn, shown === 0 ? { opacity: 0.35 } : null]}
                  >
                    <Icon name="back" size={14} color="#FFFFFF" />
                  </Pressable>
                  <Text allowFontScaling={false} style={st.navCount}>{shown + 1} / {images.length}</Text>
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={t('next')}
                    disabled={shown >= images.length - 1}
                    onPress={() => setPhoto(p => Math.min(images.length - 1, p + 1))}
                    style={[st.navBtn, shown >= images.length - 1 ? { opacity: 0.35 } : null]}
                  >
                    <Icon name="chev" size={14} color="#FFFFFF" />
                  </Pressable>
                </View>
              </View>
            )}
          </View>

          {images.length > 1 && (
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              accessibilityLabel={t('media')}
              contentContainerStyle={st.thumbs}
            >
              {images.map((m, i) => (
                <Pressable
                  key={m.id || i}
                  accessibilityRole="tab"
                  accessibilityState={{ selected: i === shown }}
                  onPress={() => setPhoto(i)}
                  style={[
                    st.thumb,
                    { borderColor: i === shown ? theme.brand : theme.line, backgroundColor: theme.surface },
                    i === shown ? null : { opacity: 0.72 },
                  ]}
                >
                  <Image source={{ uri: m.src }} resizeMode="cover" resizeMethod="resize" style={StyleSheet.absoluteFill} />
                </Pressable>
              ))}
            </ScrollView>
          )}
        </View>

        {/* ---------- what it is, and what it costs ---------- */}
        <View style={st.info}>
          <NoticeBanner notices={row.notices} />

          {ownHeld && !row.notices.length && (
            <View style={[st.heldNote, { backgroundColor: theme.brandTint }]}>
              <Icon name="flag" size={14} color={theme.brand} />
              <Text allowFontScaling={false} style={[st.heldNoteText, { color: theme.ink }]}>{t('suspListing')}</Text>
            </View>
          )}

          <View style={st.priceRow}>
            <Text allowFontScaling={false} style={[st.price, { color: theme.ink }]}>
              NPR {row.price.toLocaleString('en-US')}
            </Text>
            {row.status === 'sold' && (
              <View style={[st.chip, { backgroundColor: theme.tint }]}>
                <Text allowFontScaling={false} style={[st.chipText, { color: theme.muted }]}>{t('sold')}</Text>
              </View>
            )}
          </View>

          <Text allowFontScaling={false} style={[st.title, { color: theme.ink }]}>{row.title}</Text>

          <View style={st.meta}>
            <View style={st.metaItem}>
              <Icon name="store" size={14} color={theme.muted} />
              <Text allowFontScaling={false} style={[st.metaText, { color: theme.muted }]}>{row.category}</Text>
            </View>
            {!!row.location && (
              <View style={st.metaItem}>
                <Icon name="globe" size={14} color={theme.muted} />
                <Text allowFontScaling={false} style={[st.metaText, { color: theme.muted }]}>{row.location}</Text>
              </View>
            )}
            {/* An advert carries no age, same as a promoted post. */}
            {!(boosted && row.status === 'active') && (
              <View style={st.metaItem}>
                <Icon name="calendar" size={14} color={theme.muted} />
                <Text allowFontScaling={false} style={[st.metaText, { color: theme.muted }]}>{ago(row.ts, lang)}</Text>
              </View>
            )}
          </View>

          {!!row.desc && (
            <View style={st.descWrap}>
              {/* The line count is measured on the whole copy, so a short sentence never
                  grows a "See more" it does not need. */}
              <Text
                allowFontScaling={false}
                onTextLayout={(e) => setDescTall(e.nativeEvent.lines.length > 5)}
                style={[st.desc, st.descMeasure, { color: theme.ink }]}
              >
                {row.desc}
              </Text>
              <Text
                allowFontScaling={false}
                numberOfLines={descOpen ? undefined : 5}
                style={[st.desc, { color: theme.ink }]}
              >
                {row.desc}
              </Text>
              {descTall && (
                <Pressable accessibilityRole="button" onPress={() => setDescOpen(v => !v)}>
                  <Text allowFontScaling={false} style={[st.descMore, { color: theme.brand }]}>
                    {descOpen ? t('seeLess') : t('seeMore')}
                  </Text>
                </Pressable>
              )}
            </View>
          )}

          <View style={st.actions}>
            {mine ? (
              <>
                <Pressable
                  accessibilityRole="button"
                  accessibilityState={{ disabled: !!editOff }}
                  onPress={() => {
                    if (editOff) { showToast(editOff.msg); return; }
                    setEditing(true);
                  }}
                  style={({ pressed }) => [
                    st.primary,
                    { backgroundColor: theme.brand },
                    editOff ? { opacity: 0.45 } : null,
                    pressed ? { transform: [{ scale: 0.98 }] } : null,
                  ]}
                >
                  <Icon name="edit" size={16} color={theme.onBrand} />
                  <Text allowFontScaling={false} style={[st.primaryText, { color: theme.onBrand }]}>{t('edit')}</Text>
                </Pressable>

                {row.status === 'active' && (!held || waiting) && (
                  <Pressable
                    accessibilityRole="button"
                    accessibilityState={{ disabled: !!promoOff }}
                    onPress={() => {
                      if (promoOff) { showToast(promoOff.msg); return; }
                      if (waiting) { showToast(t('promoWaiting', { what: t('dlisting') })); return; }
                      openWeb(`/marketplace/${row.id}`);
                    }}
                    style={({ pressed }) => [
                      st.ghost,
                      { borderColor: theme.line, backgroundColor: theme.paper },
                      promoOff ? { opacity: 0.45 } : null,
                      pressed ? { transform: [{ scale: 0.97 }] } : null,
                    ]}
                  >
                    <Icon name="chart" size={15} color={theme.ink} />
                    <Text allowFontScaling={false} style={[st.ghostText, { color: theme.ink }]}>{t('promote')}</Text>
                  </Pressable>
                )}

                {row.status === 'active' && (
                  <Pressable
                    accessibilityRole="button"
                    accessibilityState={{ disabled: !!editOff }}
                    onPress={() => {
                      if (editOff) { showToast(editOff.msg); return; }
                      void setStatus('sold');
                    }}
                    style={({ pressed }) => [
                      st.ghost,
                      { borderColor: theme.line, backgroundColor: theme.paper },
                      editOff ? { opacity: 0.45 } : null,
                      pressed ? { transform: [{ scale: 0.97 }] } : null,
                    ]}
                  >
                    <Icon name="check" size={15} color={theme.ink} />
                    <Text allowFontScaling={false} style={[st.ghostText, { color: theme.ink }]}>{t('markSold')}</Text>
                  </Pressable>
                )}
                {row.status === 'sold' && (
                  <Pressable
                    accessibilityRole="button"
                    accessibilityState={{ disabled: !!editOff }}
                    onPress={() => {
                      if (editOff) { showToast(editOff.msg); return; }
                      void setStatus('active');
                    }}
                    style={({ pressed }) => [
                      st.ghost,
                      { borderColor: theme.line, backgroundColor: theme.paper },
                      editOff ? { opacity: 0.45 } : null,
                      pressed ? { transform: [{ scale: 0.97 }] } : null,
                    ]}
                  >
                    <Icon name="store" size={15} color={theme.ink} />
                    <Text allowFontScaling={false} style={[st.ghostText, { color: theme.ink }]}>{t('relist')}</Text>
                  </Pressable>
                )}

                <Pressable
                  accessibilityRole="button"
                  accessibilityState={{ disabled: !!editOff }}
                  onPress={() => {
                    if (editOff) { showToast(editOff.msg); return; }
                    // Both bars own the foot of the screen, so the question takes the space over.
                    setToast('');
                    setAsk({ text: t('confirmDelete'), onYes: () => void setStatus('removed') });
                  }}
                  style={({ pressed }) => [
                    st.ghost,
                    { borderColor: 'rgba(228,1,4,.35)', backgroundColor: theme.paper },
                    editOff ? { opacity: 0.45 } : null,
                    pressed ? { transform: [{ scale: 0.97 }] } : null,
                  ]}
                >
                  <Icon name="x" size={15} color={theme.red} />
                  <Text allowFontScaling={false} style={[st.ghostText, { color: theme.red }]}>{t('del')}</Text>
                </Pressable>
              </>
            ) : (
              <>
                <Pressable
                  accessibilityRole="button"
                  accessibilityState={{ disabled: !!contactOff }}
                  onPress={contact}
                  style={({ pressed }) => [
                    st.primary,
                    { backgroundColor: theme.brand },
                    contactOff ? { opacity: 0.45 } : null,
                    pressed ? { transform: [{ scale: 0.98 }] } : null,
                  ]}
                >
                  <Icon name="msg" size={16} color={theme.onBrand} />
                  <Text allowFontScaling={false} style={[st.primaryText, { color: theme.onBrand }]}>{t('contactSeller')}</Text>
                </Pressable>

                <Pressable
                  accessibilityRole="button"
                  accessibilityState={{ selected: saved, disabled: !!marketOff }}
                  onPress={() => void save()}
                  style={({ pressed }) => [
                    st.ghost,
                    saved
                      ? { borderColor: theme.brand, backgroundColor: theme.brandTint }
                      : { borderColor: theme.line, backgroundColor: theme.paper },
                    marketOff ? { opacity: 0.45 } : null,
                    pressed ? { transform: [{ scale: 0.97 }] } : null,
                  ]}
                >
                  <Icon name={saved ? 'bookmarkFill' : 'bookmark'} size={15} color={saved ? theme.brand : theme.ink} />
                  <Text allowFontScaling={false} style={[st.ghostText, { color: saved ? theme.brand : theme.ink }]}>
                    {saved ? t('saved') : t('saveListing')}
                  </Text>
                </Pressable>

                <Pressable
                  accessibilityRole="button"
                  onPress={() => share.open({
                    url: `${API_BASE}/marketplace/${row.id}`,
                    title: `${seller?.name || seller?.username || row.title} on Exposing`,
                    text: row.desc.slice(0, 140),
                    preview: {
                      title: row.title,
                      subtitle: `NPR ${row.price.toLocaleString('en-US')}${row.location ? ` · ${row.location}` : ''}`,
                      image: current?.src,
                    },
                    onShared: () => { /* no share counter on a listing */ },
                    onToast: showToast,
                  })}
                  style={({ pressed }) => [
                    st.ghost,
                    { borderColor: theme.line, backgroundColor: theme.paper },
                    pressed ? { transform: [{ scale: 0.97 }] } : null,
                  ]}
                >
                  <Icon name="share" size={15} color={theme.ink} />
                  <Text allowFontScaling={false} style={[st.ghostText, { color: theme.ink }]}>{t('share')}</Text>
                </Pressable>

                <Pressable
                  accessibilityRole="button"
                  onPress={() => { if (!me) { router.push('/'); return; } setReport(true); }}
                  style={({ pressed }) => [
                    st.ghost,
                    { borderColor: theme.line, backgroundColor: theme.paper },
                    pressed ? { transform: [{ scale: 0.97 }] } : null,
                  ]}
                >
                  <Icon name="flag" size={15} color={theme.ink} />
                  <Text allowFontScaling={false} style={[st.ghostText, { color: theme.ink }]}>{t('report')}</Text>
                </Pressable>
              </>
            )}
          </View>

          {!!marketOff && (
            <View style={[st.offNote, { borderColor: theme.line, backgroundColor: theme.surface }]}>
              <Text allowFontScaling={false} style={[st.offText, { color: theme.muted }]}>{marketOff.msg}</Text>
            </View>
          )}

          {seller && (
            <Pressable
              accessibilityRole="button"
              onPress={visitSeller}
              style={({ pressed }) => [
                st.sellerCard,
                { borderColor: theme.line, backgroundColor: theme.surface },
                pressed ? { backgroundColor: theme.tint } : null,
              ]}
            >
              <Avatar person={{ id: seller.id, name: seller.name, username: seller.username, avatar: seller.avatar }} size={52} />
              <View style={st.sellerId}>
                <View style={st.sellerName}>
                  <Text allowFontScaling={false} numberOfLines={1} style={[st.sellerNameText, { color: theme.ink }]}>
                    {seller.name}
                  </Text>
                  {seller.verified && <VerifiedBadge size={15} />}
                </View>
                <Text allowFontScaling={false} numberOfLines={1} style={[st.sellerHandle, { color: theme.muted }]}>
                  @{seller.username}
                </Text>
                <Text allowFontScaling={false} numberOfLines={1} style={[st.sellerMeta, { color: theme.muted }]}>
                  {sellerShelfCount(row.sellerId)} {t('listings')}
                  {seller.city ? ` · ${seller.city}` : ''}
                </Text>
              </View>
              <Icon name="back" size={16} color={theme.muted} />
            </Pressable>
          )}

          {!mine && (
            <View style={[st.safety, { backgroundColor: theme.brandTint }]}>
              <Icon name="shield" size={15} color={theme.brand} style={st.safetyIcon} />
              <Text allowFontScaling={false} style={[st.safetyText, { color: theme.ink }]}>{t('safetyTip')}</Text>
            </View>
          )}
        </View>
      </ScrollView>
    );
  };

  return (
    <View style={[st.screen, { backgroundColor: theme.paper }]}>
      <StatusBar style={mode === 'dark' ? 'light' : 'dark'} />
      <TopBar
        onDrawer={() => setDrawer(true)}
        onSearch={() => router.push('/search')}
        onBell={() => router.push('/notifications')}
      />

      {/* `.detail-header` sticks under the top bar on a phone, so it lives outside the
          scroller and only the page moves under it. */}
      <View style={[st.head, { backgroundColor: theme.paper, borderBottomColor: theme.line }]}>
        <Pressable onPress={back} hitSlop={8} style={st.headBack} accessibilityRole="button" accessibilityLabel={t('back')}>
          <Icon name="back" size={22} color={theme.ink} />
        </Pressable>
        <Text allowFontScaling={false} numberOfLines={1} style={[st.headTitle, { color: theme.ink }]}>
          {mine ? t('myListings') : t('marketplace')}
        </Text>
        <View style={st.headSpacer} />
      </View>

      {body()}

      <BottomNav
        active="/marketplace"
        onTab={(key) => {
          if (key === '/') { router.push('/feed'); return; }
          if (key === '/video') { router.push('/video'); return; }
          if (key === '/marketplace') { router.replace('/marketplace'); return; }
          if (key === '/me') { if (me) router.push(`/u/${me.username}`); else router.push('/feed'); return; }
          if (key === '/messages') { if (me) router.push('/messages'); else router.push('/feed'); return; }
          openWeb(key);
        }}
      />

      <MenuSheet open={drawer} onClose={() => setDrawer(false)} onToast={showToast} onSignedOut={() => pull()} />
      {editing && row && (
        <ListingForm
          categories={cats.length ? cats : [row.category]}
          existing={row}
          onClose={() => setEditing(false)}
          onSaved={edited}
        />
      )}
      {report && row && (
        <ReportSheet
          targetType="listing"
          targetId={String(row.id)}
          onClose={() => setReport(false)}
          onToast={showToast}
        />
      )}

      {ask ? (
        <View style={[st.askWrap, { bottom: BOTTOM_BAR + insets.bottom + 16 }]} pointerEvents="box-none">
          <View style={[st.ask, { backgroundColor: theme.ink }]}>
            <Text allowFontScaling={false} style={[st.askText, { color: theme.paper }]}>{ask.text}</Text>
            <View style={st.askActions}>
              <Pressable
                accessibilityRole="button"
                onPress={() => setAsk(null)}
                style={({ pressed }) => [st.askBtn, { borderColor: 'rgba(255,255,255,.35)' }, pressed ? { opacity: 0.75 } : null]}
              >
                <Text allowFontScaling={false} style={[st.askBtnText, { color: theme.paper }]}>{t('cancel')}</Text>
              </Pressable>
              <Pressable
                accessibilityRole="button"
                onPress={() => {
                  const run = ask.onYes;
                  // The answer runs after the bar is gone, so a slow delete cannot leave a
                  // dead question on screen while the reader moves on.
                  setAsk(null);
                  run();
                }}
                style={({ pressed }) => [
                  st.askBtn,
                  { borderColor: theme.paper, backgroundColor: theme.paper },
                  pressed ? { opacity: 0.85 } : null,
                ]}
              >
                <Text allowFontScaling={false} style={[st.askBtnText, { color: theme.ink }]}>{t('confirmYes')}</Text>
              </Pressable>
            </View>
          </View>
        </View>
      ) : (
        <Toast message={toast} floor={BOTTOM_BAR} onClose={() => setToast('')} />
      )}

      {zoom && row && (
        <ShotViewer
          shots={images.map(m => ({ src: m.src, caption: row.title }))}
          start={shown}
          onClose={() => setZoom(null)}
        />
      )}
    </View>
  );
}

const st = StyleSheet.create({
  screen: { flex: 1 },
  // The tab strip follows the body in the flow, so whatever holds the gap has to be
  // told to fill it: a short listing otherwise parks the bar in the middle of the screen.
  fill: { flex: 1 },

  // .detail-header: 6px over the row, 10 to the sides, 10 between the parts, 56 tall.
  head: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    minHeight: 56,
    paddingVertical: 6,
    paddingHorizontal: 10,
    borderBottomWidth: 1,
  },
  headBack: {
    width: 36,
    height: 36,
    borderRadius: 18,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  headTitle: { flex: 1, textAlign: 'center', fontSize: 15, fontWeight: '700' },
  headSpacer: { width: 36 },

  skeleton: { flex: 1, paddingTop: 8 },

  // .listing-layout on a phone: one column, 14 between the halves, 12 to the sides.
  layout: { flexGrow: 1, gap: 14, padding: 12 },

  media: { gap: 10 },
  // .listing-media-main: 4/3, 16 of corner, the plate dark under the picture.
  mediaMain: {
    position: 'relative',
    width: '100%',
    aspectRatio: 4 / 3,
    borderRadius: 16,
    overflow: 'hidden',
    borderWidth: 1,
    backgroundColor: '#0C0E11',
  },
  heldShot: { opacity: 0.72 },
  heldScrim: { opacity: 0.16 },
  noShot: { alignItems: 'center', justifyContent: 'center', opacity: 0.6 },
  soldFlag: {
    position: 'absolute',
    top: 10,
    right: 10,
    paddingVertical: 4,
    paddingHorizontal: 12,
    borderRadius: 9999,
    backgroundColor: 'rgba(16,17,20,.82)',
  },
  soldText: { color: '#FFFFFF', fontSize: 12, fontWeight: '800', textTransform: 'uppercase', letterSpacing: 0.5 },
  heldFlag: {
    position: 'absolute',
    top: 12,
    left: 12,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingVertical: 4,
    paddingHorizontal: 12,
    borderRadius: 9999,
  },
  heldText: { fontSize: 11, fontWeight: '800', textTransform: 'uppercase', letterSpacing: 0.5 },
  promotedFlag: {
    position: 'absolute',
    top: 10,
    left: 10,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingVertical: 4,
    paddingHorizontal: 10,
    borderRadius: 9999,
    backgroundColor: 'rgba(12,14,17,.72)',
  },
  promotedText: { fontSize: 11, fontWeight: '800' },
  navRail: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 10,
    alignItems: 'center',
  },
  photosNav: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingVertical: 4,
    paddingHorizontal: 10,
    borderRadius: 9999,
    backgroundColor: 'rgba(0,0,0,.55)',
  },
  navBtn: {
    width: 28,
    height: 28,
    borderRadius: 14,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(255,255,255,.15)',
  },
  navCount: { color: '#FFFFFF', fontSize: 12, fontWeight: '700', minWidth: 36, textAlign: 'center' },
  thumbs: { gap: 8, paddingBottom: 2 },
  thumb: { width: 64, height: 64, borderRadius: 10, overflow: 'hidden', borderWidth: 2 },

  info: { gap: 12 },
  priceRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 10 },
  price: { fontSize: 22, fontWeight: '800' },
  chip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingVertical: 3,
    paddingHorizontal: 10,
    borderRadius: 9999,
  },
  chipText: { fontSize: 11.5, fontWeight: '700', textTransform: 'capitalize' },
  title: { fontSize: 18, fontWeight: '700', lineHeight: 23 },
  meta: { flexDirection: 'row', flexWrap: 'wrap', rowGap: 6, columnGap: 14 },
  metaItem: { flexDirection: 'row', alignItems: 'center', gap: 5 },
  metaText: { fontSize: 13 },
  descWrap: { gap: 6 },
  desc: { fontSize: 14, lineHeight: 22 },
  descMeasure: { position: 'absolute', left: 0, right: 0, top: 0, opacity: 0 },
  descMore: { fontSize: 13, fontWeight: '700' },

  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 2 },
  // .listing-actions .promote-submit: 10 18 of pill, 13.5 at 750, 7 to the mark.
  primary: {
    flexGrow: 1,
    flexShrink: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 7,
    borderRadius: 9999,
    paddingVertical: 10,
    paddingHorizontal: 18,
  },
  primaryText: { fontSize: 13.5, fontWeight: '700' },
  // .ghost-btn: 8 14 of pill, 6 to a 15px mark, 13px at 650.
  ghost: {
    flexGrow: 1,
    flexShrink: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    borderWidth: 1,
    borderRadius: 9999,
    paddingVertical: 8,
    paddingHorizontal: 14,
  },
  ghostText: { fontSize: 13, fontWeight: '600' },

  offNote: { borderWidth: 1, borderRadius: 9, paddingVertical: 9, paddingHorizontal: 12 },
  offText: { fontSize: 13, lineHeight: 20 },

  // .listing-held-note: a brand bar down the left of the sentence.
  heldNote: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
    paddingVertical: 9,
    paddingHorizontal: 12,
    borderRadius: 4,
    borderLeftWidth: 3,
    borderLeftColor: '#B63740',
  },
  heldNoteText: { flex: 1, fontSize: 13, lineHeight: 19 },

  // .listing-seller-card: 13 14 of plate, 14 of corner, 12 to the face.
  sellerCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    borderWidth: 1,
    borderRadius: 14,
    paddingVertical: 13,
    paddingHorizontal: 14,
  },
  sellerId: { flex: 1, gap: 1 },
  sellerName: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  sellerNameText: { fontSize: 14, fontWeight: '700', flexShrink: 1 },
  sellerHandle: { fontSize: 12 },
  sellerMeta: { fontSize: 12 },

  // .listing-safety: 11 13 of plate, the shield standing over the first line.
  safety: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 8,
    borderRadius: 12,
    paddingVertical: 11,
    paddingHorizontal: 13,
  },
  safetyIcon: { marginTop: 1 },
  safetyText: { flex: 1, fontSize: 12.5, lineHeight: 19 },

  // .empty-state: 64 of air, a 76 disc, then the brand pill — centered in the pane it fills.
  empty: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 14, paddingVertical: 64, paddingHorizontal: 24 },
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

  // .toast.toast-confirm: the question is a snackbar spanning the hand.
  askWrap: { position: 'absolute', left: 10, right: 10, alignItems: 'center' },
  ask: {
    width: '100%',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    borderRadius: 9999,
    paddingVertical: 10,
    paddingHorizontal: 16,
    shadowColor: 'rgba(0,0,0,0.28)',
    shadowOpacity: 1,
    shadowRadius: 18,
    shadowOffset: { width: 0, height: 6 },
  },
  askText: { flex: 1, fontSize: 14, fontWeight: '600' },
  askActions: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  askBtn: { borderWidth: 1, borderRadius: 9999, paddingVertical: 4, paddingHorizontal: 14 },
  askBtnText: { fontSize: 13, fontWeight: '600' },
});
