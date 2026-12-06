from django.db import migrations, models


class Migration(migrations.Migration):

    dependencies = [
        ('common', '0002_outbox'),
    ]

    operations = [
        migrations.CreateModel(
            name='MailTally',
            fields=[
                ('id', models.BigAutoField(auto_created=True, primary_key=True, serialize=False, verbose_name='ID')),
                ('day', models.DateField(unique=True)),
                ('sent', models.PositiveIntegerField(default=0)),
                ('updated_at', models.DateTimeField(auto_now=True)),
            ],
            options={
                'ordering': ['-day'],
            },
        ),
    ]
