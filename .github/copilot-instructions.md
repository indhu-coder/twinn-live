# Project: Live Auction Marketplace (Commercial Production)

## Tech Stack
- Backend: Python 3.12, FastAPI, SQLAlchemy (async), Pydantic v2
- Real-Time State: Redis (Lua scripts for atomic bidding, Pub/Sub for WebSockets)
- Database: PostgreSQL 16 (strict ACID transactions for ledgers/orders)
- Video: LiveKit Server SDK (WebRTC)
- Payments: Razorpay Route / Stripe Connect (idempotency keys mandatory)
- Mobile/Web Frontend: React Native (Expo) + TypeScript
- Infrastructure: Docker Compose for local dev

## Non-Negotiable Engineering Rules
1. NEVER process live bids directly against PostgreSQL rows; all active auction timers and bid locks MUST run atomically in Redis via Lua scripts.
2. NEVER trust client timestamps; server UTC epoch milliseconds are the sole source of truth.
3. Every payment capture, refund, or escrow payout MUST use an idempotency key (`order_id + attempt`) to prevent double charges.
4. Always write `pytest` integration tests (including concurrency tests) before marking any backend module complete.
6. NEVER execute shell/PowerShell commands yourself. Only create and edit files directly, and list any terminal commands for the user to run manually.

