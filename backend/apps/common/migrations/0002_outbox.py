from django.db import migrations, models
import django.utils.timezone


class Migration(migrations.Migration):

    dependencies = [
        ('common', '0001_initial'),
    ]

    operations = [
        migrations.CreateModel(
            name='Outbox',
            fields=[
                ('id', models.BigAutoField(auto_created=True, primary_key=True, serialize=False, verbose_name='ID')),
                ('to', models.CharField(max_length=320)),
                ('subject', models.CharField(max_length=200, blank=True)),
                ('task', models.CharField(max_length=120)),
                ('args', models.JSONField(default=list)),
                ('state', models.CharField(
                    choices=[('queued', 'Queued'), ('sent', 'Sent'), ('failed', 'Failed')],
                    db_index=True, default='queued', max_length=8)),
                ('attempts', models.PositiveSmallIntegerField(default=0)),
                ('available_at', models.DateTimeField(db_index=True, default=django.utils.timezone.now)),
                ('sent_at', models.DateTimeField(blank=True, null=True)),
                ('detail', models.CharField(max_length=400, blank=True)),
                ('created_at', models.DateTimeField(auto_now_add=True)),
            ],
            options={
                'ordering': ['created_at'],
            },
        ),
        migrations.AddIndex(
            model_name='outbox',
            index=models.Index(fields=['state', 'available_at'], name='outbox_due_lookup'),
        ),
    ]
