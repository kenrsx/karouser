# Installs Karouser on Windows.
#   irm https://raw.githubusercontent.com/kenrsx/karouser/main/install.ps1 | iex
# or, inside a clone:  powershell -ExecutionPolicy Bypass -File install.ps1

# Wrapped in a function so `return` does not close the window it was pasted into.
function Install-Karouser {
  $ErrorActionPreference = 'Stop'
  $repo = 'https://github.com/kenrsx/karouser.git'
  $dir = if ($env:KAROUSER_DIR) { $env:KAROUSER_DIR } else { Join-Path $HOME '.karouser' }

  if (-not (Get-Command node -ErrorAction SilentlyContinue)) {
    Write-Error 'Node 24 or newer is needed: https://nodejs.org'
  }

  # Run from a clone: install that clone. Piped from the web: clone first.
  if ($PSScriptRoot -and (Test-Path (Join-Path $PSScriptRoot 'scripts/install.mjs'))) {
    $dir = $PSScriptRoot
  } else {
    if (-not (Get-Command git -ErrorAction SilentlyContinue)) {
      Write-Error 'Git is needed: https://git-scm.com'
    }
    if (Test-Path (Join-Path $dir '.git')) { git -C $dir pull --ff-only }
    else { git clone --depth 1 $repo $dir }
    if ($LASTEXITCODE -ne 0) { Write-Error 'Could not download Karouser' }
  }

  node (Join-Path $dir 'scripts/install.mjs')
  if ($LASTEXITCODE -ne 0) { return }

  # So it also works in this window, not only in new ones.
  $env:Path += ';' + (Join-Path $env:LOCALAPPDATA 'karouser\bin')
}

Install-Karouser
