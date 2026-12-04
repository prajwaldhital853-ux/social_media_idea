from django.urls import path

from . import stream, views

urlpatterns = [
    path('messages/inbox/', views.inbox),
    # Ahead of the username routes on purpose: `groups` is a perfectly good-looking
    # username, and a room is addressed by its row, not by anybody's handle.
    path('messages/groups/', views.group_create),
    path('messages/groups/<int:pk>/', views.group_thread),
    path('messages/groups/<int:pk>/info/', views.group_info),
    path('messages/groups/<int:pk>/presence/', views.group_presence),
    # Read by the tick under a sender's own line: which of the crowd has passed it.
    path('messages/groups/<int:pk>/reads/', views.group_reads),
    path('messages/groups/<int:pk>/add/', views.group_add),
    path('messages/groups/<int:pk>/remove/', views.group_remove),
    path('messages/groups/<int:pk>/transfer/', views.group_transfer),
    path('messages/groups/<int:pk>/leave/', views.group_leave),
    # The row menu's door: hide the room from one inbox, and the admin's own door to
    # close the room outright. Both answer the same shape the pair's routes do.
    path('messages/groups/<int:pk>/conversation/', views.group_conversation),
    path('messages/groups/<int:pk>/delete/', views.group_delete),
    path('messages/groups/<int:pk>/read/', views.group_read),
    path('messages/groups/<int:pk>/typing/', views.group_typing),
    # Plain async view, not a DRF one: a streamed response is written a frame at
    # a time and cannot pass through a renderer.
    path('messages/groups/<int:pk>/stream/', stream.group_stream),
    path('messages/<str:username>/', views.thread),
    path('messages/<str:username>/conversation/', views.delete_conversation),
    path('messages/<str:username>/stream/', stream.thread_stream),
    path('messages/<str:username>/typing/', views.typing),
    path('messages/<str:username>/read/', views.mark_read),
    # Addressed by the row, not by the handle: the person holding the bubble
    # already knows which message it is, and one sender can only edit their own.
    path('messages/item/<int:pk>/edit/', views.edit_message),
    path('messages/item/<int:pk>/delete/', views.delete_message),
]
