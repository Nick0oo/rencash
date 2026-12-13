param([switch]$Stop)

$ErrorActionPreference = 'Stop'
$repo = Split-Path -Parent $PSScriptRoot
$pilot = if ($env:RENCASH_PILOT_HOME) { $env:RENCASH_PILOT_HOME } else { Join-Path $env:LOCALAPPDATA 'RencashPilot' }
$pilot = [IO.Path]::GetFullPath($pilot)
if ($pilot -eq $repo -or $pilot.StartsWith($repo + [IO.Path]::DirectorySeparatorChar, [StringComparison]::OrdinalIgnoreCase)) {
    throw 'Keep the pilot data directory outside the Git checkout.'
}
$lockFile = Join-Path $pilot 'pilot.lock'
$stopFile = Join-Path $pilot 'stop.request'

function Enter-PilotLock {
    try { [IO.File]::Open($lockFile, 'OpenOrCreate', 'ReadWrite', 'None') }
    catch [IO.IOException] { $null }
}

if ($Stop) {
    if (-not (Test-Path -LiteralPath $lockFile)) { Write-Host 'Rencash pilot is stopped.'; return }
    $lock = Enter-PilotLock
    if ($lock) { $lock.Dispose(); Write-Host 'Rencash pilot is stopped.'; return }
    [IO.File]::WriteAllText($stopFile, '')
    for ($second = 0; $second -lt 60; $second++) {
        Start-Sleep -Seconds 1
        $lock = Enter-PilotLock
        if ($lock) { $lock.Dispose(); Write-Host 'Rencash pilot is stopped.'; return }
    }
    throw 'The pilot is still stopping. Check its terminal for progress.'
}

function Invoke-Required {
    param([string]$Executable, [string[]]$Arguments)
    & $Executable @Arguments
    if ($LASTEXITCODE -ne 0) { throw "Failed to run $Executable. Exit code $LASTEXITCODE." }
}

function Wait-Pilot {
    param([int]$Seconds, [scriptblock]$Probe)
    $deadline = [DateTime]::UtcNow.AddSeconds($Seconds)
    while ([DateTime]::UtcNow -lt $deadline) {
        if (Test-Path -LiteralPath $stopFile) { throw [OperationCanceledException]::new('Pilot stop requested.') }
        $result = & $Probe
        if ($result) { return $result }
        Start-Sleep -Milliseconds 500
    }
}

