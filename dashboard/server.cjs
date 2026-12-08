const http = require('node:http');
const fs = require('node:fs/promises');
const path = require('node:path');
const origin = 'http://127.0.0.1:8766';
const files = new Map([['/', ['index.html','text/html']], ['/app.js',['app.js','text/javascript']], ['/style.css',['style.css','text/css']]]);
function createDashboard(initialKey = process.env.NEXON_API_KEY, request = fetch) {
  let key = initialKey;
  let cache = new Map();
  async function nexon(route, credential, entries) {
    const saved = entries.get(route);
    if (saved && saved.until > Date.now()) return saved.data;
    const res = await request('https://open.api.nexon.com/maplestory/v1/' + route, {
      headers:{'x-nxopen-api-key':credential}, signal: AbortSignal.timeout(12000), redirect:'error'
    });
    if (!res.ok) {
      const error = new Error(({400:'요청한 캐릭터의 조회 가능 여부를 확인하세요.',401:'API 키를 확인하세요.',403:'키의 권한과 소유 계정을 확인하세요.',429:'넥슨 호출 한도에 도달했습니다. 잠시 후 다시 시도하세요.'})[res.status] || '넥슨이 조회 요청을 처리하지 못했습니다.');
      error.status = res.status; throw error;
    }
    const data = await res.json();
    entries.set(route,{data,until:Date.now()+60000});
    return data;
  }
  return http.createServer(async (req,res)=>{
    const json = (status,body)=>{res.writeHead(status,{'Content-Type':'application/json; charset=utf-8'});res.end(JSON.stringify(body));};
    res.setHeader('Cache-Control','no-store');
    res.setHeader('X-Content-Type-Options','nosniff');
    res.setHeader('Content-Security-Policy',"default-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'");
    if(req.headers.host !== '127.0.0.1:8766' || (req.headers.origin && req.headers.origin !== origin) || req.headers['sec-fetch-site']==='cross-site' && req.url.startsWith('/api/')) return json(403,{error:'로컬 페이지에서 접속하세요.'});
    try {
      if(req.method==='POST' && req.url==='/api/key'){
        if(req.headers.origin!==origin || req.headers['content-type']!=='application/json') return json(403,{error:'로컬 페이지에서 연결하세요.'});
        let body='';
        for await(const part of req){body+=part;if(body.length>2048)return json(413,{error:'키 길이를 확인하세요.'});}
        let candidate;
        try {candidate=JSON.parse(body).key;} catch {}
        if(typeof candidate!=='string'|| !/^[!-~]{1,1024}$/.test(candidate))return json(400,{error:'발급받은 키를 입력하세요.'});
        const fresh=new Map();
        await nexon('character/list',candidate,fresh);
        key=candidate;cache=fresh;
        return json(200,{connected:true});
      }
      if(req.method!=='GET')return json(405,{error:'지원하지 않는 요청입니다.'});
      if(files.has(req.url)){
        const [name,type]=files.get(req.url);
        const bytes=await fs.readFile(path.join(__dirname,name));
        res.writeHead(200,{'Content-Type':type+'; charset=utf-8'});return res.end(bytes);
      }
      if(!key)return json(401,{error:'내 넥슨 API 키를 연결하세요.'});
      const credential=key, entries=cache;
      const url=new URL(req.url,origin);
      if(!['/api/characters','/api/scheduler'].includes(url.pathname))return json(404,{error:'없는 경로입니다.'});
      const list=await nexon('character/list',credential,entries);
      if(!Array.isArray(list.account_list))throw Error('schema');
      const characters=list.account_list.flatMap(a=>a.character_list||[]);
      if(url.pathname==='/api/characters')return json(200,{characters});
      const id=url.searchParams.get('ocid');
      if(!id||!characters.some(c=>c.ocid===id))return json(404,{error:'내 캐릭터 목록에서 다시 선택하세요.'});
      const state=await nexon('scheduler/character-state?ocid='+encodeURIComponent(id),credential,entries);
      return json(200,state);
    } catch(e){return json(e.status||502,{error:e.status?e.message:'넥슨 데이터에 연결하지 못했습니다. 잠시 후 다시 시도하세요.'});}
  });
}
module.exports={createDashboard};
if(require.main===module)createDashboard().listen(8766,'127.0.0.1',()=>console.log(origin));
