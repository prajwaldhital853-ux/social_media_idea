'use client';

import AppShell from '@/components/AppShell';
import { useApp } from '@/lib/AppContext';
import { IC } from '@/lib/icons';

/**
 * Three boxes, one per kind of ask, so a complaint and a payment question do not
 * rot at the bottom of the same unread pile. Nothing on this page sends anything.
 */
const MAIL = {
  complaints: 'complaints@exposing.online',
  info: 'info@exposing.online',
  contact: 'contact@exposing.online',
};
const COMPLAINTS = MAIL.complaints;
const MAILTO = `mailto:${COMPLAINTS}?subject=${encodeURIComponent('Complaint about Exposing')}`;

const ADDRESSES = [
  { fits: 'A complaint or a report', addr: MAIL.complaints, subject: 'Complaint about Exposing',
    p: 'Something posted about you, a post, comment or listing that breaks the rules, an account you want looked at, or a moderator decision you want appealed.' },
  { fits: 'Coins, purchases and promotions', addr: MAIL.info, subject: 'A coin purchase on Exposing',
    p: 'A purchase that has not been credited, a promotion order, a refund you are asking for, or a question about what your wallet and account hold.' },
  { fits: 'Everything else', addr: MAIL.contact, subject: 'A question about Exposing',
    p: 'A question about these policies, a data request, a press or business enquiry, or you cannot tell which of the two boxes above fits. This one always reaches someone.' },
];

const INCLUDE = [
  'Your Exposing username, written the way it appears on your profile.',
  'A link to the post, comment, listing or profile the complaint is about.',
  'What happened, and roughly when it happened.',
  'About a coin purchase: the bank transfer number you wrote on the request and how many coins you bought.',
  'What you want done. A clear ask is answered faster than a long description.',
];

const NEXT = [
  'Every one of these addresses reaches the Exposing admin desk, which is the same desk that reads reports filed inside the app.',
  'A complaint that names a post, a comment, a listing or an account can be found and acted on. One that names nothing usually cannot, so the username matters more than the wording.',
  'There is no automatic reply. If a person needs the screenshot or the link again, they write back to the address you sent it from, so use one you can read.',
  'Nepali or English, either is fine.',
];

const FASTER = [
  { h: 'Report a post or a comment', p: 'Open the ••• menu on it and report. That reaches the desk with the content already attached, so nothing has to be described from memory.' },
  { h: 'Stop someone from reaching you', p: 'Block them from their profile. They cannot see your account or message you afterwards, and Settings lists everyone you blocked.' },
  { h: 'A purchase that has not been credited', p: 'Wallet → Requests keeps the receipt and the answer on the request itself. The desk reads that page first, so mail about it is usually answered there faster.' },
  { h: 'Lockout or account trouble', p: 'Sign-in problems go through the reset link on the login page. Deleting your own account is under Settings.' },
];

export default function ContactPage() {
  const { t, showToast } = useApp();

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(COMPLAINTS);
      showToast(t('addressCopied'));
    } catch {
      showToast(COMPLAINTS);
    }
  };

  return (
    // Every address on this page is written into the file, so a crawler is owed the whole
    // page rather than the two words an unmounted shell leaves it: this is the door a
    // complaint arrives through, and an empty frame here is how it goes unread.
    <AppShell paintServer>
      <article className="legal-doc contact-doc">
        <header className="legal-head">
          <span className="legal-mark">{IC.mail}</span>
          <h1>{t('contact')}</h1>
          <p className="legal-intro">
            Something posted about you, a payment that never arrived, an account you cannot open, a
            decision you think was wrong. Each of those has a box of its own below. Write it out and
            send it to the one that fits.
          </p>
        </header>

        <section className="contact-card" data-contact-card>
          <span className="contact-label">{t('complaintEmail')}</span>
          {/* The address is written out as well as linked, because a complaint is often
              started on a phone that would rather paste it into a mail app. */}
          <a className="contact-mail" href={MAILTO} data-contact-mail>{COMPLAINTS}</a>
          <div className="contact-actions">
            <a className="contact-send" href={MAILTO}>
              {IC.send}
              <span>{t('writeComplaint')}</span>
            </a>
            <button type="button" className="ghost-btn" onClick={() => void copy()}>
              {IC.link}
              <span>{t('copyAddress')}</span>
            </button>
          </div>
          <p className="contact-hint">{t('subjectHint')}</p>
        </section>

        <section className="legal-section" id="addresses">
          <h2><span className="legal-num">1</span>{t('whichAddress')}</h2>
          <div className="contact-ways">
            {ADDRESSES.map(row => (
              <div className="contact-way" key={row.addr}>
                <b>{row.fits}</b>
                <a
                  className="contact-way-mail"
                  href={`mailto:${row.addr}?subject=${encodeURIComponent(row.subject)}`}
                >{row.addr}</a>
                <p>{row.p}</p>
              </div>
            ))}
          </div>
        </section>

        <section className="legal-section" id="include">
          <h2><span className="legal-num">2</span>{t('whatToInclude')}</h2>
          <ul>{INCLUDE.map(line => <li key={line.slice(0, 40)}>{line}</li>)}</ul>
        </section>

        <section className="legal-section" id="next">
          <h2><span className="legal-num">3</span>{t('whatHappensNext')}</h2>
          <ul>{NEXT.map(line => <li key={line.slice(0, 40)}>{line}</li>)}</ul>
        </section>

        <section className="legal-section" id="faster">
          <h2><span className="legal-num">4</span>{t('fasterInApp')}</h2>
          <div className="contact-ways">
            {FASTER.map(way => (
              <div className="contact-way" key={way.h}>
                <b>{way.h}</b>
                <p>{way.p}</p>
              </div>
            ))}
          </div>
        </section>

        <footer className="legal-foot">
          <b>Exposing</b>
          <nav aria-label="Policies">
            <a href="/legal/privacy">{t('privacy')}</a>
            <a href="/legal/terms">{t('terms')}</a>
            <a href="/legal/user-policy">{t('userPolicy')}</a>
            <a href="/legal/cookies">{t('cookies')}</a>
          </nav>
          <p>© 2026 Exposing. {t('rights')}</p>
          <p className="legal-credit">
            Designed and developed by{' '}
            <a href="https://www.facebook.com/profile.php?id=61589607377897" target="_blank" rel="noopener noreferrer">NepTech Solutions</a>
          </p>
        </footer>
      </article>
    </AppShell>
  );
}
