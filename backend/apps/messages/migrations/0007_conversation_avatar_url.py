from django.db import migrations, models


class Migration(migrations.Migration):

    dependencies = [
        ('chat', '0006_conversation_group_fields'),
    ]

    operations = [
        migrations.AddField(
            model_name='conversation',
            name='avatar_url',
            field=models.URLField(blank=True),
        ),
    ]
