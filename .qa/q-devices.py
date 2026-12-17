from apps.notifications.models import PushDevice

for row in PushDevice.objects.order_by('-created_at')[:10]:
    print(row.pk, row.user.username, row.platform, 'sound' if row.sound else 'quiet',
          row.token[:20] + '...', row.created_at)
