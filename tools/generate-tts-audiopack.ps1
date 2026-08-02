param(
    [string]$ProjectRoot = (Resolve-Path (Join-Path $PSScriptRoot "..")).Path,
    [string]$PythonExe = "C:/Users/snmur/AppData/Local/Programs/Python/Python313/python.exe",
    [string]$SpeechRate = "+10%"
)

Set-StrictMode -Version Latest
$ErrorActionPreference = "Stop"

function ConvertTo-Int32Wrap {
    param([long]$Value)
    $v = $Value -band 0xFFFFFFFFL
    if ($v -gt 0x7FFFFFFF) { $v = $v - 0x100000000 }
    return [int]$v
}

# Mirrors the JS hashString in LanceRusoTTS.js (32-bit wrapping arithmetic)
function Get-HashId {
    param([string]$InputText)
    [int]$hash = 0
    foreach ($ch in $InputText.ToCharArray()) {
        $code = [int][char]$ch
        $shifted = ConvertTo-Int32Wrap ([long]$hash * 32)
        $hash = ConvertTo-Int32Wrap ([long]$shifted - $hash + $code)
    }
    $abs = [math]::Abs([long]$hash)
    return "$abs"
}

function Get-NormalizedText {
    param([string]$Text)
    if ($null -eq $Text) { return "" }
    return (($Text -replace "\s+", " ").Trim())
}

function Get-SanitizedSpeaker {
    param([string]$Speaker)
    if ([string]::IsNullOrWhiteSpace($Speaker)) { return "Unknown" }
    return (($Speaker.Trim()) -replace "[^A-Za-z0-9_-]", "_")
}

function Get-MessagesFromCommandList {
    param($List)
    $messages = @()
    $i = 0
    while ($i -lt $List.Count) {
        $cmd = $List[$i]
        if ($cmd.code -eq 101) {
            $speaker = ""
            if ($cmd.parameters.Count -ge 5) {
                $speaker = [string]$cmd.parameters[4]
            }

            $parts = @()
            $j = $i + 1
            while ($j -lt $List.Count -and $List[$j].code -eq 401) {
                $parts += [string]$List[$j].parameters[0]
                $j++
            }

            $text = Get-NormalizedText ($parts -join " ")
            if (-not [string]::IsNullOrWhiteSpace($speaker) -and -not [string]::IsNullOrWhiteSpace($text)) {
                $messages += [pscustomobject]@{
                    Speaker = $speaker
                    Text = $text
                }
            }

            $i = $j
            continue
        }
        $i++
    }

    return $messages
}

