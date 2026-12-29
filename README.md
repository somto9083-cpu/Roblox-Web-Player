# Roblox Web Player — self-hosted streaming

This project does not run Roblox inside the browser. The official Roblox client runs on a Windows PC you control; the tablet receives its screen over WebRTC and sends basic touch/mouse input back.

## Start the host (Windows PC)
1. Install Python 3.11 or 3.12 from python.org and enable **Add Python to PATH**.
2. Download this repository as a ZIP and extract it.
3. Open Command Prompt in the extracted folder.
4. Run:
   ```bat
   py -m pip install -r requirements-host.txt
   py host.py
   ```
5. Copy the six-digit pairing code shown in the terminal.
6. On the Android tablet, open https://roblox-web-player.onrender.com, paste the game URL, enter the pairing code, and tap Connect.
7. Keep the PC awake and keep host.py running.

## Notes
- The host PC needs Roblox installed and signed in. Do not enter Roblox passwords into this website.
- Both devices should initially be on the same Wi-Fi network. WebRTC may fail across some networks without a TURN relay.
- This is an early prototype: touch is translated to mouse input; complex multi-touch/mobile controls and gamepad mapping are not implemented.
- The signaling service only relays session messages. It does not host or render Roblox gameplay.
- Pairing codes are temporary; share them only with your own tablet.
