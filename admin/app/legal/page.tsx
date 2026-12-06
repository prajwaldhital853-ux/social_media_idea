'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import Banner from '@/components/Banner';
import ConsoleShell from '@/components/ConsoleShell';
import { useConfirm } from '@/components/Confirm';
import { api } from '@/lib/api';
import { IC } from '@/lib/icons';
import { ago } from '@/lib/time';
import { useSession } from '@/lib/session';
import { LegalClause, LegalDesk, LegalPage } from '@/lib/types';

// The ceilings the server applies to the same fields. Written here too so a seat finds
// out before pressing Publish rather than in a red banner after it.
const UPDATED = 40;
const INTRO = 6000;
const CLAUSES = 80;
const HEAD = 200;
const PARAS = 40;
const PARA = 4000;
const ITEMS = 60;
const ITEM = 1500;

interface ClauseDraft {
  h: string;
  paras: string;
  list: string;
}

interface PageDraft {
  updated: string;
  intro: string;
  clauses: ClauseDraft[];
}

/** A clause is typed as two boxes, so the split is the whole editor model: paragraphs
    are separated by a blank line, bullets by a single one. */
const toDraft = (page: LegalPage): PageDraft => ({
  updated: page.updated,
  intro: page.intro,
  clauses: page.sections.map(section => ({
    h: section.h,
    paras: (section.paras || []).join('\n\n'),
    list: (section.list || []).join('\n'),
  })),
});

const paragraphs = (text: string): string[] =>
  text.split(/\n\s*\n/).map(one => one.trim()).filter(Boolean);
const bullets = (text: string): string[] =>
  text.split('\n').map(one => one.trim()).filter(Boolean);

const toSections = (draft: PageDraft): LegalClause[] => draft.clauses.map(clause => {
  const section: LegalClause = { h: clause.h.trim(), paras: paragraphs(clause.paras) };
  const items = bullets(clause.list);
  if (items.length) section.list = items;
  return section;
});

/** The sentence a seat gets instead of a save, or empty when the page may go out. */
function problem(draft: PageDraft): string {
  if (!draft.updated.trim()) return 'Write the date line, it is printed above the page as the version in force.';
  if (draft.updated.length > UPDATED) return `The date line is ${draft.updated.length} characters and the page holds ${UPDATED}.`;
  if (!draft.intro.trim()) return 'Write the opening paragraph that tells a member what this page is for.';
  if (draft.intro.length > INTRO) return `The opening paragraph is ${draft.intro.length} characters and the page holds ${INTRO}.`;
  if (!draft.clauses.length) return 'A legal page needs at least one clause. Add one with the button at the bottom.';
  if (draft.clauses.length > CLAUSES) return `This page has ${draft.clauses.length} clauses and the ceiling is ${CLAUSES}.`;
  draft.clauses.forEach((clause, index) => {
    const at = `Clause ${index + 1}`;
    if (!clause.h.trim()) throw new Error(`${at} has no heading. The contents list a member uses is built from it.`);
    if (clause.h.length > HEAD) throw new Error(`${at} heading is ${clause.h.length} characters and the ceiling is ${HEAD}.`);
    const paras = paragraphs(clause.paras);
    const items = bullets(clause.list);
    if (!paras.length && !items.length) throw new Error(`${at}, “${clause.h.trim()}”, has no text under its heading.`);
    if (paras.length > PARAS) throw new Error(`${at} has ${paras.length} paragraphs and the ceiling is ${PARAS}.`);
    const long = paras.find(one => one.length > PARA);
    if (long) throw new Error(`${at} has a paragraph of ${long.length} characters. Split it with a blank line, or keep it under ${PARA}.`);
    if (items.length > ITEMS) throw new Error(`${at} has ${items.length} bullet lines and the ceiling is ${ITEMS}.`);
    const fat = items.find(one => one.length > ITEM);
    if (fat) throw new Error(`${at} has a bullet of ${fat.length} characters, over the ${ITEM} ceiling.`);
  });
  return '';
}

function check(draft: PageDraft): string {
  try {
    return problem(draft);
  } catch (err) {
    return (err as Error).message;
  }
}

