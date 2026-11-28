# Automatic silent printing (Epson EcoTank L3210)

This guide covers installation, printer driver setup, configuration and testing for automatic printing on the Windows mini PC. The booth is a browser app, so printing runs through a **local print service** on the same PC. The browser never opens a Windows or browser print dialog.

## How it works

```text
Kiosk page (browser)  ──/api/print/*──►  Vite web server (proxy)  ──Bearer token──►  Print service (127.0.0.1:17710)
                                         same-origin check                           persistent queue, PowerShell + Windows driver
                                                                                     ──► Windows spooler ──► EPSON L3210 (USB)
```

1. **Preview.** After the review, the kiosk renders the 300 DPI artwork with the selected filter, frame and Kodak footer. It uses a 1200×1800 px 4×6 sheet with two strips, or a 600×1800 px single 2×6 strip. The kiosk shows the strip, the message *"Your memories are ready! Press Print Photo to receive your printed copy."* and a large **Print Photo** button. Nothing prints until the customer presses it. The review countdown now only moves on to this preview.
2. **Printing.** Pressing the button disables it and shows an animated printer, a loading bar, *"Printing your memories…"* and *"Please wait. Do not leave the booth yet."* The kiosk uploads the PNG with the session ID. The print service saves the job to disk, checks the printer, and prints through the installed Epson driver with `System.Drawing` and `StandardPrintController`, so no dialog or progress window appears. The screen shows the real job stage: *Sent*, *Received by printer* (Windows spooler accepted it) or *Printing* (Windows reports printing), plus the text Windows reports. There are no invented percentages.
3. **Completion.** The kiosk waits until the job leaves the Windows queue. If the driver reported `PRINTED` (or an attendant confirmed it), it shows *"Your photos are ready! Please collect your photos from the printer outlet outside the booth."* If Windows finished without a completion signal, or the wait ran out (60 s plus 150 s per sheet), it shows *"Your photos have been sent to the printer. Please check the printer outlet."* **Finish Session** returns to the homepage. Otherwise the screen moves to the thank-you screen after 45 seconds and then resets.
4. **Errors.** If the printer is disconnected or offline, out of paper, jammed, open or paused, or reports an error, or if the print service is unreachable, the kiosk shows *"Printing unavailable. Please contact our attendant."* The paid session goes to recovery and the photos are kept. **Attendant options** asks for a staff or owner PIN, explains the fault, and offers **Try printing again** (the same job, no new charge) or **End session**. Owners can also retry, reprint or cancel from **Maintenance → Printer** at any time, for free.

### What the statuses mean

The booth never claims a physical print without evidence.

| Status | Meaning | Paper output |
| --- | --- | --- |
| Queued / Held | Saved in the booth queue. Held means automatic printing is off. | None yet |
| Sending to Windows | The print script is running. | Unknown |
| Accepted by Windows spooler | Windows accepted the job. | **Unverified** |
| Printing (spooler) | Windows reports the job is printing. | **Unverified** |
| Needs attention | The job is in the Windows queue, but the job or printer reports paper out, offline, an error or a pause, or it has been stuck for over 30 minutes. It prints when the fault is fixed. | Not yet |
| Driver reported printed | The job left the queue after the driver set the `PRINTED` flag. | Reported by the driver, not checked at the outlet |
| Left Windows queue | The job left the queue without a `PRINTED` flag. Many USB inkjet drivers behave this way. | **Unverified** |
| Confirmed by operator | An administrator pressed **Mark printed** after checking the outlet. | Confirmed |
| Failed: not sent | Nothing reached the spooler, so a retry cannot duplicate output. | None |
| Uncertain | The service stopped, or the script failed after printing started. Windows may hold part of the job. | Unknown, check the Windows queue |
| Canceled | Canceled by an administrator or removed from the Windows queue. | — |

### Duplicate and charge protection

