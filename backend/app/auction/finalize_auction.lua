local status = redis.call("HGET", KEYS[1], "status")
if status == "ENDED" then
    return {
        0,
        redis.call("HGET", KEYS[1], "highest_bidder_id") or "",
        redis.call("HGET", KEYS[1], "current_price_cents") or "0",
        redis.call("HGET", KEYS[1], "pinned_item_id") or "",
        redis.call("HGET", KEYS[1], "pinned_item") or "",
        redis.call("HGET", KEYS[1], "pinned_item_image_url") or "",
        redis.call("HGET", KEYS[1], "show_id") or "",
        redis.call("HGET", KEYS[1], "end_time_ms") or ""
    }
end
if status ~= "LIVE" then
    return {1, "", "0"}
end

local redis_time = redis.call("TIME")
local server_now_ms = (tonumber(redis_time[1]) * 1000) + math.floor(tonumber(redis_time[2]) / 1000)
local end_time_ms = tonumber(redis.call("HGET", KEYS[1], "end_time_ms"))
if not end_time_ms then
    return {1, "", "0"}
end
if server_now_ms < end_time_ms then
    redis.call("ZADD", KEYS[2], end_time_ms, ARGV[1])
    return {2, "", tostring(end_time_ms)}
end

redis.call("HSET", KEYS[1], "status", "ENDED")
return {
    0,
    redis.call("HGET", KEYS[1], "highest_bidder_id") or "",
    redis.call("HGET", KEYS[1], "current_price_cents") or "0",
    redis.call("HGET", KEYS[1], "pinned_item_id") or "",
    redis.call("HGET", KEYS[1], "pinned_item") or "",
    redis.call("HGET", KEYS[1], "pinned_item_image_url") or "",
    redis.call("HGET", KEYS[1], "show_id") or "",
    redis.call("HGET", KEYS[1], "end_time_ms") or ""
}
