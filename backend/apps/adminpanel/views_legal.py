"""The legal pages, as the desk writes them.

The website and the app each carry their own copy of every document in their bundle, so
a first install, an offline demo build and a device whose request failed all still paint
a full page. Those bundled sentences are also what this desk opens with: the rows are
seeded from `legal_defaults.json`, generated from the bundle, and from the first save
onward the stored text is what members are handed.

Three doors. `/api/legal/<slug>/` is open, because a visitor reads the terms before they
have an account. `/api/admin/legal/` is the desk read, and `/api/admin/legal/<slug>/` is
the only place the wording changes. Both staff doors are audited the way a takedown is,
because a legal page is a promise and the console has to be able to say who made it.

Nothing here invents a rule. A clause that is saved is a clause the platform is now
holding members to, which is why every field is capped, why a document with no clauses
is refused rather than published, and why a page that is empty in the database answers
404 so the member site falls back to its bundled copy instead of showing a blank
contract.
"""

import json
from pathlib import Path

from django.utils import timezone
from rest_framework.decorators import api_view, permission_classes
from rest_framework.permissions import AllowAny, IsAuthenticated
from rest_framework.response import Response

from . import rbac
from .journal import record
from .models import LegalDocument

DEFAULTS_PATH = Path(__file__).with_name('legal_defaults.json')

# The pages this platform has, in the order the desk lists them. `slug` is the segment
# the member site and the app already route on, so a new document is one row here plus
# one thin page in each client, never a rename of an existing one.
DOCS = (
    ('terms', 'Terms of Service'),
    ('privacy', 'Privacy Policy'),
    ('user-policy', 'User Policy'),
    ('cookies', 'Cookie and Storage Policy'),
    ('refund-policy', 'Refund Policy'),
)
SLUGS = tuple(slug for slug, _label in DOCS)
TITLES = dict(DOCS)

# Ceilings, so a legal page stays a document somebody can read and one paste cannot
# turn a row into a megabyte of text handed to every visitor. A clause is a heading with
# paragraphs and an optional list under it, the shape both clients render.
CLAUSES = 80
HEAD = 200
PARAS = 40
PARA = 4000
ITEMS = 60
ITEM = 1500
INTRO = 6000
UPDATED = 40


def defaults():
    """The wording this build of the platform ships with."""
    try:
        return json.loads(DEFAULTS_PATH.read_text(encoding='utf-8'))
    except (OSError, ValueError):
        return {}


def lines(value, cap, limit, where, errors):
    """A list of strings, trimmed, with the blanks gone and the lies named."""
    if value is None or value == '':
        return []
    if not isinstance(value, list):
        errors.append(f'{where}: write one entry per line, not a single block of text.')
        return []
    out = []
    for entry in value:
        text = str(entry if entry is not None else '').strip()
        if not text:
            continue
        if len(text) > cap:
            errors.append(f'{where} has a line of {len(text)} characters. The ceiling is {cap}.')
            continue
        out.append(text)
    if len(out) > limit:
        errors.append(f'{where} has {len(out)} lines. The ceiling is {limit}.')
        return out[:limit]
    return out


def clean(body):
    """The document as the platform will store it, or the sentences telling why not."""
    errors = []
    updated = str(body.get('updated') or '').strip()
    if not updated:
        errors.append('Write the date the page says it was last updated.')
    elif len(updated) > UPDATED:
        errors.append(f'The date line is {len(updated)} characters. Keep it under {UPDATED}.')

    intro = str(body.get('intro') or '').strip()
    if not intro:
        errors.append('Write the opening paragraph that tells a member what this page is.')
    elif len(intro) > INTRO:
        errors.append(f'The opening paragraph is {len(intro)} characters. The ceiling is {INTRO}.')

    raw = body.get('sections')
    sections = []
    if not isinstance(raw, list) or not raw:
        errors.append('A legal page needs at least one clause.')
    elif len(raw) > CLAUSES:
        errors.append(f'This page has {len(raw)} clauses. The ceiling is {CLAUSES}.')
        raw = raw[:CLAUSES]

    for index, item in enumerate(raw or [], start=1):
        where = f'Clause {index}'
        if not isinstance(item, dict):
            errors.append(f'{where} is not a clause. Give it a heading and its lines.')
            continue
        heading = str(item.get('h') or '').strip()
        if not heading:
            errors.append(f'{where} has no heading. The table of contents is built from it.')
            continue
        if len(heading) > HEAD:
            errors.append(f'{where} heading is {len(heading)} characters. The ceiling is {HEAD}.')
            continue
        paras = lines(item.get('paras'), PARA, PARAS, f'{where} paragraphs', errors)
        items = lines(item.get('list'), ITEM, ITEMS, f'{where} list', errors)
        if not paras and not items:
            errors.append(f'{where} “{heading}” has no text under its heading.')
            continue
        section = {'h': heading, 'paras': paras}
        if items:
            section['list'] = items
        sections.append(section)

    if errors:
        return None, errors
    return {'updated': updated, 'intro': intro, 'sections': sections}, []


