import os
from datetime import timedelta

from livekit import api

# Long enough for a full show session, short enough that a leaked
# token does not publish forever. Clients re-fetch on reconnect.
TOKEN_TTL = timedelta(hours=2)


def create_room_token(
    *,
    show_id: str,
    user_id: str,
    display_name: str,
    is_host: bool,
) -> str:
    api_key = os.getenv("LIVEKIT_API_KEY")
    api_secret = os.getenv("LIVEKIT_API_SECRET")
    if not api_key or not api_secret:
        raise RuntimeError("LIVEKIT_API_KEY and LIVEKIT_API_SECRET are required")

    token = (
        api.AccessToken(api_key, api_secret)
        .with_identity(user_id)
        .with_name(display_name)
        .with_ttl(TOKEN_TTL)
        .with_grants(
            api.VideoGrants(
                room_join=True,
                room=show_id,
                # Host publishes camera+mic only; viewer is strictly
                # subscribe-only and can never publish a track.
                can_publish=is_host,
                can_publish_sources=(
                    ["camera", "microphone"] if is_host else []
                ),
                can_publish_data=is_host,
                can_subscribe=True,
            )
        )
    )
    return token.to_jwt()


def livekit_server_url() -> str:
    url = os.getenv("LIVEKIT_URL")
    if not url:
        raise RuntimeError("LIVEKIT_URL is required")
    return url
