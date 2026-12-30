#Requires -Version 5.1
# Tests db/module1.sql and db/module2*.sql in throwaway databases, run by a role that is NOT a
# superuser, as on Supabase:
#   new      an empty project (module1.sql pasted as one query)
#   upgrade  the four earlier files (tests/legacy) with data in them
#   module2  all three scripts, twice: access, rules, items, values, the log, code races
#   rerun    committed data, then the scripts again, alone and in order
#   carry    a used Module 1 database: carry-over, down, up again
Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'

$ScriptDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$Module1 = Join-Path (Split-Path -Parent $ScriptDir) 'module1.sql'
$Rules = Join-Path (Split-Path -Parent $ScriptDir) 'module1_rules.sql'
$Legacy = Join-Path $ScriptDir 'legacy'
$Module2 = Join-Path (Split-Path -Parent $ScriptDir) 'module2.sql'
$CarryOver = Join-Path (Split-Path -Parent $ScriptDir) 'module2_carry_over.sql'
$Down = Join-Path (Split-Path -Parent $ScriptDir) 'module2_down.sql'

$PgUser = if ($env:PGUSER) { $env:PGUSER } else { 'postgres' }
$PgHost = if ($env:PGHOST) { $env:PGHOST } else { 'localhost' }
$PgPort = if ($env:PGPORT) { $env:PGPORT } else { '5432' }
if ($PgHost -notin @('localhost', '127.0.0.1', '::1')) {
    throw "These tests only run against a local PostgreSQL, not '$PgHost'"
}
$NewDb = "acadiq_db_tests_${PID}_new"
$UpgradeDb = "acadiq_db_tests_${PID}_upgrade"
$Module2Db = "acadiq_db_tests_${PID}_module2"
$RerunDb = "acadiq_db_tests_${PID}_rerun"
$CarryDb = "acadiq_db_tests_${PID}_carry"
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

# Module 2 checks report every failure and go on; the run fails at the end.
$script:Failed = @()
function Invoke-Check {
    param([string]$Database, [string]$File, [string[]]$Variables = @())
    $arguments = @()
    foreach ($variable in $Variables) { $arguments += @('-v', $variable) }
    $arguments += @('-f', (Join-Path $ScriptDir $File))
    try { Invoke-Psql -Database $Database -Arguments $arguments -Label "${Database}: $File $Variables" }
    catch { $script:Failed += "$File $Variables"; Write-Host "   FAILED: $File $Variables" }
}
function Invoke-Scripts {
    param([string]$Database, [string]$Note)
    Invoke-Migration $Database $Module1 $Note -AsDeployer
    Invoke-Migration $Database $Rules $Note -AsDeployer
    Invoke-Migration $Database $Module2 $Note -AsDeployer
}
function New-Module1 {
    param([string]$Database)
    New-Project $Database
    Invoke-Paste $Database
    Invoke-Migration $Database $Rules -AsDeployer
}
function Test-Module2 {
    New-Module1 $Module2Db
    Invoke-Migration $Module2Db $Module2 -AsDeployer
    Invoke-Scripts $Module2Db '(all again)'
    Invoke-Check $Module2Db '11_module2_access.sql'
    Invoke-Check $Module2Db '12_module2_rules.sql'
    Invoke-Check $Module2Db '13_module2_entries.sql'
    Invoke-Check $Module2Db '16_module2_values.sql'
    Invoke-Check $Module2Db '17_module2_changes.sql'
    # Commits data, so it runs last in this database.
    Invoke-Check $Module2Db '18_module2_code_race.sql'
}
function Test-Rerun {
    New-Module1 $RerunDb
    Invoke-Migration $RerunDb $Module2 -AsDeployer
    Invoke-Test $RerunDb '14_module2_rerun_seed.sql'
    Invoke-Migration $RerunDb $Module1 '(alone, after module2)' -AsDeployer
    Invoke-Check $RerunDb '14_module2_rerun_check.sql' 'after=module1.sql alone'
    Invoke-Migration $RerunDb $Rules -AsDeployer
    Invoke-Check $RerunDb '14_module2_rerun_check.sql' 'after=module1.sql and rules'
    Invoke-Migration $RerunDb $Module2 '(alone)' -AsDeployer
    Invoke-Check $RerunDb '14_module2_rerun_check.sql' 'after=module2.sql alone'
    Invoke-Scripts $RerunDb '(all again)'
    Invoke-Check $RerunDb '14_module2_rerun_check.sql' 'after=all three'

    # A DICTIONARY item has values here, so the reversal must stop and change nothing.
    $refused = $false
    try { Invoke-Migration $RerunDb $Down '(must refuse)' -AsDeployer } catch { $refused = $true }
    if (-not $refused) { $script:Failed += 'module2_down.sql ran although a DICTIONARY item has entries'; Write-Host '   FAILED: down did not refuse' }
    Invoke-Check $RerunDb '14_module2_rerun_check.sql' 'after=refused down'
}
function Test-CarryOver {
    New-Module1 $CarryDb
    Invoke-Test $CarryDb '15_module2_carry_seed.sql'
    Invoke-Migration $CarryDb $Module2 -AsDeployer
    Invoke-Migration $CarryDb $CarryOver -AsDeployer
    Invoke-Check $CarryDb '15_module2_carry_check.sql' 'stage=first run'
    Invoke-Scripts $CarryDb '(all again)'
    Invoke-Migration $CarryDb $CarryOver '(again)' -AsDeployer
    Invoke-Check $CarryDb '15_module2_carry_check.sql' 'stage=second run'
    Invoke-Test $CarryDb '15_module2_use.sql'
    Invoke-Migration $CarryDb $Down -AsDeployer
    Invoke-Check $CarryDb '15_module2_down_check.sql'
    Invoke-Migration $CarryDb $Module2 '(up again)' -AsDeployer
    Invoke-Migration $CarryDb $CarryOver '(up again)' -AsDeployer
    Invoke-Check $CarryDb '15_module2_carry_check.sql' 'stage=up again'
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

    foreach ($part in 'Test-Module2', 'Test-Rerun', 'Test-CarryOver') {
        try { & $part }
        catch { $script:Failed += "${part}: $_"; Write-Host "   FAILED: ${part}: $_" }
    }
    if ($script:Failed.Count -gt 0) {
        throw ("Module 2 tests failed:`n  " + ($script:Failed -join "`n  "))
    }

    Write-Host ("ALL DB CONTRACT TESTS PASSED ({0:n1} s)." -f $Timer.Elapsed.TotalSeconds)
}
finally {
    # NOTICEs go to stderr, which Windows PowerShell would turn into an error here.
    $ErrorActionPreference = 'Continue'
    & $PsqlExe -h $PgHost -p $PgPort -U $PgUser -d postgres -X -q `
        -c "SET client_min_messages = error" `
        -c "DROP DATABASE IF EXISTS $NewDb WITH (FORCE)" `
        -c "DROP DATABASE IF EXISTS $UpgradeDb WITH (FORCE)" `
        -c "DROP DATABASE IF EXISTS $Module2Db WITH (FORCE)" `
        -c "DROP DATABASE IF EXISTS $RerunDb WITH (FORCE)" `
        -c "DROP DATABASE IF EXISTS $CarryDb WITH (FORCE)" `
        -c "DROP ROLE IF EXISTS $Deployer"
}
