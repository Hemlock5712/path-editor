# Times the planners on a Systemcore: builds the Rust ones, copies them over and runs them with Java's old planner.
# ssh asks for the password three times. Everything goes in ~/myelin-bench on the robot; the robot program isn't touched.
#
#   tools/robot_bench.ps1 10.57.12.2
param([Parameter(Mandatory)][string]$Robot, [string]$User = "systemcore", [string]$Wpilib = "C:/Users/Public/wpilib/2027_alpha7")
$ErrorActionPreference = "Stop"
$root = Split-Path $PSScriptRoot
$out = Join-Path $root "rust/target/robot-bench"

function Assert-Ok($what) { if ($LASTEXITCODE -ne 0) { throw "$what failed" } }

$env:CARGO_TARGET_AARCH64_UNKNOWN_LINUX_GNU_LINKER = "$Wpilib/systemcore/bin/aarch64-systemcore2027-linux-gnu-gcc.exe"
$env:JAVA_HOME = "$Wpilib/jdk"
cargo build --release --manifest-path "$root/rust/Cargo.toml" --target aarch64-unknown-linux-gnu --example robot_bench --example plan_bench
Assert-Ok "The Rust build (rustup target add aarch64-unknown-linux-gnu?)"
& "$root/lib/gradlew.bat" -p "$root/lib" jar -q
Assert-Ok "The Java build"

New-Item -ItemType Directory -Force $out | Out-Null
$bin = "$root/rust/target/aarch64-unknown-linux-gnu/release/examples"
Copy-Item "$bin/robot_bench", "$bin/plan_bench", "$root/lib/build/libs/pathcore.jar", "$root/fixtures/plan/field_2026.json" $out
Copy-Item "$root/bench/fields/match_*.json" $out
$java = "/usr/bin/java -XX:+UseZGC -cp pathcore.jar frc.team5712.path.tools.PlanBench field_2026.json"
$run = @"
cd "`$(dirname "`$0")"
uname -m; nproc; uptime
chmod +x robot_bench plan_bench
echo '== match-like drives, Rust, old and new planner'
./robot_bench match_*.json 2>/dev/null
echo '== random plans, old planner: Rust, then Java warm, then Java just started'
./plan_bench field_2026.json
$java
$java 100 80
"@
[IO.File]::WriteAllText("$out/run.sh", $run.Replace("`r", "") + "`n")

Push-Location $out
try {
    ssh "$User@$Robot" "mkdir -p myelin-bench"
    Assert-Ok "ssh"
    scp robot_bench plan_bench pathcore.jar field_2026.json match_2023.json match_2024.json match_2025.json match_2026.json run.sh "$User@${Robot}:myelin-bench/"
    Assert-Ok "scp"
    ssh "$User@$Robot" "sh myelin-bench/run.sh" | Tee-Object results.txt
    Assert-Ok "The run"
} finally { Pop-Location }
Write-Host "Saved to $out/results.txt"
