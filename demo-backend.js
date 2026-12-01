/* Показная версия: «бэкенд» работает прямо в браузере и хранит данные в localStorage.
   Сайт (index.html) и панель (admin.html) открываются с одного адреса и видят одни и те же данные. */
(function(){
// Rabbit Hole API: Cloudflare Worker + KV (привязка с именем RH)
// Переменные: ADMIN_TOKEN (секрет, пароль панели), ALLOWED_ORIGIN (https://ИМЯ.github.io),
// необязательно: TG_TOKEN и TG_CHAT для уведомлений о новых заявках в Телеграм.
const DAY = 864e5, CAP = { 1: 2, 2: 4, 3: 5, 4: 5 }, PK = ["wd", "we", "sd", "se", "n1", "n2", "disc"];
const today = () => { const n = new Date(Date.now() + 7 * 36e5); return Math.floor(Date.UTC(n.getUTCFullYear(), n.getUTCMonth(), n.getUTCDate()) / DAY); };
const load = async env => (await env.RH.get("db", "json")) || { nid: 1, B: [], P: {} };
const save = (env, db) => env.RH.put("db", JSON.stringify(db));
const busy = (db, h, a, b) => db.B.some(x => x.h == h && x.st != "rx" && x.from < b && x.to > a);
const same = (a, b) => { a = String(a); b = String(b); let d = a.length ^ b.length; for (let i = 0; i < Math.max(a.length, b.length); i++) d |= (a.charCodeAt(i) || 0) ^ (b.charCodeAt(i) || 0); return d === 0; };

const RHW = {
  async fetch(req, env, ctx) {
    const H = { "Access-Control-Allow-Origin": env.ALLOWED_ORIGIN || "*", "Access-Control-Allow-Headers": "Content-Type, Authorization", "Access-Control-Allow-Methods": "GET,POST,OPTIONS", "Vary": "Origin" };
    const out = (d, s = 200) => new Response(JSON.stringify(d), { status: s, headers: { ...H, "Content-Type": "application/json" } });
    if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: H });
    const p = new URL(req.url).pathname.replace(/\/$/, "");
    let body = {};
    if (req.method === "POST") { try { body = await req.json(); } catch (e) { return out({ error: "bad json" }, 400); } }

    if (p === "/api/state" && req.method === "GET") {
      const db = await load(env);
      return out({ B: db.B.filter(x => x.st != "rx").map(x => ({ h: x.h, from: x.from, to: x.to, st: x.st })), P: db.P });
    }

    if (p === "/api/request" && req.method === "POST") {
      const h = +body.h, a = +body.from, b = +body.to, g = +body.g || 1;
      const name = String(body.name || "").trim().slice(0, 60), phone = String(body.phone || "").trim().slice(0, 20);
      if (!CAP[h] || !Number.isInteger(a) || !Number.isInteger(b) || b <= a || b - a > 60 || a < today() - 1) return out({ error: "Проверьте даты" }, 400);
      if (g < 1 || g > CAP[h]) return out({ error: "Столько гостей в этот дом не поместится" }, 400);
      if (!name || phone.replace(/\D/g, "").length != 11) return out({ error: "Проверьте имя и телефон" }, 400);
      const db = await load(env), digits = phone.replace(/\D/g, "");
      const pend = db.B.filter(x => x.st == "pn");
      if (pend.length >= 50 || pend.filter(x => x.phone.replace(/\D/g, "") == digits).length >= 3) return out({ error: "Слишком много заявок, позвоните нам" }, 429);
      if (busy(db, h, a, b)) return out({ error: "Эти даты только что заняли, выберите другие" }, 409);
      const bk = { id: db.nid++, h, from: a, to: b, st: "pn", name, phone, g, bath: !!body.bath, chan: !!body.chan, wish: String(body.wish || "").trim().slice(0, 300), ts: Date.now() };
      db.B.push(bk); await save(env, db);
      if (env.TG_TOKEN && env.TG_CHAT) ctx.waitUntil(fetch(`https://api.telegram.org/bot${env.TG_TOKEN}/sendMessage`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ chat_id: env.TG_CHAT, text: `Новая заявка: ${name}, ${phone}\nДомик №${h}, гостей: ${g}\nДаты: ${new Date(a * DAY).toISOString().slice(0, 10)} – ${new Date(b * DAY).toISOString().slice(0, 10)}${bk.bath ? "\nХотят баню" : ""}${bk.chan ? "\nХотят чан" : ""}${bk.wish ? "\n" + bk.wish : ""}` }) }).catch(() => {}));
      return out({ booking: { h, from: a, to: b, st: "pn" } });
    }

    if (p.startsWith("/api/admin")) {
      let t = (req.headers.get("Authorization") || "").replace(/^Bearer /, ""); try { t = decodeURIComponent(t); } catch (e) {}
      if (!env.ADMIN_TOKEN || !same(t, env.ADMIN_TOKEN)) return out({ error: "Неверный пароль" }, 401);
      const db = await load(env);
      if (p === "/api/admin" && req.method === "GET") return out({ B: db.B.filter(x => x.st != "rx"), P: db.P });
      if (p === "/api/admin/prices" && req.method === "POST") {
        const P = {};
        for (const i of [1, 2, 3]) { const s = (body.P || {})[i]; if (!s) continue; P[i] = {}; for (const k of PK) { const v = +s[k]; if (!(v >= 0 && v < 1e6)) return out({ error: "Плохая цена" }, 400); P[i][k] = v; } }
        db.P = P; await save(env, db); return out({ ok: true });
      }
      if (p === "/api/admin/booking" && req.method === "POST") {
        const h = +body.h, a = +body.from, b = +body.to;
        if (!CAP[h] || !(b > a) || !["ok", "blk"].includes(body.st)) return out({ error: "Проверьте данные" }, 400);
        if (busy(db, h, a, b)) return out({ error: "На эти даты домик уже занят" }, 409);
        db.B.push({ id: db.nid++, h, from: a, to: b, st: body.st, name: String(body.name || "").slice(0, 60) || "Без имени", phone: String(body.phone || "").slice(0, 20), g: 0, ts: Date.now() });
        await save(env, db); return out({ ok: true });
      }
      const m = /^\/api\/admin\/booking\/(\d+)$/.exec(p);
      if (m && req.method === "POST") {
        const x = db.B.find(y => y.id == +m[1]);
        if (!x) return out({ error: "Не найдено" }, 404);
        if (!["ok", "rx"].includes(body.st)) return out({ error: "Плохой статус" }, 400);
        x.st = body.st; await save(env, db); return out({ ok: true });
      }
    }
    return out({ error: "Not found" }, 404);
  }
};

