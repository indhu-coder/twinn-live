# Secret-safe settlement diagnostic for twinn.live (read-only).
# Run from the backend folder:
#   cd D:\Twinn.live\whatnot-commercial\backend
#   powershell -ExecutionPolicy Bypass -File ..\check-settlement.ps1
# Prints NO secret values: only presence, lengths, ports, process counts,
# and the public demo-show item statuses. Paste the full output to Pepper.

Write-Host "=== twinn.live settlement check ==="

# --- .env shape (names/lengths only, never values, except the
#     non-secret PAYMENTS_DEMO_MODE true/false flag) ---
$envPath = Join-Path (Get-Location) ".env"
if (-not (Test-Path $envPath)) {
    Write-Host "[FAIL] No .env in current folder. Run this from the backend folder."
} else {
    $lines = Get-Content $envPath
    $demoMode = $lines | Where-Object { $_ -match '^\s*PAYMENTS_DEMO_MODE\s*=' }
    if (-not $demoMode) {
        Write-Host "[FAIL] PAYMENTS_DEMO_MODE is NOT set in backend .env."
        Write-Host "       Demo settlement will fail capturing the placeholder payment."
        Write-Host "       Add PAYMENTS_DEMO_MODE=true, then RESTART Celery Worker."
    } elseif ($demoMode[-1] -match '=\s*true\s*$') {
        Write-Host "[OK]   PAYMENTS_DEMO_MODE=true (last occurrence wins)"
        if ($demoMode.Count -gt 1) {
            Write-Host "[WARN] PAYMENTS_DEMO_MODE appears $($demoMode.Count) times; keep only one line."
        }
    } else {
        Write-Host "[FAIL] PAYMENTS_DEMO_MODE is set but not 'true'."
        Write-Host "       Set PAYMENTS_DEMO_MODE=true for the demo, then RESTART Celery Worker."
    }
    $jwt = $lines | Where-Object { $_ -match '^\s*JWT_SECRET\s*=' }
    Write-Host ("[INFO] JWT_SECRET lines: {0}" -f @($jwt).Count)
    $dbLine = $lines | Where-Object { $_ -match '^\s*DATABASE_URL\s*=' } | Select-Object -Last 1
    if ($dbLine -match '@[^:/]+:(\d+)/') {
        Write-Host ("[INFO] DATABASE_URL port: {0} (MySQL should be 3306)" -f $Matches[1])
    } else {
        Write-Host "[WARN] DATABASE_URL not found or port not parseable."
    }
}

# --- Ports ---
foreach ($port in 3306, 6379, 7880, 8000, 8081) {
    $conn = Get-NetTCPConnection -State Listen -LocalPort $port -ErrorAction SilentlyContinue |
        Select-Object -First 1
    if ($conn) {
        Write-Host ("[OK]   Port {0} listening (PID {1})" -f $port, $conn.OwningProcess)
    } else {
        Write-Host ("[FAIL] Port {0} NOT listening" -f $port)
    }
}

# --- Celery processes ---
$celery = Get-CimInstance Win32_Process -Filter "Name LIKE 'python%'" -ErrorAction SilentlyContinue |
    Where-Object { $_.CommandLine -match 'celery' }
$workers = @($celery | Where-Object { $_.CommandLine -match '\bworker\b' })
$beats = @($celery | Where-Object { $_.CommandLine -match '\bbeat\b' })
Write-Host ("[INFO] Celery Worker processes: {0}" -f $workers.Count)
Write-Host ("[INFO] Celery Beat processes:   {0}" -f $beats.Count)
if ($workers.Count -eq 0) {
    Write-Host "[FAIL] No Celery Worker: settlement tasks will queue forever."
    Write-Host "       Start it in the backend folder: celery -A app.celery_app worker --loglevel=info --pool=solo"
}
if ($beats.Count -eq 0) {
    Write-Host "[WARN] No Celery Beat: timer-expiry dispatch relies on End show / Retry settlement enqueue."
    Write-Host "       Start it in the backend folder: celery -A app.celery_app beat --loglevel=info"
}

# --- Live demo-show truth from the API (public endpoint, no secrets) ---
try {
    $show = Invoke-RestMethod -Uri "http://localhost:8000/api/shows/demo-show" -TimeoutSec 5
    Write-Host ("[INFO] Demo show status: {0}" -f $show.status)
    foreach ($item in $show.items) {
        Write-Host ("[ITEM] {0} | status={1} settlement={2} winner={3} amount={4}" -f `
            $item.title, $item.status, $item.settlement_status, `
            $item.winner_name, $item.final_price)
    }
    $pending = @($show.items | Where-Object { $_.settlement_status -in @('pending', 'failed') })
    if ($pending.Count -gt 0) {
        Write-Host "[FAIL] Settlement pending/failed above. In Seller Studio tap Retry settlement,"
        Write-Host "       then watch the Celery Worker window for the settle_auction result."
    }
} catch {
    Write-Host "[FAIL] Could not read http://localhost:8000/api/shows/demo-show ($($_.Exception.Message))"
    Write-Host "       Is FastAPI running with the latest code? Restart it after unzipping fixes."
}

Write-Host ""
Write-Host "Also check the Celery Worker window for lines like:"
Write-Host "  'Permanent settlement failure'  -> demo mode/payment issue; fix .env, restart Worker, Retry settlement"
Write-Host "  'Connection refused'            -> MySQL/Redis down or wrong DATABASE_URL port"
Write-Host "  settle_auction succeeded        -> order should now be in Post-show orders"
