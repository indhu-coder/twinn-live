"""Safe public labels for auction winners.

A winner's display name is shown on sold item cards. When a user has no
display name we must never fall back to their full email address, so the
fallback is a masked label derived from the email local part.
"""


def safe_winner_name(
    display_name: str | None, email: str | None = None
) -> str | None:
    name = (display_name or "").strip()
    if name and "@" not in name:
        return name
    # Display name missing (or itself an email): mask the local part.
    candidate = name if "@" in name else (email or "").strip()
    local = candidate.split("@", 1)[0].strip()
    if local:
        return f"Buyer {local[0]}***"
    return "Buyer"
