# Kodak Photo Booth

Kodak is a vintage self-service photo booth prototype for Lianga, Surigao del Sur. The browser runs an English/Bisaya customer journey and a maintenance dashboard with sample portraits, payment confirmation and automatic silent printing to a Windows printer. Read [ARCHITECTURE.md](ARCHITECTURE.md) for the production data model, API contracts, session states, equipment compatibility and acceptance criteria through Phase 8.

## Run on Windows

Use Node.js 24, which was used to verify this build. Run these commands in PowerShell from the project directory.

```powershell
npm.cmd ci
npm.cmd run dev
```

Open [http://127.0.0.1:5173](http://127.0.0.1:5173). The footer's full-screen control uses the browser's full-screen mode. The browser can exit that mode during development. Use these commands to build and serve the compiled prototype locally.

```powershell
npm.cmd run build
npm.cmd run preview
```

Vite prints the preview URL. The development and preview origins have separate browser storage. Install dependencies once with registry access. After installation, the booth runs with the machine offline, using loopback and bundled assets. Serve the build over loopback to preserve browser storage and secure-context features.

## Automatic silent printing

After the photo review, printed packages show the finished strip with a large **Print Photo** button. Nothing prints until the customer presses it. The strip then goes to the Epson EcoTank L3210 (or another installed Windows printer) through a local print service, with no print dialog, while the booth shows the real Windows job status. If printing fails, the booth shows "Printing unavailable. Please contact our attendant." and keeps the photos. A staff or owner PIN unlocks a free retry. Start the print service together with the booth:

```powershell
npm.cmd run build
npm.cmd run booth        # print service + compiled booth at http://127.0.0.1:4173
# or: npm.cmd run booth:dev   (development server at http://127.0.0.1:5173)
```

The owner manages the printer, layout (4×6 with two 2×6 strips, a single 2×6 strip, or 4×6 centered on A4), quality, copies, cut guide, test prints, the persistent queue, retries, cancellations and reprints under **Maintenance → Printer**. The booth distinguishes Windows spooler acceptance from a confirmed physical print. For **dry-run testing without paper**, set `$env:KODAK_PRINT_DRY_RUN = '1'` first. See [docs/PRINTING.md](docs/PRINTING.md) for driver setup, environment variables, start at sign-in, calibration and fault tests.

## Try a session

1. Tap **Start session**, choose a package and adjust extra strips or enter a configured promo code. The initial prices are ₱39 Digital Only, ₱79 Classic, ₱99 Premium and ₱149 Group. Two extra strips start at ₱39.
2. Choose **Simulated payment** for instant access. For InstaPay, choose **InstaPay QR**, tap **Show payment QR**, and scan the code to send the displayed total. After checking the amount received, the attendant confirms the matching reference under **Maintenance** → **Transactions** and gives the guest the one-time access code. **Cash** uses the same confirmation and access code steps for demo requests.
3. Preview the Classic Borderless strip, choose a photo filter, then start the countdown and review the sample shots. Tap a shot to select it for a retake. The default packages use four shots. The owner can set a package to six shots and adjust its retake allowance. The footer shows the session date in Roman numerals using Manila time.
4. Wait for the review countdown or tap **Keep these photos**. The booth renders 1200×1800 print artwork and a 600×1800 digital strip at 300 DPI. Printed packages then show the strip with a **Print Photo** button. Printing starts only when it is pressed. Use **Preview strip layout** to check the cut guide and download the 4×6 artwork. For a digital-only order, tap **Keep these photos** to get the download. Packages with a digital copy show a demo QR and a local PNG download button. The QR is a same-tab prototype link. The token is kept in memory and expires at reset, reload or ten minutes. Use **Download demo strip** directly from the kiosk to save the sample PNG.
5. Continue to the thank-you screen or leave the result screen open for 45 seconds. The kiosk then resets after the configurable thank-you delay.

## Maintenance and recovery

Set `KODAK_ADMIN_PIN` in the project's `.env.local` file before starting the booth. Use that PIN to open **Maintenance** as the owner and manage the printer. To enable staff access, set `KODAK_STAFF_PIN` to a different PIN in the same file. Restart the booth after changing either PIN.

- The owner can change package prices, strip counts, digital inclusion, shot counts, retakes, frame colors, discounts, booth settings and estimated supply levels. The operations screen can take the demo camera or printer offline.
- Staff can view reports and transactions and help customers with payment confirmation and recovery. Owner access controls catalog changes, backup restoration and reprints.
- Dashboard periods use Philippine local time. The sales CSV exports transaction timestamps in UTC. The JSON backup covers browser configuration and synthetic history. Use **Export backup** before clearing site data. Restore a backup through the owner's maintenance interface.
- A paid session interrupted by reload can be recovered through a new access code in Maintenance and can restart capture with sample portraits if needed. A print retry reuses the same payment and print job. If Windows submission is uncertain, check the Windows print queue first.

Phase 1 stores operational records in the current browser. The app uses generated sample images for all exposures and temporary object URLs for rendered output. The production privacy and retention design, payment gateway integration, Windows desktop lockdown, database, and physical device validation are scheduled in the architecture plan.

## Sample photography

The welcome screen shows the supplied Kodak Classic Borderless reference. The four demo poses in [public/samples](public/samples) come from the same strip with the photo labels removed. They are used for the style preview, simulated camera, review and exports. Natural is the default filter and keeps the original sepia look.

<details>
<summary>ImageGen prompts for the original demo samples</summary>

**Capture contact sheet**

> Use case: photorealistic-natural. Asset type: local sample photos for a vintage self-service Filipino photo booth kiosk, also its simulated camera capture. Produce a single landscape image made of EXACTLY a seamless 2 by 2 grid of equal rectangular photographs with NO gutters, borders, text, graphics, logos, strips, or gaps. Each photograph is independently centered within its quadrant and framed as head-and-shoulders with everyone inside the center 70 percent, allowing the quadrants to be cropped. Show the same young adult Filipino woman with shoulder-length dark hair and and a young adult Filipino man with dark wavy hair, both in casual dark understated tops, side by side close to each other in front of the same deep burgundy velvet booth curtain, in all four cells. Four different natural expressions: smiling at camera, laughing at each other, spontaneous peace sign, and leaning shoulders together. Dim analog flash portraiture, late 1990s photo lab film, subtle realistic film grain, warm true skin tones, good face visibility. Burgundy curtain fills backgrounds edge to edge. Four real-looking photos, no separator lines. No printed letters.

**Original welcome still life**

> Use case: product-mockup. Asset type: photographic still life for the hero art on a vintage Philippines photo booth touchscreen. Photorealistic, square in final crop. A warm burgundy velvet theater curtain fills frame edge to edge, richly textured with vertical folds and shadow. Two classic analog 2x6 inch four-cut photo booth strips with real fine-grained warm ivory paper, lying on the curtain (top-down photo), loosely cross and overlap near the center, angled a little, one behind the other. Left strip in authentic monochrome and right strip in muted warm color. Each strip has FOUR distinct head-and-shoulders portraits of the same young adult Filipino couple, natural laughter, a peace sign, leaning together, smiling. The couple wear understated black and beige casual tops and pose with a deep burgundy booth curtain behind them in the color portraits. Narrow even ivory paper borders around each photo and a larger blank ivory footer on both strips. Strip scale large, centered, takes about 72 percent of the image height, full papers visible with curtain surrounding each. Directional vintage photographic flash, crisp paper texture, quiet shadows, editorial product photography, physical nostalgic photo lab feel. No hands, no accessories, no typography, no logos, no watermark, no graphics.

</details>
