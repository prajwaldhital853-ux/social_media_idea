"""Give the Legal documents desk something to open.

`legal_defaults.json` is generated from the member site's own legal bundle, so the first
time a seat opens the desk it is reading the sentences a member is shown today rather than
five empty boxes.

`exists()` guards every row rather than the whole table, and nothing is overwritten: a
migration that rewrote these rows would undo a real published edit on every restored
database it was replayed against. A page whose row a seat later deletes falls back to the
bundle on its own, which is what the desk's "put it back" button is for.
"""

import json
from pathlib import Path

from django.db import migrations


def seed(apps, schema_editor):
    document = apps.get_model('adminpanel', 'LegalDocument')
    path = Path(__file__).resolve().parent.parent / 'legal_defaults.json'
    if not path.exists():
        return
    try:
        data = json.loads(path.read_text(encoding='utf-8'))
    except (OSError, ValueError):
        return
    for slug, doc in data.items():
        if document.objects.filter(slug=slug).exists():
            continue
        document.objects.create(
            slug=slug,
            title='',
            updated=str(doc.get('updated') or ''),
            intro=str(doc.get('intro') or ''),
            sections=doc.get('sections') or [],
        )


class Migration(migrations.Migration):

    dependencies = [
        ('adminpanel', '0013_legaldocument'),
    ]

    operations = [
        migrations.RunPython(seed, migrations.RunPython.noop),
    ]
