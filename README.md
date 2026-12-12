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

## Always-On Department PC Setup (Background Auto-Start)

Because the school PostgreSQL server (`192.168.8.10:5432`) sits on the private campus LAN, run this portal on **one always-on PC inside your department** on campus Wi-Fi/LAN. Colleagues in your department simply open the URL in their browser — nothing needs to be installed on their laptops.

### 1. Prerequisites on the Department PC
- **Windows 10 / 11** connected to the **school network / campus LAN**
- **Node.js 20+ (LTS)** installed (`node --version` works in PowerShell)
- **pnpm** (`npm install -g pnpm` if not yet installed)

### 2. Copy & Build the App
Copy this folder to a permanent path on the department PC (for example, `C:\Apps\faculty-serms`), then run:

```powershell
cd C:\Apps\faculty-serms
Copy-Item config\srgb.example.ini config\srgb.ini
# Verify config\srgb.ini has pghostname=192.168.8.10, pgport=5432, pgdbname=dbspc
pnpm install
pnpm build
```

### 3. Install Silent Background Auto-Start (No Console Window)
Open **PowerShell as Administrator** in `C:\Apps\faculty-serms` (running as Administrator lets the task start on Windows boot before anyone logs in, binds Port `80`, and opens TCP `80` + mDNS UDP `5353` on the Private/Domain firewall automatically):

```powershell
Set-ExecutionPolicy -Scope Process Bypass
.\scripts\install-autostart.ps1
```

If Port `80` is already used on that PC (for example by IIS or SQL Reporting Services), use Port `3000` as a fallback:

```powershell
.\scripts\install-autostart.ps1 -Port 3000
```

What this registers:
- Uses Windows Task Scheduler (`FacultySERMSPortal`) + `scripts\run-server.vbs` (`wscript.exe //B`) to run `node scripts\server.mjs` completely **headlessly in the background** (zero open terminal windows on the desktop, survives closing everything, restarts automatically if needed).
- Automatically runs an **mDNS responder** (`scripts\mdns.mjs`) on UDP `5353` advertising **`http://spcfaculty.local`** on the campus LAN — colleagues type **`http://spcfaculty.local`** with no `:3000` and no setup on their laptops/phones, and the address immediately goes offline whenever the department PC is shut down.
- Writes runtime logs to `logs\server.log`.
- Prints both the local domain URL and the campus LAN IP fallback URL, e.g.:
  ```
  http://spcfaculty.local
  ```

> **Tip:** Ask your IT office (or check your router/DHCP settings) to reserve a static LAN IP for that department PC so its IP never changes after a reboot. Also set Windows Power Options to **Never sleep** while plugged in.

### 4. Optional: Campus-Only Custom Domain (`http://spcfaculty.com`)
You do **not** need to buy `spcfaculty.com`. Because browsers ask the campus router/IT DNS server for `.com` names, you have two free ways to use a clean campus-only name while keeping the department PC as the host:

- **Zero IT/router access (automatic):** Use **`http://spcfaculty.local`**. It is built into `scripts\server.mjs` and works directly on campus Wi-Fi/LAN devices on the same subnet; it stops working the moment the department PC turns off.
- **With School IT / Department Router access (`http://spcfaculty.com`):** Reserve a static LAN IP for the department PC (e.g. `192.168.8.45`), keep the portal on Port `80`, and add one static local DNS `A` record on the campus router or Windows DNS server pointing `spcfaculty.com` → `192.168.8.45`:
  - **MikroTik RouterOS:** `/ip dns static add name=spcfaculty.com address=192.168.8.45`
  - **Windows Server DNS:** Add a Forward Lookup Zone for `spcfaculty.com` with an `@` (blank) `A` record pointing to `192.168.8.45`.
  - **Browser Secure DNS (DoH) note:** If a colleague's Chrome/Edge has *Use secure DNS* set to a public resolver (like Google/Cloudflare DoH), it can bypass the campus router's local `spcfaculty.com` override; switching browser Secure DNS to *With your current service provider* (or using `http://spcfaculty.local`) resolves it locally.

### 5. Check Status, Logs, or Uninstall
```powershell
.\scripts\status.ps1               # Shows task status, /api/health, local domain, LAN URL, and recent logs
.\scripts\uninstall-autostart.ps1  # Stops the background server and removes the scheduled task
```
