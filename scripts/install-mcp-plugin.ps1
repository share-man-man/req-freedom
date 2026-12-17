param(
  [switch]$Local,
  [string]$LocalDir = "",
  [string]$Clients = "",
  [string]$Ref = "main"
)

$ErrorActionPreference = "Stop"

$RepoOwner = if ($env:REQ_FREEDOM_REPO_OWNER) { $env:REQ_FREEDOM_REPO_OWNER } else { "share-man-man" }
$RepoName = if ($env:REQ_FREEDOM_REPO_NAME) { $env:REQ_FREEDOM_REPO_NAME } else { "req-freedom" }
$InstallRoot = Join-Path $HOME ".req-freedom\plugin"

if (-not (Get-Command node -ErrorAction SilentlyContinue)) {
  throw "Node.js (>= 22) is required to run ReqFreedom MCP server."
}

$NodeMajor = [int](node -p "process.versions.node.split('.')[0]")
if ($NodeMajor -lt 22) {
  throw "Node.js >= 22 is required (detected $(node -v))."
}

$TempDir = Join-Path ([System.IO.Path]::GetTempPath()) ("req-freedom-install-" + [Guid]::NewGuid().ToString("N"))
New-Item -ItemType Directory -Path $TempDir -Force | Out-Null

try {
  if ($Local) {
    if ($LocalDir) {
      $SourceDir = $LocalDir
    } elseif (Test-Path ".\plugins\req-freedom\server\req-freedom-mcp.mjs") {
      $SourceDir = (Resolve-Path ".\plugins\req-freedom").Path
    } else {
      throw "Local plugins\req-freedom\server\req-freedom-mcp.mjs not found. Run 'pnpm build' first."
    }
  } else {
    $ZipUrl = "https://github.com/$RepoOwner/$RepoName/archive/refs/heads/$Ref.zip"
    $ZipPath = Join-Path $TempDir "repo.zip"
    Write-Host "Downloading ReqFreedom plugin bundle from $ZipUrl ..."
    Invoke-WebRequest -Uri $ZipUrl -OutFile $ZipPath
    Expand-Archive -Path $ZipPath -DestinationPath $TempDir -Force
    $Found = Get-ChildItem -Path $TempDir -Directory -Recurse | Where-Object {
      $_.FullName -like "*\plugins\req-freedom" -and (Test-Path (Join-Path $_.FullName "server\req-freedom-mcp.mjs"))
    } | Select-Object -First 1
    if (-not $Found) {
      throw "plugins\req-freedom\server\req-freedom-mcp.mjs missing in downloaded archive."
    }
    $SourceDir = $Found.FullName
  }

  New-Item -ItemType Directory -Path (Split-Path $InstallRoot -Parent) -Force | Out-Null
  if (Test-Path $InstallRoot) { Remove-Item -Path $InstallRoot -Recurse -Force }
  Copy-Item -Path $SourceDir -Destination $InstallRoot -Recurse -Force

  $ServerAbsPath = Join-Path $InstallRoot "server\req-freedom-mcp.mjs"

  function Write-AbsoluteMcpConfigs([string]$TargetDir) {
    $ConfigObj = @{
      mcpServers = @{
        "req-freedom" = @{
          command = "node"
          args = @($ServerAbsPath)
        }
      }
    }
    $Json = ($ConfigObj | ConvertTo-Json -Depth 5) + "`n"
    Set-Content -Path (Join-Path $TargetDir "mcp_config.json") -Value $Json -Encoding UTF8
    Set-Content -Path (Join-Path $TargetDir ".mcp.json") -Value $Json -Encoding UTF8
  }

  Write-AbsoluteMcpConfigs $InstallRoot

  $ClientList = if ($Clients) { $Clients.Split(",") | ForEach-Object { $_.Trim().ToLower() } } else { @() }
  function Should-InstallClient([string]$Name) {
    if ($ClientList.Count -gt 0) { return $ClientList -contains $Name }
    switch ($Name) {
      "antigravity" { return Test-Path (Join-Path $HOME ".gemini\config") }
      "codex" { return (Test-Path (Join-Path $HOME ".agents")) -or (Test-Path (Join-Path $HOME ".codex")) -or [bool](Get-Command codex -ErrorAction SilentlyContinue) }
      "claude" { return (Test-Path (Join-Path $HOME ".claude")) -or [bool](Get-Command claude -ErrorAction SilentlyContinue) }
      default { return $false }
    }
  }

  $Synced = @()

  if (Should-InstallClient "antigravity") {
    $AgyDir = Join-Path $HOME ".gemini\config\plugins\req-freedom"
    New-Item -ItemType Directory -Path (Split-Path $AgyDir -Parent) -Force | Out-Null
    if (Test-Path $AgyDir) { Remove-Item -Path $AgyDir -Recurse -Force }
    Copy-Item -Path $InstallRoot -Destination $AgyDir -Recurse -Force
    Write-AbsoluteMcpConfigs $AgyDir
    $Synced += "antigravity"
    Write-Host "  [OK] Installed Antigravity plugin -> $AgyDir"
  }

  if (Should-InstallClient "codex") {
    $CodexRoot = Join-Path $HOME ".agents\plugins"
    $CodexDir = Join-Path $CodexRoot "req-freedom"
    New-Item -ItemType Directory -Path $CodexRoot -Force | Out-Null
    if (Test-Path $CodexDir) { Remove-Item -Path $CodexDir -Recurse -Force }
    Copy-Item -Path $InstallRoot -Destination $CodexDir -Recurse -Force
    Write-AbsoluteMcpConfigs $CodexDir
    $MarketPath = Join-Path $CodexRoot "marketplace.json"
    node -e '
      const fs = require("node:fs");
      const marketPath = process.argv[1];
      let data = { name: "local-plugins", interface: { displayName: "Local Plugins" }, plugins: [] };
      try {
        const parsed = JSON.parse(fs.readFileSync(marketPath, "utf8"));
        if (parsed && typeof parsed === "object" && Array.isArray(parsed.plugins)) data = parsed;
      } catch {}
      const entry = {
        name: "req-freedom",
        source: { source: "local", path: "./req-freedom" },
        policy: { installation: "AVAILABLE", authentication: "ON_INSTALL" },
        category: "Developer Tools",
      };
      const idx = data.plugins.findIndex((item) => item && item.name === "req-freedom");
      if (idx >= 0) data.plugins[idx] = entry;
      else data.plugins.push(entry);
      fs.writeFileSync(marketPath, JSON.stringify(data, null, 2) + "\n", "utf8");
    ' $MarketPath
    $Synced += "codex"
    Write-Host "  [OK] Installed Codex plugin -> $CodexDir"
  }

  if (Should-InstallClient "claude") {
    $ClaudeDir = Join-Path $HOME ".claude\plugins\req-freedom"
    New-Item -ItemType Directory -Path (Split-Path $ClaudeDir -Parent) -Force | Out-Null
    if (Test-Path $ClaudeDir) { Remove-Item -Path $ClaudeDir -Recurse -Force }
    Copy-Item -Path $InstallRoot -Destination $ClaudeDir -Recurse -Force
    Write-AbsoluteMcpConfigs $ClaudeDir
    $Synced += "claude"
    Write-Host "  [OK] Installed Claude Code plugin files -> $ClaudeDir"
  }

  $Token = (node $ServerAbsPath token).Trim()

  Write-Host ""
  Write-Host "============================================================"
  Write-Host " ReqFreedom MCP Plugin installed successfully!"
  Write-Host "============================================================"
  Write-Host "Server bundle : $ServerAbsPath"
  Write-Host "Bridge config : $(Join-Path $HOME '.req-freedom\bridge.json')"
  Write-Host "Clients synced: $(if ($Synced.Count -gt 0) { $Synced -join ', ' } else { '(none auto-detected)' })"
  Write-Host ""
  Write-Host "Next steps in Chrome:"
  Write-Host "  1. Open ReqFreedom Options -> click 'MCP' in the top header"
  Write-Host "  2. Toggle 'Enable local MCP WebSocket bridge' ON"
  Write-Host "  3. Paste this pairing token into the extension:"
  Write-Host ""
  Write-Host "     $Token"
  Write-Host ""
} finally {
  Remove-Item -Path $TempDir -Recurse -Force -ErrorAction SilentlyContinue
}
