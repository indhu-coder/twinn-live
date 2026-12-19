import os
import secrets
from urllib.parse import urlparse, urlunparse
from datetime import timedelta

from livekit import api

# Long enough for a full show session, short enough that a leaked
# token does not publish forever. Clients re-fetch on reconnect.
TOKEN_TTL = timedelta(hours=2)


def _clean_env(name: str) -> str:
    """Read an env var tolerating dashboard paste artefacts.

    Railway/hosting dashboards store the value exactly as pasted.
    A value pasted as ``"API..."`` (with quotes), with a trailing
    newline, or with surrounding spaces produces a token whose
    ``iss`` is literally ``"API..."`` or whose HS256 signature uses
    a secret with a trailing newline — LiveKit then rejects every
    join with "invalid token" even though the dashboard *looks*
    like the same URL/key/secret as the LiveKit project. Strip
    whitespace and one layer of matching surrounding quotes.
    Internal whitespace is NOT removed here; validation rejects it.
    """
    value = (os.getenv(name) or "").strip()
    while len(value) >= 2 and value[0] == value[-1] and value[0] in "\"'":
        value = value[1:-1].strip()
    return value


def _livekit_credentials() -> tuple[str, str]:
    api_key = _clean_env("LIVEKIT_API_KEY")
    api_secret = _clean_env("LIVEKIT_API_SECRET")
    if not api_key or not api_secret:
        raise RuntimeError("LIVEKIT_API_KEY and LIVEKIT_API_SECRET are required")
    # A real LiveKit key/secret never contains whitespace. If it
    # does after cleaning, the dashboard value was pasted with a
    # line break in the middle — fail loudly at token time with a
    # fixable message instead of minting tokens the server will
    # reject as "invalid token".
    if any(ch.isspace() for ch in api_key) or any(
        ch.isspace() for ch in api_secret
    ):
        raise RuntimeError(
            "LIVEKIT_API_KEY/LIVEKIT_API_SECRET contain whitespace; "
            "re-paste them in Railway with no spaces, quotes or line breaks"
        )
    return api_key, api_secret


def create_room_token(
    *,
    show_id: str,
    user_id: str,
    display_name: str,
    is_host: bool,
) -> str:
    api_key, api_secret = _livekit_credentials()
    user_identity = str(user_id or "").strip()
    room = str(show_id or "").strip()
    if not user_identity or not room:
        raise RuntimeError("LiveKit identity and room are required")
    # LiveKit identities must be unique per participant: the same
    # account open as seller in one window and buyer in another (or
    # a reconnect racing the old socket) would otherwise kick the
    # first connection out of the room. Keep the user id as prefix
    # for traceability, add role + per-token session nonce.
    # Hyphen separators keep the identity to the plain opaque-string
    # shape used throughout LiveKit examples. Colons are documented
    # as acceptable in an arbitrary identity string, but removing
    # them eliminates one needless variable when a viewer join is
    # rejected while the host join works.
    identity = (
        f"{user_identity}-{'host' if is_host else 'viewer'}-"
        f"{secrets.token_hex(4)}"
    )
    # LiveKit Cloud caps display name at 256 UTF-8 bytes.
    name = str(display_name or "").strip()[:128]

    token = (
        api.AccessToken(api_key, api_secret)
        .with_identity(identity)
        .with_name(name)
        .with_ttl(TOKEN_TTL)
        .with_grants(
            api.VideoGrants(
                room_join=True,
                room=room,
                # Host publishes camera+mic only; viewer is strictly
                # subscribe-only and can never publish a track.
                # can_publish_sources is omitted (None) for viewers,
                # matching LiveKit's documented subscribe-only token
                # shape; an empty list is not part of that shape.
                can_publish=is_host,
                can_publish_sources=(
                    ["camera", "microphone"] if is_host else None
                ),
                can_publish_data=is_host,
                can_subscribe=True,
                # Host keeps explicit ordinary-participant flags.
                # Viewer grant is deliberately the exact minimal
                # subscribe-only shape from LiveKit docs:
                # roomJoin, room, canSubscribe=true,
                # canPublish=false, canPublishData=false, and no
                # canPublishSources/hidden/recorder fields at all.
                # Buyer still cannot publish camera, mic, screen,
                # or data; removing every nonessential viewer field
                # eliminates grant-shape variables after a field
                # 401 on viewer joins while host joins worked.
                hidden=False if is_host else None,
                recorder=False if is_host else None,
            )
        )
    )
    return token.to_jwt()