if (-not (Test-Path $PythonExe)) {
    $fallback = Get-Command python -ErrorAction SilentlyContinue
    if ($fallback) { $PythonExe = $fallback.Source } else { throw "Python not found. Install Python and: pip install edge-tts" }
}
& $PythonExe -m edge_tts --version *> $null
if ($LASTEXITCODE -ne 0) {
    throw "edge-tts module not found in $PythonExe. Install with: `"$PythonExe`" -m pip install edge-tts"
}

$voicePool = @(
    "en-US-GuyNeural",
    "en-US-ChristopherNeural",
    "en-US-JennyNeural",
    "en-US-AriaNeural",
    "en-US-BrianNeural",
    "en-US-MichelleNeural",
    "en-US-EricNeural",
    "en-US-AvaNeural",
    "en-US-RogerNeural",
    "en-US-EmmaNeural",
    "en-US-SteffanNeural",
    "en-US-AndrewNeural"
)

$dataDir = Join-Path $ProjectRoot "data"
$audioRoot = Join-Path $ProjectRoot "audio\tts"
$voiceMapPath = Join-Path $dataDir "tts_voice_map.json"

if (-not (Test-Path $audioRoot)) {
    New-Item -ItemType Directory -Path $audioRoot | Out-Null
}

$voiceMap = @{}
if (Test-Path $voiceMapPath) {
    $existing = Get-Content -Raw -Encoding UTF8 $voiceMapPath | ConvertFrom-Json
    foreach ($p in $existing.PSObject.Properties) {
        $voiceMap[$p.Name] = [string]$p.Value
    }
}

$allMessages = @()
$mapFiles = Get-ChildItem -Path $dataDir -Filter "Map*.json" | Where-Object { $_.Name -match '^Map\d+\.json$' } | Sort-Object Name

foreach ($file in $mapFiles) {
    $json = Get-Content -Raw -Encoding UTF8 $file.FullName | ConvertFrom-Json
    if (-not ($json.PSObject.Properties.Name -contains 'events')) { continue }

    foreach ($evt in $json.events) {
        if ($null -eq $evt) { continue }
        foreach ($page in $evt.pages) {
            $allMessages += Get-MessagesFromCommandList -List $page.list
        }
    }
}

$commonEventsPath = Join-Path $dataDir "CommonEvents.json"
if (Test-Path $commonEventsPath) {
    $commonEvents = Get-Content -Raw -Encoding UTF8 $commonEventsPath | ConvertFrom-Json
    foreach ($evt in $commonEvents) {
        if ($null -eq $evt) { continue }
        if (-not ($evt.PSObject.Properties.Name -contains 'list')) { continue }
        $allMessages += Get-MessagesFromCommandList -List $evt.list
    }
}

$seen = @{}
$uniqueMessages = @()
foreach ($m in $allMessages) {
    $k = "$($m.Speaker)||$($m.Text)"
    if (-not $seen.ContainsKey($k)) {
        $seen[$k] = $true
        $uniqueMessages += $m
    }
}

$usedVoices = New-Object System.Collections.Generic.HashSet[string]
foreach ($pair in $voiceMap.GetEnumerator()) {
    [void]$usedVoices.Add($pair.Value)
}

foreach ($m in $uniqueMessages) {
    if (-not $voiceMap.ContainsKey($m.Speaker)) {
        $assigned = $null
        foreach ($candidate in $voicePool) {
            if (-not $usedVoices.Contains($candidate)) {
                $assigned = $candidate
                break
            }
        }
        if (-not $assigned) {
            $idx = ([int](Get-HashId -InputText $m.Speaker)) % $voicePool.Count
            $assigned = $voicePool[$idx]
        }
        $voiceMap[$m.Speaker] = $assigned
        [void]$usedVoices.Add($assigned)
    }
}

$voiceMapObject = [ordered]@{}
foreach ($k in ($voiceMap.Keys | Sort-Object)) {
    $voiceMapObject[$k] = $voiceMap[$k]
}
$voiceMapObject | ConvertTo-Json -Depth 5 | Set-Content -Path $voiceMapPath -Encoding utf8

$generated = 0
$skipped = 0

foreach ($m in $uniqueMessages) {
    $speakerDir = Join-Path $audioRoot (Get-SanitizedSpeaker -Speaker $m.Speaker)
    if (-not (Test-Path $speakerDir)) {
        New-Item -ItemType Directory -Path $speakerDir | Out-Null
    }

    $lineId = Get-HashId -InputText (Get-NormalizedText -Text $m.Text)
    $outFile = Join-Path $speakerDir ("$lineId.mp3")

    if ((Test-Path $outFile) -and ((Get-Item $outFile).Length -gt 0)) {
        $skipped++
        continue
    }

    $voice = $voiceMap[$m.Speaker]
    Write-Host "Generating [$($m.Speaker)] with $voice -> $(Split-Path $outFile -Leaf)"
    & $PythonExe -m edge_tts --voice $voice --rate $SpeechRate --text $m.Text --write-media $outFile
    if ($LASTEXITCODE -ne 0 -or -not (Test-Path $outFile) -or (Get-Item $outFile).Length -eq 0) {
        if (Test-Path $outFile) { Remove-Item $outFile }
        Write-Warning "Failed to generate clip for [$($m.Speaker)]: $($m.Text.Substring(0, [Math]::Min(40, $m.Text.Length)))..."
        continue
    }
    $generated++
}

Write-Host "Done. Generated: $generated | Skipped existing: $skipped | Total messages: $($uniqueMessages.Count)"
Write-Host "Voice map saved to: $voiceMapPath"