def usable(row):
    """A row worth handing a member, or None so the client shows its own copy."""
    if row is None:
        return None
    sections = row.sections if isinstance(row.sections, list) else []
    if not sections or not str(row.intro or '').strip() or not str(row.updated or '').strip():
        return None
    return {'updated': row.updated, 'intro': row.intro, 'sections': sections}


def stored(slug):
    return usable(LegalDocument.objects.filter(slug=slug).first())


def desk_row(slug, row, base):
    """One page as the editor needs it: what is live, and who last wrote it."""
    live = base if row is None else {
        'updated': row.updated, 'intro': row.intro,
        'sections': row.sections if isinstance(row.sections, list) else [],
    }
    return {
        'slug': slug,
        'title': (row.title if row is not None else '') or TITLES[slug],
        'updated': live['updated'],
        'intro': live['intro'],
        'sections': live['sections'],
        'stored': row is not None,
        'clauses': len(live['sections']),
        'lines': sum(1 + len(s.get('paras') or []) + len(s.get('list') or []) for s in live['sections']),
        'by': row.written_by.username if row is not None and row.written_by else None,
        'at': row.written_at.isoformat() if row is not None and row.written_at else None,
    }


def desk():
    rows = {row.slug: row for row in LegalDocument.objects.select_related('written_by')}
    base = defaults()
    return [
        desk_row(slug, rows.get(slug), base.get(slug) or {'updated': '', 'intro': '', 'sections': []})
        for slug, _label in DOCS
    ]


@api_view(['GET'])
@permission_classes([AllowAny])
def legal_public(request, slug):
    """One document, no seat needed: the terms are read before anyone has an account."""
    if slug not in SLUGS:
        return Response({'detail': 'No such document.'}, status=404)
    doc = stored(slug)
    if doc is None:
        return Response({'detail': 'No wording is published for that page.'}, status=404)
    return Response({'slug': slug, 'title': TITLES[slug], **doc})


@api_view(['GET'])
@permission_classes([IsAuthenticated])
@rbac.staff_only('legal_docs')
def legal_desk(request):
    return Response({'docs': desk()})


@api_view(['POST'])
@permission_classes([IsAuthenticated])
@rbac.staff_only('legal_docs')
def legal_write(request, slug):
    if slug not in SLUGS:
        return Response({'detail': 'No such document.'}, status=404)
    doc, errors = clean(request.data or {})
    if errors:
        return Response({'detail': ' '.join(errors[:3])}, status=400)

    row = LegalDocument.objects.filter(slug=slug).first()
    before = row.sections if row is not None else []
    changed = (
        row is None
        or row.updated != doc['updated']
        or row.intro != doc['intro']
        or before != doc['sections']
    )
    if not changed:
        return Response({'detail': 'Nothing to save, the page already says exactly this.'}, status=400)

    moved = len(doc['sections']) - len(before or [])
    row, _ = LegalDocument.objects.update_or_create(
        slug=slug,
        defaults={
            'title': TITLES[slug], 'updated': doc['updated'], 'intro': doc['intro'],
            'sections': doc['sections'], 'written_by': request.user, 'written_at': timezone.now(),
        },
    )
    tally = (' The page had no wording written on this console before today.'
             if not before else
             f' Clauses went from {len(before)} to {len(doc["sections"])} '
             f'({"+" if moved >= 0 else ""}{moved}).')
    record(
        request.user, 'legal_docs', f'legal /{slug}',
        f'Published the {TITLES[slug]}: {len(doc["sections"])} clauses, dated {doc["updated"]}.'
        f'{tally} The member site and the app read it on the next page load.',
    )
    return Response({
        'docs': desk(),
        'detail': f'Saved the {TITLES[slug]}. Members see it the next time that page opens, '
                  'and the audit log holds this save with the clause count and the date you wrote.',
    })


@api_view(['POST'])
@permission_classes([IsAuthenticated])
@rbac.staff_only('legal_docs')
def legal_reset(request, slug):
    """Hand one page back to the wording the platform ships with.

    This deletes the row rather than copying the seed text into it, because the bundle
    is what an unsaved page shows: the desk, the member site and the app then all agree
    on one copy instead of a stale snapshot of it.
    """
    if slug not in SLUGS:
        return Response({'detail': 'No such document.'}, status=404)
    row = LegalDocument.objects.filter(slug=slug).first()
    if row is None:
        return Response({'detail': 'That page already carries the platform’s own wording.'}, status=400)
    clauses = len(row.sections or [])
    row.delete()
    record(
        request.user, 'legal_docs', f'legal /{slug}',
        f'Put the {TITLES[slug]} back to the wording the platform ships with, after '
        f'{clauses} clauses written on this console.',
    )
    return Response({
        'docs': desk(),
        'detail': f'The {TITLES[slug]} is back to the wording this build of the platform carries. '
                  'Your own text is not kept anywhere, so it cannot be fetched back from this screen.',
    })
