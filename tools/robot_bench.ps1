# Times the planner on a Systemcore: in Rust alone, then called from Java as a robot program does.
# ssh asks for the password three times. Everything goes in ~/myelin-bench on the robot; the robot program isn't touched.
#
#   tools/robot_bench.ps1 10.57.12.2          (on Linux, in PowerShell 7: pwsh tools/robot_bench.ps1 10.57.12.2)
param([Parameter(Mandatory)][string]$Robot, [string]$User = "systemcore", [string]$Wpilib)
$ErrorActionPreference = "Stop"
$windows = $env:OS -eq "Windows_NT"
if (-not $Wpilib) { $Wpilib = if ($windows) { "C:/Users/Public/wpilib/2027_alpha7" } else { "$HOME/wpilib/2027_alpha7" } }
$root = Split-Path $PSScriptRoot
$out = Join-Path $root "rust/target/robot-bench"

function Assert-Ok($what) { if ($LASTEXITCODE -ne 0) { throw "$what failed" } }

$env:CARGO_TARGET_AARCH64_UNKNOWN_LINUX_GNU_LINKER = "$Wpilib/systemcore/bin/aarch64-systemcore2027-linux-gnu-gcc$(if ($windows) { ".exe" })"
$env:JAVA_HOME = "$Wpilib/jdk"
cargo build --release --manifest-path "$root/rust/Cargo.toml" --target aarch64-unknown-linux-gnu --lib --example robot_bench
Assert-Ok "The Rust build (rustup target add aarch64-unknown-linux-gnu?)"
& "$root/lib/gradlew$(if ($windows) { ".bat" })" -p "$root/lib" jar -q
Assert-Ok "The Java build"

New-Item -ItemType Directory -Force $out | Out-Null
$bin = "$root/rust/target/aarch64-unknown-linux-gnu/release"
Copy-Item "$bin/examples/robot_bench", "$bin/libmyelin_core.so", "$root/lib/build/libs/pathcore.jar", "$root/fixtures/plan/field_2026.json" $out
Copy-Item "$root/bench/fields/match_*.json" $out
$java = "/usr/bin/java -XX:+UseZGC --enable-native-access=ALL-UNNAMED -Dmyelin.library=./libmyelin_core.so -cp pathcore.jar frc.team5712.path.tools.PlanCli field_2026.json -6.5 2 0 1 -2.5 90"
$run = @"
cd "`$(dirname "`$0")"
uname -m; nproc; uptime
chmod +x robot_bench
echo '== match-like drives, Rust'
./robot_bench match_*.json 2>/dev/null
echo '== one drive, planned from Java: the first, then 2,000 more'
$java
"@
[IO.File]::WriteAllText("$out/run.sh", $run.Replace("`r", "") + "`n")

Push-Location $out
try {
    ssh "$User@$Robot" "mkdir -p myelin-bench"
    Assert-Ok "ssh"
    scp robot_bench libmyelin_core.so pathcore.jar field_2026.json match_2023.json match_2024.json match_2025.json match_2026.json run.sh "$User@${Robot}:myelin-bench/"
    Assert-Ok "scp"
    ssh "$User@$Robot" "sh myelin-bench/run.sh" | Tee-Object results.txt
    Assert-Ok "The run"
} finally { Pop-Location }
Write-Host "Saved to $out/results.txt"
