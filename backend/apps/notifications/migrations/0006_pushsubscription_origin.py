from django.db import migrations, models


class Migration(migrations.Migration):

    dependencies = [
        ('notifications', '0005_pushdevice'),
    ]

    operations = [
        migrations.AddField(
            model_name='pushsubscription',
            name='origin',
            field=models.CharField(blank=True, max_length=80),
        ),
    ]
