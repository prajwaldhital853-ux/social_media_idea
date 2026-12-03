from django.db import migrations, models


class Migration(migrations.Migration):

    dependencies = [
        ('profiles', '0007_profile_notify_login_email'),
    ]

    operations = [
        migrations.AddField(
            model_name='profile',
            name='notify_message_preview',
            field=models.BooleanField(default=True),
        ),
    ]
