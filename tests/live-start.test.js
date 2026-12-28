const test=require('node:test')
const assert=require('node:assert/strict')
const live=require('../miniprogram/api/live')
const transport=require('../miniprogram/api/transport')

test('首页账号安全和微信提醒可由静态 require 找到，避免微信过滤无依赖文件时漏包',()=>{
  const fs=require('node:fs')
  const path=require('node:path')
  const root=path.join(__dirname,'../miniprogram')
  const seen=new Set()
  function visit(file){
    if(seen.has(file))return
    seen.add(file)
    const source=fs.readFileSync(file,'utf8')
    // The IDE can miss ...require('./module') inside an object spread.
    assert.doesNotMatch(source,/\.\.\.\s*require\s*\(/,path.relative(root,file))
    for(const [,name] of source.matchAll(/^const .*?=\s*require\(['"](\.[^'"]+)['"]\)/gm)){
      visit(require.resolve(path.resolve(path.dirname(file),name)))
    }
  }
  visit(path.join(root,'pages/home/index.js'))
  for(const name of ['security','subscriptions']){
    assert.ok(seen.has(path.join(root,'api',name+'.js')),name)
  }
  assert.equal(typeof live.openSecurity,'function')
  assert.equal(typeof live.openReminders,'function')
})

test('真机调试 80058：定位用途说明非空且不超过 30 字',()=>{
  const app=require('../miniprogram/app.json')
  const desc=app.permission['scope.userLocation'].desc
  assert.ok(desc.trim().length>0)
  assert.ok(desc.length<=30,'定位说明长度为 '+desc.length+'，上限为 30')
  assert.ok(app.requiredPrivateInfos.includes('getLocation'))
})

function runtime(t){
  const calls=[]
  const storage=new Map([['campus:wechat:remembered',true]])
  const home={...live,data:{},setData(change){Object.assign(this.data,change)}}
  global.getCurrentPages=()=>[home,{}]
  global.wx={
    setStorageSync:(key,value)=>storage.set(key,value),
    getStorageSync:key=>storage.get(key),
    removeStorageSync:key=>storage.delete(key),
    pageScrollTo(){},
    getAccountInfoSync:()=>({miniProgram:{envVersion:'develop'}}),
    login:({success})=>success({code:'fixture'}),
    request({url,success}){
      const path=new URL(url).pathname
      calls.push(path)
      const profile={id:'5',name:'测试',binding:'approved',unreadCount:2,grants:[{role:'admin',areaId:'2'}]}
      const data=path.endsWith('/sessions/wechat')
        ? {profile,sessionToken:'test-'+calls.length,expiresAt:new Date(Date.now()+3600000).toISOString()}
        : {items:[],total:0}
      success({statusCode:200,data})
    }
  }
  t.after(()=>{
    if(!global.wx)return
    delete wx.getDeviceInfo
    transport.configurePreview()
    delete global.wx
    delete global.getCurrentPages
  })
  return {home,calls,storage}
}

test('审核页下拉复用临时身份，审核通过停用临时身份后只换一次微信会话',async t=>{
  const {home,calls}=runtime(t)
  const request=wx.request
  let approved=false
  home.session='applicant'
  home.expiresAt=Date.now()+60000
  home.data={...live.initialData(),live:true,binding:'pending'}
  wx.request=o=>{
    if(!o.url.endsWith('/me'))return request(o)
    assert.equal(o.header.Authorization,'Bearer applicant')
    o.success(approved?{statusCode:401,data:{code:'SESSION_REQUIRED'}}:
      {statusCode:200,data:{id:'90',binding:'pending',grants:[]}})
  }
  await home.refreshBinding()
  assert.equal(home.data.binding,'pending')
  assert.equal(home.session,'applicant')
  assert.deepEqual(calls,[])
  approved=true
  await home.refreshBinding()
  assert.equal(home.data.binding,'approved')
  assert.equal(home.data.liveName,'测试')
  assert.notEqual(home.session,'applicant')
  assert.equal(calls.filter(path=>path.endsWith('/sessions/wechat')).length,1)
  home.onUnload()
})

test('有效期最后 30 秒首页和子页继续复用微信或学号会话',async t=>{
  const {home,calls}=runtime(t)
  await home.startLive()
  const token=home.session
  const profile={id:'5',name:'测试',binding:'approved',grants:[{role:'admin',areaId:'2'}]}
  for(const student of [false,true]){
    home.data.studentSession=student
    home.expiresAt=Date.now()+15000
    assert.equal((await transport.childSession()).sessionToken,token)
    await home.loadLive(null,{knownProfile:profile})
    assert.equal(home.session,token)
    assert.equal(home.data.liveError,'')
    assert.equal(calls.at(-1),'/api/v1/tasks')
  }
  assert.equal(calls.filter(path=>path.endsWith('/sessions/wechat')).length,1)
})

test('首页一次换码即取身份与未读数，子页面只复用同源有效会话',async t=>{
  const {home,calls}=runtime(t)
  await home.startLive()
  assert.deepEqual(calls,['/api/v1/sessions/wechat','/api/v1/tasks'])
  assert.equal(home.data.unreadCount,2)
  assert.equal((await transport.childSession()).sessionToken,home.session)
  assert.notEqual((await transport.childSession(true)).sessionToken,home.session)
  transport.configurePreview('http://192.168.1.2:8080')
  assert.notEqual((await transport.childSession()).sessionToken,home.session)
  transport.configurePreview()
  home.expiresAt=Date.now()
  assert.notEqual((await transport.childSession()).sessionToken,home.session)
  global.getCurrentPages=()=>[home]
  const expired=home.session
  const renewed=await transport.childSession(false,true)
  assert.notEqual(renewed.sessionToken,expired)
  assert.equal(home.session,renewed.sessionToken)
})

test('取消退出保持原会话，确认后只撤销当前会话，重开和子页均不能自动登录',async t=>{
  const {home,calls,storage}=runtime(t)
  await home.startLive()
  const token=home.session
  storage.set('sample-draft','保留')
  Object.assign(home.data,{liveTab:3,tasks:[{id:'2'}],messages:[{title:'私人消息'}],personNo:'M1'})
  home.checks={secret:'input'}
  wx.showModal=o=>o.success({confirm:false})
  home.confirmLogout()
  assert.equal(home.session,token)
  const request=wx.request
  let finish
  wx.request=o=>{
    assert.equal(o.header.Authorization,'Bearer '+token)
    assert.ok(o.url.endsWith('/sessions/logout'))
    finish=()=>o.success({statusCode:200,data:{signedOut:true}})
  }
  home.reminderId='81'
  home.reminderAttempt={}
  const exiting=home.logout()
  assert.equal(home.reminderId,null)
  assert.equal(home.reminderAttempt,null)
  assert.equal(home.session,null)
  assert.equal(home.data.liveName,'')
  assert.deepEqual(home.data.roleOptions,[])
  assert.equal(home.data.personNo,'')
  assert.deepEqual(home.checks,{})
  assert.deepEqual(home.data.tasks,[])
  assert.deepEqual(home.data.messages,[])
  assert.equal(home.data.signingOut,true)
  assert.equal(home.signIn(),undefined)
  finish()
  await exiting
  assert.equal(storage.get('sample-draft'),'保留')
  assert.ok(![...storage.values()].includes(token))
  wx.request=request
  const reopened={...live,data:live.initialData(),setData:home.setData}
  await reopened.startLive()
  assert.equal(reopened.data.signedOut,true)
  await assert.rejects(transport.childSession(true),/请先在首页登录/)
  assert.equal(calls.length,2)
  await reopened.signIn()
  assert.equal(reopened.data.signedOut,false)
  assert.equal(reopened.data.liveName,'测试')
  assert.equal(transport.signedOut(),false)
})

test('断网退出立即隐藏本机信息，提示远端未确认，登录失败仍停在登录页',async t=>{
  const {home}=runtime(t)
  await home.startLive()
  wx.request=o=>o.fail({errMsg:'network error'})
  await home.logout()
  assert.equal(home.data.signedOut,true)
  assert.match(home.data.logoutHint,/服务器未确认/)
  await home.signIn()
  assert.equal(home.data.busy,false)
  assert.equal(home.data.signedOut,true)
  assert.equal(transport.signedOut(),true)
})

test('退出后迟到的消息不会重新显示',async t=>{
  const {home}=runtime(t)
  await home.startLive()
  let late
  wx.request=o=>{
    if(o.url.includes('/notices?'))late=()=>o.success({statusCode:200,data:{items:[],unreadCount:7}})
    else o.success({statusCode:200,data:{signedOut:true}})
  }
  const pending=home.openInbox()
  await home.logout()
  late()
  await pending
  assert.equal(home.data.inboxOpen,false)
  assert.equal(home.data.unreadCount,0)
})

test('手机联调参数只用于开发版，普通 live 启动恢复回环地址',async t=>{
  const {home,calls}=runtime(t)
  const address='http://10.1.2.3:8080'
  await home.startLive(encodeURIComponent(address))
  assert.equal(transport.base,address+'/api/v1')
  const simulator=runtime(t).home
  await simulator.startLive()
  assert.equal(transport.base,'http://127.0.0.1:8080/api/v1')
  for(const value of ['%','http://10.0.0.999:8080','http://example.org:8080','http://192.168.1.2:3306']){
    assert.throws(()=>transport.configurePreview(value))
  }
  wx.getAccountInfoSync=()=>({miniProgram:{envVersion:'release'}})
  assert.throws(()=>transport.configurePreview(address))
  assert.equal(calls.length,2)
})

test('同一个 live 编译项按设备选址，真机无可用地址时不向回环发送登录请求',async t=>{
  const {home,calls}=runtime(t)
  const phoneOrigin=encodeURIComponent('http://10.1.2.3:8080')
  wx.getDeviceInfo=()=>({platform:'ios'})
  await home.startLive()
  assert.match(home.data.liveError,/指向手机自身/)
  assert.equal(calls.length,0)
  assert.throws(()=>transport.configurePreview('http%3a%2f%2f127.0.0.1%3a8080'),/指向手机自身/)
  await home.startLive(undefined,phoneOrigin)
  assert.equal(transport.base,'http://10.1.2.3:8080/api/v1')
  assert.equal(calls.length,2)
  wx.getDeviceInfo=()=>({platform:'devtools'})
  transport.configurePreview(undefined,phoneOrigin)
  assert.equal(transport.base,'http://127.0.0.1:8080/api/v1')
  wx.getDeviceInfo=()=>({platform:'android'})
  transport.configurePreview(undefined,phoneOrigin)
  assert.equal(transport.base,'http://10.1.2.3:8080/api/v1')
  wx.getAccountInfoSync=()=>({miniProgram:{envVersion:'release'}})
  assert.throws(()=>transport.configurePreview(undefined,phoneOrigin))
})

test('编辑说明只传当前检查项变化和点位反馈',()=>{
  const item={editable:true,verdict:'abnormal',note:'',photos:[],minAbnormalPhotos:1}
  const point={id:'7',items:[item]}
  let patch
  const page={...live,data:{detail:{points:[point]},expanded:'7'},setData(d){patch=d}}
  page.editCheck({currentTarget:{dataset:{idx:0}},detail:{value:'门锁损坏'}})
  assert.equal(patch['detail.points[0].items[0].note'],'门锁损坏')
  assert.equal(patch['detail.points[0].missing'],1)
  assert.ok(!('detail' in patch))
})

test('新设备选学号，改密提示可推迟，失效不会回切微信管理员',async t=>{
  const {home,calls,storage}=runtime(t)
  storage.clear()
  Object.assign(home.data,live.initialData())
  await home.startLive()
  assert.equal(home.data.signedOut,true)
  assert.deepEqual(calls,[])
  home.toggleLogin()
  let prompted=0
  wx.showModal=o=>{prompted++;o.success({confirm:false})}
  wx.login=()=>assert.fail('unexpected WeChat login')
  wx.request=({url,success})=>{
    calls.push(url)
    success({statusCode:200,data:{sessionToken:'campus-session',expiresAt:new Date(Date.now()+3600000).toISOString(),
      passwordChangeRecommended:true,profile:{id:'90',binding:'approved',name:'同学',grants:[{role:'student'}]}}})
  }
  await home.submitStudent({detail:{value:{personNo:'900090',password:'demo-only'}}})
  assert.equal(prompted,1)
  assert.equal(home.data.student,true)
  assert.equal(home.data.managed,false)
  assert.equal(home.data.changingPassword,false)
  assert.deepEqual([...storage.values()],[false])
  assert.equal((await transport.childSession()).sessionToken,'campus-session')
  home.expiresAt=Date.now()
  await assert.rejects(transport.childSession(),/学号登录已过期/)
  assert.equal(home.session,null)
  assert.equal(home.data.signedOut,true)
  assert.equal(home.data.studentForm,true)
  assert.equal(calls.length,1)
  transport.configurePreview('http://192.168.1.2:8080')
  await assert.rejects(transport.request('/sessions/student',null,{}),/HTTPS/)
  assert.equal(calls.length,1)
})

test('翻页仅保留一页，全部已读仍使用第一页最新消息的时间',async t=>{
  const {home}=runtime(t)
  Object.assign(home.data,live.initialData())
  home.session='test'
  const createdAt=i=>new Date(1798000000000-i*1000).toISOString()
  let cutoff
  wx.request=({url,data,success})=>{
    if(data){cutoff=data.selection.through;return success({statusCode:200,data:{}})}
    const page=Number(new URL(url).searchParams.get('page'))
    const items=Array.from({length:20},(_,idx)=>{
      const id=(page-1)*20+idx
      return {id:String(id),createdAt:createdAt(id)}
    })
    success({statusCode:200,data:{total:40,unreadCount:40,items}})
  }
  await home.openInbox()
  await home.moreInbox()
  assert.equal(home.data.messages.length,20)
  assert.equal(home.data.messages[0].id,'20')
  await home.previousInbox()
  assert.equal(home.data.messages[0].id,'0')
  await home.moreInbox()
  await home.readInbox()
  assert.equal(cutoff,createdAt(0))
  home.closeInbox()
  assert.deepEqual(home.data.messages,[])
  assert.equal(home.data.messageThrough,null)
})

test('微信登录冲突可取消，确认时只发送一次性凭据，不重复使用微信 code',async t=>{
  const {home,storage}=runtime(t)
  let consent=false
  const routes=[]
  wx.showModal=o=>o.success({confirm:consent})
  wx.getDeviceInfo=()=>({platform:'devtools'})
  wx.request=({url,data,success})=>{
    const route=url.split('/').pop()
    routes.push(route)
    if(route==='wechat'){
      assert.equal(data.platform,'devtools')
      return success({statusCode:409,data:{code:'SESSION_ACTIVE',challenge:'test-ticket'}})
    }
    assert.deepEqual(data,{challenge:'test-ticket'})
    success({statusCode:200,data:route==='cancel'?{cancelled:true}:{sessionToken:'fresh',expiresAt:new Date(Date.now()+3600000).toISOString(),
      profile:{id:'5',binding:'approved',name:'测试',grants:[{role:'student'}]}}})
  }
  Object.assign(home.data,live.initialData())
  await home.startLive()
  assert.equal(home.data.signedOut,true)
  assert.equal(storage.get('campus:wechat:remembered'),false)
  consent=true
  await home.signIn()
  assert.equal(home.session,'fresh')
  assert.deepEqual(routes,['wechat','cancel','wechat','confirm'])
})
test('旧端检测到接管后清空身份并提醒，迟到的旧请求不影响新会话',async t=>{
  const {home,storage}=runtime(t)
  await home.startLive()
  const previous=home.session,owner=home.draftOwner
  const draft={version:1,items:[{key:'light',note:'灯不亮',photos:[]}]}
  storage.set(owner+':201',structuredClone(draft))
  let prompts=0
  wx.showModal=o=>{assert.match(o.title,/别处登录/);prompts++}
  wx.request=({success})=>success({statusCode:401,data:{code:'SESSION_REPLACED',message:'账号于 14:32 在另一会话登录'}})
  await home.checkSession()
  assert.equal(prompts,1)
  assert.equal(home.session,null)
  assert.equal(home.data.signedOut,true)
  assert.equal(home.data.liveName,'')
  assert.match(home.data.logoutHint,/14:32/)
  assert.equal(storage.get('campus:wechat:remembered'),false)
  assert.deepEqual(storage.get(owner+':201'),draft)
  assert.equal(home.draftOwner,null)
  home.session='new'
  await assert.rejects(transport.request('/me',previous))
  assert.equal(home.session,'new')
  assert.equal(prompts,1)
})
test('前台待确认提示只弹一次，拒绝请求保留当前会话，网络错误不踢人',async t=>{
  const {home}=runtime(t)
  await home.startLive()
  const token=home.session
  let warnings=0,reject=0
  wx.showToast=()=>{}
  wx.showModal=o=>{warnings++;o.success({confirm:false})}
  wx.request=({url,success})=>{
    if(url.endsWith('revoke-others')){reject++;return success({statusCode:200,data:{revoked:true}})}
    success({statusCode:200,data:{pending:true}})
  }
  await home.checkSession()
  await home.checkSession()
  assert.equal(warnings,1)
  await home.revokeOthers()
  assert.equal(reject,1)
  wx.request=({fail})=>fail({})
  await home.checkSession()
  assert.equal(home.session,token)
})

test('被接管后选择改密，须重新验证同一学号才进入改密页面',async t=>{
  const {home}=runtime(t)
  Object.assign(home.data,live.initialData(),{live:true,studentSession:true})
  home.session='original'
  home.draftOwner=transport.storageOwner('90')
  wx.showModal=o=>o.success({confirm:true})
  home.sessionReplaced('original','账号已在另一会话登录')
  assert.equal(home.session,null)
  assert.equal(home.data.changingPassword,false)
  assert.equal(home.data.studentForm,true)
  wx.request=({success})=>success({statusCode:200,data:{sessionToken:'verified',expiresAt:new Date(Date.now()+3600000).toISOString(),
    profile:{id:'90',name:'测试同学',binding:'approved',grants:[{role:'student'}]}}})
  await home.submitStudent({detail:{value:{personNo:'900090',password:'demo-only'}}})
  assert.equal(home.data.changingPassword,true)
  assert.equal(home.data.liveTab,3)
})

function restartable(t,student=false){
  const {home,storage}=runtime(t)
  const encrypted=new Map(),routes=[]
  wx.canIUse=name=>['setStorage.object.encrypt','getStorage.object.encrypt'].includes(name)
  wx.setStorage=({key,data,encrypt,success})=>{
    assert.equal(encrypt,true)
    encrypted.set(key,data)
    success()
  }
  wx.getStorage=({key,encrypt,success})=>{
    assert.equal(encrypt,true)
    success({data:encrypted.get(key)})
  }
  wx.removeStorageSync=key=>encrypted.delete(key)
  const expiresAt=new Date(Date.now()+3600000).toISOString()
  let n=0
  wx.request=({url,header,data,success})=>{
    const route=url.split('/').pop()
    routes.push(route)
    if(route==='logout')return success({statusCode:200,data:{signedOut:true}})
    if(route==='resume'){
      assert.equal(header.Authorization,undefined)
      assert.deepEqual(data,{ticket:'one-use-'+n})
    }
    n++
    success({statusCode:200,data:{sessionToken:'business-only',expiresAt,resumeTicket:'one-use-'+n,
      ...(student?{passwordChangeRecommended:false}:{}),
      profile:{id:'90',name:'成员'+n,binding:'approved',grants:[{role:'student'}]}}})
  }
  Object.assign(home.data,live.initialData())
  const reopen=()=>({...live,data:live.initialData(),setData:home.setData})
  async function start(){
    if(student)storage.clear()
    await home.startLive()
    if(student){
      home.toggleLogin()
      await home.submitStudent({detail:{value:{personNo:'900090',password:'password-only'}}})
    }
  }
  return {home,storage,encrypted,routes,start,reopen}
}

for(const student of [false,true])test((student?'学号':'微信')+'冷启动只用加密一次性凭据，恢复最新资料，退出后不再恢复',async t=>{
  const {home,storage,encrypted,routes,start,reopen}=restartable(t,student)
  await start()
  assert.equal(home.data.liveName,'成员1')
  assert.doesNotMatch(JSON.stringify([...storage]),/business-only|one-use-|password-only|成员/)
  assert.deepEqual(Object.keys([...encrypted.values()][0]).sort(),['base','expiresAt','ticket'])
  const second=reopen()
  await second.startLive()
  assert.equal(second.data.studentSession,student)
  assert.equal(second.data.liveName,'成员2')
  assert.equal(second.expiresAt,home.expiresAt)
  const third=reopen()
  await third.startLive()
  assert.equal(third.data.liveName,'成员3')
  assert.equal(encrypted.size,1)
  await third.logout()
  assert.equal(encrypted.size,0)
  const fourth=reopen()
  await fourth.startLive()
  assert.equal(fourth.data.signedOut,true)
  assert.deepEqual(routes,[student?'student':'wechat','resume','resume','logout'])
})
test('切换地址不发恢复凭据，网络故障不展示旧资料，重试后可恢复',async t=>{
  const {start,reopen,routes}=restartable(t,true)
  await start()
  const other=reopen()
  await other.startLive('http://192.168.1.2:8080')
  assert.equal(other.data.signedOut,true)
  assert.deepEqual(routes,['student'])
  const request=wx.request
  wx.request=o=>o.fail({errMsg:'timeout'})
  const second=reopen()
  await second.startLive()
  assert.equal(second.data.liveName,'')
  assert.equal(second.session,undefined)
  wx.request=request
  await second.retryLive()
  assert.equal(second.data.liveName,'成员2')
  assert.deepEqual(routes,['student','resume'])
})
test('接管后不尝试自动换码或回切微信，清除已撤销的恢复凭据',async t=>{
  const {start,reopen,encrypted}=restartable(t,true)
  await start()
  wx.request=o=>o.success({statusCode:401,data:{code:'SESSION_REPLACED',message:'账号在其他设备登录'}})
  const second=reopen()
  await second.startLive()
  assert.equal(second.data.signedOut,true)
  assert.equal(second.data.studentForm,true)
  assert.match(second.data.liveError,/其他设备/)
  assert.equal(encrypted.size,0)
  wx.request=()=>assert.fail('不允许自动登录')
  await reopen().startLive()
})
test('不支持加密存储时不持久化任何凭据',async t=>{
  const {start,home,storage,encrypted}=restartable(t,true)
  wx.canIUse=()=>false
  await start()
  assert.equal(home.data.liveName,'成员1')
  assert.equal(encrypted.size,0)
  assert.deepEqual([...storage.values()],[false])
})

test('恢复凭据过期后不联网，保留学号入口，清除密文',async t=>{
  const {start,reopen,encrypted,routes}=restartable(t,true)
  await start()
  const [saved]=encrypted.values()
  saved.expiresAt=new Date(0).toISOString()
  const next=reopen()
  await next.startLive()
  assert.deepEqual(routes,['student'])
  assert.equal(next.data.signedOut,true)
  assert.equal(next.data.studentForm,true)
  assert.equal(encrypted.size,0)
})
test('延迟的缓存写入不能撤销退出操作',async t=>{
  const {encrypted,storage}=restartable(t)
  let finish
  const save=wx.setStorage
  wx.setStorage=opts=>{finish=()=>save(opts)}
  const saving=transport.saveLogin(transport.base,{resumeTicket:'old',expiresAt:new Date(Date.now()+30000).toISOString()})
  transport.markSignedOut()
  finish()
  await saving
  assert.equal(encrypted.size,0)
  assert.equal(storage.get('campus:wechat:remembered'),false)
})

const tick=()=>new Promise(resolve=>setImmediate(resolve))

test('首页连续重试只换一次微信凭证，班次返回前也不重复读取身份',async t=>{
  const {home}=runtime(t)
  const login=t.mock.method(wx,'login'),requests=[]
  const profile={id:'5',binding:'approved',name:'测试',grants:[{role:'admin'}]}
  const tasks=[]
  wx.request=o=>{
    const path=new URL(o.url).pathname.split('/').at(-1)
    requests.push(path)
    if(path==='tasks')return tasks.push(o)
    o.success({statusCode:200,data:path==='me'?profile:{profile,sessionToken:'session',expiresAt:'2099-01-01T00:00:00Z'}})
  }
  const loads=[home.startLive(),...Array.from({length:9},()=>home.retryLive())]
  await tick()
  loads.push(home.retryLive())
  await tick()
  for(const o of tasks)o.success({statusCode:200,data:{items:[],total:0}})
  await Promise.all(loads)
  t.diagnostic('wx.login '+login.mock.callCount()+', HTTP '+requests.length)
  assert.equal(login.mock.callCount(),1)
  assert.deepEqual(requests,['wechat','tasks'])
  assert.equal(home.data.busy,false)
  assert.equal(home.data.liveName,'测试')
  const refresh=home.loadLive()
  await tick()
  tasks.at(-1).success({statusCode:200,data:{items:[],total:0}})
  await refresh
  assert.deepEqual(requests,['wechat','tasks','me','tasks'])
})

for(const student of [false,true])test((student?'学号':'微信')+'恢复请求尚未返回时连续重试只消费一张凭据',async t=>{
  const {start,reopen,routes,encrypted}=restartable(t,student)
  await start()
  const home=reopen(),pending=[],send=wx.request
  const read=t.mock.method(wx,'getStorage')
  wx.request=o=>pending.push(o)
  const loads=[home.startLive()]
  await tick()
  for(let i=0;i<9;i++){
    loads.push(home.retryLive())
    await tick()
  }
  t.diagnostic('resume reads '+read.mock.callCount()+', requests '+pending.length)
  send(pending[0])
  for(const duplicate of pending.slice(1))duplicate.success({statusCode:401,data:{code:'SESSION_REQUIRED'}})
  await Promise.all(loads)
  assert.equal(pending.length,1)
  assert.equal(read.mock.callCount(),1)
  assert.equal(home.data.liveName,'成员2')
  assert.equal(home.data.studentSession,student)
  assert.equal(home.data.signedOut,false)
  assert.equal(encrypted.size,1)
  assert.deepEqual(routes,[student?'student':'wechat','resume'])
})

test('首页同日刷新复用在途请求，换日后旧结果失效，失败后允许重新加载',async t=>{
  const {home}=runtime(t)
  await home.startLive()
  const profile={id:'5',binding:'approved',name:'新资料',grants:[{role:'admin'}]}
  const reads=[],tasks=[]
  wx.request=o=>o.url.endsWith('/me')?reads.push(o):tasks.push(o)
  const batch=Array.from({length:10},()=>home.loadLive())
  const next=home.changeDate({detail:{value:'2031-04-10'}})
  reads.at(-1).success({statusCode:200,data:profile})
  await tick()
  assert.match(tasks[0].url,/from=2031-04-10/)
  tasks[0].fail({errMsg:'timeout'})
  await next
  for(const o of reads.slice(0,-1))o.success({statusCode:403,data:{message:'旧请求'}})
  await Promise.all(batch)
  t.diagnostic('profile requests including date change '+reads.length)
  assert.equal(reads.length,2)
  assert.equal(home.data.liveName,'新资料')
  assert.match(home.data.liveError,/超时/)
  assert.equal(home.data.busy,false)
  const retry=home.retryLive()
  reads.at(-1).success({statusCode:200,data:profile})
  await tick()
  tasks.at(-1).success({statusCode:200,data:{items:[],total:0}})
  await retry
  assert.equal(home.data.liveError,'')
  assert.equal(tasks.length,2)
})

test('未登录的冷启动只读一次登录标记，不发起请求',async t=>{
  const {home,storage,calls}=runtime(t)
  storage.clear()
  const reads=t.mock.method(wx,'getStorageSync')
  await home.startLive()
  const count=reads.mock.calls.filter(c=>c.arguments[0]==='campus:wechat:remembered').length
  t.diagnostic('marker reads '+count)
  assert.equal(count,1)
  assert.equal(home.data.signedOut,true)
  assert.deepEqual(calls,[])
})

test('微信回调晚于卸载时不再换码，也不覆盖下一页会话',async t=>{
  const {home,calls}=runtime(t)
  let finish
  wx.login=o=>{finish=()=>o.success({code:'late'})}
  const opening=home.startLive()
  home.onUnload()
  finish()
  await opening
  assert.deepEqual(calls,[])
  assert.equal(home.liveLoad,null)
})

test('换岗位和切换班次不复用旧查询，迟到结果不清空最新会话',async t=>{
  const {home}=runtime(t)
  await home.startLive()
  const reads=[]
  wx.request=o=>reads.push(o)
  const prior=home.loadLive('101')
  const different=home.loadLive('102')
  home.data.activeRole='worker'
  const changed=home.loadLive('102')
  assert.equal(reads.length,3)
  reads[0].success({statusCode:403,data:{}})
  reads[1].success({statusCode:403,data:{}})
  await Promise.all([prior,different])
  assert.equal(home.data.busy,true)
  assert.ok(home.session)
  const same=home.retryLive()
  assert.equal(reads.length,3)
  reads[2].success({statusCode:200,data:{id:'5',binding:'approved',name:'整改员',grants:[{role:'worker'}]}})
  await Promise.all([same,changed])
  assert.equal(home.data.activeRole,'worker')
  assert.equal(home.data.busy,false)
  assert.equal(home.liveLoad,null)
})

test('切回前台共用未结束的状态检查，状态不变不刷新安全页',async t=>{
  const {home}=runtime(t)
  await home.startLive()
  home.data.security={current:{},pending:false}
  const responses=[]
  wx.request=o=>responses.push(o)
  const updates=[]
  home.setData=patch=>{updates.push(patch);home.data.security.pending=patch['security.pending']}
  wx.showModal=()=>{}
  const first=home.checkSession()
  try{home.watchSession()}finally{home.stopSessionWatch()}
  assert.equal(responses.length,1)
  responses[0].success({statusCode:200,data:{pending:false}})
  await first
  for(const pending of [false,true,true,false]){
    const check=home.checkSession()
    responses.at(-1).success({statusCode:200,data:{pending}})
    await check
  }
  assert.equal(responses.length,5)
  assert.deepEqual(updates,[{'security.pending':true},{'security.pending':false}])
})

test('异地登录提醒弹窗失败可重试，旧提醒不处理后来的登录请求',async t=>{
  const {home}=runtime(t)
  await home.startLive()
  const prompts=[]
  let pending=true,revokes=0
  wx.showModal=o=>prompts.push(o)
  wx.showToast=()=>{}
  wx.request=({url,success})=>{
    if(url.endsWith('revoke-others')){revokes++;return success({statusCode:200,data:{revoked:true}})}
    success({statusCode:200,data:{pending}})
  }
  await home.checkSession()
  assert.equal(prompts.length,1)
  prompts[0].fail?.({errMsg:'fail'})
  await home.checkSession()
  assert.equal(prompts.length,2)
  pending=false
  await home.checkSession()
  pending=true
  await home.checkSession()
  assert.equal(prompts.length,3)
  prompts[1].success({confirm:true})
  assert.equal(revokes,0)
  prompts[2].success({confirm:true})
  assert.equal(revokes,1)
})

test('发码取消与弹窗故障分开反馈，发码结果无法展示时不回显重置码',async t=>{
  const {home}=runtime(t)
  home.session='fixture'
  home.data={campusAdmin:true,security:{current:{}}}
  home.securityRequest={}
  home.setData=patch=>{for(const [key,value] of Object.entries(patch))home.data.security[key.split('.')[1]]=value}
  const prompts=[]
  wx.showModal=o=>prompts.push(o)
  wx.request=({success})=>success({statusCode:200,data:{code:'0000000000'}})
  const issue=()=>home.issueResetCode({detail:{value:{personNo:'10001'}}})
  issue()
  await prompts.shift().success({confirm:false})
  assert.equal(home.data.security.issueError,'')
  issue()
  prompts.shift().fail({errMsg:'fail'})
  assert.match(home.data.security.issueError,/确认/)
  issue()
  await prompts.shift().success({confirm:true})
  prompts.shift().fail({errMsg:'fail'})
  assert.equal(home.data.security.issuing,false)
  assert.match(home.data.security.issueError,/已生成/)
  assert.doesNotMatch(home.data.security.issueError,/0000000000/)
})

test('阻止登录成功后，先前发出的状态查询不能再弹出旧请求',async t=>{
  const {home}=runtime(t)
  home.session='fixture'
  home.data.signedOut=false
  let response,prompts=0
  wx.showToast=()=>{}
  wx.showModal=()=>prompts++
  wx.request=o=>{
    if(o.url.endsWith('/status'))response=o
    else o.success({statusCode:200,data:{revoked:true}})
  }
  const checking=home.checkSession()
  await home.revokeOthers()
  response.success({statusCode:200,data:{pending:true}})
  await checking
  assert.equal(prompts,0)
})
