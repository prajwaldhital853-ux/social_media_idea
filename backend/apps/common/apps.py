from django.apps import AppConfig


class CommonConfig(AppConfig):
    name = 'apps.common'

    def ready(self):
        from django.conf import settings
        from exposing.error_reporting import install

        install(settings.SENTRY_DSN, settings.SENTRY_RELEASE, settings.SENTRY_ENVIRONMENT)
