'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import Banner from '@/components/Banner';
import ConsoleShell from '@/components/ConsoleShell';
import { useConfirm } from '@/components/Confirm';
import { api } from '@/lib/api';
import { IC } from '@/lib/icons';
import { ago } from '@/lib/time';
import { useSession } from '@/lib/session';
import { AlgorithmDesk, HealthCampaign, ReachConfig, ReachHealth, SettingLine } from '@/lib/types';

/**
 * Contract 6.8, the reach dials. How a campaign is ranked into a feed, how often
 * one payer may appear, how many ordinary posts go between two paid cards, and the
 * one switch that stops paid reach platform-wide. Every one of them was a constant
 * in the site's code, which meant the only way to make the feed less pushy was a
 * deploy; now the feed reads them from an open door on each page it builds.
 *
 * This desk carries a second thing, because turning a dial is the easy half. Every
 * reach trouble this site has had was a number that quietly stopped the feed
 * choosing: a platform-wide pause nobody noticed, a gap wider than one page of
 * posts, an audience band no member can answer. None of those raise an error. So
 * the desk reads the answer back from `admin/promotions/health/`, which runs the
 * same gates the feed runs rather than holding its own opinion, and says which
 * campaign is taking coins while showing nothing. The switch that stops everything
 * is the one control here that writes the moment it is pressed, with the state
 * printed beside it, because a dial a seat cannot undo is a dial they cannot trust.
 */

const ORDER = [
  'algo_weight_like', 'algo_weight_comment', 'algo_weight_save', 'algo_weight_share',
  'algo_weight_watch', 'algo_weight_follow', 'promo_weight_target', 'algo_relevance_floor',
  'promo_daily_cap', 'promo_repeat_limit', 'promo_organic_gap',
];

const GROUPS: Record<string, string> = {
  weight: 'What a campaign scores on',
  gate: 'What has to be true before it is shown',
  switch: 'The whole platform',
};

// What each line of the health answer is about, so the desk reads as a list of
// questions a seat recognises rather than as the code's own key names.
const ABOUT: Record<string, string> = {
  feature: 'The promotions door',
  paused: 'Global pause',
  daily: 'Promotions per person per day',
  gap: 'Ordinary posts between two promotions',
  none: 'Campaigns running',
  silent: 'The reach ledger',
  never: 'The reach ledger',
  capped: 'How much was read',
  target: 'The thing being advertised',
  hidden: 'The thing being advertised',
  suspended: 'The author of it',
  closed: 'Who may see it at all',
  audience: 'The audience that was bought',
  thin: 'The audience that was bought',
  unanswered: 'What the members never said',
  spent: 'The reach that was promised',
  quiet: 'What the ledger shows',
  over: 'The dates of the run',
  unapproved: 'Whether the coins were taken',
};

const isWeight = (key: string) => key.startsWith('algo_weight_') || key === 'promo_weight_target';

const groupOf = (key: string) => (key === 'promo_global_pause' ? 'switch' : isWeight(key) ? 'weight' : 'gate');

const STATE: Record<string, string> = { ok: 'ok', warn: 'degraded', bad: 'down' };

const money = (value: number) => value.toLocaleString('en-US');

/** Who last moved a dial, as its own sentence, so the explanation is not the part
 * a seat stops reading halfway through. */
const byWhom = (item: SettingLine) => (item.set
  ? <>turned by <b>{item.by}</b> {ago(item.at || '')}</>
  : <>nobody has turned it since the site shipped</>);