const K="rh_demo_";
const seed=()=>{const T=today(),m=(h,a,b,st,name,phone,g,x)=>Object.assign({h,from:T+a,to:T+b,st,name,phone,g,ts:Date.now()},x||{});
 const B=[m(1,5,9,"ok","Мария","+7 (900) 222-33-44",2),m(2,3,7,"ok","Олег","+7 (900) 333-44-55",4),m(3,4,8,"ok","Компания Игоря","+7 (900) 444-55-66",5),m(4,2,4,"ok","Елена","+7 (900) 555-66-77",3),m(4,10,14,"ok","Виктор","+7 (900) 666-77-88",5),m(1,16,19,"blk","Ремонт крыльца","",0),
 m(2,12,15,"pn","Анна","+7 (900) 000-00-00",4,{bath:true,wish:"вечером на второй день",ts:Date.now()-35*6e4}),m(3,18,21,"pn","Сергей","+7 (900) 111-22-33",5,{bath:true,chan:true,wish:"",ts:Date.now()-130*6e4})];
 B.forEach((x,i)=>x.id=i+1);const db={nid:20,B,P:{}};localStorage.setItem(K+"db",JSON.stringify(db));return db};
const env={RH:{get:async k=>{const v=localStorage.getItem(K+k);return v?JSON.parse(v):(k=="db"?seed():null)},put:async(k,v)=>localStorage.setItem(K+k,v)}};
const rf=window.fetch.bind(window);
window.fetch=function(u,o){u=String(u);if(u.indexOf("demo:")!==0)return rf(u,o);
 const q=o||{},h=new Headers(q.headers||{});env.ADMIN_TOKEN=decodeURIComponent((h.get("Authorization")||"").replace(/^Bearer /,"")); /* в показе подходит любой пароль */
 return RHW.fetch(new Request("https://demo.local"+u.slice(5),{method:q.method||"GET",headers:h,body:q.body}),env,{waitUntil(){}})};
document.addEventListener("DOMContentLoaded",()=>{const b=document.getElementById("rst");if(!b)return;let a=0;
 b.onclick=()=>{if(!a){a=1;b.textContent="Точно сбросить?";setTimeout(()=>{a=0;b.textContent="Сбросить демо"},3000);return}localStorage.removeItem(K+"db");location.reload()}});
})();
