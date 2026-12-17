"""Run focused logic tests when the local PostgreSQL credential is unavailable."""

import os
import sys

sys.path.insert(0, os.path.join(os.path.dirname(__file__), '..', 'backend'))
os.environ.setdefault('DJANGO_SETTINGS_MODULE', 'exposing.settings')

from django.conf import settings

settings.DATABASES = {
    'default': {
        'ENGINE': 'django.db.backends.sqlite3',
        'NAME': ':memory:',
    },
}
settings.MIGRATION_MODULES = {
    label: None
    for label in (
        'accounts adminpanel common comments follows marketplace messages moderation '
        'notifications posts profiles promotions reactions saved wallet'
    ).split()
}
settings.EMAIL_BACKEND = 'django.core.mail.backends.locmem.EmailBackend'
settings.PASSWORD_HASHERS = ['django.contrib.auth.hashers.MD5PasswordHasher']
settings.CELERY_TASK_ALWAYS_EAGER = True

import django

django.setup()

from django.core.management import call_command

call_command('test', *sys.argv[1:], interactive=False, verbosity=2)
