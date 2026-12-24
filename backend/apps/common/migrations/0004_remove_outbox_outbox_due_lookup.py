from django.db import migrations


class Migration(migrations.Migration):

    dependencies = [
        ('common', '0003_mailtally'),
    ]

    operations = [
        migrations.RemoveIndex(
            model_name='outbox',
            name='outbox_due_lookup',
        ),
    ]