- Each session has one idempotency key (`session:<sessionId>`). Repeated taps on **Print Photo**, an attendant **Try printing again**, network retries and a page reload with the same artwork all return the same job. A different image for the same session is rejected.
- The kiosk resends only jobs that **failed before reaching the spooler**. Uncertain jobs need an administrator, who must confirm after checking the Windows queue.
- A print failure never triggers a new payment. The paid session goes to the existing recovery flow, and administrator retries and reprints are free.
- Admin reprints carry a one-time request ID, so a double tap queues one reprint.

### Security

- The service listens on `127.0.0.1` only and needs no internet access.
- The Vite server authenticates requests to the print service with a local service token held outside the browser.
- The service rejects requests with a browser `Origin` header and requests whose `Host` is not loopback, which blocks DNS rebinding. The proxy accepts only same-origin requests from the booth page.
- Each kiosk upload returns a job token. Only the kiosk that created a job can read its status.
- Printer administration also needs the administrator PIN (`KODAK_ADMIN_PIN`). Five wrong PINs lock it for one minute.
- Protect access to the kiosk Windows account. See Phase 5 in [ARCHITECTURE.md](../ARCHITECTURE.md).

## 1. Install the software

Run these commands in PowerShell on the mini PC. Internet access is needed once, for installation only.

```powershell
winget install OpenJS.NodeJS.LTS          # Node.js 24 LTS (or install from nodejs.org)
# Reopen PowerShell so node and npm are on PATH, then:
cd C:\KodakBooth                          # wherever the project folder lives
npm.cmd ci
npm.cmd run build
```

Keep the project **outside OneDrive** on the booth PC, for example in `C:\KodakBooth`, so OneDrive sync cannot lock files. The print queue lives in `%LOCALAPPDATA%\KodakPhotoBooth\print-service` either way.

## 2. Set up the Epson L3210 driver

1. Connect the L3210 by USB, switch it on, and load **4×6 in (102×152 mm) photo paper** in the rear feeder, glossy side up.
2. Windows may install the generic **Epson ESC/P-R V4 Class Driver** automatically. It prints, but offers few photo options. Install the full **Epson L3210 Series printer driver for Windows 11** from Epson's support page instead, linked in [ARCHITECTURE.md](../ARCHITECTURE.md).
3. Check what Windows sees:

   ```powershell
   Get-Printer | Format-Table Name, DriverName, PortName, PrinterStatus
   ```

   The L3210 should be listed on a `USB00x` port.
4. Open **Settings → Bluetooth & devices → Printers & scanners → EPSON L3210 Series → Printing preferences** and set the defaults the booth will use:
   - Paper size: **102 × 152 mm (4 × 6 in)**
   - Paper type: your photo paper, for example *Epson Premium Glossy*
   - Quality: **High** (or *Best Photo*, if offered)
   - **Borderless**: on. Set *Amount of expansion* to the minimum so less of the edge is cropped.
   - Turn off any print preview option.
5. In **Printers & scanners**, turn off **Let Windows manage my default printer**.
6. If the Epson status monitor shows pop-ups that cover the kiosk, turn the notifications off in the driver's *Maintenance → Monitoring Preferences* screen. Leave status monitoring itself on, because it lets Windows report paper-out and errors.
7. **Optional single 2×6 strips:** the L3210 does not list a 2×6 paper size. Create a user-defined 51 × 152 mm size in the Epson driver, and check that the printer feeds paper that narrow. If it cannot, use the 4×6 two-strip layout and cut along the guide.

**Optional presets:** System.Drawing can set paper size, orientation, resolution and color, but not Epson's paper type or borderless expansion. Those always come from *Printing preferences*. To switch presets quickly, add the same printer a second time in Windows under another name, give it different preferences, and select it in the booth.

## 3. Configure and start

Create a `.env.local` file in the project directory and set `KODAK_ADMIN_PIN` to your chosen PIN using `NAME=value` syntax. Set `KODAK_STAFF_PIN` to a different PIN on its own line if staff need maintenance or attendant access. Windows environment variables with the same names take precedence. Restart the booth after changing either PIN. The PIN file is ignored by Git.

