from django.urls import path

from . import switching, views

urlpatterns = [
    path('auth/signup/', views.signup),
    path('auth/login/', views.login),
    path('auth/saved/', switching.saved_list),
    path('auth/saved/<int:pk>/switch/', switching.switch_account),
    path('auth/saved/<int:pk>/', switching.remove_saved),
    path('auth/otp/', views.otp_verify),
    path('auth/otp/resend/', views.otp_resend),
    path('auth/refresh/', views.refresh),
    path('auth/csrf/', views.csrf),
    path('auth/logout/', views.logout),
    path('auth/unlock/', views.unlock_request),
    path('auth/unlock/confirm/', views.unlock_confirm),
    path('auth/reset/', views.reset_request),
    path('auth/reset/verify/', views.reset_verify),
    path('auth/reset/confirm/', views.reset_confirm),
    path('auth/google/', views.google),
    path('auth/handoff/', views.handoff_mint),
    path('auth/handoff/claim/', views.handoff_claim),
    path('auth/me/', views.me),
    path('auth/delete/request/', views.account_delete_request),
    path('auth/delete/confirm/', views.account_delete_confirm),
]