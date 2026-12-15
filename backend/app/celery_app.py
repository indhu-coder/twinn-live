import os
from datetime import timedelta

from celery import Celery


REDIS_URL = os.getenv("REDIS_URL", "redis://localhost:6379/0")

celery_app = Celery(
    "whatnot",
    broker=REDIS_URL,
    backend=REDIS_URL,
    include=["app.tasks"],
)
celery_app.conf.update(
    task_serializer="json",
    result_serializer="json",
    accept_content=["json"],
    timezone="UTC",
    enable_utc=True,
    beat_schedule={
        "dispatch-expired-auctions": {
            "task": "app.tasks.dispatch_expired_auctions",
            "schedule": timedelta(seconds=1),
        }
    },
)
