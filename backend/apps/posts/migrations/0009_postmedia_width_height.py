from django.db import migrations, models


class Migration(migrations.Migration):

    dependencies = [
        ('posts', '0008_remove_sharedpost_one_share_record_per_user_post_and_more'),
    ]

    operations = [
        migrations.AddField(
            model_name='postmedia',
            name='width',
            field=models.PositiveIntegerField(blank=True, null=True),
        ),
        migrations.AddField(
            model_name='postmedia',
            name='height',
            field=models.PositiveIntegerField(blank=True, null=True),
        ),
    ]
