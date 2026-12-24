#Requires -Version 5.1
# Runs db/0001..0004 and their contract tests in three throwaway databases:
#   full  0001 (reset on), 0001, 0002 (sample data on), 0002, 0003 x2, 0004 x2, 0002 again
#   live  0001 only + data (the live project), then 0003 x2, 0001 + 0003 again, 0002 x2, 0004 x2,
#         0002 again; every migration here runs as a role that is NOT a superuser, as on Supabase
#   paste 0001 + data, then db/module1_run_in_supabase.sql as one query, twice
Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'

$ScriptDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$DbDir = Split-Path -Parent $ScriptDir
$M1 = Join-Path $DbDir '0001_module1_supabase.sql'
$M2 = Join-Path $DbDir '0002_module1_overview.sql'
$M3 = Join-Path $DbDir '0003_module1_access.sql'
$M4 = Join-Path $DbDir '0004_module1_ownership.sql'

$PgUser = if ($env:PGUSER) { $env:PGUSER } else { 'postgres' }
$PgHost = if ($env:PGHOST) { $env:PGHOST } else { 'localhost' }
$Combined = Join-Path $DbDir 'module1_run_in_supabase.sql'
$PgPort = if ($env:PGPORT) { $env:PGPORT } else { '5432' }
if ($PgHost -notin @('localhost', '127.0.0.1', '::1')) {
    throw "These tests only run against a local PostgreSQL, not '$PgHost'"
}
$FullDb = "acadiq_db_tests_$PID"
$LiveDb = "acadiq_db_tests_${PID}_live"
$PasteDb = "acadiq_db_tests_${PID}_paste"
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

# 0001 plus data, owned by the deployer: the state of the live project.
function New-LiveState {
    param([string]$Database)
    Invoke-Psql -Database postgres -Arguments @('-c', "CREATE DATABASE $Database OWNER $Deployer")
    Invoke-Test $Database '01_stub_auth.sql'
    Invoke-Psql -Database $Database -Arguments @('-c', "GRANT SELECT, REFERENCES ON auth.users TO $Deployer")
    Invoke-Migration $Database $M1 -AsDeployer
    Invoke-Psql -Database $Database -Arguments @(
        '-c', "ALTER DEFAULT PRIVILEGES FOR ROLE $Deployer IN SCHEMA public GRANT ALL ON TABLES TO anon, authenticated",
        '-c', "ALTER DEFAULT PRIVILEGES FOR ROLE $Deployer IN SCHEMA public GRANT ALL ON FUNCTIONS TO anon, authenticated")
    Invoke-Test $Database 'live_state_seed.sql'
}

# Writes a copy of a migration with a flag turned on. Fails if the file does not ship with it off.
function New-FlaggedCopy {
    param([string]$Path, [string]$Flag, [string]$Target)
    $sql = [System.IO.File]::ReadAllText($Path)
    $copy = $sql -replace "$Flag\s+boolean\s*:=\s*false;", "$Flag boolean := true;"
    if ($copy -eq $sql) {
        throw "$Flag must be false in $Path"
    }
    [System.IO.File]::WriteAllText($Target, $copy, [System.Text.UTF8Encoding]::new($false))
}
$M1Reset = Join-Path ([System.IO.Path]::GetTempPath()) "acadiq_0001_reset_$PID.sql"
$M2Sample = Join-Path ([System.IO.Path]::GetTempPath()) "acadiq_0002_sample_$PID.sql"
$FreshCombined = Join-Path ([System.IO.Path]::GetTempPath()) "acadiq_combined_$PID.sql"
$Timer = [System.Diagnostics.Stopwatch]::StartNew()

