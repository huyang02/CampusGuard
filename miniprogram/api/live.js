// Only the WeChat runtime uses this transport. No local demo fallback.
const base = 'http://127.0.0.1:8080/api/v1'
function request(route, token, data) {
  return new Promise((resolve,reject)=>wx.request({
    url:base+route, method:data?'POST':'GET', data, timeout:10000,
    header:token?{Authorization:'Bearer '+token}:{},
    success({statusCode,data}) {
      if(statusCode===200) return resolve(data)
      reject(Object.assign(new Error((data && data.message)||'服务暂不可用'),{statusCode}))
    },
    fail:()=>reject(new Error('无法连接服务器，请检查网络后重试'))
  }))
}
async function login() {
  const code=await new Promise((resolve,reject)=>wx.login({
    success:r=>r.code?resolve(r.code):reject(new Error('未取得登录凭证')),
    fail:()=>reject(new Error('微信登录失败'))
  }))
  return (await request('/sessions/wechat',null,{code,requestId:'wx-'+Date.now()})).sessionToken
}
const labels={pending:'待执行',in_progress:'进行中',completed:'已完成',cancelled:'已取消',
  inspected:'已实查',verified:'已核验',blocked:'无法进入',makeup:'待补巡'}
const shanghaiTime=value=>new Date(Date.parse(value)+8*3600000).toISOString()
function decorate(t){
  const start=shanghaiTime(t.startAt), end=shanghaiTime(t.dueAt)
  const tomorrow=start.slice(0,10)!==end.slice(0,10)
  return {...t,label:t.overdue?'已逾期':labels[t.status],
    shift:({AM:'早班',PM:'晚班',NIGHT:'夜班'})[t.shiftKey]||t.shiftKey,
    place:t.areaName||'区域 '+t.areaId,progress:t.total?100*t.checked/t.total:0,
    hours:start.slice(11,16)+' – '+(tomorrow?'次日 ':'')+end.slice(11,16)}
}
module.exports={
  startLive(){
    this.setData({live:true,liveDate:new Date(Date.now()+28800000).toISOString().slice(0,10)})
    return this.loadLive()
  },
  pickOrganization(e){
    const org=this.data.organizations[Number(e.detail.value)]
    this.setData({organization:org,liveError:''})
  },
  editNumber(e){this.setData({personNo:e.detail.value,liveError:''})},
  async submitBinding(){
    if(this.data.busy)return
    const personNo=(this.data.personNo||'').trim()
    const organizationId=this.data.organization && this.data.organization.id
    if(!organizationId||!personNo){
      this.setData({liveError:'请选择所属区域并填写学号或工号'})
      return
    }
    if(!this.application||this.application.personNo!==personNo||this.application.organizationId!==organizationId)
      this.application={organizationId,personNo,requestId:'binding-'+Date.now()}
    const seq=++this.seq
    this.setData({scanError:"",busy:true,liveError:''})
    try {
      await request('/bindings',this.session,this.application)
      if(seq!==this.seq)return
      this.application=null
      this.setData({binding:'pending',busy:false,personNo:'',organization:null})
    } catch(e){
      if(seq!==this.seq)return
      if(e.statusCode===401||e.statusCode===409){
        this.session=null
        this.application=null
        return this.loadLive()
      }
      this.setData({busy:false,liveError:e.message})
    }
  },
  refreshBinding(){this.session=null;return this.loadLive()},
  changeDate(e){
    this.setData({liveDate:e.detail.value,tasks:[],detail:null})
    return this.loadLive()
  },
  async scanLive(e){
    if(this.data.busy||this.data.scanning||!this.data.detail)return
    const task=this.data.detail.id
    const point=this.data.detail.points.find(p=>p.id===e.currentTarget.dataset.id)
    if(!point||!point.canScan)return
    const seq=this.seq
    this.setData({scanning:true,scanError:''})
    try {
      const qrContent=await new Promise((resolve,reject)=>wx.scanCode({
        onlyFromCamera:true,scanType:['qrCode'],
        success:r=>resolve(r.result),
        fail:e=>/cancel/i.test(e.errMsg||'')?resolve(null):reject(new Error('无法扫码，请检查相机权限'))
      }))
      if(!qrContent||seq!==this.seq)return
      const old=this.pendingScan
      if(!old||old.id!==point.id||old.body.version!==point.version||old.body.qrContent!==qrContent)
        this.pendingScan={id:point.id,body:{requestId:'verify-'+Date.now(),version:point.version,qrContent}}
      await request('/task-points/'+point.id+'/verify',this.session,this.pendingScan.body)
      if(seq!==this.seq)return
      this.pendingScan=null
      await this.loadLive(task)
      if(this.data.detail&&this.data.detail.id===task&&!this.data.liveError){
        this.setData({expanded:point.id})
        if(this.data.detail.points.some(p=>p.id===point.id&&p.status==='verified'))
          wx.showToast({title:'点位已核验',icon:'success'})
      }
    }catch(err){
      if(seq!==this.seq)return
      if([401,403,404,409].includes(err.statusCode)){
        this.pendingScan=null
        if(err.statusCode===401)this.session=null
        await this.loadLive(task)
        wx.showToast({title:err.message,icon:'none'})
      }else this.setData({scanError:err.message})
    }finally{this.setData({scanning:false})}
  },
  toggleStop(e){
    const id=e.currentTarget.dataset.id
    this.setData({scanError:"",expanded:this.data.expanded===id?null:id})
  },
  openTask(e){return this.loadLive(e.currentTarget.dataset.id)},
  backToTasks(){this.setData({detail:null});return this.loadLive()},
  retryLive(){return this.loadLive(this.liveTaskId)},
  async loadLive(taskId){
    this.liveTaskId=taskId
    const seq=this.seq=(this.seq||0)+1
    this.setData({busy:true,liveError:'',scanError:''})
    try {
      const token=this.session||await login()
      if(seq!==this.seq)return
      this.session=token
      const me=await request('/me',token)
      if(seq!==this.seq)return
      if(me.binding!=='approved'){
        const organizations=me.binding==='pending'?[]:await request('/bindings/organizations',token)
        if(seq===this.seq)this.setData({binding:me.binding,organizations,liveName:'',tasks:[],detail:null,busy:false})
        return
      }
      if(!me.grants.some(g=>g.role==='inspector')){
        this.setData({binding:'noTasks',liveName:me.name,tasks:[],detail:null,busy:false})
        return
      }
      this.setData({binding:'approved'})
      const date=this.data.liveDate
      let update
      if(taskId){
        const detail=decorate(await request('/tasks/'+taskId,token))
        detail.points=detail.points.map(p=>({...p,label:labels[p.status],canScan:(p.actions||[]).includes('verify')}))
        update={detail,expanded:null}
      } else {
        const tasks=[]
        for(let page=1;;page++){
          const result=await request('/tasks?size=100&page='+page+'&from='+date+'&to='+date,token)
          tasks.push(...result.items.map(decorate))
          if(!result.items.length||tasks.length>=result.total)break
        }
        update={tasks,detail:null}
      }
      if(seq===this.seq)this.setData({...update,liveName:me.name,busy:false})
    }catch(e){
      if(seq!==this.seq)return
      const clear=[401,403,404].includes(e.statusCode)
      if(clear){this.session=null;this.liveTaskId=null}
      this.setData({busy:false,liveError:e.message,...(clear?{detail:null,tasks:[],liveName:''}:{})})
    }
  },
  onUnload(){this.seq=(this.seq||0)+1;this.session=null}
}
