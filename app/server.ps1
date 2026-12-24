# Small web server for this folder only. It can be reached only from this computer.
param([switch]$NoBrowser)
$root = [IO.Path]::GetFullPath($PSScriptRoot)
$types = @{ '.html' = 'text/html; charset=utf-8'; '.js' = 'text/javascript; charset=utf-8'; '.css' = 'text/css; charset=utf-8'; '.wasm' = 'application/wasm'; '.zip' = 'application/zip'; '.woff2' = 'font/woff2'; '.png' = 'image/png'; '.webmanifest' = 'application/manifest+json' }
$version = [regex]::Match([IO.File]::ReadAllText((Join-Path $root 'index.html')), 'name="singalong-version" content="\d+"').Value

# Recordings belong to the address http://localhost:8123, so use the Singalong that is already there
try { $page = (Invoke-WebRequest -Uri 'http://localhost:8123/' -UseBasicParsing -TimeoutSec 2).Content } catch { $page = '' }
if ($page -match '<title>Singalong</title>') {
  if (-not $page.Contains($version)) { Write-Host 'An older Singalong is still running. Close its window, then start this one again.'; exit 1 }
  Write-Host 'Singalong is already running.'
  if (-not $NoBrowser) { Start-Process 'http://localhost:8123/' }
  exit 0
}

$http = $null
foreach ($port in 8123..8130) {
  $try = New-Object System.Net.HttpListener
  $try.Prefixes.Add("http://localhost:$port/")
  try { $try.Start(); $http = $try; break } catch { }
}
if (-not $http) { Write-Host 'Could not start: ports 8123 to 8130 are all in use.'; exit 1 }
$url = "http://localhost:$port/"
Write-Host "Singalong is running at $url"
Write-Host 'Keep this window open while you sing. Close it when you are done.'
if (-not $NoBrowser) { Start-Process $url }
while ($http.IsListening) {
  $c = $http.GetContext()
  try {
    $name = $c.Request.Url.AbsolutePath.TrimStart('/')
    if ($name -eq '') { $name = 'index.html' }
    $type = $types[[IO.Path]::GetExtension($name)]
    $file = Join-Path $root $name
    if ($type -and $name -notmatch '[\\/:]' -and (Test-Path -LiteralPath $file -PathType Leaf)) {
      $bytes = [IO.File]::ReadAllBytes($file)
      $c.Response.ContentType = $type
      $c.Response.Headers.Add('Cache-Control', 'no-cache')
      $c.Response.OutputStream.Write($bytes, 0, $bytes.Length)
    } else { $c.Response.StatusCode = 404 }
  } catch { } finally { try { $c.Response.Close() } catch { } }
}
