const warn=require('./diagnostics')
const receipts=require('./receipts')

function unconfirmed(header,write){
  warn(write?'receipt.invalid':'response.invalid')
  return Object.assign(new Error(write?'未能核对操作回执，请保留当前内容并重试':'服务返回的数据无法解析，请重试'),
    {code:'RECEIPT_UNCONFIRMED',traceId:failureTrace(header,200)})
}
const simulator = 'http://127.0.0.1:8080'
let origin = simulator
let preview=null
const base = () => origin + '/api/v1'
function failureTrace(header,statusCode){
  const key=Object.keys(header||{}).find(name=>name.toLowerCase()==='x-trace-id')
  const id=key&&header[key]
  if(typeof id!=='string'||!/^[0-9a-f]{32}$/.test(id))return
  console.info('[CampusGuard] HTTP',statusCode,'traceId='+id)
  return id
}
function headers(token) {
  const result=token?{Authorization:'Bearer '+token}:{}
  if(preview){
    result['X-Campus-Preview']=preview.access
    result['X-Pinggy-No-Screen']='1'
  }
  return result
}
function configurePreview(value,phoneOrigin,reminder=false) {
  origin=simulator
  preview=null
  const phone=['ios','android','ohos'].includes(wx.getDeviceInfo?.()?.platform)
  if(!value&&phone)value=phoneOrigin
  if(!value&&!phone)return
  const invalid=new Error('预览地址无效，请检查启动参数后重新编译')
  if(wx.getAccountInfoSync?.().miniProgram?.envVersion!=='develop')throw invalid
  // Accept only the locally generated endpoint. A launch URL cannot supply an HTTPS host.
  // A service notification has no preview parameters. Reuse only a recent developer selection.
  if(!value&&phone&&reminder){
    try{
      const last=wx.getStorageSync('campus:preview:reminders')
      if(last?.until>Date.now())value=last.origin
    }catch(e){warn('preview.reminder.read',e)}
  }
  function remember(address){
    if(!phone||reminder)return
    try{wx.setStorageSync('campus:preview:reminders',{origin:address,until:Date.now()+86400000})}
    catch(e){warn('preview.reminder.save',e)}
  }
  if(value==='tunnel'){
    let config
    try{config=require('./phone-local')}catch(e){warn('preview.tunnel.load',e)}
    if(!config||!/^https:\/\/[a-z0-9-]+\.run\.pinggy-free\.link$/.test(config.origin)||
        !/^[a-f0-9]{64}$/.test(config.access)||!(config.until>Date.now())){
      throw new Error('手机联调已失效，请在电脑重新启动隧道并扫码')
    }
    origin=config.origin
    remember(value)
    preview=config
    return
  }
  let address
  try{address=decodeURIComponent(value||simulator)}catch{throw invalid}
  if(phone&&address===simulator){
    throw new Error('真机上的 127.0.0.1 指向手机自身，请在开发者工具选择手机联调配置并重新扫码')
  }
  if(address===simulator)return
  const match=/^http:\/\/(\d{1,3}(?:\.\d{1,3}){3}):8080$/.exec(address)
  if(!match)throw invalid
  const parts=match[1].split('.').map(Number)
  const [a,b]=parts
  if(parts.some(n=>n>255)||parts.join('.')!==match[1]||
    !(a===10||a===192&&b===168||a===172&&b>=16&&b<=31))throw invalid
  remember(address)
  origin=address
}
// Notify only the page that still owns this exact token, never a later signed-in user.
function sessionProblem(token,data){
  if(!token||data?.code!=='SESSION_REPLACED')return
  const pages=typeof getCurrentPages==='function'?getCurrentPages():[]
  const home=pages.find(page=>page.session===token&&page.data?.live&&page.sessionReplaced)
  if(home)home.sessionReplaced(token,data.message)
}
function request(route, token, data, detail) {
  const input=data
  if(route==='/sessions/resume'&&origin!==simulator&&!preview)
    return Promise.reject(Object.assign(new Error('请使用加密连接重新登录'),{statusCode:403}))
  if((route==='/sessions/student'||route==='/me/password'||route==='/sessions/recover'||route==='/accounts/reset-code')&&origin!==simulator&&!preview)
    return Promise.reject(new Error('学号及密码操作请使用 HTTPS 手机联调或本机模拟器'))
  const target=origin
  return new Promise((resolve,reject)=>wx.request({
    url:base()+route, method:data?'POST':'GET', data, timeout:preview?25000:10000,
    header:headers(token),
    success({statusCode,data,header}) {
      if(statusCode===200&&(!preview||typeof data==='object'&&data!==null)){
        if(!receipts.valid(route,input,data,detail))return reject(unconfirmed(header,!!input))
        return resolve(data)
      }
      const traceId=failureTrace(header,statusCode)
      if(preview&&(statusCode===200||statusCode===502||(statusCode===503&&!traceId)||statusCode===504||data?.code==='PREVIEW_REQUIRED')){
        return reject(Object.assign(new Error('手机联调通道不可用，请检查电脑上的隧道和服务，重新编译扫码'),{traceId}))
      }
      if(statusCode===401)sessionProblem(token,data)
      reject(Object.assign(new Error((data && data.message)||'服务暂不可用'),{statusCode,code:data?.code,challenge:data?.challenge,traceId}))
    },
    fail:({errMsg=''}={})=>{
      const kind=/domain|合法域名/i.test(errMsg)?'域名校验失败':
        /ssl|tls|https certificate|证书/i.test(errMsg)?'证书校验失败':
        /refused/i.test(errMsg)?'连接被拒绝':/timeout|timed.out/i.test(errMsg)?'请求超时':''
      const resource=route.split('/')[1].split('?')[0]
      console.warn('[CampusGuard]',data?'POST':'GET',/^[a-z-]+$/.test(resource)?resource:'api',kind||'网络错误')
      if(route==='/sessions/wechat' && kind!=='域名校验失败' && kind!=='证书校验失败'){
        const next=target===simulator?'请确认电脑上的服务已启动':'请在手机浏览器打开 '+target+'/ 检查能否访问电脑'
        return reject(new Error((kind||'无法连接服务器')+'。'+next))
      }
      reject(new Error(kind?kind+'，请检查网络设置后重试':'无法连接服务器，请检查网络后重试'))
    }
  }))
}
function upload(token,photo){
  return new Promise((resolve,reject)=>wx.uploadFile({
    url:base()+'/attachments',name:'file',filePath:photo.path,timeout:90000,
    header:headers(token),formData:{requestId:photo.requestId},
    success({statusCode,data,header}){
      let body
      try{body=JSON.parse(data)}catch(e){warn('photo.upload.parse',e)}
      if(statusCode===200){
        if(receipts.photo(body))return resolve(body)
        if(body!==undefined)warn('photo.upload.invalid')
        return reject(Object.assign(new Error('上传失败，未能核对照片回执，请重试'),
          {code:'RECEIPT_UNCONFIRMED',traceId:failureTrace(header,200)}))
      }
      if(statusCode===401)sessionProblem(token,body)
      reject(Object.assign(new Error(body?.message||'上传失败，请重试'),{statusCode,code:body?.code,traceId:failureTrace(header,statusCode)}))
    },
    fail:({errMsg=''}={})=>reject(new Error(/timeout|timed.out/i.test(errMsg)?'照片上传超时，请在网络恢复后重试':'网络异常，请重试'))
  }))
}
const cache=require('./session-cache')
function loginState(){return cache.loginState(base())}
function signedOut(){return !loginState().wechat}
function markSignedOut(){return cache.reset()}
async function resume(selection,active){
  const ticket=await cache.read(selection,base())
  if(!active()||!ticket||loginState().selection?.slot!==selection.slot)
    throw Object.assign(new Error('登录已过期，请重新登录'),{statusCode:401})
  return request('/sessions/resume',null,{ticket})
}
async function authenticate(route,input,active=()=>true){
  const platform=wx.getDeviceInfo?.()?.platform
  try{return await request(route,null,{...input,...(platform?{platform}:{})})}
  catch(err){
    if(err.code!=='SESSION_ACTIVE'||!err.challenge||!active())throw err
    const confirm=await new Promise(resolve=>wx.showModal({
      title:'账号已有登录',
      content:'可能是其他设备或本机上次登录。继续将退出原会话，未提交的草稿不会同步到本机。请确认是本人操作。',
      confirmText:'继续登录',cancelText:'取消',
      success:r=>resolve(!!r.confirm),fail:failure=>{warn('session.confirm',failure);resolve(null)}
    })).catch(failure=>{warn('session.confirm',failure);return null})
    if(!confirm||!active()){
      // The challenge also expires server-side when the network is unavailable.
      request('/sessions/cancel',null,{challenge:err.challenge}).catch(e=>warn('session.cancel',e))
      if(confirm===null)throw new Error('未能打开登录确认窗口，本次未接管，请重试')
      throw Object.assign(new Error('已取消登录，原会话仍然有效'),{code:'LOGIN_CANCELLED'})
    }
    return request('/sessions/confirm',null,{challenge:err.challenge})
  }
}
async function login(explicit=false,active) {
  if(!explicit&&signedOut())throw new Error('请先在首页登录')
  const code=await new Promise((resolve,reject)=>wx.login({
    success:r=>r.code?resolve(r.code):reject(new Error('未取得登录凭证')),
    fail:()=>reject(new Error('微信登录失败'))
  }))
  if(active&&!active())return
  const auth=await authenticate('/sessions/wechat',{code,requestId:'wx-'+Date.now()},active)
  if(explicit&&(!active||active()))cache.reset(true)
  return auth
}

