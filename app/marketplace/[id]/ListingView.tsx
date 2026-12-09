'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import AppShell from '@/components/AppShell';
import Avatar from '@/components/Avatar';
import VerifiedBadge from '@/components/VerifiedBadge';
import ListingForm from '@/components/ListingForm';
import PromoteModal from '@/components/PromoteModal';
import ReportModal from '@/components/ReportModal';
import ShareDialog from '@/components/ShareDialog';
import { useApp } from '@/lib/AppContext';
import { useRemoteRow } from '@/lib/useRemoteRow';
import { api } from '@/lib/api';
import { forgetLists, listingsFragment, useSeedCache, useServerSeed } from '@/lib/lists';
import { goBack } from '@/lib/navStack';
import { IC } from '@/lib/icons';
import NoticeBanner from '@/components/NoticeBanner';
import Lightbox from '@/components/Lightbox';
import { ago } from '@/lib/utils';
import type { Listing } from '@/lib/types';

export default function ListingPage({ seedRow }: { seedRow?: any }) {
  const params = useParams();
  const router = useRouter();
  const { db: cache, me, t, featureLock, setDb, serverMode, showToast, showConfirm, activePromo, promoEligible, openPromo, promoLock, pendingPromo, suspensionLock, isListingSaved, toggleListingSave, trackPromo } = useApp();
  const id = String(params.id || '');
  // The row the door read for this address. A crawler is refused at /api/ by robots.txt and
  // would otherwise be handed an empty frame no matter which listing the URL names; a reader's
  // own pull still runs underneath, because the anonymous row carries none of their seat.
  const seed = useServerSeed(seedRow ? [seedRow] : undefined, listingsFragment);
  const live = cache.listings.find(l => l.id === id);
  const db = useSeedCache(cache, seed, !live);
  const lang = db.lang;
  const marketOff = featureLock('marketplace');
  const promoOff = featureLock('promotion');
  const chatOff = featureLock('messages');
  // Contacting a seller needs both the market and the thread open, and the first
  // closed one names itself. A buyer told "messages are off" while the market is
  // the shut door would go looking for a switch that is not there.
  const contactOff = marketOff || chatOff;
  const [photo, setPhoto] = useState(0);
  const [zoom, setZoom] = useState<string | null>(null);
  const [editing, setEditing] = useState(false);
  const [promote, setPromote] = useState(false);
  const [report, setReport] = useState(false);
  const [sharing, setSharing] = useState(false);
  const [descOpen, setDescOpen] = useState(false);
  const [descTall, setDescTall] = useState(false);
  const descRef = useRef<HTMLParagraphElement>(null);

  const listing = db.listings.find(l => l.id === String(params.id || ''));
  // A listing opened from a link is not necessarily in any page of the market. The seat's own
  // read is asked for even when the door already handed a row down: the anonymous one answers
  // nothing about this reader's saves, coins or campaign.
  const { remote, pull } = useRemoteRow('listing', String(params.id || ''), !!live);
  // A taken-down ad stays on its own page for exactly one reader: the seller who has
  // to live with the reminder. Everyone else meets the "not available" card, which is
  // what the server hands them anyway.
  const suspended = !!listing && (listing.status === 'removed' || listing.status === 'hidden');
  const ownHeld = suspended && !!me && me.id === listing?.uid;

  // Measured while the box is still clamped, so a short description never
  // grows a "See more" it does not need.
  useEffect(() => {
    const el = descRef.current;
    if (!el || descOpen) return;
    setDescTall(el.scrollHeight > el.clientHeight + 2);
  }, [listing?.desc, descOpen, db.lang]);

  if (!listing || (suspended && !ownHeld)) {
    if (remote === 'loading') {
      return (
        <AppShell>
          <div className="feed-skeleton" aria-hidden="true">
            <div className="feed-skeleton-head"><span className="sk-avatar" /><span className="sk-lines"><i /><i /></span></div>
            <div className="sk-block" />
          </div>
        </AppShell>
      );
    }
    return (
      <AppShell>
        <header className="detail-header">
          <button type="button" className="icon-btn" aria-label={t('back')} onClick={() => router.push('/marketplace')}>{IC.back}</button>
          <h1>{t('marketplace')}</h1>
          <span className="detail-header-spacer" />
        </header>
        <div className="empty-state">
          <span className="empty-state-icon">{IC.store}</span>
          <h2>{remote === 'error' ? 'Could not load this listing.' : t('noListings')}</h2>
          <button
            type="button"
            className="empty-state-cta"
            onClick={remote === 'error' ? pull : () => router.push('/marketplace')}
          >
            {remote === 'error' ? t('retry') : t('backFeed')}
          </button>
        </div>
      </AppShell>
    );
  }

  const seller = db.users.find(u => u.id === listing.uid);
  const mine = me?.id === listing.uid;
  const promo = activePromo('listing', listing.id);
  // The paid line and the age are one answer, here and on the grid: a reader who is
  // shown the Promoted tag is not also told how long the offer has been sitting, and
  // a reader outside the towns the seller bought is neither.
  const boosted = !!listing.promoted || (!!promo && (mine || promoEligible(promo)));
  // The row names its own campaign, so the credit does not depend on this tab having
  // pulled the campaign into its cache — a disclosed paid listing must count the chat
  // it started whether or not activePromo found the row here.
  const promoId = promo?.id || listing.promoId;
  // The promote door follows the campaign, not the card: a listing already running (or
  // held back paused) offers no second one, and a waiting order only offers the sentence
  // about what it waits for.
  const held = mine ? openPromo('listing', listing.id) : undefined;
  const waiting = held?.status === 'pending' ? held : undefined;
  // The campaign that closes the promote door closes this row's own doors too. What
  // the bought audience is looking at was approved a moment ago, so a rewrite, a
  // "sold" mark or a take-down waits until the run is over.
  const holdOff = held ? promoLock('listing', listing.id) : null;
  // A suspended ad is a reminder, not an offer still on the table: the sentence over it
  // is the only reason the page exists, so its doors close here exactly as the server
  // closes them.
  const suspOff = suspensionLock('listing', listing.status);
  const editOff = marketOff || holdOff || suspOff;
  // One order with the desk at a time, so an earlier request on one of the seller's
  // own posts closes this door until the desk answers it.
  const queued = mine ? pendingPromo() : undefined;
  const images = listing.media.filter(m => m.type === 'image' && m.src);
  const current = images[Math.min(photo, images.length - 1)];
  const saved = isListingSaved(listing.id);
  const sellerListings = seller ? db.listings.filter(l => l.uid === seller.id && (l.status === 'active' || l.status === 'sold')).length : 0;

  const setStatus = async (status: 'active' | 'sold' | 'removed') => {
    const action = status === 'removed' ? 'remove' : status === 'sold' ? 'sold' : 'relist';
    const paint = (value: string) => setDb(prev => ({ ...prev, listings: prev.listings.map(l => (l.id === listing.id ? { ...l, status: value as Listing['status'] } : l)) }));
    paint(status);
    if (serverMode) {
      try {
        await api.post(`/api/marketplace/${listing.id}/${action}/`, {});
        // Every page that listed this ad has to re-read, or the row stays up.
        ['market', 'profile-listings', 'saved-listings'].forEach(forgetLists);
      } catch (err: any) {
        paint(listing.status);
        showToast(err?.message || 'The listing could not be updated.');
        return;
      }
    }
    if (status === 'removed') {
      showToast(t('deleted'));
      router.push('/marketplace');
    } else {
      showToast(status === 'sold' ? t('sold') : t('relist'));
    }
  };

  const contact = () => {
    if (!me) { router.push('/login'); return; }
    // The thread opens with the question already asked and the offer named inside it,
    // so the seller reads which of their listings this is about without a round trip,
    // and the link carries the card with the photo under the message. The campaign id
    // rides along beside it so a message written out of an advertised listing is
    // credited to that listing's own run, at the server's door rather than here.
    const link = `${window.location.origin}/marketplace/${listing.id}`;
    const asked = `${t('listingAsk', { title: listing.title })} ${link}`;
    router.push(`/messages/${seller?.username || listing.uid}?text=${encodeURIComponent(asked)}${promoId ? `&promo=${promoId}` : ''}`);
  };

  /** Reading the seller's own page off a paid listing is the answer the payer bought. */
  const visitSeller = () => {
    if (promoId && !mine) void trackPromo(promoId, 'profile');
  };

  const save = () => {
    if (!me) { router.push('/login'); return; }
    toggleListingSave(listing.id);
  };

  return (
    <AppShell paintServer>
      <div className="listing-page">
        <header className="detail-header">
          <button type="button" className="icon-btn" aria-label={t('back')} onClick={() => goBack(router, '/marketplace')}>{IC.back}</button>
          <h1>{mine ? t('myListings') : t('marketplace')}</h1>
          <span className="detail-header-spacer" />
        </header>

        <div className="listing-layout">
          <div className="listing-media">
            <div className={`listing-media-main${suspended ? ' listing-held' : ''}`}>
              {current ? (
                <button type="button" className="listing-media-zoom" aria-label={t('viewFull')} onClick={() => { if (current.src) setZoom(current.src); }}>
                  <img src={current.src} alt={listing.title} decoding="async" />
                </button>
              ) : (
                <span className="listing-photos-empty">{IC.store}</span>
              )}
              {listing.status === 'sold' && <span className="listing-sold-flag">{t('sold')}</span>}
              {suspended && <span className="listing-held-flag">{IC.flag}{t('suspended')}</span>}
              {boosted && listing.status === 'active' && <span className="listing-promoted-flag">{IC.chart}{t('promoted')}</span>}
              {images.length > 1 && (
                <div className="listing-photos-nav">
                  <button type="button" aria-label={t('back')} disabled={photo === 0} onClick={() => setPhoto(p => Math.max(0, p - 1))}>{IC.back}</button>
                  <span>{Math.min(photo, images.length - 1) + 1} / {images.length}</span>
                  <button type="button" aria-label={t('next')} disabled={photo >= images.length - 1} onClick={() => setPhoto(p => Math.min(images.length - 1, p + 1))}>{IC.chev}</button>
                </div>
              )}
            </div>
            {images.length > 1 && (
              <div className="listing-thumbs" role="tablist" aria-label={t('media')}>
                {images.map((m, i) => (
                  <button
                    key={i}
                    type="button"
                    role="tab"
                    aria-selected={i === Math.min(photo, images.length - 1)}
                    className={`listing-thumb ${i === Math.min(photo, images.length - 1) ? 'active' : ''}`}
                    onClick={() => setPhoto(i)}
                  >
                    <img src={m.src} alt="" loading="lazy" decoding="async" />
                  </button>
                ))}
              </div>
            )}
          </div>

          <div className="listing-info">
            <NoticeBanner notices={listing.notices} full/>
            {ownHeld && !listing.notices?.length && (
              <p className="listing-held-note">{IC.flag}{t('suspListing')}</p>
            )}
            <div className="listing-price-row">
              <b className="listing-price">NPR {listing.price.toLocaleString('en-US')}</b>
              {listing.status === 'sold' && <span className="status-chip">{t('sold')}</span>}
            </div>
            <h2 className="listing-title">{listing.title}</h2>
            <p className="listing-meta">
              <span>{IC.store}{listing.category}</span>
              <span>{IC.globe}{listing.location}</span>
              {!(boosted && listing.status === 'active') && (
                <span>{IC.calendar}{ago(listing.ts, lang)}</span>
              )}
            </p>
            {listing.desc && (
              <div className="listing-desc-wrap">
                <p ref={descRef} className={`listing-desc ${descOpen ? '' : 'listing-desc-clamp'}`}>{listing.desc}</p>
                {descTall && (
                  <button type="button" className="listing-desc-more" onClick={() => setDescOpen(v => !v)}>
                    {descOpen ? t('seeLess') : t('seeMore')}
                  </button>
                )}
              </div>
            )}

            <div className="listing-actions">
              {mine ? (
                <>
                  <button type="button" className={`promote-submit${editOff ? ' f-off' : ''}`} onClick={() => setEditing(true)} {...(editOff ? editOff.props : {})}>{IC.edit}{t('edit')}</button>
                  {listing.status === 'active' && (!held || waiting) && (
                    <button
                      type="button"
                      className={`ghost-btn${promoOff ? ' f-off' : ''}`}
                      onClick={() => {
                        if (queued) { showToast(t('promoQueueHold')); return; }
                        if (waiting) { showToast(t('promoWaiting', { what: t('dlisting') })); return; }
                        setPromote(true);
                      }}
                      {...(promoOff ? promoOff.props : {})}
                    >{IC.chart}{t('promote')}</button>
                  )}
                  {listing.status === 'active' ? (
                    <button type="button" className={`ghost-btn${editOff ? ' f-off' : ''}`} onClick={() => setStatus('sold')} {...(editOff ? editOff.props : {})}>{IC.check}{t('markSold')}</button>
                  ) : listing.status === 'sold' ? (
                    <button type="button" className={`ghost-btn${editOff ? ' f-off' : ''}`} onClick={() => setStatus('active')} {...(editOff ? editOff.props : {})}>{IC.store}{t('relist')}</button>
                  ) : null}
                  <button
                    type="button"
                    className={`ghost-btn danger${editOff ? ' f-off' : ''}`}
                    onClick={() => showConfirm(t('confirmDelete'), () => setStatus('removed'))}
                    {...(editOff ? editOff.props : {})}
                  >
                    {IC.x}{t('del')}
                  </button>
                </>
              ) : (
                <>
                  <button type="button" className={`promote-submit${contactOff ? ' f-off' : ''}`} onClick={contact} {...(contactOff ? contactOff.props : {})}>{IC.msg}{t('contactSeller')}</button>
                  <button type="button" className={`ghost-btn ${saved ? 'saved-on' : ''}${marketOff ? ' f-off' : ''}`} onClick={save} aria-pressed={saved} {...(marketOff ? marketOff.props : {})}>
                    {IC.bookmark}<span>{saved ? t('saved') : t('saveListing')}</span>
                  </button>
                  <button type="button" className="ghost-btn" onClick={() => setSharing(true)}>{IC.share}{t('share')}</button>
                  <button type="button" className="ghost-btn" onClick={() => me ? setReport(true) : router.push('/login')}>{IC.flag}{t('report')}</button>
                </>
              )}
            </div>

            {marketOff && <p className="feature-off-note">{marketOff.msg}</p>}

            {seller && (
              <Link href={`/u/${seller.username}`} className="listing-seller-card" onClick={visitSeller}>
                <Avatar user={seller} size={52} />
                <span className="listing-seller-id">
                  <b>{seller.name}{seller.verified && <VerifiedBadge />}</b>
                  <span>@{seller.username}</span>
                  <small>{sellerListings} {t('listings')}{seller.city ? ` · ${seller.city}` : ''}</small>
                </span>
                {IC.chev}
              </Link>
            )}

            {!mine && (
              <p className="listing-safety">{IC.shield}{t('safetyTip')}</p>
            )}
          </div>
        </div>
      </div>

      {editing && mine && <ListingForm listingId={listing.id} onClose={() => setEditing(false)} onSaved={() => setEditing(false)} />}
      {zoom && <Lightbox src={zoom} caption={listing.title} items={images.map(m => ({ src: m.src ?? '', caption: listing.title }))} onClose={() => setZoom(null)} />}
      {promote && <PromoteModal targetType="listing" targetId={listing.id} defaultCategory={listing.category} onClose={() => setPromote(false)} />}
      {report && <ReportModal type="listing" targetId={listing.id} onClose={() => setReport(false)} />}
      <ShareDialog
        open={sharing}
        url={`${typeof window === 'undefined' ? '' : window.location.origin}/marketplace/${listing.id}`}
        title={`${seller?.name || seller?.username || listing.title} on Exposing`}
        text={listing.desc.slice(0, 140)}
        preview={{
          title: listing.title,
          subtitle: `NPR ${listing.price.toLocaleString('en-US')}${listing.location ? ` · ${listing.location}` : ''}`,
          image: current?.src || images[0]?.src,
        }}
        onShared={() => { /* no share counter on a listing */ }}
        onClose={() => setSharing(false)}
      />
    </AppShell>
  );
}