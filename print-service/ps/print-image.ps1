[CmdletBinding()]
param(
    [string]$ImagePath,
    [string]$PrinterName,
    [string]$JobName,
    [int]$Pages = 1,
    [string]$PaperName = '',
    [int]$PaperWidth = 400,
    [int]$PaperHeight = 600,
    [int]$PhotoWidth = 400,
    [int]$PhotoHeight = 600,
    [int]$Landscape = 0,
    [ValidateSet('draft', 'normal', 'high')][string]$Quality = 'high',
    [ValidateSet('fill', 'fit', 'actual')][string]$Fit = 'fill',
    [double]$OffsetX = 0,
    [double]$OffsetY = 0,
    [double]$ScalePercent = 100,
    [int]$ExpectWidth = 1200,
    [int]$ExpectHeight = 1800
)

# Prints one PNG through the installed Windows driver without any dialog.
# Units are hundredths of an inch, matching System.Drawing printing.
# Exit 0: the Windows spooler accepted the job.
# Exit 2: nothing reached the spooler, so a retry cannot duplicate output.
# Exit 3: printing started and then failed, so the spooler may hold part of the job.

$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false)
$printInvoked = $false
$document = $null
$image = $null
$attributes = $null

try {
    if ([string]::IsNullOrWhiteSpace($PrinterName) -or [string]::IsNullOrWhiteSpace($JobName) -or $Pages -lt 1 -or $Pages -gt 500) {
        throw 'Specify a printer, a job name and between 1 and 500 pages.'
    }
    if (-not [IO.File]::Exists($ImagePath)) { throw 'The print image is missing.' }

    Add-Type -AssemblyName System.Drawing
    $installed = [Drawing.Printing.PrinterSettings]::InstalledPrinters | Where-Object {
        [string]::Equals($_, $PrinterName, [StringComparison]::OrdinalIgnoreCase)
    } | Select-Object -First 1
    if (-not $installed) { throw "PRINTER_NOT_FOUND: The printer '$PrinterName' is not installed." }

    $document = [Drawing.Printing.PrintDocument]::new()
    $document.DocumentName = $JobName
    # StandardPrintController sends the job without the "Printing..." progress window or any dialog.
    $document.PrintController = [Drawing.Printing.StandardPrintController]::new()
    $document.OriginAtMargins = $false

    $printer = $document.PrinterSettings
    $printer.PrinterName = $installed
    if (-not $printer.IsValid) { throw "PRINTER_NOT_FOUND: Windows cannot use the printer '$PrinterName'." }
    $printer.PrintToFile = $false
    $printer.Copies = 1
    if ($printer.CanDuplex) { $printer.Duplex = [Drawing.Printing.Duplex]::Simplex }

    # Select the paper by exact driver name, or by matching physical size in either orientation.
    $paper = $null
    $paperSource = 'driver'
    if ($PaperName) {
        $paper = $printer.PaperSizes | Where-Object { [string]::Equals($_.PaperName, $PaperName, [StringComparison]::OrdinalIgnoreCase) } | Select-Object -First 1
        if (-not $paper) { throw "PAPER_UNAVAILABLE: The driver does not list the paper '$PaperName'." }
    } else {
        $candidates = @($printer.PaperSizes | Where-Object {
            ([Math]::Abs($_.Width - $PaperWidth) -le 6 -and [Math]::Abs($_.Height - $PaperHeight) -le 6) -or
            ([Math]::Abs($_.Width - $PaperHeight) -le 6 -and [Math]::Abs($_.Height - $PaperWidth) -le 6)
        })
        if ($Fit -eq 'fill') {
            $paper = $candidates | Where-Object { $_.PaperName -match 'borderless' } | Select-Object -First 1
        }
        if (-not $paper) { $paper = $candidates | Where-Object { $_.PaperName -notmatch 'borderless' } | Select-Object -First 1 }
        if (-not $paper) { $paper = $candidates | Select-Object -First 1 }
        if (-not $paper) {
            # The driver may still accept a user-defined size. Verify the result on the actual printer.
            $paper = [Drawing.Printing.PaperSize]::new('Kodak custom', $PaperWidth, $PaperHeight)
            $paperSource = 'custom'
        }
    }

    $page = $printer.DefaultPageSettings
    $page.PaperSize = $paper
    $page.Landscape = [bool]$Landscape
    $page.Color = $printer.SupportsColor
    $page.Margins = [Drawing.Printing.Margins]::new(0, 0, 0, 0)

    $wanted = @{ high = @('High'); normal = @('Medium', 'High'); draft = @('Draft', 'Low', 'Medium') }[$Quality]
    $resolution = $null
    foreach ($kind in $wanted) {
        $resolution = $printer.PrinterResolutions | Where-Object { $_.Kind.ToString() -eq $kind } | Select-Object -First 1
        if ($resolution) { break }
    }
    if (-not $resolution -and $Quality -eq 'high') {
        $resolution = $printer.PrinterResolutions | Where-Object { $_.Kind -eq [Drawing.Printing.PrinterResolutionKind]::Custom } |
            Sort-Object -Property X -Descending | Select-Object -First 1
    }
    if ($resolution) { $page.PrinterResolution = $resolution }
    $document.DefaultPageSettings = $page

    $image = [Drawing.Image]::FromFile($ImagePath)
    if ($image.RawFormat.Guid -ne [Drawing.Imaging.ImageFormat]::Png.Guid -or $image.Width -ne $ExpectWidth -or $image.Height -ne $ExpectHeight) {
        throw "INVALID_IMAGE: The print image must be a ${ExpectWidth}x${ExpectHeight} PNG."
    }
    if ($Landscape) { $image.RotateFlip([Drawing.RotateFlipType]::Rotate90FlipNone) }

    # Clamp at the edges so resampling does not blend a faint white line into the border.
    $attributes = [Drawing.Imaging.ImageAttributes]::new()
    $attributes.SetWrapMode([Drawing.Drawing2D.WrapMode]::TileFlipXY)

    $state = @{ Rendered = 0; Layout = $null }
    $drawPage = {
        param($sender, $eventArgs)
        $graphics = $eventArgs.Graphics
        $graphics.PageUnit = [Drawing.GraphicsUnit]::Display
        $graphics.InterpolationMode = [Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
        $graphics.PixelOffsetMode = [Drawing.Drawing2D.PixelOffsetMode]::HighQuality
        $graphics.CompositingQuality = [Drawing.Drawing2D.CompositingQuality]::HighQuality
        $graphics.SmoothingMode = [Drawing.Drawing2D.SmoothingMode]::HighQuality

        $paperWidth = [double]$eventArgs.PageBounds.Width
        $paperHeight = [double]$eventArgs.PageBounds.Height
        $marginX = [double]$eventArgs.PageSettings.HardMarginX
        $marginY = [double]$eventArgs.PageSettings.HardMarginY
        $printable = $graphics.VisibleClipBounds
        $imageWidth = [double]$image.Width
        $imageHeight = [double]$image.Height

        if ($Fit -eq 'fill') {
            # Cover the whole sheet. The artwork matches the paper ratio, so nothing is stretched or cropped.
            $scale = [Math]::Max($paperWidth / $imageWidth, $paperHeight / $imageHeight)
            $width = $imageWidth * $scale; $height = $imageHeight * $scale
            $left = ($paperWidth - $width) / 2; $top = ($paperHeight - $height) / 2
        } elseif ($Fit -eq 'fit') {
            # Stay inside the printable area. Driver margins may remain white.
            $scale = [Math]::Min($printable.Width / $imageWidth, $printable.Height / $imageHeight)
            $width = $imageWidth * $scale; $height = $imageHeight * $scale
            $left = $marginX + ($printable.Width - $width) / 2; $top = $marginY + ($printable.Height - $height) / 2
        } else {
            # Actual physical size, centered on the sheet and kept inside the printable area.
            if ($Landscape) { $width = [double]$PhotoHeight; $height = [double]$PhotoWidth } else { $width = [double]$PhotoWidth; $height = [double]$PhotoHeight }
            if ($printable.Width + 1 -lt $width -or $printable.Height + 1 -lt $height) { throw 'The printable area is smaller than the photo.' }
            $left = [Math]::Max($marginX, [Math]::Min(($paperWidth - $width) / 2, $marginX + $printable.Width - $width))
            $top = [Math]::Max($marginY, [Math]::Min(($paperHeight - $height) / 2, $marginY + $printable.Height - $height))
        }

        $factor = $ScalePercent / 100
        $left = $left - $width * ($factor - 1) / 2 + $OffsetX
        $top = $top - $height * ($factor - 1) / 2 + $OffsetY
        $width = $width * $factor; $height = $height * $factor

        # Graphics starts at the printable origin, so subtract the driver's hard margins.
        $destination = [Drawing.Rectangle]::new([int][Math]::Round($left - $marginX), [int][Math]::Round($top - $marginY), [int][Math]::Round($width), [int][Math]::Round($height))
        $graphics.DrawImage($image, $destination, 0, 0, $image.Width, $image.Height, [Drawing.GraphicsUnit]::Pixel, $attributes)

        if (-not $state.Layout) {
            $state.Layout = [ordered]@{
                paperWidth = $paperWidth; paperHeight = $paperHeight; marginLeft = $marginX; marginTop = $marginY
                printableWidth = [Math]::Round($printable.Width, 1); printableHeight = [Math]::Round($printable.Height, 1)
            }
        }
        $state.Rendered += 1
        $eventArgs.HasMorePages = $state.Rendered -lt $Pages
    }.GetNewClosure()
    $document.add_PrintPage($drawPage)

    $printInvoked = $true
    $document.Print()
    if ($state.Rendered -ne $Pages) { throw 'Windows stopped the job before every page was rendered.' }

    [Console]::Out.WriteLine(([ordered]@{
        paper = $paper.PaperName; paperSource = $paperSource
        resolution = if ($resolution) { "$($resolution.Kind) $($resolution.X)x$($resolution.Y)" } else { 'driver default' }
        layout = $state.Layout; pages = $state.Rendered
    } | ConvertTo-Json -Compress -Depth 4))
} catch {
    [Console]::Error.WriteLine($_.Exception.Message)
    if ($printInvoked) { exit 3 }
    exit 2
} finally {
    if ($attributes) { $attributes.Dispose() }
    if ($image) { $image.Dispose() }
    if ($document) { $document.Dispose() }
}

exit 0
