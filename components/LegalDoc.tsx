'use client';

import Link from 'next/link';
import { ReactNode, useEffect, useState } from 'react';
import AppShell from './AppShell';
import { useApp } from '@/lib/AppContext';
import { api, API_ENABLED } from '@/lib/api';
import type { LegalDocData, LegalDocId } from '@/lib/legal';
import { IC } from '@/lib/icons';

interface LegalDocProps {
  title: string;
  /** The wording this build ships with, painted until the desk copy arrives. */
  doc: LegalDocData;
  /** The page being read, which is the row the desk copy is read from, and which
      keeps the footer from offering a link back to the page already open. */
  self?: LegalDocId;
  children?: ReactNode;
}

interface OtherDoc {
  href: string;
  key: LegalDocId;
  label: 'terms' | 'privacy' | 'userPolicy' | 'cookies' | 'refundPolicy';
}

const OTHERS: OtherDoc[] = [
  { href: '/legal/terms', key: 'terms', label: 'terms' },
  { href: '/legal/privacy', key: 'privacy', label: 'privacy' },
  { href: '/legal/user-policy', key: 'user-policy', label: 'userPolicy' },
  { href: '/legal/cookies', key: 'cookies', label: 'cookies' },
  { href: '/legal/refund-policy', key: 'refund-policy', label: 'refundPolicy' }
];

// A paragraph may carry `[label](/legal/privacy)`. Those are the links the middle
// of a sentence needs: the clause explaining the thing being read, not a footer
// someone has to scroll to.
const LINK_MARK = /\[([^\]]+)\]\(([^)\s]+)\)/g;

// This copy is written on the staff console as well as in the bundle, so an href
// comes out of a database field here rather than out of a source file. Anything that
// is not a path on this site, a plain web link or a mailbox is painted as the words
// the admin typed, without the anchor, rather than handed to the browser.
const SAFE_HREF = /^(\/(?!\/)|https?:\/\/|mailto:)/i;

function anchor(label: string, href: string, key: string): ReactNode {
  if (!SAFE_HREF.test(href)) return label;
  if (/^(https?:)?\/\//.test(href) || href.startsWith('mailto:')) {
    const external = /^https?:\/\//.test(href);
    return (
      <a
        key={key}
        href={href}
        {...(external ? { target: '_blank', rel: 'noopener noreferrer' } : {})}
      >
        {label}
      </a>
    );
  }
  return <Link key={key} href={href}>{label}</Link>;
}

function Rich({ text }: { text: string }) {
  const out: ReactNode[] = [];
  let cursor = 0;
  let hit: RegExpExecArray | null;
  const mark = new RegExp(LINK_MARK.source, 'g');
  while ((hit = mark.exec(text))) {
    if (hit.index > cursor) out.push(text.slice(cursor, hit.index));
    out.push(anchor(hit[1], hit[2], `l${hit.index}`));
    cursor = hit.index + hit[0].length;
  }
  if (cursor < text.length) out.push(text.slice(cursor));
  return <>{out}</>;
}

export default function LegalDoc({ title, doc, self, children }: LegalDocProps) {
  const { t } = useApp();
  // The desk copy wins as soon as it answers. A page that is half-written on the
  // console is not shown: the sections have to arrive as a list with something in it,
  // or the bundled sentences stay on screen, which is the same document minus the edit.
  const [stored, setStored] = useState<LegalDocData | null>(null);
  useEffect(() => {
    if (!self || !API_ENABLED) return undefined;
    let live = true;
    api.get<LegalDocData>(`/api/legal/${self}/`)
      .then((row) => {
        if (!live || !row || !Array.isArray(row.sections) || !row.sections.length) return;
        setStored({ updated: String(row.updated || ''), intro: String(row.intro || ''), sections: row.sections });
      })
      .catch(() => { /* offline, demo, or the row was never written */ });
    return () => { live = false; };
  }, [self]);
  const sections = (stored || doc).sections;
  const updated = (stored || doc).updated;
  const intro = (stored || doc).intro;
  return (
    <AppShell>
      <article className="legal-doc legal-mono">
        <header className="legal-head">
          <span className="legal-mark">{IC.shield}</span>
          <h1>{title}</h1>
          <p className="legal-updated">{t('lastUpdated')}: {updated}</p>
          <p className="legal-intro"><Rich text={intro} /></p>
        </header>

        <nav className="legal-toc" aria-label={`${title} contents`}>
          {sections.map((s, i) => <a key={s.h} href={`#s${i + 1}`}>{i + 1}. {s.h}</a>)}
        </nav>

        {sections.map((s, i) => (
          <section className="legal-section" id={`s${i + 1}`} key={s.h}>
            <h2><span className="legal-num">{i + 1}</span>{s.h}</h2>
            {s.paras?.map(p => <p key={p.slice(0, 40)}><Rich text={p} /></p>)}
            {s.list && <ul>{s.list.map(item => <li key={item.slice(0, 40)}><Rich text={item} /></li>)}</ul>}
          </section>
        ))}

        {children}

        <footer className="legal-foot">
          <b>Exposing</b>
          <nav aria-label="Other policies and contact">
            {OTHERS.filter(o => o.key !== self).map(o => <Link key={o.href} href={o.href}>{t(o.label)}</Link>)}
            <Link href="/contact">{t('contact')}</Link>
          </nav>
          <p>Exposing is operated by Exposing Pvt Ltd and built by NepTech Solutions, New Baneshwor, Kathmandu, Nepal.</p>
          <p>© 2026 Exposing · NepTech Solutions. {t('rights')}</p>
          <p className="legal-credit">
            Designed and developed by{' '}
            <a href="https://www.facebook.com/profile.php?id=61589607377897" target="_blank" rel="noopener noreferrer">NepTech Solutions</a>
          </p>
        </footer>
      </article>
    </AppShell>
  );
}
