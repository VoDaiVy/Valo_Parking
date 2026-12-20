# ValoParking — AI Smart Parking & Touchless Mobility Platform

🌐 **Official Website:** [https://valoparking.com.vn](https://valoparking.com.vn)

## What is ValoParking?

**ValoParking** (Vehicle Automated Location Organizer) is a full-stack AI-powered smart parking management platform developed in Vietnam. It automates vehicle entry, exit, parking slot allocation, and cashless billing by combining Computer Vision, Web/Mobile applications, and ESP32 IoT gate hardware.

### Key Capabilities
- **AI License Plate Recognition (ALPR) & Slot Vision:** Automatic Vietnamese license plate recognition and 27-slot parking occupancy detection powered by YOLOv8, EasyOCR, OpenCV, and FastAPI.
- **Touchless Kiosk Check-In & Check-Out:** Automated dual-gate Kiosk workflow supporting walk-in guests, pre-booked QR passes, monthly/VIP subscriptions, and 4-mode real-time **Tidal Flow** (`1 IN / 1 OUT`, `1 OUT / 1 IN`, `2 IN`, `2 OUT`).
- **Interactive 2D/3D Parking Map:** Live slot availability map built with **React**, **Vite**, **Three.js**, and **Socket.IO**, plus a cross-platform mobile app (**React Native / Expo**).
- **Cashless Wallet & PayOS Integration:** Automated fee calculation, wallet top-ups, and VietQR / PayOS checkout.
- **IoT Dual-Gate Hardware Control:** Real-time barrier servo actuation, IR anti-smash safety sensors, and dual I2C LCD displays driven by **ESP32**.

Thank you for reviewing the **VALOParking** project. Below is a clean, step-by-step guide to restore the database, run the system **locally**, and run it in **deployed / hybrid mode** (Cloud Web & API + Local AI Service via ngrok + IoT Dual-Gate Hardware).

---

## 1. Project Structure

| Module | Stack | Purpose | Default Port / Target |
| :--- | :--- | :--- | :---: |
| `backend/` | Node.js, Express v5, Mongoose, Socket.IO | Core REST API, Auth/RBAC, Wallet/PayOS, AI Copilot, IoT Auth | `5001` |
| `frontend/` | React, Vite, Three.js | Web Portals (Customer, Staff, Admin, 2D/3D Map, Kiosk In/Out) | `5173` |
| `mobile/` | React Native, Expo | Cross-platform Customer & Staff Mobile App | Expo |
| `ai_service/` | Python, FastAPI, YOLOv8, EasyOCR, OpenCV | ALPR, 27-Slot Segmentation, Registration OCR, Serial Bridge | `8000` |
| `firmware/` | ESP32 (Arduino C++) | Dual-Gate Barrier Servos, IR Anti-Smash Sensors, Dual I2C LCD | Hardware |

---

## 2. Running Locally (All-in-One on Local Machine)

### Prerequisites
- **Node.js** `v20+` (`v22 LTS` recommended) & **npm**
- **Python** `3.10+`
- **MongoDB** (Local or MongoDB Atlas) & **MongoDB Database Tools** (`mongorestore`)

### Step 1: Restore Database (`Database.zip`)
Extract `Database.zip`, then restore the `valo_parking` database:
```bash
# Local MongoDB
mongorestore --uri="mongodb://127.0.0.1:27017/valo_parking" Database/valo_parking

# Or MongoDB Atlas
mongorestore --uri="mongodb+srv://<user>:<password>@<cluster>/valo_parking" Database/valo_parking
```

### Step 2: Configure Environment Files
- `backend/.env` — copy from `backend/.env.example` and fill in `MONGODB_URI`, `JWT_SECRET`, `PAYOS_*`, `CLOUDINARY_*`, `GEMINI_API_KEY`, `IOT_BRIDGE_TOKEN`, `IOT_BRIDGE_SECRET`.
- `frontend/.env` — copy from `frontend/.env.example` and set:
  ```env
  VITE_API_BASE_URL=http://localhost:5001/api
  VITE_GOOGLE_CLIENT_ID=<your-google-oauth-client-id>
  ```
- `mobile/.env` — copy from `mobile/.env.example` and set `http://<LAN_IP>:5001/api`.

### Step 3: Start Services
Open separate terminals for each service:

1. **Backend API (`:5001`)**
   ```bash
   cd backend && npm install && npm run dev
   ```
2. **AI Vision Service (`:8000`)** *(trained weights `best.pt` & `parking_slots_yolo.pt` are included)*
   ```bash
   cd ai_service
   python3 -m venv venv && source venv/bin/activate
   pip install -r requirements.txt
   uvicorn main:app --host 0.0.0.0 --port 8000
   ```
3. **Frontend Web App (`:5173`)**
   ```bash
   cd frontend && npm install && npm run dev
   ```
   > Open `http://localhost:5173` (Kiosk Entry/Exit: `/kiosk` and `/kiosk-out`).
4. **Mobile App (Optional)**
   ```bash
   cd mobile && npm install && npx expo start
   ```

---

## 3. Production Deployment (Cloud + Local AI via ngrok + IoT Bridge)

Because the **AI Vision service** and **ESP32 Barrier Hardware** connect directly to physical USB cameras and serial ports, production runs in a **Hybrid Cloud + Local Station** setup:

### Step 1: Cloud Services
1. **Database (MongoDB Atlas):** Restore `Database/valo_parking` via `mongorestore` and whitelist your server IPs.
2. **Backend (Render Web Service):**
   - Root Directory: `backend` · Build: `npm install` · Start: `npm start`
   - Configure all environment variables from `backend/.env.example`.
3. **Frontend (Vercel + Custom Domain `https://valoparking.com.vn`):**
   - Root Directory: `frontend` · Build: `npm run build` · Output: `dist` (SPA routing configured in `frontend/vercel.json`)
   - Set `VITE_API_BASE_URL` to your deployed Render Backend URL (`https://valoparking-server.onrender.com/api`) or Cloudflare backup route (`https://api.valoparking.com.vn/api`), and set `VITE_GOOGLE_CLIENT_ID`.
   - **Cloudflare DNS & Backup Failover:** `valoparking.com.vn` is proxied via Cloudflare DNS (Full Strict SSL/TLS), with `api.valoparking.com.vn` configured as Cloudflare backup failover for Render.
4. **Mobile (Expo EAS, Optional):** Configured via `mobile/eas.json` (`eas build --platform all`).

### Step 2: Expose Local AI Service via `ngrok`
*(Alternatively, containerize `ai_service/Dockerfile` if running without physical station cameras.)*
1. Start the AI Vision service locally on port `8000`:
   ```bash
   cd ai_service
   source venv/bin/activate
   uvicorn main:app --host 0.0.0.0 --port 8000
   ```
2. Expose port `8000` using **ngrok**:
   ```bash
   ngrok http 8000
   ```
3. Copy the generated HTTPS URL (e.g., `https://xxxx.ngrok-free.app`) and set it as `AI_SERVICE_URL` in your **Render Backend** environment variables, then redeploy/restart Backend.

### Step 3: Connect IoT Dual-Gate Hardware (`firmware/` + Serial Bridge)
1. Open `firmware/ValoParking_ESP32_Gate/ValoParking_ESP32_Gate.ino` in **Arduino IDE v2.x** and flash it to your ESP32 board.
2. Connect the ESP32 to the Kiosk/Station PC via USB.
3. Set `CLOUD_BACKEND_URL` (your Render Backend URL) and `IOT_BRIDGE_TOKEN` / `IOT_BRIDGE_SECRET` (matching Backend), then run the Hybrid Serial Bridge:
   ```bash
   cd ai_service
   source venv/bin/activate
   python iot_barrier_bridge.py
   ```
   > The bridge automatically discovers the ESP32 USB port (`115200` baud) and synchronizes gate open/close/hold events with both Cloud Render and Localhost.

---

## 4. Tidal Flow Gate Modes & IoT Hardware Behavior

Staff can dynamically switch lane directions at runtime from **Staff Portal → Gate Control (`/staff/gate`)**, synchronized via `POST /api/iot/lane-mode`, Socket.IO (`gate:lane_mode_changed`), `iot_barrier_bridge.py`, Kiosks (`/kiosk`, `/kiosk-out`), and the ESP32 dual-gate firmware.

### Supported Flow Modes

| UI Button | API Mode | Left Station (`ENTRY_1`) | Right Station (`EXIT_1`) | Kiosk Routing (`/kiosk` / `/kiosk-out`) |
| :--- | :--- | :--- | :--- | :--- |
| **`1 IN / 1 OUT`** | `STANDARD` | Entry (`DIRECTION_FORWARD`) | Exit (`DIRECTION_FORWARD`) | `/kiosk` = Check-In · `/kiosk-out` = Check-Out |
| **`1 OUT / 1 IN`** | `SWAPPED` | Exit (`DIRECTION_REVERSE`) | Entry (`DIRECTION_REVERSE`) | `/kiosk` switches to **Check-Out** (`ENTRY_1`) · `/kiosk-out` switches to **Check-In** (`EXIT_1`) |
| **`2 IN`** | `PEAK_ENTRY` | Entry (`DIRECTION_FORWARD`) | Entry (`DIRECTION_REVERSE`) | Both `/kiosk` and `/kiosk-out` run Check-In |
| **`2 OUT`** | `PEAK_EXIT` | Exit (`DIRECTION_REVERSE`) | Exit (`DIRECTION_FORWARD`) | Both `/kiosk` and `/kiosk-out` run Check-Out |

### Reversed Gate & Anti-Pinch Safety (`ValoParking_ESP32_Gate.ino`)
- **ESP32 Pin Mapping:** `ENTRY_1` (Servo GPIO `13`, IR Sensor GPIO `19` Active `LOW`, LCD 1 `SDA 21 / SCL 22`) and `EXIT_1` (Servo GPIO `17`, IR Sensor GPIO `27` Active `HIGH`, LCD 2 `SDA 25 / SCL 26`).
- **Direction-Aware IR Sensing:** In `DIRECTION_FORWARD`, the sensor sits behind the barrier; in `DIRECTION_REVERSE` (reversed lanes in `SWAPPED`, `PEAK_ENTRY`, `PEAK_EXIT`), the sensor sits in front of the barrier and handles both vehicles waiting before the sensor and vehicles already covering the sensor, keeping the gate open until cleared (`1.8s` buffer).
- **Anti-Pinch Bounce-Back:** Automatic close (`CLOSE`) enforces sensor blocking protection (`BLOCK-CLOSE` + continuous `checkAntiPinchReverse` sweep back to `90°` if an obstacle appears while closing). Manual staff/admin override uses `FORCE_CLOSE`.
- **Serial Protocol (`115200` baud):** `MODE|STANDARD`, `MODE|SWAPPED`, `MODE|PEAK_ENTRY`, `MODE|PEAK_EXIT`, `OPEN|<plate>|<slot>|<gate>`, `CLOSE|<gate>`, `FORCE_CLOSE|<gate>`, `HOLD|<gate>`, `RESUME|<gate>`, `CAPACITY|<available>|<occupied>|<total>`.
- *Note:* After pulling firmware updates, re-flash `firmware/ValoParking_ESP32_Gate/ValoParking_ESP32_Gate.ino` to the ESP32 via Arduino IDE before running `python iot_barrier_bridge.py`.

---

## 5. Automated Tests

```bash
cd backend && npm test
```
