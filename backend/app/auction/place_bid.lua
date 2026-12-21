local status = redis.call("HGET", KEYS[1], "status")
if not status or status ~= "LIVE" then
    return {1, "auction_not_live"}
end

local redis_time = redis.call("TIME")
local server_now_ms = (tonumber(redis_time[1]) * 1000) + math.floor(tonumber(redis_time[2]) / 1000)

local end_time_ms = tonumber(redis.call("HGET", KEYS[1], "end_time_ms"))
if not end_time_ms or server_now_ms >= end_time_ms then
    return {2, "auction_expired"}
end

local seller_id = redis.call("HGET", KEYS[1], "seller_id")
local bidder_id = ARGV[1]
if seller_id and seller_id == bidder_id then
    return {4, "seller_cannot_bid"}
end

-- ARGV[4]="0" in PAYMENTS_DEMO_MODE: no payment verification at all.
if ARGV[4] ~= "0" and redis.call("GET", KEYS[3]) ~= "1" then
    return {6, "verified_payment_method_required"}
end

local current_price = tonumber(redis.call("HGET", KEYS[1], "current_price_cents"))
local min_increment = tonumber(redis.call("HGET", KEYS[1], "min_increment_cents"))
local bid_amount = tonumber(ARGV[2])
if not current_price or not min_increment or not bid_amount then
    return {5, "invalid_auction_state"}
end

if bid_amount < (current_price + min_increment) then
    return {3, "bid_too_low"}
end

-- Fixed auction timer: a bid never extends, resets, or restarts the
-- countdown. end_time_ms stays exactly as configured when the item was
-- pinned, and the expiration entry below is re-asserted at that same
-- original time. (Anti-snipe extension intentionally removed: a bid at
-- 3s remaining previously jumped the countdown to 13s.)
redis.call("HSET", KEYS[1], "current_price_cents", bid_amount)
redis.call("HSET", KEYS[1], "highest_bidder_id", bidder_id)
redis.call("HSET", KEYS[1], "end_time_ms", end_time_ms)
redis.call("ZADD", KEYS[2], end_time_ms, ARGV[3])

return {0, "accepted", tostring(bid_amount), bidder_id, tostring(end_time_ms), tostring(server_now_ms), tostring(min_increment), redis.call("HGET", KEYS[1], "pinned_item_id") or ""}
