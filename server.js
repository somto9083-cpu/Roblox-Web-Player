const http = require('http');
const fs = require('fs');
const path = require('path');
const WebSocket = require('ws');
const crypto = require('crypto');

// Passwordless Roblox ownership verification. Roblox passwords are never requested.
const AUTH_SECRET = process.env.AUTH_SECRET || crypto.randomBytes(32).toString('hex');
const FRONTEND_ORIGIN = 'https://roblox-web-player.onrender.com';
function cors(req,res){if(req.headers.origin===FRONTEND_ORIGIN){res.setHeader('Access-Control-Allow-Origin',FRONTEND_ORIGIN);res.setHeader('Access-Control-Allow-Credentials','true');res.setHeader('Access-Control-Allow-Headers','Content-Type');res.setHeader('Access-Control-Allow-Methods','GET,POST,OPTIONS');res.setHeader('Vary','Origin');}}
const challenges = new Map();
const authAttempts = new Map();
function cookieValue(req,name){const h=req.headers.cookie||'';const m=h.match(new RegExp('(?:^|; )'+name+'=([^;]*)'));return m?decodeURIComponent(m[1]):'';}
function sign(value){return crypto.createHmac('sha256',AUTH_SECRET).update(value).digest('hex');}
function getSession(req){const raw=cookieValue(req,'wp_session');const i=raw.lastIndexOf('.');if(i<1)return null;const payload=raw.slice(0,i),mac=raw.slice(i+1);if(!/^[a-f0-9]{64}$/.test(mac)||!crypto.timingSafeEqual(Buffer.from(mac),Buffer.from(sign(payload))))return null;try{const v=JSON.parse(Buffer.from(payload,'base64url').toString());return v.exp>Date.now()?v:null;}catch{return null;}}
function setSession(res,user){const payload=Buffer.from(JSON.stringify({...user,exp:Date.now()+7*86400000})).toString('base64url');res.setHeader('Set-Cookie','wp_session='+payload+'.'+sign(payload)+'; Path=/; HttpOnly; Secure; SameSite=None; Max-Age=604800');}
function json(res,status,obj){res.writeHead(status,{'content-type':'application/json','cache-control':'no-store'});res.end(JSON.stringify(obj));}
function readBody(req){return new Promise((resolve,reject)=>{let b='';req.on('data',c=>{b+=c;if(b.length>8192){reject(new Error('Body too large'));req.destroy();}});req.on('end',()=>{try{resolve(JSON.parse(b||'{}'));}catch{reject(new Error('Invalid JSON'));}});req.on('error',reject);});}
function limited(req){const ip=req.socket.remoteAddress||'unknown',now=Date.now(),a=(authAttempts.get(ip)||[]).filter(t=>now-t<60000);if(a.length>=10)return true;a.push(now);authAttempts.set(ip,a);return false;}

const root = __dirname;
const rooms = new Map();
const attempts = new Map();
const server = http.createServer(async (req,res)=>{
  const pathname = new URL(req.url,'http://localhost').pathname;
  cors(req,res);
  if(req.method==='OPTIONS'){res.writeHead(204);return res.end();}
  if(pathname==='/auth/me'&&req.method==='GET'){const u=getSession(req);return json(res,200,{authenticated:!!u,user:u?{id:u.id,username:u.username,displayName:u.displayName}:null});}
  if(pathname==='/auth/logout'&&req.method==='POST'){res.setHeader('Set-Cookie','wp_session=; Path=/; HttpOnly; Secure; SameSite=None; Max-Age=0');return json(res,200,{ok:true});}
  if(pathname==='/auth/start'&&req.method==='POST'){
    if(limited(req))return json(res,429,{error:'Too many attempts. Wait a minute.'});
    try{const body=await readBody(req),username=String(body.username||'').trim();if(!/^[A-Za-z0-9_]{3,20}$/.test(username))return json(res,400,{error:'Enter a valid Roblox username.'});
      const lookup=await fetch('https://users.roblox.com/v1/usernames/users',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({usernames:[username],excludeBannedUsers:true})});
      if(!lookup.ok)return json(res,502,{error:'Roblox username lookup is temporarily unavailable.'});
      const data=await lookup.json(),u=data.data&&data.data[0];if(!u)return json(res,404,{error:'Roblox username not found.'});
      const code='WP-'+crypto.randomBytes(4).toString('hex').toUpperCase();challenges.set(code,{id:u.id,username:u.name,displayName:u.displayName,expires:Date.now()+10*60000});
      return json(res,200,{ok:true,code,expiresIn:600,username:u.name});
    }catch(e){return json(res,400,{error:e.message||'Could not start verification.'});}
  }
  if(pathname==='/auth/verify'&&req.method==='POST'){
    if(limited(req))return json(res,429,{error:'Too many attempts. Wait a minute.'});
    try{const body=await readBody(req),code=String(body.code||'').trim().toUpperCase(),c=challenges.get(code);if(!c||c.expires<Date.now()){challenges.delete(code);return json(res,400,{error:'Code expired or invalid. Start again.'});}
      const profile=await fetch('https://users.roblox.com/v1/users/'+c.id);if(!profile.ok)return json(res,502,{error:'Could not check your Roblox profile. Try again.'});
      const p=await profile.json();if(!String(p.description||'').includes(code))return json(res,400,{error:'Code not found in your Roblox profile description yet.'});
      challenges.delete(code);setSession(res,{id:c.id,username:c.username,displayName:c.displayName});return json(res,200,{ok:true,user:{id:c.id,username:c.username,displayName:c.displayName}});
    }catch(e){return json(res,400,{error:e.message||'Verification failed.'});}
  }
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
