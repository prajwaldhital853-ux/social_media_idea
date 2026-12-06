'use client';

import Link from 'next/link';
import { ReactNode } from 'react';
import AppShell from './AppShell';
import { useApp } from '@/lib/AppContext';
import type { LegalDocData, LegalDocId } from '@/lib/legal';
import { IC } from '@/lib/icons';

interface LegalDocProps {
  title: string;
  doc: LegalDocData;
  /** The page being read, so the footer never offers a link back to itself. */
  self?: LegalDocId;
  children?: ReactNode;
}

interface OtherDoc {
  href: string;
  key: LegalDocId;
  label: 'terms' | 'privacy' | 'userPolicy' | 'cookies';
}

const OTHERS: OtherDoc[] = [
  { href: '/legal/terms', key: 'terms', label: 'terms' },
  { href: '/legal/privacy', key: 'privacy', label: 'privacy' },
  { href: '/legal/user-policy', key: 'user-policy', label: 'userPolicy' },
  { href: '/legal/cookies', key: 'cookies', label: 'cookies' }
];

// A paragraph may carry `[label](/legal/privacy)`. Those are the links the middle
// of a sentence needs: the clause explaining the thing being read, not a footer
// someone has to scroll to.
const LINK_MARK = /\[([^\]]+)\]\(([^)\s]+)\)/g;

function anchor(label: string, href: string, key: string): ReactNode {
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
  const sections = doc.sections;
  return (
    <AppShell>
      <article className="legal-doc legal-mono">
        <header className="legal-head">
          <span className="legal-mark">{IC.shield}</span>
          <h1>{title}</h1>
          <p className="legal-updated">{t('lastUpdated')}: {doc.updated}</p>
          <p className="legal-intro"><Rich text={doc.intro} /></p>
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
        </footer>
      </article>
    </AppShell>
  );
}
