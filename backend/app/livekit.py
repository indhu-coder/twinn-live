import os

from livekit import api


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
        .with_grants(
            api.VideoGrants(
                room_join=True,
                room=show_id,
                can_publish=is_host,
                can_publish_data=True,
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
