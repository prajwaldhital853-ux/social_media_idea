from django.db import migrations, models


def backfill(apps, schema_editor):
    """Give every row the live replies it has, counted once from the table.

    The thread's toggle used to answer this with a grouped join on every read, so
    nothing ever stored it. Filling it here means the number a reader sees after
    the deploy is the number they saw before it.
    """
    table = apps.get_model('comments', 'Comment')._meta.db_table
    with schema_editor.connection.cursor() as cursor:
        cursor.execute(f"""
            WITH tally AS (
                SELECT child.parent_id AS pid, COUNT(*) AS n
                  FROM {table} child
                 WHERE child.status = 'live' AND child.parent_id IS NOT NULL
                 GROUP BY child.parent_id
            )
            UPDATE {table} row
               SET reply_count = COALESCE((SELECT tally.n FROM tally WHERE tally.pid = row.id), 0)
        """)


class Migration(migrations.Migration):

    dependencies = [
        ('comments', '0002_comment_like_count'),
    ]

    operations = [
        migrations.AddField(
            model_name='comment',
            name='reply_count',
            field=models.PositiveIntegerField(default=0),
        ),
        migrations.RunPython(backfill, migrations.RunPython.noop),
    ]