Use Windows environment variables for the other options below.

| Variable | Default | Purpose |
| --- | --- | --- |
| `KODAK_ADMIN_PIN` | Unset | Enables owner access to Maintenance and printer administration |
| `KODAK_STAFF_PIN` | Unset | Enables staff access to Maintenance and attendant options |
| `KODAK_PRINT_PORT` | `17710` | Loopback port of the print service |
| `KODAK_PRINT_DATA` | `%LOCALAPPDATA%\KodakPhotoBooth\print-service` | Queue, settings, token and stored print images |
| `KODAK_PRINT_DRY_RUN` | off | `1` adds a "Kodak Dry Run (no paper)" printer that saves PNG files instead of printing |
| `KODAK_PRINTER` | — | Earlier printer-name setting, used only until a printer is saved in the admin screen |

```powershell
cd C:\KodakBooth
npm.cmd run booth          # print service + compiled booth at http://127.0.0.1:4173
# Development alternative: npm.cmd run booth:dev  (http://127.0.0.1:5173)
```

`npm.cmd run print-service` starts only the service if you prefer to run `npm.cmd run preview` separately. The web server and the service must run as the same Windows user.

**Start automatically at sign-in** (run once, with your folder path):

```powershell
schtasks /Create /F /TN "Kodak Photo Booth" /SC ONLOGON /RL LIMITED /TR "\"C:\KodakBooth\scripts\start-booth.cmd\""
```

**Open the booth full screen** in Edge kiosk mode, for example from a second sign-in task:

```powershell
& "C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe" --kiosk http://127.0.0.1:4173 --edge-kiosk-type=fullscreen
```

The development (5173) and preview (4173) addresses keep separate browser storage. Always open the same one.

### Printer settings in Maintenance

Open **Maintenance**, sign in as **owner**, then select **Printer**:

- **Printer status:** the selected printer, the driver and USB port, and the Windows status (ready, offline, paper out and so on). **Detect printers** refreshes the list.
- **Printer settings:** Windows printer (automatic picks the L3210, then the default physical printer), driver paper size, automatic printing on/off, layout, image placement, quality, orientation, copies, cutting guide, calibration offsets and scale, and how long print images are kept for reprints. Settings are saved on the PC and survive restarts.
- **Test print:** prints the sample portraits with calibration marks.
- **Print queue:** *Pending and printing*, *Failed* and *Print history*, with **Print now** (held jobs), **Retry**, **Cancel**, **Cancel in Windows**, **Mark printed** and **Reprint**. Only the owner sees this section.

The **Send to the printer when the customer presses Print Photo** switch controls what the button does. When it is off, the job is saved as **Held** instead, the customer sees "Your prints are saved for the attendant", and an owner releases it with **Print now**.

Recommended starting values for 4×6 borderless photo paper: layout **4×6 with two 2×6 strips**, placement **Fill edge to edge**, quality **High**, orientation **Portrait**, copies **1**, offsets **0**, scale **100 %**.

## 4. Testing procedures

### A. Dry run without paper

```powershell
$env:KODAK_PRINT_DRY_RUN = '1'
npm.cmd run booth
```

1. In Maintenance → Printer, select **Kodak Dry Run (no paper)** and save.
2. Run a full customer session with a printed package. On the preview, wait at least 15 seconds and check that nothing prints. Press **Print Photo** and expect **Printing your memories…**, then **Your photos are ready!**. **Finish Session** returns to the homepage.
3. Check the PNG in `%LOCALAPPDATA%\KodakPhotoBooth\print-service\dry-run-output`. It should be 1200×1800 px, two identical strips, the Kodak footer and the cut guide.
4. Confirm that the job shows **Driver reported printed** in the queue.

### B. Calibration on the L3210