export default function AlgorithmScreen() {
  const { noteGate } = useSession();
  const confirm = useConfirm();
  const [desk, setDesk] = useState<AlgorithmDesk | null>(null);
  const [quote, setQuote] = useState<ReachConfig | null>(null);
  const [reach, setReach] = useState<ReachHealth | null>(null);
  const [draft, setDraft] = useState<Record<string, string>>({});
  const [banner, setBanner] = useState<{ kind: 'ok' | 'bad'; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [showFine, setShowFine] = useState(false);

  const load = useCallback(async () => {
    try {
      const [back, open, health] = await Promise.all([
        api<AlgorithmDesk>('admin/promotions/algorithm/'),
        api<ReachConfig>('promotions/config/').catch(() => null),
        api<ReachHealth>('admin/promotions/health/').catch(() => null),
      ]);
      setDesk(back);
      setQuote(open);
      setReach(health);
    } catch (err) {
      if (!noteGate(err)) setBanner({ kind: 'bad', text: (err as Error).message });
    }
  }, [noteGate]);

  useEffect(() => {
    load();
  }, [load]);

  const shown = (desk?.lines || []).slice().sort((a, b) => {
    const rank = (item: SettingLine) => (item.key === 'promo_global_pause' ? 99 : ORDER.indexOf(item.key));
    return rank(a) - rank(b);
  });
  /** What the desk holds for a knob right now, the box, or the switch's on/off. */
  const baseOf = (item: SettingLine) => (item.type === 'bool' ? (item.value ? '1' : '') : String(item.value ?? ''));
  const valueOf = (item: SettingLine) => draft[item.key] ?? baseOf(item);
  // Only the dials that moved are posted, so the audit row names the two the seat
  // turned instead of everything the desk had open.
  const touched = (desk?.lines || []).filter(item => valueOf(item) !== baseOf(item));
  const dirty = touched.length > 0;
  const stop = (desk?.lines || []).find(item => item.key === 'promo_global_pause');
  // The switch is read from the platform, never from the typing area: it writes on
  // its own, so a seat can never be left holding an unsaved change to it.
  const pausedAll = !!stop && baseOf(stop) === '1';
  const labelFor = (key: string) => (desk?.lines || []).find(item => item.key === key)?.label || key;

  const save = async () => {
    if (!desk) return;
    const sure = await confirm({
      title: `Rewrite what the feed is built from (${touched.length} line(s))?`,
      body: 'The next feed any member opens is ranked with these numbers. Nothing here stops paid reach, the switch under The whole platform does that. These dials change what everyone sees, with no warning to them.',
      confirmLabel: 'Save the dials',
      tone: 'amber',
    });
    if (!sure) return;
    setBusy(true);
    setBanner(null);
    try {
      const body = touched.reduce((all, item) => ({ ...all, [item.key]: valueOf(item) }), {} as Record<string, string>);
      const out = await api<{ detail: string; changed: string[] }>('admin/promotions/algorithm/', { method: 'POST', body });
      setBanner({ kind: 'ok', text: out.detail });
      setDraft({});
      // The dials are read back rather than guessed at, because the desk's whole
      // promise is that what the open door answers is what was written here. The
      // health answer comes back with them, so a dial turned into a break is seen
      // on the same screen that turned it.
      await load();
    } catch (err) {
      if (!noteGate(err)) setBanner({ kind: 'bad', text: (err as Error).message });
    } finally {
      setBusy(false);
    }
  };

  /**
   * The one switch, written the moment it is pressed.
   *
   * It does not join the other dials under "Save the dials" for a simple reason: a
   * seat reaches for this one in the middle of something going wrong, and a pause
   * that sits in a draft box until somebody remembers to press save is a pause that
   * never happened.
   */
  const flipStop = async () => {
    if (!desk) return;
    const running = desk.running;
    const sure = pausedAll
      ? await confirm({
        title: 'Put paid reach back on?',
        body: `${running} campaign${running === 1 ? '' : 's'} will start being placed again on the next page any member opens. Switching this back refunds nothing to anybody whose run was stopped mid-way.`,
        confirmLabel: 'Put paid reach back',
      })
      : await confirm({
        title: 'Stop paid reach for the whole platform?',
        body: `${running} campaign${running === 1 ? '' : 's'} are being shown to members right now. This hides every one of them from every feed, leaves their status as it is, and puts no coins back in anybody's wallet. It is the switch for a spam wave or a billing mistake. To stop one payer, pause their campaign from its own page.`,
        confirmLabel: 'Pause every promotion',
        tone: 'danger',
      });
    if (!sure) return;
    setBusy(true);
    setBanner(null);
    try {
      const out = await api<{ detail: string }>('admin/promotions/algorithm/', {
        method: 'POST',
        body: { promo_global_pause: pausedAll ? '' : '1' },
      });
      setBanner({ kind: 'ok', text: out.detail });
      await load();
    } catch (err) {
      if (!noteGate(err)) setBanner({ kind: 'bad', text: (err as Error).message });
    } finally {
      setBusy(false);
    }
  };

  const stopLine = (
    <div className="algo-stop" data-knob="promo_global_pause">
      <span className="algo-stop-what">{stop ? stop.label : 'Global pause'}</span>
      <b className={`algo-stop-state health-${pausedAll ? 'down' : 'ok'}`} data-pause-state>
        {pausedAll
          ? <>{IC.lock}<span>Paid reach is stopped for every member</span></>
          : <>{IC.mega}<span>Paid reach is being shown</span></>}
      </b>
      <button
        type="button" className={`btn ${pausedAll ? 'primary' : 'ghost'}`} data-pause-act
        disabled={busy || !stop} onClick={flipStop}
        title={pausedAll ? 'Let the campaigns that are still running be shown again' : 'Hide every paid card from every feed, right now'}
      >
        {pausedAll ? <>{IC.mega}<span>Put paid reach back</span></> : <>{IC.lock}<span>Pause every promotion</span></>}
      </button>
      <div className="algo-stop-note">
        {stop && <em className="desk-who">{byWhom(stop)}</em>}
        <p className="desk-plain">{stop?.help}</p>
        <p className="desk-plain">
          {pausedAll
            ? 'Every campaign keeps its status and its reservation while this holds, and none of them is being shown. A payer reading their own campaign page sees the reach flatline.'
            : 'A paid card goes into a feed after the ordinary posts set above, up to the daily cap. Nothing is being held back from anybody.'}
        </p>
      </div>
    </div>
  );

  const stops = (reach?.platform || []).filter(line => line.level === 'bad');
  const needsALook = !!reach && (reach.counts.warned > 0
    || reach.platform.some(line => line.level === 'warn'));
  const headline = !reach
    ? null
    : !reach.ok
      ? 'Paid reach is not working'
      : reach.counts.live === 0
        ? 'Nothing is running, so there is nothing to place'
        : needsALook
          ? 'Paid reach works, and something needs a look'
          : 'Paid reach is working';
  const verdict = !reach ? 'unknown' : !reach.ok ? 'down' : needsALook ? 'degraded' : 'ok';

  const trouble = (reach?.campaigns || []).filter(row => row.level !== 'ok');
  const fine = (reach?.campaigns || []).filter(row => row.level === 'ok');

  return (
    <ConsoleShell
      title="Promotion reach controls"
      subtitle="What a campaign scores on, the score that is worth showing, how often one payer may appear in a feed, how much ordinary content goes between two paid cards, and the switch that stops paid reach entirely."
      actions={(
        <button
          type="button" className={`btn ghost${busy ? ' spinning' : ''}`}
          onClick={() => { load(); setDraft({}); }} title="Reload the dials"
        >
          {IC.refresh}<span>Refresh</span>
        </button>
      )}
    >
      <Banner banner={banner} />

      {!desk ? (
        <div className="skeleton-stack">
          <div className="skeleton"/><div className="skeleton"/><div className="skeleton skeleton-short"/>
        </div>
      ) : (
        <>
          <section className="panel" data-algo="health">
            <div className="panel-head">
              <div>
                <h2>Is the reach happening?</h2>
                <p>
                  Checked by the platform's own code, from the dials below, each campaign's own
                  audience and the ledger that charges a payer for a showing. A card nobody was
                  handed writes no row, so this is not a guess about whether paid reach works.
                </p>
              </div>
            </div>

            {!reach ? (
              <p className="empty-note">{IC.x}<span>The health door did not answer, so nothing can be promised about what a feed is placing.</span></p>
            ) : (
              <>
                <div className={`health health-${verdict}`} data-health-verdict>
                  <span className="health-summary">
                    {verdict === 'ok' ? IC.check : IC.alert}
                    <b>{headline}</b>
                  </span>
                  <ul className="health-list">
                    <li className="health-item"><span className="health-dot"/><span>{reach.counts.live} running</span></li>
                    <li className={`health-item health-${stops.length ? 'down' : 'ok'}`} title="What the dials and the door are set to right now">
                      <span className="health-dot"/><span>{stops.length} stopping everything</span>
                    </li>
                    <li className={`health-item health-${reach.counts.broken ? 'down' : 'ok'}`} title="Campaigns taking coins and showing nothing">
                      <span className="health-dot"/><span>{reach.counts.broken} broken</span>
                    </li>
                    <li className={`health-item health-${reach.counts.warned ? 'degraded' : 'ok'}`} title="Campaigns that are working but aimed at too few people, or already spent">
                      <span className="health-dot"/><span>{reach.counts.warned} need a look</span>
                    </li>
                    <li className="health-item" title="Accounts that could be handed a paid card: nobody signed up as a demo, and nobody locked out">
                      <span className="health-dot"/><span>{money(reach.counts.members)} members reachable</span>
                    </li>
                  </ul>
                </div>

                <h3 className="desk-sub">The dials, the door and the ledger</h3>
                <div className="algo-checks">
                  {reach.platform.map(line => (
                    <div className={`algo-check health-${STATE[line.level]}`} data-check={line.key} key={line.key}>
                      <span className="health-dot"/>
                      <div className="algo-check-body">
                        <b>{ABOUT[line.key] || line.key}</b>
                        <p>{line.text}</p>
                        {line.fix && <p className="algo-fix">{line.fix}</p>}
                      </div>
                    </div>
                  ))}
                </div>

                <h3 className="desk-sub">Campaign by campaign</h3>
                {trouble.length === 0 && fine.length === 0 ? (
                  <p className="empty-note">{IC.mega}<span>No campaign is running, so there is nothing for these dials to place.</span></p>
                ) : (
                  <div className="algo-checks" data-health-rows>
                    {trouble.map(row => <CampaignRow row={row} key={row.id}/>)}
                    {fine.length > 0 && !showFine && (
                      <button
                        type="button" className="btn ghost algo-more" data-health-fine
                        onClick={() => setShowFine(true)}
                      >
                        {IC.check}<span>{fine.length} campaign{fine.length === 1 ? '' : 's'} reaching people as bought</span>
                      </button>
                    )}
                    {showFine && fine.map(row => <CampaignRow row={row} key={row.id}/>)}
                    {showFine && fine.length > 0 && (
                      <button type="button" className="btn ghost algo-more" onClick={() => setShowFine(false)}>
                        {IC.x}<span>Hide the ones that are fine</span>
                      </button>
                    )}
                  </div>
                )}
              </>
            )}

            <p className="panel-foot">
              {IC.disk}
              <span>
                The same answer is open to the platform's own code at
                {' '}<span className="cmd">GET /api/admin/promotions/health/</span>, so a check added to
                the reach pipeline shows up here without anybody editing this page.
              </span>
            </p>
          </section>

          <div className="policy-grid">
            <section className="panel" data-algo="dials">
              <div className="panel-head">
                <div>
                  <h2>The dials</h2>
                  <p>
                    {desk.running} campaign{desk.running === 1 ? '' : 's'} are running against these
                    numbers and {desk.started_today} started today. Nothing here ends a campaign: the
                    ranking changes the next page the feed builds.
                  </p>
                </div>
              </div>

              {(['weight', 'gate'] as const).map(which => {
                const lines = shown.filter(item => groupOf(item.key) === which);
                if (lines.length === 0) return null;
                return (
                  <div className="algo-block" data-block={which} key={which}>
                    <h3 className="desk-sub">{GROUPS[which]}</h3>
                    <div className="desk-grid">
                      {lines.map(item => (
                        <label className="field" data-knob={item.key} key={item.key}>
                          <span>{item.label}</span>
                          <input
                            name={item.key} value={valueOf(item)} autoComplete="off" maxLength={8}
                            inputMode="numeric" placeholder={String(item.default)}
                            onChange={event => setDraft({ ...draft, [item.key]: event.target.value.replace(/[^\d.]/g, '') })}
                          />
                          <em className="desk-who">{byWhom(item)}</em>
                          <p className="desk-plain">{item.help}</p>
                        </label>
                      ))}
                    </div>
                  </div>
                );
              })}

              <div className="algo-block" data-block="switch">
                <h3 className="desk-sub">{GROUPS.switch}</h3>
                {stopLine}
              </div>

              {pausedAll && (
                <p className="note row" data-paused-all>
                  {IC.alert}
                  <span>
                    <b>Paid reach is stopped platform-wide.</b> Use the button above to put it back.
                    Campaigns keep their status and their reservation while this holds, and none of
                    them is being shown.
                  </span>
                </p>
              )}

              <div className="ask-actions">
                <button
                  type="button" className="btn primary" data-algo-save
                  disabled={busy || !dirty} onClick={save}
                  title={dirty ? 'Write these to the platform' : 'Nothing has changed yet'}
                >
                  {IC.check}<span>{busy ? 'Working…' : 'Save the dials'}</span>
                </button>
                {dirty && (
                  <button type="button" className="btn ghost" disabled={busy} onClick={() => setDraft({})}>
                    <span>Undo my typing</span>
                  </button>
                )}
              </div>
            </section>

            <section className="panel" data-algo="live">
              <div className="panel-head">
                <div>
                  <h2>What the feed is told</h2>
                  <p>
                    This is the answer <b>GET /api/promotions/config/</b> gives with nobody signed in, the
                    numbers a feed page is ranked with the next time anybody opens the site.
                  </p>
                </div>
              </div>

              {quote ? (
                <div data-live-config>
                  <ul className="terms">
                    {Object.entries(quote.weights).map(([key, value]) => (
                      <li className="term" key={key} data-live-weight={key}>
                        <div className="term-body">
                          <b className="term-text">{labelFor(key)}</b>
                          <em className="term-note">{value} points</em>
                        </div>
                      </li>
                    ))}
                    <li className="term" data-live="target">
                      <div className="term-body">
                        <b className="term-text">{labelFor('promo_weight_target')}</b>
                        <em className="term-note">{quote.target} points per filter matched</em>
                      </div>
                    </li>
                    <li className="term" data-live="floor">
                      <div className="term-body">
                        <b className="term-text">Lowest score worth showing</b>
                        <em className="term-note">{quote.floor}</em>
                      </div>
                    </li>
                    <li className="term" data-live="daily">
                      <div className="term-body">
                        <b className="term-text">Promotions per person per day</b>
                        <em className="term-note">{quote.caps.daily}</em>
                      </div>
                    </li>
                    <li className="term" data-live="repeat">
                      <div className="term-body">
                        <b className="term-text">Times one person may see a campaign</b>
                        <em className="term-note">{quote.caps.repeat}</em>
                      </div>
                    </li>
                    <li className="term" data-live="gap">
                      <div className="term-body">
                        <b className="term-text">Ordinary posts between two promotions</b>
                        <em className="term-note">{quote.caps.gap}</em>
                      </div>
                    </li>
                    <li className="term" data-live="pause">
                      <div className="term-body">
                        <b className="term-text">Every promotion paused</b>
                        <em className="term-note">{quote.global_pause ? 'yes, nothing paid is being shown' : 'no'}</em>
                      </div>
                    </li>
                  </ul>
                </div>
              ) : (
                <p className="empty-note">{IC.x}<span>The open door did not answer, so nothing can be promised about what a feed reads.</span></p>
              )}

              <h3 className="desk-sub">The packages this ranking will spend</h3>
              <ul className="terms">
                {(quote?.packages || desk.packages).map(pack => (
                  <li className="term" key={pack.id}>
                    <div className="term-body">
                      <b className="term-text">{pack.name} <em>· {pack.coins} Coins / {pack.days} d</em></b>
                      <em className="term-note">{pack.reach}</em>
                    </div>
                  </li>
                ))}
              </ul>

              <p className="panel-foot">
                {IC.disk}
                <span>
                  {desk.shipped
                    ? 'The shelf is still the three the site shipped with, the packages desk has never been saved.'
                    : 'The shelf has been rewritten from the packages desk, so a campaign bought today is priced from there.'}
                </span>
              </p>
            </section>
          </div>
        </>
      )}
    </ConsoleShell>
  );
}

/** The numbers a seat needs before reading a campaign's verdict: what was bought,
 * what the ledger can show happened, and how many people could ever have met it. */
const figures = (row: HealthCampaign) => {
  const parts = [row.promise
    ? `${money(row.reached)} of ${money(row.promise)} people reached`
    : `${money(row.reached)} people reached, no promise bought`];
  parts.push(`${money(row.audience)} member${row.audience === 1 ? '' : 's'} fit its audience`);
  parts.push(`${row.served_recent} handed a card in the last day`);
  if (row.ends_at) parts.push(`ends ${new Date(row.ends_at).toLocaleDateString('en-GB', { day: '2-digit', month: 'short' })}`);
  return parts.join(' · ');
};

function CampaignRow({ row }: { row: HealthCampaign }) {
  const bad = row.checks.filter(item => item.level !== 'ok');
  return (
    <div className={`algo-check health-${STATE[row.level]}`} data-campaign={row.id}>
      <span className="health-dot"/>
      <div className="algo-check-body">
        <b className="algo-check-name">
          <Link href={`/promotions/${row.id}`}>{row.label || `${row.target_type} ${row.target_id}`}</Link>
          <em className="term-meta">{row.owner} · {row.target_type}</em>
        </b>
        <p>{figures(row)}</p>
        {bad.map(item => (
          <p className="algo-check-line" data-check={item.key} key={item.key}>
            {item.text}
            {item.fix && <span className="algo-fix"> {item.fix}</span>}
          </p>
        ))}
      </div>
    </div>
  );
}
