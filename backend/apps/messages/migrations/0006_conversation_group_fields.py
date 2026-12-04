import django.db.models.deletion
from django.conf import settings
from django.db import migrations, models


class Migration(migrations.Migration):

    dependencies = [
        ('chat', '0005_message_edited_at_message_deleted_at_message_reply'),
        migrations.swappable_dependency(settings.AUTH_USER_MODEL),
    ]

    operations = [
        migrations.AddField(
            model_name='conversation',
            name='kind',
            field=models.CharField(
                choices=[('direct', 'Direct'), ('group', 'Group')], default='direct', max_length=10,
            ),
        ),
        migrations.AddField(
            model_name='conversation',
            name='name',
            field=models.CharField(blank=True, max_length=60),
        ),
        migrations.AddField(
            model_name='conversation',
            name='admin',
            field=models.ForeignKey(
                blank=True, null=True, on_delete=django.db.models.deletion.SET_NULL,
                related_name='administered_conversations', to=settings.AUTH_USER_MODEL,
            ),
        ),
        migrations.AddIndex(
            model_name='conversation',
            index=models.Index(fields=['kind', '-last_message_at'], name='conversation_kind_recent'),
        ),
        migrations.CreateModel(
            name='ConversationRead',
            fields=[
                ('id', models.BigAutoField(auto_created=True, primary_key=True, serialize=False, verbose_name='ID')),
                ('at', models.DateTimeField()),
                (
                    'conversation',
                    models.ForeignKey(
                        on_delete=django.db.models.deletion.CASCADE, related_name='reads', to='chat.conversation',
                    ),
                ),
                (
                    'user',
                    models.ForeignKey(
                        on_delete=django.db.models.deletion.CASCADE,
                        related_name='conversation_reads',
                        to=settings.AUTH_USER_MODEL,
                    ),
                ),
            ],
            options={
                'indexes': [models.Index(fields=['user'], name='conversation_read_user')],
                'constraints': [
                    models.UniqueConstraint(fields=('conversation', 'user'), name='one_read_mark_per_member'),
                ],
            },
        ),
    ]