try {
    New-FlaggedCopy -Path $M1 -Flag 'v_do_reset' -Target $M1Reset
    New-FlaggedCopy -Path $M2 -Flag 'v_seed_sample_data' -Target $M2Sample
    foreach ($path in @($M1, $M2, $M3, $M4)) {
        if ([System.IO.File]::ReadAllText($path) -match '(?m)^\s*\\') {
            throw "psql meta-command in $path"
        }
    }

    & (Join-Path $DbDir 'build_supabase_file.ps1') -OutFile $FreshCombined
    if ([System.IO.File]::ReadAllText($FreshCombined) -cne [System.IO.File]::ReadAllText($Combined).Replace("`r`n", "`n")) {
        throw 'db/module1_run_in_supabase.sql is out of date: run db/build_supabase_file.ps1'
    }

    # --- full -----------------------------------------------------------------
    Invoke-Psql -Database postgres -Arguments @('-c', "CREATE DATABASE $FullDb")
    Invoke-Test $FullDb '01_stub_auth.sql'
    Invoke-Migration $FullDb $M1Reset '(reset on)'
    Invoke-Migration $FullDb $M1 '(again, reset off)'
    Invoke-Test $FullDb '02_rls_and_contracts.sql'
    Invoke-Migration $FullDb $M2Sample '(sample data on)'
    Invoke-Migration $FullDb $M2 '(again, sample data off)'
    Invoke-Test $FullDb '03_module1_overview_contracts.sql'
    Invoke-Migration $FullDb $M3
    Invoke-Migration $FullDb $M3 '(again)'
    Invoke-Migration $FullDb $M4
    Invoke-Migration $FullDb $M4 '(again)'
    Invoke-Migration $FullDb $M2 '(after 0004)'
    Invoke-Test $FullDb '04_module1_access.sql'
    Invoke-Test $FullDb '05_module1_ownership.sql'

    # --- live -----------------------------------------------------------------
    # The deployer has what "postgres" has on Supabase, minus BYPASSRLS. Supabase also grants
    # every new table and function in public to the browser roles by default.
    Invoke-Psql -Database postgres -Arguments @(
        '-c', "CREATE ROLE $Deployer NOLOGIN NOSUPERUSER CREATEROLE NOBYPASSRLS")
    New-LiveState $LiveDb
    Invoke-Migration $LiveDb $M3 '(only 0001 is there)' -AsDeployer
    Invoke-Migration $LiveDb $M3 '(again)' -AsDeployer
    Invoke-Test $LiveDb 'live_state_check.sql'
    Invoke-Test $LiveDb '04_module1_access.sql'
    Invoke-Migration $LiveDb $M1 '(again)' -AsDeployer
    Invoke-Migration $LiveDb $M3 '(after 0001 again)' -AsDeployer
    Invoke-Migration $LiveDb $M2 '(sample data off)' -AsDeployer
    Invoke-Psql -Database $LiveDb -Arguments @('-c',
        "INSERT INTO public.submissions (submitted_by, framework_code, element_code, metric_label, metric_value, unit, reporting_period) SELECT id, 'NAAC', '9.9.9', 'Entered before 0004', '1', 'x', 'AY 2024-25' FROM public.users LIMIT 1")
    Invoke-Migration $LiveDb $M2 '(again)' -AsDeployer
    Invoke-Migration $LiveDb $M4 -AsDeployer
    Invoke-Migration $LiveDb $M4 '(again)' -AsDeployer
    Invoke-Migration $LiveDb $M2 '(after 0004)' -AsDeployer
    Invoke-Psql -Database $LiveDb -Label "${LiveDb}: no superuser was needed" -Arguments @('-c',
        "SELECT t.ok(bool_and(pg_get_userbyid(relowner) = '$Deployer'), 'tables belong to the deployer') FROM pg_class WHERE relnamespace = 'public'::regnamespace AND relkind IN ('r', 'v')", '-t', '-A')
    Invoke-Test $LiveDb 'live_state_check.sql'
    Invoke-Test $LiveDb '04_module1_access.sql'
    Invoke-Test $LiveDb '05_module1_ownership.sql'
    Invoke-Test $LiveDb '06_module1_concurrency.sql'

    # --- paste ----------------------------------------------------------------
    New-LiveState $PasteDb
    Invoke-Psql -Database $PasteDb -Label "${PasteDb}: 07_single_paste.sql" -Arguments @(
        '-v', "FILE=$($Combined.Replace('\', '/'))", '-v', "DEPLOYER=$Deployer", '-f', (Join-Path $ScriptDir '07_single_paste.sql'))
    Invoke-Test $PasteDb 'live_state_check.sql'
    Invoke-Test $PasteDb '04_module1_access.sql'
    Invoke-Test $PasteDb '05_module1_ownership.sql'
    Invoke-Test $PasteDb '06_module1_concurrency.sql'

    Write-Host ("ALL DB CONTRACT TESTS PASSED ({0:n1} s)." -f $Timer.Elapsed.TotalSeconds)
}
finally {
    Remove-Item -Force $M1Reset, $M2Sample, $FreshCombined -ErrorAction SilentlyContinue
    # NOTICEs go to stderr, which Windows PowerShell would turn into an error here.
    $ErrorActionPreference = 'Continue'
    & $PsqlExe -h $PgHost -p $PgPort -U $PgUser -d postgres -X -q `
        -c "SET client_min_messages = error" `
        -c "DROP DATABASE IF EXISTS $FullDb WITH (FORCE)" `
        -c "DROP DATABASE IF EXISTS $LiveDb WITH (FORCE)" `
        -c "DROP DATABASE IF EXISTS $PasteDb WITH (FORCE)" `
        -c "DROP ROLE IF EXISTS $Deployer"
}
