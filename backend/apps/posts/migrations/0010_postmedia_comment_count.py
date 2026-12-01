from django.db import migrations, models


def backfill(apps, schema_editor):
    """Rewrite both stored tallies from the comment rows that are still up.

    A comment counts while it is live and its parent is live or absent, which is
    the rule a card's number followed when it was counted per read instead of
    stored. The stored column is written here rather than trusted, because the
    doors that move a comment out of the feed subtracted one row each and never
    counted the replies those rows left behind, so the number on the row has
    drifted from the number a reader sees.
    """
    post = apps.get_model('posts', 'Post')._meta.db_table
    media = apps.get_model('posts', 'PostMedia')._meta.db_table
    comment = apps.get_model('comments', 'Comment')._meta.db_table
    counted = f"""
        SELECT child.post_id AS pid, child.media_index AS pos, COUNT(*) AS n
          FROM {comment} child
          LEFT JOIN {comment} parent ON parent.id = child.parent_id
         WHERE child.status = 'live'
           AND (child.parent_id IS NULL OR parent.status = 'live')
         GROUP BY child.post_id, child.media_index
    """
    per_post = f"SELECT pid, SUM(n) AS n FROM ({counted}) photos GROUP BY pid"
    with schema_editor.connection.cursor() as cursor:
        cursor.execute(f"""
            WITH tally AS ({per_post})
            UPDATE {post} row
               SET comment_count = COALESCE((SELECT tally.n FROM tally WHERE tally.pid = row.id), 0)
        """)
        cursor.execute(f"""
            WITH tally AS ({counted})
            UPDATE {media} row
               SET comment_count = COALESCE(
                   (SELECT tally.n FROM tally
                     WHERE tally.pid = row.post_id AND tally.pos = row.position), 0)
        """)


class Migration(migrations.Migration):

    dependencies = [
        ('posts', '0009_postmedia_width_height'),
        ('comments', '0003_comment_reply_count'),
    ]

    operations = [
        migrations.AddField(
            model_name='postmedia',
            name='comment_count',
            field=models.PositiveIntegerField(default=0),
        ),
        migrations.RunPython(backfill, migrations.RunPython.noop),
    ]
