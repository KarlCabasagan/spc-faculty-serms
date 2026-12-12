# Faculty SERMS Portal

A focused, faculty-only web portal for **St. Peter's College (Iligan City)** that handles **faculty authentication** and **grade recording** (`Prelim`, `Midterm`, `Semi-final`, `Final`, plus database-computed `Grade`) exclusively for the signed-in instructor's own assigned subjects.

## Key Guarantees

- **Strict Subject Isolation:** Only sections assigned to the signed-in faculty member (`srgb.semsubject.facultyid`) are queried or accessible. Requesting any other subject/section returns HTTP `403`.
- **Faculty-Only Login:** Authenticates directly against PostgreSQL using the instructor's own SERMS account (`srgb.faculty_username`). Non-faculty accounts are rejected at sign-in.
- **Multi-User Safe:** Each browser session maintains its own isolated in-memory `pg.Pool` and `SQL_ASCII` / `LATIN1` decoding (preserving names with `Ñ`), so multiple department colleagues can sign in concurrently from one host PC.
- **Strict Numeric Grade Entry & Atomic Batch Save:** Inputs accept digits and a single decimal (`0–9`, `.`, max 5 chars). Edits are tracked per cell and committed together in a single SQL `BEGIN ... COMMIT` transaction after reviewing the diff confirmation modal.
- **Demo Mode:** Available on the login screen via **Open Demo Workspace** for off-campus UI review without touching the school database.

## Development Commands

```powershell
pnpm install
Copy-Item config\srgb.example.ini config\srgb.ini
pnpm dev          # Start dev server
pnpm test         # Run Vitest unit & route isolation tests
pnpm check        # Run svelte-kit sync + svelte-check
pnpm build        # Build production Node server into build/
```

---

## Multi-PC Department Hosting & Automatic Failover (One-Click Setup)

Because the school PostgreSQL server (`192.168.8.10:5432`) sits on the private campus LAN, run this portal on **2 or more department PCs** (no 2-PC limit) connected to campus Wi-Fi/LAN. Colleagues simply open **`http://spcfaculty.local`** in their browser — nothing needs to be installed on faculty laptops.

### 1. One-Click Auto Setup on Each Host PC
1. Clone this repository on each department host PC:
   ```powershell
   git clone https://github.com/KarlCabasagan/spc-faculty-serms.git
   cd spc-faculty-serms
   ```
2. Double-click **`Setup-AutoStart.bat`** and click **Yes** on the Administrator (UAC) prompt.

What `Setup-AutoStart.bat` does automatically:
- Installs **Node.js 20+ LTS** (via `winget` if missing) and enables/installs **pnpm**
- Creates `config\srgb.ini` from `config\srgb.example.ini` if not already present (`192.168.8.10:5432` / `dbspc`)
- Installs dependencies (`pnpm install`) and builds the production app (`pnpm build`)
- Configures Windows Firewall inbound rules (`TCP 80` and mDNS `UDP 5353`) across all network profiles
- Registers Windows Task Scheduler (`FacultySERMSPortal`) to run **headlessly forever on boot** (even before Windows login) via `scripts\run-server.vbs` + crash-restarting `scripts\supervisor.mjs` (`logs\server.log` rotates at 5 MB)

> **Optional fallback port:** If Port `80` is already occupied on a PC (e.g., IIS or SQL Reporting Services), open Administrator PowerShell in the repo folder and run `.\scripts\install-autostart.ps1 -Port 3000 -AutoSetup`.

### 2. How Multi-PC Failover Works (Equal Peers, Non-Preemptive)
- **Zero IP or router config:** Every host PC runs a built-in RFC 6762 mDNS responder (`scripts\mdns.mjs`) + failover coordinator (`scripts\failover.mjs`) exposing `/_ha/status`.
- **First PC online becomes `ACTIVE`:** It answers `http://spcfaculty.local` and serves faculty requests.
- **Additional PCs become `STANDBY`:** Any 2nd, 3rd, or Nth PC joins quietly in standby without stealing `spcfaculty.local`, so signed-in faculty are never logged out mid-session.
- **Automatic takeover:** If the `ACTIVE` PC shuts down (graceful mDNS goodbye) or loses power (2 missed HTTP health checks), a `STANDBY` PC automatically promotes to `ACTIVE` and claims `http://spcfaculty.local` within seconds. When the shut-down PC powers back on, it rejoins as `STANDBY` ("and vice versa").
- **Tip:** Set Windows Power Options on host PCs to **Never sleep** while plugged in so standby hosts stay ready.

### 3. One-Click Check, Update, and Uninstall
- **`Check-Status.bat`** — Shows whether this PC is `ACTIVE` or `STANDBY` (plus active peer info), Campus DB reachability, `http://spcfaculty.local`, LAN IP fallback URLs, and recent `logs\server.log` lines.
- **`Update-Portal.bat`** — Pulls the latest `main` branch from GitHub, reinstalls/rebuilds, and restarts the background host cleanly.
- **`Uninstall-AutoStart.bat`** — Stops the background server/supervisor, removes the `FacultySERMSPortal` Windows Scheduled Task, and cleans up Windows Firewall rules.

### 4. Optional: Campus-Only Custom Domain (`http://spcfaculty.com`)
You do **not** need to buy `spcfaculty.com`. Because browsers ask the campus router/IT DNS server for `.com` names, you have two free ways to use a clean campus-only name while keeping the department PCs as hosts:

- **Zero IT/router access (automatic):** Use **`http://spcfaculty.local`**. It is built into `scripts\server.mjs` and fails over automatically across all host PCs on the same subnet.
- **With School IT / Department Router access (`http://spcfaculty.com`):** Reserve a static LAN IP for the host PC (e.g. `192.168.8.45`), keep the portal on Port `80`, and add a static local DNS `A` record on the campus router or Windows DNS server pointing `spcfaculty.com` → `192.168.8.45`:
  - **MikroTik RouterOS:** `/ip dns static add name=spcfaculty.com address=192.168.8.45`
  - **Windows Server DNS:** Add a Forward Lookup Zone for `spcfaculty.com` with an `@` (blank) `A` record pointing to `192.168.8.45`.
  - **Browser Secure DNS (DoH) note:** If a colleague's Chrome/Edge has *Use secure DNS* set to a public resolver (like Google/Cloudflare DoH), it can bypass the campus router's local `spcfaculty.com` override; switching browser Secure DNS to *With your current service provider* (or using `http://spcfaculty.local`) resolves it locally.
