from django.conf import settings
from django.db import migrations, models


class Migration(migrations.Migration):

    dependencies = [
        migrations.swappable_dependency(settings.AUTH_USER_MODEL),
        ('adminpanel', '0012_coinreview_action_refused'),
    ]

    operations = [
        migrations.CreateModel(
            name='LegalDocument',
            fields=[
                ('id', models.BigAutoField(auto_created=True, primary_key=True, serialize=False, verbose_name='ID')),
                ('slug', models.SlugField(max_length=32, unique=True)),
                ('title', models.CharField(blank=True, max_length=80)),
                ('updated', models.CharField(max_length=40)),
                ('intro', models.TextField(blank=True)),
                ('sections', models.JSONField(blank=True, default=list)),
                ('written_at', models.DateTimeField(blank=True, null=True)),
                ('created_at', models.DateTimeField(auto_now_add=True)),
                ('written_by', models.ForeignKey(
                    blank=True,
                    null=True,
                    on_delete=models.deletion.SET_NULL,
                    related_name='legal_documents_written',
                    to=settings.AUTH_USER_MODEL,
                )),
            ],
            options={
                'ordering': ['slug'],
            },
        ),
    ]
