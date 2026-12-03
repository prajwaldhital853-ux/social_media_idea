from django.db import migrations, models


class Migration(migrations.Migration):

    dependencies = [
        ('profiles', '0006_profile_notify_follow_email'),
    ]

    operations = [
        migrations.AddField(
            model_name='profile',
            name='notify_login_email',
            field=models.BooleanField(default=True),
        ),
    ]
