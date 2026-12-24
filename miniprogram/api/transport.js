const base = 'http://127.0.0.1:8080/api/v1'
function request(route, token, data) {
  return new Promise((resolve,reject)=>wx.request({
    url:base+route, method:data?'POST':'GET', data, timeout:10000,
    header:token?{Authorization:'Bearer '+token}:{},
    success({statusCode,data}) {
      if(statusCode===200) return resolve(data)
      reject(Object.assign(new Error((data && data.message)||'服务暂不可用'),{statusCode}))
    },
    fail:({errMsg=''}={})=>{
      const kind=/domain|合法域名/i.test(errMsg)?'域名校验失败':
        /ssl|tls|https certificate|证书/i.test(errMsg)?'证书校验失败':
        /refused/i.test(errMsg)?'连接被拒绝':/timeout|timed.out/i.test(errMsg)?'请求超时':''
      const resource=route.split('/')[1].split('?')[0]
      console.warn('[CampusGuard]',data?'POST':'GET',/^[a-z-]+$/.test(resource)?resource:'api',kind||'网络错误')
      reject(new Error(kind?kind+'，请检查网络设置后重试':'无法连接服务器，请检查网络后重试'))
    }
  }))
}
function upload(token,photo){
  return new Promise((resolve,reject)=>wx.uploadFile({
    url:base+'/attachments',name:'file',filePath:photo.path,timeout:30000,
    header:{Authorization:'Bearer '+token},formData:{requestId:photo.requestId},
    success({statusCode,data}){
      let body
      try{body=JSON.parse(data)}catch{}
      if(statusCode===200&&body&&body.fileId)return resolve(body)
      reject(Object.assign(new Error(body?.message||'上传失败，请重试'),{statusCode}))
    },
    fail:()=>reject(new Error('网络异常，请重试'))
  }))
}
async function login() {
  const code=await new Promise((resolve,reject)=>wx.login({
    success:r=>r.code?resolve(r.code):reject(new Error('未取得登录凭证')),
    fail:()=>reject(new Error('微信登录失败'))
  }))
  return (await request('/sessions/wechat',null,{code,requestId:'wx-'+Date.now()})).sessionToken
}
async function previewPhoto(id,token,visible){
  const {url}=await request('/attachments/'+id,token)
  if(!visible())return
  // Never forward a session to a different host supplied by a response.
  const prefix=base+'/attachments/'+id+'/image/'
  if(!url.startsWith(prefix)||!/^[-a-f0-9]{36}$/.test(url.slice(prefix.length)))
    throw new Error('照片服务地址与接口不一致')
  const path=await new Promise((resolve,reject)=>wx.downloadFile({
    url,header:{Authorization:'Bearer '+token},timeout:15000,
    success:r=>r.statusCode===200?resolve(r.tempFilePath):
      reject(Object.assign(new Error('预览已失效，请重试'),{statusCode:r.statusCode,download:true})),
    fail:()=>reject(new Error('下载失败，请重试'))
  }))
  if(visible())wx.previewImage({current:path,urls:[path],fail:()=>wx.showToast({title:'无法打开照片',icon:'none'})})
}
module.exports={base,request,upload,login,previewPhoto}
