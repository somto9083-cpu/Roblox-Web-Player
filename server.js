const http = require('http');
const fs = require('fs');
const path = require('path');
const WebSocket = require('ws');

const root = __dirname;
const rooms = new Map();
const attempts = new Map();
const server = http.createServer((req,res)=>{
  const pathname = new URL(req.url,'http://localhost').pathname;
  if(pathname==='/healthz'){res.writeHead(200,{'content-type':'application/json'});return res.end(JSON.stringify({ok:true,service:'roblox-web-player-signaling'}));}
  const file = pathname==='/' ? '/index.html' : pathname;
  const full = path.join(root,decodeURIComponent(file));
  if(!full.startsWith(root)){res.writeHead(403);return res.end('Forbidden');}
  fs.readFile(full,(err,data)=>{
    if(err){res.writeHead(404);return res.end('Not found');}
    const ext=path.extname(full);
    const types={'.html':'text/html; charset=utf-8','.js':'text/javascript; charset=utf-8','.css':'text/css; charset=utf-8','.json':'application/json'};
    res.writeHead(200,{'content-type':types[ext]||'application/octet-stream','cache-control':'no-store'});res.end(data);
  });
});
const wss = new WebSocket.Server({server,path:'/signal'});
function send(ws,obj){if(ws.readyState===WebSocket.OPEN)ws.send(JSON.stringify(obj));}
wss.on('connection',(ws,req)=>{
  const ip=req.socket.remoteAddress||'unknown';
  const now=Date.now(), old=attempts.get(ip)||[];
  const recent=old.filter(t=>now-t<60000);
  if(recent.length>=30){ws.close(1008,'Rate limited');return;}
  recent.push(now);attempts.set(ip,recent);
  let role=null, code=null;
  ws.on('message',raw=>{
    let msg;try{msg=JSON.parse(raw.toString())}catch{return send(ws,{type:'error',message:'Invalid message'});}
    if(msg.type==='join'){
      const c=String(msg.code||'');
      if(!/^\d{6}$/.test(c)||!['host','viewer'].includes(msg.role))return send(ws,{type:'error',message:'Enter a valid six-digit pairing code.'});
      let room=rooms.get(c);
      if(!room){room={host:null,viewer:null,created:Date.now()};rooms.set(c,room);}
      if(Date.now()-room.created>4*60*60*1000){rooms.delete(c);return send(ws,{type:'error',message:'Pairing session expired. Restart the host.'});}
      if(room[msg.role]&&room[msg.role]!==ws)return send(ws,{type:'error',message:'That code is already in use.'});
      role=msg.role;code=c;room[role]=ws;send(ws,{type:'joined',role});
      const other=room[role==='host'?'viewer':'host'];
      if(other)send(other,{type:'peer-ready'});
      return;
    }
    if(!role||!code)return send(ws,{type:'error',message:'Join with your pairing code first.'});
    const room=rooms.get(code);if(!room)return;
    const other=room[role==='host'?'viewer':'host'];
    if(other)send(other,msg);
  });
  ws.on('close',()=>{
    if(!code)return;const room=rooms.get(code);if(!room)return;
    if(room[role]===ws)room[role]=null;
    const other=room[role==='host'?'viewer':'host'];if(other)send(other,{type:'peer-left'});
    if(!room.host&&!room.viewer)rooms.delete(code);
  });
});
setInterval(()=>{const now=Date.now();for(const [c,r] of rooms)if(!r.host&&!r.viewer||now-r.created>4*60*60*1000)rooms.delete(c);},60000).unref();
const port=process.env.PORT||10000;server.listen(port,'0.0.0.0',()=>console.log('Signaling server listening on '+port));