// A child page can borrow its live parent's session. Never persist tokens in storage or URLs.
async function childSession(forceLogin=false,embedded=false) {
  const pages=typeof getCurrentPages==='function'?getCurrentPages():[]
  const home=pages[pages.length-(embedded?1:2)]
  if(home?.data?.signedOut)throw new Error('请先在首页登录')
  if(!forceLogin && home?.data?.live && home.session && home.sessionBase===base() && home.expiresAt>Date.now())
    return {sessionToken:home.session,draftOwner:home.draftOwner}
  if(home?.data?.studentSession){
    home.expireStudent?.()
    throw new Error('学号登录已过期，请重新登录')
  }
  const prior=home?.session
  const auth=await login()
  if(home?.data?.signedOut||signedOut())throw new Error('请先在首页登录')
  if(embedded && home?.data?.live && !home.unloaded && prior===home.session && home.sessionBase===base()){
    cache.save(base(),auth)
    home.session=auth.sessionToken
    home.expiresAt=Date.parse(auth.expiresAt)
  }
  return auth
}
// Preview URLs and bytes are private. Authorize every open and hold at most one temporary file per view.
const previews=new WeakMap()
function removePreview(path){
  if(!path||!wx.getFileSystemManager)return
  const fail=e=>warn('photo.preview.remove',e)
  try{wx.getFileSystemManager().unlink({filePath:path,fail})}catch(e){fail(e)}
}
function releasePreview(owner,hide=false){
  const state=previews.get(owner)
  // Opening the native viewer can itself hide the page.
  if(!state||(hide&&state.open))return
  previews.delete(owner)
  state.cancel?.()
  removePreview(state.path)
}
async function previewPhoto(id,token,visible,owner){
  if(owner)releasePreview(owner)
  const state={}
  if(owner)previews.set(owner,state)
  const active=()=>!owner||previews.get(owner)===state
  try{
    const {url}=await request('/attachments/'+id,token)
    if(!active()||!visible())return
    // Never forward a session to a different host supplied by a response.
    const prefix=base()+'/attachments/'+id+'/image/'
    if(typeof url!=='string'||!url.startsWith(prefix)||!/^[-a-f0-9]{36}$/.test(url.slice(prefix.length)))
      throw new Error('照片服务地址与接口不一致')
    await new Promise((resolve,reject)=>{
      const fail=e=>{
        if(active())warn('photo.preview.download',e)
        reject(new Error('下载失败，请重试'))
      }
      const options={
        url,header:headers(token),timeout:preview?30000:15000,
        success:r=>{
          if(!active()||r.statusCode!==200||!r.tempFilePath){
            removePreview(r.tempFilePath)
            if(!active())return resolve()
            return reject(Object.assign(new Error('预览已失效，请重试'),{statusCode:r.statusCode,download:true,traceId:failureTrace(r.header,r.statusCode)}))
          }
          state.path=r.tempFilePath
          resolve()
        },
        fail
      }
      let task
      try{task=wx.downloadFile(options)}catch(e){return fail(e)}
      state.cancel=()=>{
        resolve()
        try{task?.abort?.()}catch(e){warn('photo.preview.abort',e)}
      }
    })
    state.cancel=null
    if(!active()||!visible())return
    state.open=true
    const fail=e=>{
      if(!active())return
      warn('photo.preview.open',e)
      if(owner)releasePreview(owner)
      else removePreview(state.path)
      if(visible())wx.showToast({title:'无法打开照片',icon:'none'})
    }
    try{wx.previewImage({current:state.path,urls:[state.path],fail})}catch(e){fail(e)}
  }catch(err){
    state.open=false
    if(active())throw err
  }finally{
    if(active()&&!state.open){
      if(owner)previews.delete(owner)
      removePreview(state.path)
    }
  }
}
function storageOwner(id){
  const deployment=preview&&/^[a-f0-9]{32}$/.test(preview.deployment)?'preview-'+preview.deployment:base()
  return id?'campus:live:v1:'+deployment+':'+id:null
}
module.exports={loginState,resume,saveLogin:cache.save,authenticate,storageOwner,get base(){return base()},configurePreview,request,upload,login,childSession,previewPhoto,releasePreview,signedOut,markSignedOut}
