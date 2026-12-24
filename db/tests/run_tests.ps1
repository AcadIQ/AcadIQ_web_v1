#Requires -Version 5.1
Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'

$ScriptDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$RepoRoot = Resolve-Path (Join-Path $ScriptDir '..\..')
$MigrationPath = Join-Path $RepoRoot 'db\0001_module1_supabase.sql'
$Migration2Path = Join-Path $RepoRoot 'db\0002_module1_overview.sql'
$StubAuthPath = Join-Path $ScriptDir '01_stub_auth.sql'
$ContractsTestPath = Join-Path $ScriptDir '02_rls_and_contracts.sql'
$Module1TestPath = Join-Path $ScriptDir '03_module1_overview_contracts.sql'

$PgUser = if ($env:PGUSER) { $env:PGUSER } else { 'postgres' }
$PgHost = if ($env:PGHOST) { $env:PGHOST } else { 'localhost' }
$PgPort = if ($env:PGPORT) { $env:PGPORT } else { '5432' }
$ScratchDb = "acadiq_db_tests_$PID"

$PsqlDefault = 'C:\Program Files\PostgreSQL\18\bin\psql.exe'
if (Test-Path $PsqlDefault) {
    $PsqlExe = $PsqlDefault
} else {
    $cmd = Get-Command psql -ErrorAction SilentlyContinue
    if (-not $cmd) {
        throw "psql executable not found at $PsqlDefault or on PATH"
    }
    $PsqlExe = $cmd.Source
}

function Invoke-PsqlFile {
    param(
        [string]$Database,
        [string]$FilePath
    )
    & $PsqlExe -h $PgHost -p $PgPort -U $PgUser -d $Database -v ON_ERROR_STOP=1 -X -q -f $FilePath
    if ($LASTEXITCODE -ne 0) {
        throw "psql failed with exit code $LASTEXITCODE on $FilePath"
    }
}

$IdempotentSqlPath = Join-Path ([System.IO.Path]::GetTempPath()) "acadiq_idempotent_$PID.sql"
$Idempotent2SqlPath = Join-Path ([System.IO.Path]::GetTempPath()) "acadiq_idempotent_m1_$PID.sql"

try {
    Write-Host "Creating scratch database $ScratchDb..."
    & $PsqlExe -h $PgHost -p $PgPort -U $PgUser -d postgres -v ON_ERROR_STOP=1 -X -q -c "CREATE DATABASE $ScratchDb;"
    if ($LASTEXITCODE -ne 0) {
        throw "Failed to create scratch database $ScratchDb"
    }

    Write-Host "1/7 Running 01_stub_auth.sql..."
    Invoke-PsqlFile -Database $ScratchDb -FilePath $StubAuthPath

    Write-Host "2/7 Running 0001_module1_supabase.sql (Run 1: v_do_reset := true)..."
    Invoke-PsqlFile -Database $ScratchDb -FilePath $MigrationPath

    Write-Host "3/7 Running 0001_module1_supabase.sql (Run 2: v_do_reset := false, idempotency check)..."
    $migrationSql = Get-Content -Raw -Encoding UTF8 $MigrationPath
    $idempotentSql = $migrationSql -replace 'v_do_reset\s+boolean\s*:=\s*true;', 'v_do_reset boolean := false;'
    if ($idempotentSql -eq $migrationSql) {
        throw "Failed to toggle v_do_reset := false in migration copy"
    }
    [System.IO.File]::WriteAllText($IdempotentSqlPath, $idempotentSql, [System.Text.UTF8Encoding]::new($false))
    Invoke-PsqlFile -Database $ScratchDb -FilePath $IdempotentSqlPath

    Write-Host "4/7 Running 02_rls_and_contracts.sql..."
    Invoke-PsqlFile -Database $ScratchDb -FilePath $ContractsTestPath

    Write-Host "5/7 Running 0002_module1_overview.sql (Run 1: v_seed_sample_data := true)..."
    Invoke-PsqlFile -Database $ScratchDb -FilePath $Migration2Path

    Write-Host "6/7 Running 0002_module1_overview.sql (Run 2: v_seed_sample_data := false, idempotency check)..."
    $migration2Sql = Get-Content -Raw -Encoding UTF8 $Migration2Path
    $idempotent2Sql = $migration2Sql -replace 'v_seed_sample_data\s+boolean\s*:=\s*true;', 'v_seed_sample_data boolean := false;'
    if ($idempotent2Sql -eq $migration2Sql) {
        throw "Failed to toggle v_seed_sample_data := false in 0002 migration copy"
    }
    [System.IO.File]::WriteAllText($Idempotent2SqlPath, $idempotent2Sql, [System.Text.UTF8Encoding]::new($false))
    Invoke-PsqlFile -Database $ScratchDb -FilePath $Idempotent2SqlPath

    Write-Host "7/7 Running 03_module1_overview_contracts.sql..."
    Invoke-PsqlFile -Database $ScratchDb -FilePath $Module1TestPath

    Write-Host "ALL DB CONTRACT TESTS PASSED."
}
finally {
    if (Test-Path $IdempotentSqlPath) {
        Remove-Item -Force $IdempotentSqlPath -ErrorAction SilentlyContinue
    }
    if (Test-Path $Idempotent2SqlPath) {
        Remove-Item -Force $Idempotent2SqlPath -ErrorAction SilentlyContinue
    }
    Write-Host "Dropping scratch database $ScratchDb..."
    & $PsqlExe -h $PgHost -p $PgPort -U $PgUser -d postgres -X -q -c "DROP DATABASE IF EXISTS $ScratchDb WITH (FORCE);" 2>$null | Out-Null
}
