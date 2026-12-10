const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');
const source=['signing.js','observer.js'].map(name=>fs.readFileSync(path.join(__dirname,'../src-tauri/src/cloud/driver/native/xunlei_auth',name),'utf8')).join('\n');
const token=sub=>'header.'+Buffer.from(JSON.stringify({sub,exp:4000000000})).toString('base64url')+'.sig';
const h=(sub='a')=>({'Authorization':'Bearer '+token(sub),'X-Client-Id':'Xqp0kJBXWhwaTpB6','X-Device-Id':'device','X-Captcha-Token':'ticket'});
function fixture(origin='https://pan.xunlei.com') {
  const replies=[];const calls=[];
  class Xhr {open(){} setRequestHeader(){} send(){} addEventListener(type,callback){this.callback=callback;} }
  const window={PAN_VERSION:'future-version',addEventListener(type,callback){this.message=callback;},fetch:(...args)=>{calls.push(args);return Promise.resolve(replies.shift());}};
  const context=vm.createContext({window,location:{origin,href:origin+'/'},navigator:{userAgent:'Browser'},Headers,Request,URL,XMLHttpRequest:Xhr,atob});
  vm.runInContext(source,context);
  return {window,calls,replies,Xhr,snapshot:()=>JSON.parse(JSON.stringify(window.__versadownXunleiAuth.snapshot())),
    async request(url,headers=h(),status=200,value={files:[]},method='GET',body){
      const response={status,clone:()=>({json:()=>Promise.resolve(value)})};replies.push(response);
      assert.equal(await window.fetch(url,{headers,method,body}),response);
      await new Promise(resolve=>setImmediate(resolve));
    }};
}
const root='https://api-pan.xunlei.com/drive/v1/files?parent_id=';
test('observes successful official root without generating any extra request',async()=>{
  const f=fixture();await f.request(root);
  assert.equal(f.calls.length,1);assert.equal(f.snapshot().access_token,token('a'));
  assert.equal(f.snapshot().user_id,'a');assert.equal(f.snapshot().web_security.captcha_token,'ticket');
});
test('rejected, malformed, foreign and non-root responses cannot authorize',async()=>{
  for(const [url,status,value] of [[root,401,{files:[]}],[root,200,{}],[root+'nested',200,{files:[]}],['https://api-pan.xunlei.com.evil.test/drive/v1/files',200,{files:[]}]]){
    const f=fixture();await f.request(url,h(),status,value);assert.equal(f.snapshot().pending,true);
  }
});
test('account change invalidates the earlier candidate until new root succeeds',async()=>{
  const f=fixture();await f.request(root);await f.request('https://xluser-ssl.xunlei.com/v1/user/me',h('b'),200,{sub:'b'});
  assert.equal(f.snapshot().pending,true);await f.request(root,h('b'));assert.equal(f.snapshot().user_id,'b');
});
test('captures only matching official captcha metadata',async()=>{
  const f=fixture();await f.request('https://xluser-ssl.xunlei.com/v1/user/me',h(),200,{sub:'a'});
  await f.request('https://xluser-ssl.xunlei.com/v1/shield/captcha/init',{},200,{captcha_token:'ticket',expires_in:600},'POST',JSON.stringify({client_id:'Xqp0kJBXWhwaTpB6',device_id:'device',meta:{user_id:'a',package_name:'pan.xunlei.com',client_version:'future-version',captcha_sign:'official-sign',timestamp:String(Date.now())}}));
  await f.request(root);assert.equal(f.snapshot().web_security.captcha_sign,'official-sign');
  assert.equal(f.calls.length,3);
});
test('keeps a fresh captcha captured before the first bearer request',async()=>{
  const f=fixture();
  await f.request('https://xluser-ssl.xunlei.com/v1/shield/captcha/init',{},200,{captcha_token:'ticket',expires_in:600},'POST',JSON.stringify({client_id:'Xqp0kJBXWhwaTpB6',device_id:'device',meta:{user_id:'a',package_name:'pan.xunlei.com',client_version:'future-version',captcha_sign:'official-sign',timestamp:String(Date.now())}}));
  await f.request(root);
  assert.equal(f.snapshot().web_security.captcha_sign,'official-sign');
  assert.equal(f.calls.length,2);
  await f.request(root,h('b'));
  assert.equal(f.snapshot().web_security.captcha_sign,undefined);
});
test('binds late captcha response parsing to the already validated root ticket',async()=>{
  const f=fixture();
  const xhr=new f.Xhr();xhr.open('POST','https://xluser-ssl.xunlei.com/v1/shield/captcha/init');
  xhr.send(JSON.stringify({client_id:'Xqp0kJBXWhwaTpB6',device_id:'device',meta:{user_id:'a',package_name:'pan.xunlei.com',client_version:'future-version',captcha_sign:'late-official-sign',timestamp:String(Date.now())}}));
  await f.request(root);
  assert.equal(f.snapshot().web_security.captcha_sign,undefined);
  xhr.status=200;xhr.responseText=JSON.stringify({captcha_token:'ticket',expires_in:600});xhr.callback();
  assert.equal(f.snapshot().web_security.captcha_sign,'late-official-sign');
  assert.equal(f.snapshot().web_security.user,undefined);
});
test('binds an anonymous Request-body captcha only after matching device root succeeds',async()=>{
  const f=fixture(),stamp=Date.now();
  const body=JSON.stringify({client_id:'Xqp0kJBXWhwaTpB6',device_id:'device',meta:{user_id:'0',package_name:'pan.xunlei.com',client_version:'future-version',captcha_sign:'anonymous-sign',timestamp:stamp}});
  const request=new Request('https://xluser-ssl.xunlei.com/v1/shield/captcha/init',{method:'POST',body});
  f.replies.push({status:200,clone:()=>({json:()=>Promise.resolve({captcha_token:'ticket',expires_in:600})})});
  await f.window.fetch(request);
  await new Promise(resolve=>setTimeout(resolve,20));
  assert.equal(f.snapshot().pending,true);
  await f.request(root);
  assert.equal(f.snapshot().web_security.captcha_sign,'anonymous-sign');
  assert.equal(f.snapshot().web_security.timestamp,String(stamp));
  assert.equal(request.bodyUsed,false);
  await f.request(root,h('b'));
  assert.equal(f.snapshot().web_security.captcha_sign,undefined);
});
for(const version of ['1.93.44','1.93.49']) test(`reads the official ${version} signing graph without executing factories or pinning version or names`,async()=>{
  const recorded=require(`./fixtures/xunlei-signing-${version}.json`);
  for(const rename of [false,true]){
    const f=fixture();
    f.window.PAN_VERSION=rename?'future-version':recorded.version;
    const modules=Object.fromEntries(Object.entries(recorded.modules).map(([id,source])=>[
      id,vm.runInNewContext('('+ (rename?source.replaceAll('pub','pubChanged'):source)+')')
    ]));
    f.window.webpackJsonp=[[[105],modules]];
    await f.request(root);
    assert.deepEqual(f.snapshot().signing_salts,recorded.salts);
    // A changed/unrecognized graph must leave no guessed recipe.
    delete modules[Object.keys(modules)[0]];
    assert.deepEqual(f.snapshot().signing_salts,[]);
  }
});
test('retains the empty suffix hashing step from the official 1.93.49 graph',async()=>{
  const {createHash}=require('node:crypto');
  const recorded=require('./fixtures/xunlei-signing-1.93.49.json');
  const f=fixture();
  f.window.PAN_VERSION=recorded.version;
  f.window.webpackJsonp=[[[105],Object.fromEntries(Object.entries(recorded.modules).map(([id,source])=>[
    id,vm.runInNewContext('('+source+')')
  ]))]];
  await f.request(root);
  const salts=f.snapshot().signing_salts;
  assert.equal(salts.length,15);
  assert.equal(salts[3],'');
  const v=recorded.vector;
  const initial=v.client_id+v.client_version+v.package_name+v.device_id+v.timestamp;
  const digest=steps=>'1.'+steps.reduce((input,salt)=>createHash('md5').update(input+salt).digest('hex'),initial);
  // The fixture vector was checked independently against the captured pure
  // official graph. Omitting the empty suffix removes a required MD5 round.
  assert.equal(digest(salts),v.signature);
  assert.notEqual(digest(salts.filter(Boolean)),v.signature);
});
test('does not install on a foreign or non-HTTPS origin',()=>{
  for(const origin of ['http://pan.xunlei.com','https://i.xunlei.com','https://pan.xunlei.com.evil.test'])assert.equal(fixture(origin).window.__versadownXunleiAuth,undefined);
});
test('observes XMLHttpRequest root responses used by the official page',()=>{
  const f=fixture(),xhr=new f.Xhr();xhr.open('GET',root);
  for(const [key,value] of Object.entries(h()))xhr.setRequestHeader(key,value);
  xhr.send();xhr.status=200;xhr.responseText=JSON.stringify({files:[]});xhr.callback();
  assert.equal(f.snapshot().user_id,'a');assert.equal(f.calls.length,0);
});
test('retains a matching OAuth refresh token captured before the first authenticated request',async()=>{
  const f=fixture();
  await f.request('https://xluser-ssl.xunlei.com/v1/auth/token',{},200,{access_token:token('a'),refresh_token:'refresh-a'},'POST');
  await f.request(root);assert.equal(f.snapshot().refresh_token,'refresh-a');
});
test('reports incompatible password form only from the trusted official iframe',()=>{
  const f=fixture();
  f.window.message({origin:'https://i.xunlei.com.evil.test',data:{type:'versadown-xunlei-password',error:'plugin_update_required'}});
  assert.equal(f.snapshot().pending,true);
  f.window.message({origin:'https://i.xunlei.com',data:{type:'versadown-xunlei-password',error:'plugin_update_required'}});
  assert.equal(f.snapshot().authorization_error,'plugin_update_required');
});