1. Select **EPSON L3210 Series**, load 4×6 paper, and press **Print test photo**. No dialog should appear.
2. If the **red edge line** is visible on all four sides, the output is truly borderless with no white margins. If the red line is missing, the driver's borderless expansion is cropping the edges. Use the 3 mm and 5 mm guides to judge how much.
3. If one side has more white or more cropping, adjust the **horizontal or vertical offset** in 0.5 mm steps. If both sides crop, lower the **scale** to 98–99 %. Print again until the guides look even.
4. Check that faces and the Kodak footer are not clipped, and that the image is not stretched. A circle should print round.
5. Print with the cut guide set to marks, line and none, and check the cut position.

### C. Customer flow on paper

1. Run a Classic session (two strips, one sheet) and a Group session (four strips, two sheets).
2. Tap **Print Photo** several times quickly. Exactly one job should print, and the button greys out after the first tap.
3. Check which completion message appears. *"Your photos are ready!"* means the Epson driver set the PRINTED flag. *"…have been sent to the printer"* means Windows gave no completion signal, which is common with the generic class driver.
4. During a session, check `Get-PrintJob -PrinterName 'EPSON L3210 Series'` in PowerShell. A job named `Kodak PJ-xxxxxxxx #1` appears.

### D. Fault handling

| Test | How | Expected result |
| --- | --- | --- |
| Printer disconnected | Unplug USB or switch the printer off, then press Print Photo | Nothing is sent. The kiosk shows **Printing unavailable. Please contact our attendant.** The job is under **Failed** with `printer_offline`. Reconnect, then **Attendant options → Try printing again** (staff PIN) or **Retry** in admin. One print comes out. |
| Paper out | Remove the paper and print | Windows/Epson report paper out. The kiosk shows **Printing unavailable** and the job is under **Needs attention**. Load paper and press the printer's resume button, then **Try printing again** on the kiosk, which waits for the same job to finish without resending it. |
| Paper out not reported | Some USB setups only light the printer's LED | The job may show *Accepted* or *Printing* with no output. Check the printer, fix it, then **Mark printed**, or **Cancel in Windows** and **Reprint**. |
| Job deleted in Windows | Delete the job from the Windows print queue | Shows **Canceled**, *Removed from the Windows print queue*. Reprint from admin. |
| Service crash | Close the booth window while a job says *Sending to Windows*, then restart | The job becomes **Uncertain**. **Retry anyway** asks for confirmation first. |
| Service not running | Start only `npm.cmd run preview` | The kiosk shows **Printing unavailable**. The attendant panel warns that the photos are not yet in the print queue. Start the service, then **Try printing again**. |
| Printing switch off | Turn it off, then press Print Photo | The job is **Held**. **Print now** prints it once. |
| Reprint | Press **Reprint** on a finished job | A new *Admin reprint* job prints. No payment is requested. |
| Wrong admin PIN | Enter a wrong print-service PIN five times | Locked for one minute. |

## Files

| Path | Purpose |
| --- | --- |
| `print-service/server.js` | Loopback HTTP API, authentication and validation |
| `print-service/worker.js` | Queue processing, printer checks, spooler monitoring, retry, cancel, reprint |
| `print-service/store.js` | Persistent queue (`jobs.json`), settings (`config.json`), print images |
| `print-service/windows.js` | PowerShell calls, Windows status interpretation, dry-run printer |
| `print-service/ps/print-image.ps1` | Silent print through the Windows driver |
| `print-service/ps/printer-tools.ps1` | Printer detection, spooler status, capabilities, job removal |
| `print/windows-print.js` | Vite proxy for `/api/print/*` |
| `src/kiosk/printing.js` | Kiosk client |
| `src/admin/PrinterAdmin.jsx`, `src/admin/printService.js` | Maintenance → Printer |

Print images are customer photos. They are stored in the data folder and deleted after the configured retention period (3 days by default). Setting 0 deletes them at the next hourly cleanup after a job finishes, which also disables reprints.