def livekit_server_url() -> str:
    url = _clean_env("LIVEKIT_URL")
    if not url:
        raise RuntimeError("LIVEKIT_URL is required")
    if any(ch.isspace() for ch in url):
        raise RuntimeError(
            "LIVEKIT_URL contains whitespace; re-paste it in Railway "
            "with no spaces, quotes or line breaks"
        )
    parts = urlparse(url)
    scheme = parts.scheme.lower()
    # LiveKit Cloud shows both an https API URL and a wss server
    # URL for the same host. Clients need wss/ws; normalise an
    # https/http paste instead of handing the client a URL it
    # cannot signal over.
    if scheme == "https":
        scheme = "wss"
    elif scheme == "http":
        scheme = "ws"
    if scheme not in ("ws", "wss") or not parts.hostname:
        raise RuntimeError(
            "LIVEKIT_URL must look like wss://<project>.livekit.cloud "
            "(or ws://localhost:7880 locally)"
        )
    # Drop any trailing slash/path/query a dashboard copy may add;
    # the signalling endpoint is the bare host.
    return urlunparse((scheme, parts.netloc, "", "", "", ""))


def livekit_diagnostics() -> dict:
    """Safe config shape for /health: booleans + host TYPE only.
    Never returns the URL, key, or secret."""
    url = _clean_env("LIVEKIT_URL")
    key = _clean_env("LIVEKIT_API_KEY")
    secret = _clean_env("LIVEKIT_API_SECRET")
    configured = bool(url and key and secret)
    if not url:
        host_type = "missing"
    else:
        host = (urlparse(url).hostname or "").lower()
        if host in {"localhost", "127.0.0.1", "::1"} or host.startswith("192.168.") or host.startswith("10."):
            host_type = "localhost"
        elif host.endswith(".livekit.cloud"):
            host_type = "cloud"
        else:
            host_type = "other"
    # Shape-only validity: catches the paste artefacts that make
    # LiveKit reject tokens as "invalid token" (quotes are cleaned
    # automatically; internal whitespace / bad scheme are not).
    config_valid = configured
    config_error = None
    if not configured:
        config_error = "missing"
    elif any(ch.isspace() for ch in key + secret + url):
        config_valid = False
        config_error = "whitespace_in_value"
    elif urlparse(url).scheme.lower() not in ("ws", "wss", "http", "https"):
        config_valid = False
        config_error = "invalid_url_scheme"
    elif not urlparse(url).hostname:
        config_valid = False
        config_error = "invalid_url"
    return {
        "livekit_configured": configured,
        "livekit_host": host_type,
        "livekit_config_valid": config_valid,
        "livekit_config_error": config_error,
    }


def livekit_token_diagnostics(
    *, user_id: str, show_id: str, is_host: bool
) -> dict:
    """Safe shape returned beside a minted token so clients can
    show/copy diagnostics without decoding (or exposing) the JWT.
    Issuer prefix is only the first 3 chars — Cloud keys start
    "API", a local dev key reads "dev" — plus length. No key,
    secret, URL, or token."""
    api_key = _clean_env("LIVEKIT_API_KEY")
    diag = livekit_diagnostics()
    return {
        "livekit_host_type": diag["livekit_host"],
        "issuer_prefix": api_key[:3],
        "issuer_length": len(api_key),
        "identity_user_suffix": str(user_id)[-8:],
        "room_suffix": str(show_id)[-8:],
        "role": "host" if is_host else "viewer",
    }
