[CmdletBinding()]
param(
    [ValidateSet('list', 'snapshot', 'capabilities', 'remove')][string]$Action = 'list',
    [string]$PrinterName = '',
    [string]$Document = ''
)

$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false)

function Get-Printers {
    $default = $null
    try { $default = (Get-CimInstance -ClassName Win32_Printer -Filter 'Default = TRUE' | Select-Object -First 1).Name } catch {}
    @(Get-CimInstance -ClassName Win32_Printer | ForEach-Object {
        [ordered]@{
            name = $_.Name
            driver = $_.DriverName
            port = $_.PortName
            isDefault = ($_.Name -eq $default)
            workOffline = [bool]$_.WorkOffline
            printerStatus = [int]$_.PrinterStatus
            extendedPrinterStatus = [int]$_.ExtendedPrinterStatus
            detectedErrorState = [int]$_.DetectedErrorState
            extendedDetectedErrorState = [int]$_.ExtendedDetectedErrorState
            network = [bool]$_.Network
        }
    })
}

function Get-KodakJobs([string]$Printer) {
    @(Get-CimInstance -ClassName Win32_PrintJob | Where-Object {
        $index = $_.Name.LastIndexOf(',')
        $index -gt 0 -and $_.Name.Substring(0, $index) -eq $Printer -and $_.Document -like 'Kodak *'
    } | ForEach-Object {
        [ordered]@{
            id = [int]$_.JobId
            document = $_.Document
            statusMask = [int]$_.StatusMask
            status = [string]$_.JobStatus
            totalPages = [int]$_.TotalPages
            pagesPrinted = [int]$_.PagesPrinted
        }
    })
}

switch ($Action) {
    'list' {
        ConvertTo-Json -InputObject (Get-Printers) -Compress -Depth 3
    }
    'snapshot' {
        $printer = Get-Printers | Where-Object { $_.name -eq $PrinterName } | Select-Object -First 1
        # An empty pipeline result serializes as {} in Windows PowerShell 5.1, so make it an explicit null.
        if (-not $printer) { $printer = $null }
        $jobs = @(if ($printer) { Get-KodakJobs $PrinterName })
        ConvertTo-Json -InputObject ([ordered]@{ printer = $printer; jobs = $jobs }) -Compress -Depth 4
    }
    'capabilities' {
        Add-Type -AssemblyName System.Drawing
        $settings = [Drawing.Printing.PrinterSettings]::new()
        $settings.PrinterName = $PrinterName
        if (-not $settings.IsValid) { [Console]::Error.WriteLine('PRINTER_NOT_FOUND'); exit 2 }
        $papers = @($settings.PaperSizes | ForEach-Object { [ordered]@{ name = $_.PaperName; kind = $_.Kind.ToString(); width = $_.Width; height = $_.Height } })
        $resolutions = @($settings.PrinterResolutions | ForEach-Object { [ordered]@{ kind = $_.Kind.ToString(); x = $_.X; y = $_.Y } })
        ConvertTo-Json -InputObject ([ordered]@{
            name = $settings.PrinterName; supportsColor = $settings.SupportsColor; landscapeAngle = $settings.LandscapeAngle
            defaultPaper = $settings.DefaultPageSettings.PaperSize.PaperName; papers = $papers; resolutions = $resolutions
        }) -Compress -Depth 4
    }
    'remove' {
        if (-not $Document) { exit 2 }
        $removed = 0
        Get-CimInstance -ClassName Win32_PrintJob | Where-Object {
            $index = $_.Name.LastIndexOf(',')
            $index -gt 0 -and $_.Name.Substring(0, $index) -eq $PrinterName -and $_.Document -eq $Document
        } | ForEach-Object { Remove-CimInstance -InputObject $_; $removed += 1 }
        ConvertTo-Json -InputObject ([ordered]@{ removed = $removed }) -Compress
    }
}
