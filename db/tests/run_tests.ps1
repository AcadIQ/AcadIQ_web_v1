#Requires -Version 5.1
# Tests db/module1.sql in two throwaway databases, always pasted as one query by a role that is
# NOT a superuser, as on Supabase:
#   new      an empty project
#   upgrade  the four earlier files (tests/legacy) with data in them
Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'

$ScriptDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$Module1 = Join-Path (Split-Path -Parent $ScriptDir) 'module1.sql'
$Rules = Join-Path (Split-Path -Parent $ScriptDir) 'module1_rules.sql'
$Legacy = Join-Path $ScriptDir 'legacy'

$PgUser = if ($env:PGUSER) { $env:PGUSER } else { 'postgres' }
$PgHost = if ($env:PGHOST) { $env:PGHOST } else { 'localhost' }
$PgPort = if ($env:PGPORT) { $env:PGPORT } else { '5432' }
if ($PgHost -notin @('localhost', '127.0.0.1', '::1')) {
    throw "These tests only run against a local PostgreSQL, not '$PgHost'"
}
$NewDb = "acadiq_db_tests_${PID}_new"
$UpgradeDb = "acadiq_db_tests_${PID}_upgrade"
$Deployer = "acadiq_db_tests_${PID}_deployer"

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

$script:Step = 0
function Invoke-Psql {
    param([string]$Database, [string[]]$Arguments, [string]$Label)
    if ($Label) {
        $script:Step++
        Write-Host ("{0,2} {1}" -f $script:Step, $Label)
    }
    & $PsqlExe -h $PgHost -p $PgPort -U $PgUser -d $Database -v ON_ERROR_STOP=1 -v "HOST=$PgHost" -v "PORT=$PgPort" -X -q @Arguments
    if ($LASTEXITCODE -ne 0) {
        throw "psql failed with exit code $LASTEXITCODE ($Label)"
    }
}
function Invoke-Test {
    param([string]$Database, [string]$File)
    Invoke-Psql -Database $Database -Arguments @('-f', (Join-Path $ScriptDir $File)) -Label "${Database}: $File"
}
function Invoke-Migration {
    param([string]$Database, [string]$Path, [string]$Note, [switch]$AsDeployer)
    $arguments = @()
    if ($AsDeployer) { $arguments += @('-c', "SET ROLE $Deployer") }
    $arguments += @('-f', $Path)
    Invoke-Psql -Database $Database -Arguments $arguments -Label "${Database}: $(Split-Path -Leaf $Path) $Note"
}

# An empty project as Supabase delivers it: browser roles get every new table in public by default.
function New-Project {
    param([string]$Database)
    Invoke-Psql -Database postgres -Arguments @('-c', "CREATE DATABASE $Database OWNER $Deployer")
    Invoke-Test $Database '01_stub_auth.sql'
    Invoke-Psql -Database $Database -Arguments @(
        '-c', "GRANT SELECT, REFERENCES, TRIGGER ON auth.users TO $Deployer",
        '-c', "ALTER DEFAULT PRIVILEGES FOR ROLE $Deployer IN SCHEMA public GRANT ALL ON TABLES TO anon, authenticated, service_role",
        '-c', "ALTER DEFAULT PRIVILEGES FOR ROLE $Deployer IN SCHEMA public GRANT ALL ON FUNCTIONS TO anon, authenticated, service_role")
}
function Invoke-Paste {
    param([string]$Database)
    Invoke-Psql -Database $Database -Label "${Database}: paste module1.sql" -Arguments @(
        '-v', "FILE=$($Module1.Replace('\', '/'))", '-v', "DEPLOYER=$Deployer", '-f', (Join-Path $ScriptDir 'run_paste.sql'))
}

$Timer = [System.Diagnostics.Stopwatch]::StartNew()
try {
    if ([System.IO.File]::ReadAllText($Module1) -match '(?m)^\s*\\') { throw "psql meta-command in $Module1" }
    Invoke-Psql -Database postgres -Arguments @('-c', "CREATE ROLE $Deployer NOLOGIN NOSUPERUSER CREATEROLE NOBYPASSRLS")

    New-Project $NewDb
    Invoke-Paste $NewDb
    Invoke-Migration $NewDb $Rules -AsDeployer
    Invoke-Migration $NewDb $Rules '(again)' -AsDeployer
    Invoke-Test $NewDb '02_users.sql'
    Invoke-Test $NewDb '03_data_items.sql'
    Invoke-Test $NewDb '04_concurrency.sql'

    New-Project $UpgradeDb
    foreach ($file in Get-ChildItem $Legacy -Filter '*.sql' | Sort-Object Name) {
        Invoke-Migration $UpgradeDb $file.FullName -AsDeployer
    }
    Invoke-Test $UpgradeDb '05_upgrade_seed.sql'
    Invoke-Paste $UpgradeDb
    Invoke-Migration $UpgradeDb $Rules -AsDeployer
    Invoke-Test $UpgradeDb '05_upgrade_check.sql'
    Invoke-Test $UpgradeDb '02_users.sql'
    Invoke-Test $UpgradeDb '03_data_items.sql'

    Write-Host ("ALL DB CONTRACT TESTS PASSED ({0:n1} s)." -f $Timer.Elapsed.TotalSeconds)
}
finally {
    # NOTICEs go to stderr, which Windows PowerShell would turn into an error here.
    $ErrorActionPreference = 'Continue'
    & $PsqlExe -h $PgHost -p $PgPort -U $PgUser -d postgres -X -q `
        -c "SET client_min_messages = error" `
        -c "DROP DATABASE IF EXISTS $NewDb WITH (FORCE)" `
        -c "DROP DATABASE IF EXISTS $UpgradeDb WITH (FORCE)" `
        -c "DROP ROLE IF EXISTS $Deployer"
}
