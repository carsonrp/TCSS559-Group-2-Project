param(
    [string]$Namespace = "meetingloop",
    [string]$CalendarUrl = "",
    [string]$GcpRegion = ""
)

$ErrorActionPreference = "Continue"
$results = New-Object System.Collections.Generic.List[object]

function Add-Result {
    param([string]$Name, [bool]$Passed, [string]$Details)
    $results.Add([pscustomobject]@{
        Name = $Name
        Status = if ($Passed) { "PASS" } else { "FAIL" }
        Details = $Details
    })
}

Write-Output "Kubernetes Pods:"
& kubectl get pods --namespace $Namespace
$podsExitCode = $LASTEXITCODE
$podsJson = & kubectl get pods --namespace $Namespace --output json 2>$null
$podsJsonExitCode = $LASTEXITCODE
$pods = $null
if ($podsJsonExitCode -eq 0 -and $podsJson) {
    try { $pods = ($podsJson -join "`n") | ConvertFrom-Json } catch { $pods = $null }
}
$podsReady = $podsExitCode -eq 0 -and $null -ne $pods -and
    $pods.items.Count -gt 0 -and
    @($pods.items | Where-Object { $_.status.phase -ne "Running" }).Count -eq 0
Add-Result "Kubernetes Pods" $podsReady "All pods in namespace '$Namespace' are Running."

Write-Output "`nKubernetes Deployments:"
& kubectl get deployments --namespace $Namespace
$deploymentsExitCode = $LASTEXITCODE
$deploymentsJson = & kubectl get deployments --namespace $Namespace --output json 2>$null
$deploymentsJsonExitCode = $LASTEXITCODE
$deployments = $null
if ($deploymentsJsonExitCode -eq 0 -and $deploymentsJson) {
    try { $deployments = ($deploymentsJson -join "`n") | ConvertFrom-Json } catch { $deployments = $null }
}
$deploymentsReady = $deploymentsExitCode -eq 0 -and $null -ne $deployments -and
    $deployments.items.Count -gt 0 -and
    @($deployments.items | Where-Object {
        $desired = if ($null -ne $_.spec.replicas) { $_.spec.replicas } else { 1 }
        ($_.status.availableReplicas -as [int]) -lt $desired
    }).Count -eq 0
Add-Result "Kubernetes Deployments" $deploymentsReady "All deployments have their desired replicas available."

Write-Output "`nKubernetes Services:"
& kubectl get services --namespace $Namespace
$servicesExitCode = $LASTEXITCODE
$servicesJson = & kubectl get services --namespace $Namespace --output json 2>$null
$servicesJsonExitCode = $LASTEXITCODE
$services = $null
if ($servicesJsonExitCode -eq 0 -and $servicesJson) {
    try { $services = ($servicesJson -join "`n") | ConvertFrom-Json } catch { $services = $null }
}
$servicesReady = $servicesExitCode -eq 0 -and $null -ne $services -and $services.items.Count -gt 0
Add-Result "Kubernetes Services" $servicesReady "Kubernetes services were listed."

Write-Output "`nCloud Run Services:"
$gcloudArgs = @("run", "services", "list", "--format=json")
if ($GcpRegion) { $gcloudArgs += @("--region", $GcpRegion) }
$cloudRunJson = & gcloud @gcloudArgs 2>$null
$cloudRunExitCode = $LASTEXITCODE
$cloudRun = $null
if ($cloudRunExitCode -eq 0 -and $cloudRunJson) {
    try { $cloudRun = ($cloudRunJson -join "`n") | ConvertFrom-Json } catch { $cloudRun = $null }
}
$cloudRunService = $null
if ($null -ne $cloudRun) {
    $cloudRunService = $cloudRun | Where-Object {
        $_.metadata.name -eq "calendar-service" -or $_.name -eq "calendar-service"
    } | Select-Object -First 1
}
$cloudRunReady = $cloudRunExitCode -eq 0 -and $null -ne $cloudRunService
Add-Result "Cloud Run calendar-service" $cloudRunReady "Calendar Service appears in the Cloud Run service list."

if (-not $CalendarUrl -and $cloudRunReady) {
    $CalendarUrl = $cloudRunService.status.url
    if (-not $CalendarUrl) { $CalendarUrl = $cloudRunService.uri }
}

$healthTargets = @(
    @{ Name = "Monolith health"; Url = "http://localhost:3000/health" },
    @{ Name = "Calendar Service health"; Url = $(if ($CalendarUrl) { "$($CalendarUrl.TrimEnd('/'))/health" } else { "http://localhost:3010/health" }) },
    @{ Name = "Notification Service health"; Url = "http://localhost:3020/health" },
    @{ Name = "GraphQL Service health"; Url = "http://localhost:3030/health" },
    @{ Name = "AI Service health"; Url = "http://localhost:3040/health" }
)

foreach ($target in $healthTargets) {
    try {
        $response = Invoke-RestMethod -Uri $target.Url -Method Get -TimeoutSec 10
        $passed = $response.status -eq "ok"
        Add-Result $target.Name $passed "GET $($target.Url) returned status '$($response.status)'."
    } catch {
        Add-Result $target.Name $false "GET $($target.Url) failed: $($_.Exception.Message)"
    }
}

Write-Output "`nDeployment verification summary:"
$results | Format-Table -AutoSize
$failed = @($results | Where-Object { $_.Status -eq "FAIL" })
Write-Output ("PASS: {0}; FAIL: {1}" -f ($results.Count - $failed.Count), $failed.Count)
if ($failed.Count -gt 0) { exit 1 }
