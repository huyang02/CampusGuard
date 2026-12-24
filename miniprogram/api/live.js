// Only the WeChat runtime uses this transport. No local demo fallback.
const statistics=require('./statistics')
const inbox=require('./inbox')
const drafts=require('./drafts')
const changes=require('./point-changes')
const {base,request,upload,login,previewPhoto}=require('./transport')
function issue(item){
  if(!item.verdict)return '请选择正常或异常'
  if(item.verdict==='normal')return ''
  if(!item.note.trim())return '请说明异常位置和现场情况'
  if(item.uploading)return '照片上传中，请稍候'
  if(item.photos.some(p=>!p.fileId||Date.parse(p.expiresAt)<=Date.now()))return '请重试失败的照片或重新拍摄'
  if(item.photos.length<item.minAbnormalPhotos)return '请至少拍摄 '+item.minAbnormalPhotos+' 张照片'
  return ''
}
function updateChecks(point){
  point.missing=point.items.filter(i=>issue(i)).length
  point.submitError=''
}
function presentRecord(point,{receipt,items}){
  const pending=receipt.reports.filter(r=>!r.orderId).length
  const orders=receipt.reports.length-pending
  const summary=[orders?orders+' 张工单已创建':'',pending?pending+' 项上报已收到，待核实':''].filter(Boolean)
  return {
    summary:summary.join(' · ')||'全部正常',
    remaining:receipt.remaining,
    entries:items.map(i=>{
      const definition=point.items.find(d=>d.key===i.key)
      const report=receipt.reports.find(r=>r.itemKey===i.key)
      return {key:i.key,name:definition?.name||i.key,note:i.note||'',
        result:i.verdict==='abnormal'?'异常':'正常',
        fileIds:i.fileIds||[],
        evidence:report?'上报 #'+report.reportId+' · '+i.fileIds.length+' 张照片':''}
    })
  }
}
function preparePoint(p,page){
  const cache=page.checks
  const editable=(p.actions||[]).includes('fill')
  p.editable=editable
  drafts.restore(page,p)
  const key=p.id+':'+p.version
  const items=p.items.map((item,index)=>{
    const old=editable&&cache[key]?.[index]
    if(old&&old.key===item.key){
      old.photos=old.photos.filter(photo=>{
        if(!photo.path&&photo.fileId&&Date.parse(photo.expiresAt)<=Date.now()){
          old.error='照片暂存已过期，请重新拍摄'
          return false
        }
        return true
      })
      for(const photo of old.photos){
        if(photo.fileId&&Date.parse(photo.expiresAt)<=Date.now()){
          delete photo.fileId
          photo.requestId='photo-'+Date.now()+'-'+index+'-'+Math.random()
          photo.error='暂存已过期'
        }
      }
      return old
    }
    return {...item,editable,photos:[],note:'',verdict:'',error:''}
  })
  if(editable)cache[key]=items
  const operation=(p.actions||[]).find(a=>['block','transfer','makeup'].includes(a))||''
  const point={...p,operation,editable,items,label:labels[p.status],canScan:(p.actions||[]).includes('verify')}
  if(editable)updateChecks(point)
  return point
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
  ...changes(request,upload),
  ...inbox(request),
  ...statistics(request),
  changeSequence:0,
  openDispatch(e){
    if(!this.data.busy)wx.navigateTo({url:'/pages/dispatch/index?scope='+e.currentTarget.dataset.scope})
  },
  openReports(e){
    if(!this.data.busy)wx.navigateTo({url:'/pages/intake/index?scope='+e.currentTarget.dataset.scope})
  },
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
  async submitPoint(){
    const {busy,submitting,expanded,detail}=this.data
    const point=detail?.points.find(p=>p.id===expanded)
    if(!point?.editable||busy||submitting)return
    updateChecks(point)
    const index=point.items.findIndex(i=>issue(i))
    if(index>=0){
      const item=point.items[index]
      item.validation=issue(item)
      this.setData({detail},()=>wx.pageScrollTo({selector:'#check-'+point.id+'-'+index,duration:200}))
      return
    }
    const items=point.items.map(i=>i.verdict==='normal'?{key:i.key,verdict:'normal'}:
      {key:i.key,verdict:'abnormal',note:i.note.trim(),fileIds:i.photos.map(p=>p.fileId)})
    const key=point.id+':'+point.version
    const payload=JSON.stringify(items)
    this.attempts=this.attempts||{}
    if(this.attempts[key]?.payload!==payload)
      this.attempts[key]={payload,requestId:'submit-'+Date.now()+'-'+Math.random()}
    const seq=this.seq
    drafts.save(this,point)
    this.setData({submitting:true,detail})
    try{
      const receipt=await request('/task-points/'+point.id+'/submit',this.session,
        {requestId:this.attempts[key].requestId,version:point.version,items})
      if(seq!==this.seq)return
      drafts.clear(this,point)
      delete this.checks[key]
      delete this.attempts[key]
      const record=presentRecord(point,{receipt,items})
      // Keep a confirmed receipt visible even if refreshing the task fails.
      point.status='inspected'
      point.label=labels.inspected
      point.inspectionId=receipt.inspectionId
      point.editable=false
      point.items=point.items.map(i=>({...i,editable:false,photos:[],note:'',verdict:''}))
      point.record=record
      this.setData({detail})
      await this.loadLive(detail.id)
      const current=this.data.detail
      const updated=current?.points.find(p=>p.id===point.id&&p.inspectionId===receipt.inspectionId)
      if(updated){
        updated.record=record
        this.setData({detail:current,expanded:point.id})
      }
    }catch(err){
      if(seq!==this.seq)return
      if([401,403,404].includes(err.statusCode)){
        this.checks={}
        this.attempts={}
        this.session=null
        this.setData({detail:null,tasks:[],liveError:err.message})
      }else if(err.statusCode===409){
        await this.loadLive(detail.id)
        if(this.data.detail?.id===detail.id){
          this.setData({expanded:point.id})
          await this.readRecord()
        }
        wx.showToast({title:err.message,icon:'none'})
      }else{
        point.submitError=err.statusCode===422?err.message:'未收到提交确认，请重试。已保留本次填写内容。'
        this.setData({detail})
      }
    }finally{
      if(!this.unloaded)this.setData({submitting:false})
    }
  },
  editCheck(e){
    if(this.data.submitting)return
    const {detail,expanded}=this.data
    const point=detail&&detail.points.find(p=>p.id===expanded)
    const item=point?.items[Number(e.currentTarget.dataset.idx)]
    if(!item?.editable)return
    if(e.detail?.value!==undefined)item.note=e.detail.value
    else item.verdict=e.currentTarget.dataset.verdict
    item.validation=''
    updateChecks(point)
    drafts.save(this,point)
    this.setData({detail})
  },
  async evidence(e){
    if(this.data.submitting)return
    const {detail,expanded}=this.data
    const point=detail&&detail.points.find(p=>p.id===expanded)
    const {idx,photoid,remove}=e.currentTarget.dataset
    const item=point?.items[Number(idx)]
    if(!item?.editable||item.verdict!=='abnormal'||item.uploading)return
    let photo=item.photos.find(p=>p.requestId===photoid)
    item.validation=''
    if(remove){
      item.photos=item.photos.filter(p=>p!==photo)
      drafts.save(this,point)
      updateChecks(point)
      this.setData({detail})
      return
    }
    const token=this.session
    const seq=this.seq
    item.uploading=true
    item.error=''
    this.setData({detail})
    try{
      if(!photo){
        if(item.photos.length>=6)return
        const file=await new Promise((resolve,reject)=>wx.chooseMedia({
          count:1,mediaType:['image'],sourceType:['camera'],sizeType:['compressed'],
          success:r=>resolve(r.tempFiles[0]),
          fail:r=>/cancel/i.test(r.errMsg||'')?resolve(null):reject(new Error('请检查相机权限'))
        }))
        if(!file||seq!==this.seq||this.session!==token)return
        if(file.size>5242880)throw new Error('照片超过 5 MB，请重新拍摄')
        photo={path:file.tempFilePath,idx,requestId:'photo-'+Date.now()+'-'+Math.random(),error:''}
        item.photos.push(photo)
        drafts.save(this,point)
      }
      photo.error=''
      this.setData({detail})
      Object.assign(photo,await upload(this.session,photo))
    }catch(err){
      if(photo)photo.error=err.message
      else item.error=err.message
      if([401,403].includes(err.statusCode)&&seq===this.seq){
        this.session=null
        this.checks={}
        this.attempts={}
        this.setData({detail:null,tasks:[],liveError:err.message})
      }
    }finally{
      item.uploading=false
      if(this.session===token&&this.checks?.[point.id+':'+point.version]?.includes(item))drafts.save(this,point)
      if(this.data.detail&&token===this.session){
        const current=this.data.detail
        const active=current.points.find(p=>p.items.includes(item))
        if(active){
          updateChecks(active)
          this.setData({detail:current})
        }
      }
    }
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
      }
    }catch(err){
      if(seq!==this.seq)return
      if([401,403,404,409].includes(err.statusCode)){
        this.pendingScan=null
        if(err.statusCode===401){this.session=null;this.checks={};this.attempts={}}
        await this.loadLive(task)
        wx.showToast({title:err.message,icon:'none'})
      }else this.setData({scanError:err.message})
    }finally{this.setData({scanning:false})}
  },
  toggleStop(e){
    if(this.data.submitting)return
    const id=e.currentTarget.dataset.id
    const expanded=this.data.expanded===id?null:id
    this.setData({scanError:'',expanded,changeForm:null})
    if(expanded)return this.readRecord()
  },
  async previewPhoto(e){
    const id=String(e.currentTarget.dataset.file)
    if(!/^[1-9][0-9]*$/.test(id)||this.data.previewing||this.data.submitting)return
    const token=this.session,seq=this.seq,stop=this.data.expanded
    const visible=()=>this.seq===seq&&this.session===token&&this.data.expanded===stop
    this.setData({previewing:id})
    try{
      await previewPhoto(id,token,visible)
    }catch(err){
      if(!visible())return
      if(err.statusCode===401||(err.statusCode===403&&!err.download)){
        this.session=null
        this.checks={}
        this.attempts={}
        this.setData({detail:null,tasks:[],liveError:err.message})
      }else wx.showToast({title:err.message,icon:'none'})
    }finally{
      if(!this.unloaded)this.setData({previewing:''})
    }
  },
  async readRecord(){
    const {detail,expanded}=this.data
    const point=detail?.points.find(p=>p.id===expanded)
    if(!point?.inspectionId||point.record||point.reading)return
    const seq=this.seq
    point.reading=true
    point.readError=''
    this.setData({detail})
    try{
      const result=await request('/inspections/'+point.inspectionId,this.session)
      if(seq===this.seq)point.record=presentRecord(point,result)
    }catch(err){
      if(seq!==this.seq)return
      if([401,403].includes(err.statusCode)){
        this.session=null
        this.attempts={}
        this.checks={}
        this.setData({detail:null,tasks:[],liveError:err.message})
        return
      }
      point.readError=err.message
    }finally{
      point.reading=false
      if(seq===this.seq&&this.data.detail)this.setData({detail})
    }
  },
  openTask(e){return this.loadLive(e.currentTarget.dataset.id)},
  backToTasks(){
    const stats=this.statsReturn
    this.statsReturn=null
    this.setData({detail:null})
    if(!stats||!this.session||!this.data.managed)return this.loadLive()
    this.liveTaskId=null
    this.setData({stats:{...stats,rows:[],page:0,total:0}})
    return this.loadStatsRows(stats.metric,1)
  },
  retryLive(){return this.loadLive(this.liveTaskId)},
  async loadLive(taskId){
    if(!taskId)this.statsReturn=null
    this.liveTaskId=taskId
    const seq=this.seq=(this.seq||0)+1
    this.setData({busy:true,liveError:'',scanError:'',changeForm:null})
    try {
      const token=this.session||await login()
      if(seq!==this.seq)return
      this.session=token
      const me=await request('/me',token)
      if(seq!==this.seq)return
      const owner=me.id?'campus:live:v1:'+base+':'+me.id:null
      if(this.draftOwner!==owner){
        this.draftOwner=owner
        this.checks={}
        this.attempts={}
        this.pendingScan=null
        this.setData({tasks:[],detail:null,liveName:''})
      }
      if(me.binding!=='approved'){
        this.checks={}
        this.attempts={}
        const organizations=me.binding==='pending'?[]:await request('/bindings/organizations',token)
        if(seq===this.seq)this.setData({binding:me.binding,organizations,liveName:'',tasks:[],detail:null,busy:false})
        return
      }
      const inspector=me.grants.some(g=>g.role==='inspector')
      const admin=me.grants.some(g=>g.role==='admin')
      const student=me.grants.some(g=>g.role==='student')
      const worker=me.grants.some(g=>g.role==='worker')
      this.setData({student,inspector,worker,unreadCount:me.unreadCount||0})
      if(!inspector&&!admin){
        this.checks={}
        this.attempts={}
        this.setData({binding:'noTasks',liveName:me.name,tasks:[],detail:null,busy:false})
        return
      }
      const managed=admin&&(!inspector||!!this.data.managed)
      this.setData({binding:'approved',managed,dualRole:admin&&inspector})
      const date=this.data.liveDate
      let update
      if(taskId){
        const detail=decorate(await request('/tasks/'+taskId+(managed?'?scope=managed':''),token))
        if(seq!==this.seq)return
        this.checks=this.checks||{}
        detail.points=detail.points.map(p=>preparePoint(p,this))
        update={detail,expanded:null}
      } else {
        const tasks=[]
        for(let page=1;;page++){
          const result=await request('/tasks?size=100&page='+page+'&from='+date+'&to='+date+(managed?'&scope=managed':''),token)
          tasks.push(...result.items.map(decorate))
          if(!result.items.length||tasks.length>=result.total)break
        }
        update={tasks,detail:null}
      }
      if(seq===this.seq)this.setData({...update,liveName:me.name,busy:false})
    }catch(e){
      if(seq!==this.seq)return
      const clear=[401,403,404].includes(e.statusCode)
      if(clear){this.checks={};this.attempts={};this.session=null;this.liveTaskId=null}
      this.setData({busy:false,liveError:e.message,...(clear?{detail:null,tasks:[],liveName:''}:{})})
    }
  },
  onUnload(){this.statsSeq++;this.unloaded=true;this.seq=(this.seq||0)+1;this.session=null}
}
