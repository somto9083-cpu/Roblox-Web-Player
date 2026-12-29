import asyncio, json, random, subprocess, sys, time, threading
import mss, numpy as np, pyautogui, websockets
from aiortc import RTCPeerConnection, RTCSessionDescription, VideoStreamTrack
from av import VideoFrame

SIGNAL_URL = "wss://roblox-web-player-signal.onrender.com/signal"
pyautogui.FAILSAFE = False

class DesktopTrack(VideoStreamTrack):
    def __init__(self):
        super().__init__()
        self.sct = mss.mss()
        self.monitor = self.sct.monitors[1]
    async def recv(self):
        pts, time_base = await self.next_timestamp()
        shot = self.sct.grab(self.monitor)
        frame = np.asarray(shot)[:, :, :3]
        h,w=frame.shape[:2]
        # Keep stream bandwidth reasonable for mobile.
        scale=min(1.0,1280/w,720/h)
        if scale<1:
            frame=frame[::max(1,int(1/scale)),::max(1,int(1/scale))]
        vf=VideoFrame.from_ndarray(frame,format="rgb24")
        vf.pts=pts;vf.time_base=time_base
        return vf

async def main():
    print("\nROBLOX WEB PLAYER — SELF-HOSTED PC")
    code=f"{random.randint(0,999999):06d}"
    print(f"\nYour tablet pairing code: {code}")
    print("Keep this code private. Open the web player on your tablet and enter it.")
    link=input("\nPaste a Roblox game link (or press Enter to leave Roblox open): ").strip()
    if link.startswith("https://www.roblox.com/games/") or link.startswith("https://roblox.com/games/"):
        subprocess.Popen(["cmd","/c","start","",link],shell=False)
        print("Opening the game in your default browser. Sign in on this PC if needed.")
        await asyncio.sleep(12)
    pc=RTCPeerConnection()
    pc.addTrack(DesktopTrack())
    pc.createDataChannel("input")
    @pc.on("datachannel")
    def on_datachannel(channel):
        @channel.on("message")
        def on_message(raw):
            try:
                d=json.loads(raw)
                typ=d.get("type")
                x=max(0,min(1,float(d.get("x",0))))*pyautogui.size().width
                y=max(0,min(1,float(d.get("y",0))))*pyautogui.size().height
                if typ=="move": pyautogui.moveTo(x,y,_pause=False)
                elif typ=="down": pyautogui.moveTo(x,y,_pause=False);pyautogui.mouseDown(button="left")
                elif typ=="up": pyautogui.mouseUp(button="left")
                elif typ=="key" and d.get("key") in ["w","a","s","d","space","shift","e","q","f","escape","enter","r"]:
                    pyautogui.keyDown(d["key"]) if d.get("down") else pyautogui.keyUp(d["key"])
            except Exception as e: print("Input issue:",e)
    @pc.on("connectionstatechange")
    async def state_change():
        print("WebRTC:",pc.connectionState)
    async with websockets.connect(SIGNAL_URL,max_size=2**20) as ws:
        await ws.send(json.dumps({"type":"join","role":"host","code":code}))
        print("Waiting for your tablet to connect...")
        async for raw in ws:
            msg=json.loads(raw)
            if msg.get("type")=="peer-ready":
                offer=await pc.createOffer();await pc.setLocalDescription(offer)
                while pc.iceGatheringState != "complete":
                    await asyncio.sleep(0.1)
                await ws.send(json.dumps({"type":"offer","sdp":pc.localDescription.sdp,"descriptionType":pc.localDescription.type}))
            elif msg.get("type")=="answer":
                await pc.setRemoteDescription(RTCSessionDescription(sdp=msg["sdp"],type=msg.get("descriptionType","answer")))
                print("Connected! Keep this window open.")
            elif msg.get("type")=="candidate":
                # ICE trickle is intentionally not used; candidates are included in SDP.
                pass
            elif msg.get("type")=="peer-left":
                print("Tablet disconnected.")
            elif msg.get("type")=="error": print("Server:",msg.get("message"))
    await pc.close()

if __name__=="__main__":
    try: asyncio.run(main())
    except KeyboardInterrupt: print("\nStopped.")
