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
Open **PowerShell as Administrator** in `C:\Apps\faculty-serms` (running as Administrator lets the task start on Windows boot before anyone logs in and opens port `3000` on the Private/Domain firewall automatically):

```powershell
Set-ExecutionPolicy -Scope Process Bypass
.\scripts\install-autostart.ps1
```

What this registers:
- Uses Windows Task Scheduler (`FacultySERMSPortal`) + `scripts\run-server.vbs` (`wscript.exe //B`) to run `node scripts\server.mjs` completely **headlessly in the background** (zero open terminal windows on the desktop, survives closing everything, restarts automatically if needed).
- Writes runtime logs to `logs\server.log`.
- Prints the exact campus LAN URL to bookmark and share with your department colleagues, e.g.:
  ```
  http://192.168.8.45:3000
  ```

> **Tip:** Ask your IT office (or check your router/DHCP settings) to reserve a static LAN IP for that department PC so the URL (`http://192.168.8.45:3000`) never changes after a reboot. Also set Windows Power Options to **Never sleep** while plugged in.

### 4. Check Status, Logs, or Uninstall
```powershell
.\scripts\status.ps1               # Shows task status, /api/health, LAN URL, and recent logs
.\scripts\uninstall-autostart.ps1  # Stops the background server and removes the scheduled task
```