export default function LegalPageDesk() {
  const { noteGate } = useSession();
  const confirm = useConfirm();
  const [desk, setDesk] = useState<LegalDesk | null>(null);
  const [active, setActive] = useState('terms');
  const [drafts, setDrafts] = useState<Record<string, PageDraft>>({});
  const [banner, setBanner] = useState<{ kind: 'ok' | 'bad'; text: string } | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      const out = await api<LegalDesk>('admin/legal/');
      setDesk(out);
      setDrafts({});
      if (!out.docs.some(doc => doc.slug === active)) setActive(out.docs[0]?.slug || 'terms');
    } catch (err) {
      if (!noteGate(err)) setBanner({ kind: 'bad', text: (err as Error).message });
    }
  }, [noteGate, active]);

  useEffect(() => {
    void load();
    // One read on opening the desk. Reloading is the Refresh button's job, so a seat
    // mid-edit is never silently handed somebody else's text.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const page = desk?.docs.find(doc => doc.slug === active);
  const draft = useMemo(() => (page ? drafts[page.slug] || toDraft(page) : null), [page, drafts]);
  const storedDraft = useMemo(() => (page ? toDraft(page) : null), [page]);
  const dirty = !!draft && !!storedDraft && JSON.stringify(draft) !== JSON.stringify(storedDraft);
  const note = dirty ? check(draft as PageDraft) : '';

  const edit = (next: PageDraft) => {
    if (!page) return;
    setDrafts(current => ({ ...current, [page.slug]: next }));
  };
  const editClause = (index: number, patch: Partial<ClauseDraft>) => {
    if (!draft) return;
    const clauses = draft.clauses.map((clause, at) => (at === index ? { ...clause, ...patch } : clause));
    edit({ ...draft, clauses });
  };

  const addClause = () => {
    if (!draft) return;
    edit({ ...draft, clauses: [...draft.clauses, { h: '', paras: '', list: '' }] });
  };

  const move = (index: number, by: number) => {
    if (!draft) return;
    const at = index + by;
    if (at < 0 || at >= draft.clauses.length) return;
    const clauses = [...draft.clauses];
    const [one] = clauses.splice(index, 1);
    clauses.splice(at, 0, one);
    edit({ ...draft, clauses });
  };

  const drop = async (index: number) => {
    if (!draft || !page) return;
    const clause = draft.clauses[index];
    const has = clause.h.trim() || clause.paras.trim() || clause.list.trim();
    const sure = !has || await confirm({
      title: `Delete clause ${index + 1}${clause.h.trim() ? `, “${clause.h.trim()}”` : ''}?`,
      body: 'This takes the clause out of the page you are editing here. Nothing is published until you press Publish, '
        + 'and once you do, the clause is gone from what members read.',
      confirmLabel: 'Delete it',
      tone: 'danger',
    });
    if (!sure) return;
    edit({ ...draft, clauses: draft.clauses.filter((_, at) => at !== index) });
  };

  const save = async () => {
    if (!page || !draft) return;
    const sure = await confirm({
      title: `Publish the ${page.title}?`,
      body: 'This is the wording members are bound by, on the website and in the phone app, from the next time '
        + 'that page is opened. Every clause you left out is a clause nobody is shown, and this save is written '
        + 'to the audit log with your seat on it.',
      confirmLabel: 'Publish it',
      tone: 'amber',
    });
    if (!sure) return;
    setBusy(true);
    setBanner(null);
    try {
      const out = await api<LegalDesk>(`admin/legal/${page.slug}/`, {
        method: 'POST',
        body: { updated: draft.updated.trim(), intro: draft.intro.trim(), sections: toSections(draft) },
      });
      setDesk(out);
      setDrafts(current => {
        const next = { ...current };
        delete next[page.slug];
        return next;
      });
      setBanner({ kind: 'ok', text: out.detail || 'Saved.' });
    } catch (err) {
      if (!noteGate(err)) setBanner({ kind: 'bad', text: (err as Error).message });
    } finally {
      setBusy(false);
    }
  };

  const reset = async () => {
    if (!page) return;
    const sure = await confirm({
      title: `Put the ${page.title} back to the platform's own wording?`,
      body: 'Your text on this page is deleted rather than parked, and the website and the app go back to the copy '
        + 'this build of the platform ships with. It cannot be fetched back from this screen.',
      confirmLabel: 'Put it back',
      tone: 'danger',
    });
    if (!sure) return;
    setBusy(true);
    setBanner(null);
    try {
      const out = await api<LegalDesk>(`admin/legal/${page.slug}/reset/`, { method: 'POST' });
      setDesk(out);
      setDrafts(current => {
        const next = { ...current };
        delete next[page.slug];
        return next;
      });
      setBanner({ kind: 'ok', text: out.detail || 'Restored.' });
    } catch (err) {
      if (!noteGate(err)) setBanner({ kind: 'bad', text: (err as Error).message });
    } finally {
      setBusy(false);
    }
  };

  const written = (page?.clauses || 0) === 0;

  return (
    <ConsoleShell
      title="Legal documents"
      subtitle="The Terms, the Privacy Policy, the User Policy, the Cookie and Storage Policy and the Refund Policy, as members are shown them. What is published here is what the website and the phone app paint, on the next load of that page."
      actions={(
        <button type="button" className={`btn ghost${busy ? ' spinning' : ''}`} onClick={() => void load()} title="Re-read the published wording">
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
        <div className="legal-desk">
          <section className="panel" data-legal="editor">
            <div className="panel-head">
              <div>
                <h2>Which page, and what it says</h2>
                <p>
                  A clause is a heading with its paragraphs under it. Put a blank line between paragraphs, and write
                  one bullet per line in the box below them. A link inside a sentence is typed the markdown way,
                  <b> [Refund Policy](/legal/refund-policy)</b>, and it is painted as a real link. Only a link to this
                  site, to a web address, or to a mailbox works.
                </p>
              </div>
              <span className="panel-count">{desk.docs.length} pages</span>
            </div>

            <div className="toolbar" role="group" aria-label="Which legal page">
              {desk.docs.map(doc => (
                <button
                  key={doc.slug} type="button" disabled={busy}
                  className={`fchip${doc.slug === active ? ' on' : ''}`}
                  aria-pressed={doc.slug === active}
                  onClick={() => setActive(doc.slug)}
                  title={doc.stored ? `Written on this console by ${doc.by || 'a seat'}` : 'Still the wording this build ships with'}
                >
                  {doc.title} <b>{doc.clauses}</b>
                </button>
              ))}
            </div>

            {dirty && (
              <p className="note row" data-legal="unsaved">
                {IC.pen}
                <span>
                  Unsaved typing on this page{note ? `. ${note}` : ', ready to publish.'}
                </span>
              </p>
            )}

            {draft && (
              <>
                <label className="field">
                  <span>Last updated, as the page prints it <em>{draft.updated.length}/{UPDATED}</em></span>
                  <input
                    name="updated" value={draft.updated} maxLength={UPDATED} autoComplete="off"
                    placeholder="6 December 2026"
                    onChange={event => edit({ ...draft, updated: event.target.value })}
                  />
                  <em className="desk-who">
                    {page?.stored
                      ? <>written by <b>{page.by}</b> {ago(page.at || '')}</>
                      : <>nobody has written on this page yet, the platform’s own copy is what members read</>}
                  </em>
                </label>

                <label className="field">
                  <span>Opening paragraph <em>{draft.intro.length}/{INTRO}</em></span>
                  <textarea
                    name="intro" rows={5} value={draft.intro}
                    placeholder="What this page is, and which other pages are part of the same contract."
                    onChange={event => edit({ ...draft, intro: event.target.value })}
                  />
                </label>

                <div className="legal-clauses" data-legal="clauses">
                  {draft.clauses.map((clause, index) => (
                    <div className="legal-clause" data-clause={index + 1} key={index}>
                      <div className="legal-clause-head">
                        <b>{index + 1}</b>
                        <span className="term-meta">
                          {paragraphs(clause.paras).length} paragraph(s)
                          {bullets(clause.list).length ? `, ${bullets(clause.list).length} bullet(s)` : ''}
                        </span>
                        <div className="term-acts">
                          <button type="button" className="btn ghost tiny" disabled={busy || index === 0}
                            onClick={() => move(index, -1)} title="One place earlier on the page">
                            <span>Up</span>
                          </button>
                          <button type="button" className="btn ghost tiny" disabled={busy || index === draft.clauses.length - 1}
                            onClick={() => move(index, 1)} title="One place later on the page">
                            <span>Down</span>
                          </button>
                          <button type="button" className="btn ghost tiny" disabled={busy}
                            onClick={() => void drop(index)} title="Take this clause out of the page">
                            {IC.trash}<span>Delete</span>
                          </button>
                        </div>
                      </div>
                      <label className="field">
                        <span>Heading <em>{clause.h.length}/{HEAD}</em></span>
                        <input
                          name={`h-${index}`} value={clause.h} maxLength={HEAD} autoComplete="off"
                          placeholder="What this clause is about"
                          onChange={event => editClause(index, { h: event.target.value })}
                        />
                      </label>
                      <label className="field">
                        <span>Paragraphs, one per blank line</span>
                        <textarea
                          name={`paras-${index}`} rows={6} value={clause.paras}
                          placeholder={'The rule, in plain sentences.\n\nA second paragraph after a blank line.'}
                          onChange={event => editClause(index, { paras: event.target.value })}
                        />
                      </label>
                      <label className="field">
                        <span>Bullets, one per line (optional)</span>
                        <textarea
                          name={`list-${index}`} rows={3} value={clause.list}
                          placeholder={'A short list under the paragraph\nEach line becomes its own bullet'}
                          onChange={event => editClause(index, { list: event.target.value })}
                        />
                      </label>
                    </div>
                  ))}
                </div>

                <div className="ask-actions">
                  <button type="button" className="btn ghost" disabled={busy || draft.clauses.length >= CLAUSES}
                    onClick={addClause} title="A new clause at the end of the page">
                    {IC.plus}<span>Add a clause</span>
                  </button>
                </div>

                <div className="ask-actions">
                  <button
                    type="button" className={`btn primary${busy ? ' spinning' : ''}`}
                    disabled={busy || !dirty || !!note}
                    title={note || (dirty ? 'Publish this page to members' : 'Nothing has changed yet')}
                    onClick={() => void save()}
                  >
                    {IC.check}<span>{busy ? 'Working…' : `Publish the ${page?.title || 'page'}`}</span>
                  </button>
                  {dirty && (
                    <button type="button" className="btn ghost" disabled={busy}
                      onClick={() => setDrafts(current => {
                        const next = { ...current };
                        if (page) delete next[page.slug];
                        return next;
                      })}
                    >
                      <span>Undo my typing</span>
                    </button>
                  )}
                  {page?.stored && (
                    <button type="button" className="btn danger outline" disabled={busy || dirty}
                      onClick={() => void reset()}
                      title="Delete this row and fall back to the copy the platform ships with"
                    >
                      {IC.x}<span>Put the platform’s copy back</span>
                    </button>
                  )}
                </div>
              </>
            )}
          </section>

          <aside className="panel" data-legal="side">
            <div className="panel-head">
              <div>
                <h2>The contents list</h2>
                <p>
                  The page a member reads builds its own table of contents from these headings, in this order, and
                  numbers them. A clause with no heading cannot be listed or linked to.
                </p>
              </div>
            </div>

            {written ? (
              <p className="empty-note">{IC.x}<span>This page has no clauses on it.</span></p>
            ) : (
              <ol className="legal-contents">
                {(draft?.clauses || []).map((clause, index) => (
                  <li key={index}>{clause.h.trim() || <em>clause {index + 1} has no heading</em>}</li>
                ))}
              </ol>
            )}

            <div className="panel-foot">
              {IC.alert}
              <span>
                {page?.stored
                  ? <>Last published by <b>{page.by || 'a seat'}</b> {ago(page.at || '')}.</>
                  : <>Nothing has been published from this console yet.</>}{' '}
                The website and the app both read the published copy, and both fall back to their own bundled
                wording if this door is unreachable, so a page is never shown empty.
              </span>
            </div>

            <div className="panel-foot">
              {IC.lock}
              <span>
                The wording these pages were drafted from is kept in the member site and the app bundles. Editing it
                here does not change that copy, it changes what members are handed.
              </span>
            </div>
          </aside>
        </div>
      )}
    </ConsoleShell>
  );
}
