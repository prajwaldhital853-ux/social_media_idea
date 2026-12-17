from apps.notifications.models import Notification, PushDevice

print('devices:', [(d.pk, d.user.username, d.token[:20]) for d in PushDevice.objects.all()])
print('last 12 bell rows:')
for row in Notification.objects.select_related('recipient', 'actor').order_by('-created_at')[:12]:
    print(' ', row.pk, row.created_at, row.kind, '->', row.recipient.username,
          'from', row.actor.username if row.actor_id else '-', 'read' if row.read_at else 'unread')