function Start-PilotProcess {
    param([string]$Name, [string]$Executable, [string[]]$Arguments)
    $stdout = Join-Path $pilot "$Name.stdout.log"
    $stderr = Join-Path $pilot "$Name.stderr.log"
    $quoted = $Arguments | ForEach-Object { '"' + $_ + '"' }
    $process = Start-Process -FilePath $Executable -ArgumentList $quoted -WorkingDirectory $repo `
        -WindowStyle Hidden -RedirectStandardOutput $stdout -RedirectStandardError $stderr -PassThru
    $children.Add($process)
    return $process
}

function Get-TunnelOrigin {
    param([string]$Name, [int]$Port)
    for ($attempt = 1; $attempt -le 3; $attempt++) {
        $tunnel = Start-PilotProcess $Name $cloudflared @('tunnel', '--no-autoupdate', '--url', "http://127.0.0.1:$Port")
        $log = Join-Path $pilot "$Name.stderr.log"
        $origin = Wait-Pilot 25 {
            $output = Get-Content -LiteralPath $log -Raw -ErrorAction SilentlyContinue
            if ($tunnel.HasExited) { return 'exited' }
            if ($output -match 'Registered tunnel connection' -and $output -match 'https://[a-z0-9-]+\.trycloudflare\.com') { return $Matches[0] }
        }
        $allocated = $origin -and $origin -ne 'exited'
        if ($allocated) {
            # Local DNS resolvers may cache the initial negative lookup for over a minute.
            $reachable = Wait-Pilot 150 {
                try {
                    Invoke-WebRequest -UseBasicParsing -Method Head -Uri $origin -TimeoutSec 5 | Out-Null
                    $true
                } catch {
                    # A healthy tunnel returns 502 until the local server starts.
                    if ($_.Exception.Response -and [int]$_.Exception.Response.StatusCode -eq 502) { $true }
                }
            }
            if ($reachable) { return $origin }
        }
        if (-not $tunnel.HasExited) { Stop-Process -InputObject $tunnel; $tunnel.WaitForExit() }
        [void]$children.Remove($tunnel)
        $tunnel.Dispose()
        if ($allocated) { break }
        Start-Sleep -Seconds (5 * $attempt)
    }
    Write-Warning "Cloudflare could not open the tunnel. See $log. Trying localhost.run."
}

function Get-LocalhostRunOrigin {
    param([int]$Port)
    $ssh = Get-Command ssh.exe -CommandType Application | Select-Object -First 1
    $knownHosts = (Join-Path $pilot 'localhost-run.known_hosts').Replace('\', '/')
    $sshConfig = Join-Path $pilot 'localhost-run.ssh_config'
    # ED25519 key checked against the fingerprint published at https://localhost.run/docs/security.
    [IO.File]::WriteAllText($knownHosts, "localhost.run ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAILVqOuSMnyeGDVO1lG6EaG5In/dXABCchhmHKkuRU2s9`n")
    [IO.File]::WriteAllText($sshConfig, @"
Host localhost.run
    User nokey
    BatchMode yes
    StrictHostKeyChecking yes
    HostKeyAlgorithms ssh-ed25519
    UserKnownHostsFile "$knownHosts"
    GlobalKnownHostsFile none
    IdentitiesOnly yes
    AddressFamily inet
    ConnectTimeout 12
    ExitOnForwardFailure yes
    ServerAliveInterval 30
"@)
    $tunnel = Start-PilotProcess 'localhost-run' $ssh.Source @('-F', $sshConfig, '-T', '-R', "80:127.0.0.1:$Port", 'localhost.run')
    $log = Join-Path $pilot 'localhost-run.stdout.log'
    $origin = Wait-Pilot 30 {
        if ($tunnel.HasExited) { throw "The localhost.run tunnel stopped. See $(Join-Path $pilot 'localhost-run.stderr.log')." }
        $output = Get-Content -LiteralPath $log -Raw -ErrorAction SilentlyContinue
        if ($output -match 'tunneled with tls termination,\s+(https://[a-z0-9-]+(?:\.[a-z0-9-]+)*\.(?:lhr\.life|lhr\.rocks))(?=\s|$)') { return $Matches[1] }
    }
    if (-not $origin) { throw "localhost.run did not allocate an HTTPS URL. See $log." }
    return $origin
}

function New-PilotSecret {
    $bytes = [byte[]]::new(32)
    $rng = [Security.Cryptography.RandomNumberGenerator]::Create()
    try { $rng.GetBytes($bytes) } finally { $rng.Dispose() }
    return ([BitConverter]::ToString($bytes) -replace '-', '').ToLowerInvariant()
}

function Get-PgTools {
    $psql = Get-Command psql.exe -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1
    if ($psql) { return Split-Path -Parent $psql.Source }
    throw 'PostgreSQL 17 command-line tools must be on PATH (psql, pg_ctl, initdb and createdb).'
}

function Get-Cloudflared {
    $installed = Get-Command cloudflared.exe -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1
    if ($installed) { return $installed.Source }
    if ($env:PROCESSOR_ARCHITECTURE -ne 'AMD64') { throw 'Install cloudflared for this architecture and add it to PATH.' }
    $binary = Join-Path $pilot 'cloudflared.exe'
    if (Test-Path -LiteralPath $binary) { return $binary }
    $download = "$binary.download"
    $release = 'https://github.com/cloudflare/cloudflared/releases/download/2026.12.0/cloudflared-windows-amd64.exe'
    $checksum = 'D0E5EA55D46D0D28E5B55029F5A960B08751594634EB75E43652AEEB0082BCBA'
    try {
        Invoke-WebRequest -UseBasicParsing -Uri $release -OutFile $download -TimeoutSec 120
        if ((Get-FileHash -Algorithm SHA256 -LiteralPath $download).Hash -ne $checksum) { throw 'Unexpected cloudflared checksum.' }
        Move-Item -LiteralPath $download -Destination $binary
    } finally {
        if (Test-Path -LiteralPath $download) { Remove-Item -LiteralPath $download }
    }
    return $binary
}

function Test-Endpoint {
    param([string]$Uri, [hashtable]$Headers = @{})
    try { Invoke-WebRequest -UseBasicParsing -Uri $Uri -Headers $Headers -TimeoutSec 5 }
    catch { $null }
}

New-Item -ItemType Directory -Force -Path $pilot | Out-Null
$lock = Enter-PilotLock
if (-not $lock) { throw 'The Rencash pilot is already running. Run pnpm pilot:stop first.' }
$children = [Collections.Generic.List[Diagnostics.Process]]::new()
$databaseStarted = $false
$database = Join-Path $pilot 'postgres'
$settings = Join-Path $pilot 'runtime.env'
$bootstrap = Join-Path $pilot 'schema.ready'
$webDirectory = Join-Path $pilot 'web'
$dbPort = 55449
$apiPort = 8787
$expoPort = 8081

Push-Location -LiteralPath $repo
try {
    if (Test-Path -LiteralPath $stopFile) { Remove-Item -LiteralPath $stopFile }
    $pgTools = Get-PgTools
    $pgCtl = Join-Path $pgTools 'pg_ctl.exe'
    $node = (Get-Command node.exe -CommandType Application | Select-Object -First 1).Source
    $nodeMajor = & $node -p "process.versions.node.split('.')[0]"
    if ([int]$nodeMajor -lt 24) { throw 'This pilot requires Node.js 24 or later.' }

    $config = @{}
    if (Test-Path -LiteralPath $settings) {
        foreach ($line in Get-Content -LiteralPath $settings) {
            if ($line -match '^([A-Z_]+)=(.*)$') { $config[$Matches[1]] = $Matches[2] }
        }
    }
    if (-not $config.DATABASE_OWNER_URL) {
        if (Test-Path -LiteralPath (Join-Path $database 'PG_VERSION')) { throw 'The existing pilot database needs its original runtime.env.' }
        $ownerPassword = New-PilotSecret
        $runtimePassword = New-PilotSecret
        $config.DATABASE_OWNER_URL = "postgresql://rencash_owner:${ownerPassword}@127.0.0.1:$dbPort/rencash_pilot"
        $config.DATABASE_URL = "postgresql://rencash_pilot_runtime:${runtimePassword}@127.0.0.1:$dbPort/rencash_pilot"
        $config.AUTH_SECRET = New-PilotSecret
        $config.VAULT_KEY_HEX = New-PilotSecret
        $initialSettings = $config.GetEnumerator() | ForEach-Object { "$($_.Key)=$($_.Value)" }
        Set-Content -LiteralPath $settings -Value $initialSettings -Encoding ascii
    }

    Write-Host 'Instalando dependencias y exportando la app web...'
    Invoke-Required pnpm @('install', '--frozen-lockfile')
    Invoke-Required npm @('ci', '--prefix', 'services/pilot-api', '--no-audit', '--no-fund')
    $expoCli = Join-Path $repo 'node_modules/expo/bin/cli'
    $env:EXPO_PUBLIC_RENCASH_API_ORIGIN = ''
    Invoke-Required $node @($expoCli, 'export', '--platform', 'web', '--max-workers', '2', '--output-dir', $webDirectory)

    $ownerUrl = [Uri]$config.DATABASE_OWNER_URL
    foreach ($dbUrl in @($ownerUrl, [Uri]$config.DATABASE_URL)) {
        if ($dbUrl.Host -ne '127.0.0.1' -or $dbUrl.Port -ne $dbPort -or $dbUrl.AbsolutePath -ne '/rencash_pilot') {
            throw 'The pilot database must use its dedicated local PostgreSQL cluster.'
        }
    }
    $ownerPassword = [Uri]::UnescapeDataString($ownerUrl.UserInfo.Split(':', 2)[1])
    if (-not (Test-Path -LiteralPath (Join-Path $database 'PG_VERSION'))) {
        $passwordFile = Join-Path $pilot 'pg-init-password'
        try {
            Set-Content -LiteralPath $passwordFile -Value $ownerPassword -Encoding ascii
            Invoke-Required (Join-Path $pgTools 'initdb.exe') @('-D', $database, '-U', 'rencash_owner', '-A', 'scram-sha-256', "--pwfile=$passwordFile", '--no-locale', '--encoding=UTF8')
        } finally { Remove-Item -LiteralPath $passwordFile -ErrorAction SilentlyContinue }
    }
    & $pgCtl status -D $database | Out-Null
    if ($LASTEXITCODE -ne 0) {
        $databaseStarted = $true
        Invoke-Required $pgCtl @('start', '-D', $database, '-l', (Join-Path $pilot 'postgres.log'), '-o', "-p $dbPort -h 127.0.0.1", '-w', '-t', '20')
    }

    if (Get-NetTCPConnection -State Listen -LocalPort $apiPort, $expoPort -ErrorAction SilentlyContinue) {
        throw "Ports $apiPort and $expoPort must be free before opening the tunnels."
    }
    $config.RENCASH_ORIGIN = $null
    if ($env:RENCASH_TUNNEL -ne 'localhost.run') {
        $cloudflared = Get-Cloudflared
        Write-Host 'Abriendo el tunel HTTPS de Cloudflare...'
        $config.RENCASH_ORIGIN = Get-TunnelOrigin 'cloudflare-app' $apiPort
    }
    if (-not $config.RENCASH_ORIGIN) { $config.RENCASH_ORIGIN = Get-LocalhostRunOrigin $apiPort }
    $config.PORT = $apiPort
    $config.EXPO_WEB_DIR = $webDirectory
    $config.EXPO_METRO_PORT = $expoPort
    $startSettings = $config.GetEnumerator() | ForEach-Object { "$($_.Key)=$($_.Value)" }
    [IO.File]::WriteAllLines($settings, [string[]]$startSettings)
    foreach ($key in @('DATABASE_OWNER_URL', 'DATABASE_URL', 'AUTH_SECRET', 'VAULT_KEY_HEX', 'RENCASH_ORIGIN', 'PORT', 'EXPO_WEB_DIR', 'EXPO_METRO_PORT')) {
        [Environment]::SetEnvironmentVariable($key, [string]$config[$key], 'Process')
    }

    if (-not (Test-Path -LiteralPath $bootstrap) -and -not (Test-Path -LiteralPath (Join-Path $pilot 'bootstrap-out.json'))) {
        $env:PGPASSWORD = $ownerPassword
        try {
            $psql = Join-Path $pgTools 'psql.exe'
            $exists = & $psql -X -w -qAt -h 127.0.0.1 -p $dbPort -U rencash_owner -d postgres -c "SELECT 1 FROM pg_database WHERE datname = 'rencash_pilot'"
            if ($LASTEXITCODE -ne 0) { throw 'Could not query the dedicated PostgreSQL cluster.' }
            if ($exists -ne '1') { Invoke-Required (Join-Path $pgTools 'createdb.exe') @('-w', '-h', '127.0.0.1', '-p', $dbPort, '-U', 'rencash_owner', 'rencash_pilot') }
        } finally { Remove-Item Env:PGPASSWORD -ErrorAction SilentlyContinue }
        Invoke-Required $node @("--env-file=$settings", 'services/pilot-api/src/bootstrap.mjs')
        New-Item -Path $bootstrap -ItemType File | Out-Null
    }
    Invoke-Required $node @("--env-file=$settings", 'services/pilot-api/src/migrate.mjs')

    $api = Start-PilotProcess 'api' $node @("--env-file=$settings", 'services/pilot-api/src/launch.mjs')
    $web = Wait-Pilot 45 {
        if ($api.HasExited) { throw "Pilot API stopped. See $(Join-Path $pilot 'api.stderr.log')." }
        $response = Test-Endpoint "$($config.RENCASH_ORIGIN)/healthz"
        if ($response -and $response.StatusCode -eq 200 -and $response.Content -eq '{"status":"ok"}') {
            Test-Endpoint "$($config.RENCASH_ORIGIN)/ingresar"
        }
    }
    if (-not $web -or $web.StatusCode -ne 200) { throw 'The public Rencash web page did not become ready.' }

    $expoOrigin = $config.RENCASH_ORIGIN
    $env:EXPO_PUBLIC_RENCASH_API_ORIGIN = $config.RENCASH_ORIGIN
    $env:EXPO_PACKAGER_PROXY_URL = $expoOrigin
    $env:CI = '1'
    $metro = Start-PilotProcess 'expo' $node @($expoCli, 'start', '--go', '--localhost', '--max-workers', '2', '--port', $expoPort)
    $expo = Wait-Pilot 45 {
        if ($metro.HasExited) { throw "Expo stopped. See $(Join-Path $pilot 'expo.stderr.log')." }
        $response = Test-Endpoint "$expoOrigin/_expo/open?platform=android&runtime=expo"
        if ($response -and $response.StatusCode -eq 200) { $response.Content | ConvertFrom-Json }
    }
    $expoLink = [Uri]$expo.url
    if ($expoLink.Scheme -ne 'exps' -or $expoLink.Authority -ne ([Uri]$expoOrigin).Authority) { throw 'Expo Go did not return the HTTPS tunnel link.' }

    $webUrl = "$($config.RENCASH_ORIGIN)/ingresar"
    Invoke-Required npx @('--yes', 'qrcode@1.5.4', '-w', '520', '-o', (Join-Path $pilot 'Rencash-Expo-Go.png'), $expo.url)
    Invoke-Required npx @('--yes', 'qrcode@1.5.4', '-w', '520', '-o', (Join-Path $pilot 'Rencash-Web.png'), $webUrl)
    Write-Host "Navegador: $webUrl"
    Write-Host "Expo Go: $($expo.url)"
    Write-Host "QR: $pilot\Rencash-Expo-Go.png y $pilot\Rencash-Web.png"
    Write-Host "Servidor para la app instalada: $($config.RENCASH_ORIGIN)"
    Write-Host 'Rencash listo. Para apagarlo, usa Ctrl+C o pnpm pilot:stop desde otra terminal.'

    while (-not (Test-Path -LiteralPath $stopFile)) {
        if (@($children | Where-Object HasExited).Count) {
            throw "A pilot service stopped. See the logs in $pilot."
        }
        Start-Sleep -Seconds 1
    }
} catch [OperationCanceledException] {
    Write-Host 'Apagando Rencash...'
} finally {
    foreach ($child in $children) {
        if (-not $child.HasExited) { Stop-Process -InputObject $child -ErrorAction SilentlyContinue; [void]$child.WaitForExit(3000) }
        $child.Dispose()
    }
    if ($databaseStarted) {
        & $pgCtl status -D $database | Out-Null
        if ($LASTEXITCODE -eq 0) { & $pgCtl stop -D $database -m fast -w -t 20 | Out-Null }
    }
    Remove-Item -LiteralPath $stopFile -ErrorAction SilentlyContinue
    $lock.Dispose()
    Pop-Location
}
