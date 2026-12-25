const {place}=require('./campus')
// Only the WeChat runtime uses this transport. No local demo fallback.
const statistics=require('./statistics')
const inbox=require('./inbox')
const geo=require('./geo')
const drafts=require('./drafts')
const changes=require('./point-changes')
const transport=require('./transport')
const {request,upload,login,previewPhoto}=transport
const {issue,updateChecks,presentRecord,preparePoint,labels,decorate}=require('./task-model')

const account=require('./account')
const personal=require('./personal')
const dashboard=require('./dashboard')
module.exports={
  initialData:account.initialData,
  ...account.actions,
  ...personal,
  ...changes(request,upload),
  ...inbox(request),
  ...statistics(request),
  changeSequence:0,
  startLive(apiOrigin,phoneOrigin){
    try{transport.configurePreview(apiOrigin,phoneOrigin)}
    catch(error){
      this.setData({live:true,liveError:error.message,invalidPreview:true})
      return
    }
    if(!this.networkListener&&wx.onNetworkStatusChange){
      this.networkListener=event=>{if(event.isConnected)this.resumeConnection()}
      wx.onNetworkStatusChange(this.networkListener)
    }
    this.setData({live:true,liveDate:new Date(Date.now()+28800000).toISOString().slice(0,10)})
    if(transport.signedOut())return this.setData({signedOut:true})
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
    if(!point?.editable||point.provisional||busy||submitting||this.data.scanning)return
    if(point.items.some(i=>i.uploading)){
      point.submitError='照片处理中，请稍候'
      this.setData({detail})
      return
    }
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
    point.pendingSync=false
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
        point.pendingSync=!err.statusCode||err.statusCode>=500
        point.submitError=point.pendingSync?'未收到提交确认，留在本点位时恢复网络会自动重试。':err.message
        this.setData({detail})
      }
    }finally{
      if(!this.unloaded)this.setData({submitting:false})
    }
  },
  editCheck(e){
    if(this.data.submitting)return
    const {detail,expanded}=this.data
    const index=detail?.points.findIndex(p=>p.id===expanded)
    const point=detail?.points[index]
    const itemIndex=Number(e.currentTarget.dataset.idx)
    const item=point?.items[itemIndex]
    if(!item?.editable||this.data.scanning)return
    point.pendingSync=false
    const field=e.detail?.value!==undefined?'note':'verdict'
    item[field]=field==='note'?e.detail.value:e.currentTarget.dataset.verdict
    item.validation=''
    updateChecks(point)
    drafts.save(this,point)
    const path='detail.points['+index+']'
    const entry=path+'.items['+itemIndex+']'
    this.setData({
      [entry+'.'+field]:item[field],
      [entry+'.validation']:'',
      [path+'.pendingSync']:false,
      [path+'.submitError']:'',
      [path+'.missing']:point.missing,
      [path+'.draftHint']:point.draftHint||''
    })
  },
  async evidence(e){
    if(this.data.submitting)return
    const {detail,expanded}=this.data
    const point=detail&&detail.points.find(p=>p.id===expanded)
    const {idx,photoid,remove}=e.currentTarget.dataset
    const item=point?.items[Number(idx)]
    if(!item?.editable||this.data.scanning||item.verdict!=='abnormal'||item.uploading)return
    point.pendingSync=false
    let photo=item.photos.find(p=>p.requestId===photoid)
    item.validation=''
    if(photoid&&!photo)return
    if(remove){
      const original=item.photos
      item.photos=item.photos.filter(p=>p!==photo)
      if(!drafts.save(this,point)&&photo?.localId){
        item.photos=original
        item.error='移除失败，请检查本机存储后重试'
      }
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
        if(item.photos.length>=6||!token)return
        const file=await new Promise((resolve,reject)=>wx.chooseMedia({
          count:1,mediaType:['image'],sourceType:['camera'],sizeType:['compressed'],
          success:r=>resolve(r.tempFiles[0]),
          fail:r=>/cancel/i.test(r.errMsg||'')?resolve(null):reject(new Error('请检查相机权限'))
        }))
        if(!file||seq!==this.seq||this.session!==token)return
        if(file.size>5242880)throw new Error('照片超过 5 MB，请重新拍摄')
        photo={path:file.tempFilePath,idx,requestId:'photo-'+Date.now()+'-'+Math.random(),error:''}
        item.photos.push(photo)
        const kept=await drafts.keep(this,point,photo)
        if(this.unloaded||this.session!==token||this.seq!==seq)return
        if(!kept)drafts.save(this,point)
      }
      photo.error=''
      photo.retryOnConnect=false
      this.setData({detail})
      const result=await upload(token,photo)
      if(this.unloaded||this.session!==token)return
      Object.assign(photo,result)
      if(photo.localId){
        if(photo.path.startsWith(wx.env.USER_DATA_PATH+'/cg-pending-'))delete photo.path
        delete photo.localId
      }
    }catch(err){
      if(photo){
        photo.retryOnConnect=!err.statusCode||err.statusCode>=500
        photo.error=photo.localId&&photo.retryOnConnect?'待上传':err.message
      }
      else item.error=err.message
      if([401,403].includes(err.statusCode)&&seq===this.seq){
        this.session=null
        this.checks={}
        this.attempts={}
        this.setData({detail:null,tasks:[],liveError:err.message})
      }
    }finally{
      item.uploading=false
      if(this.session===token&&this.data.detail?.id===detail.id&&
        this.checks?.[point.id+':'+point.version]?.includes(item))drafts.save(this,point)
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
  async resumeConnection(){
    const {busy,expanded,detail,submitting,scanning,changeForm}=this.data
    if(this.unloaded||!this.session||busy||scanning||submitting||changeForm||!detail)return
    const point=detail.points.find(p=>p.id===expanded)
    if(!point||this.data.managed||point.items.some(i=>i.uploading))return
    const token=this.session,seq=this.seq
    if(point.provisional&&this.pendingScan?.id===point.id&&this.pendingScan.body.version===point.version)
      await this.scanLive({currentTarget:{dataset:{id:point.id}}},true)
    const active=()=>!this.unloaded&&this.session===token&&this.seq===seq&&this.data.detail===detail&&
      this.data.expanded===expanded&&!this.data.submitting&&!this.data.changeForm&&!this.data.scanning
    const current=detail.points.find(p=>p.id===expanded)
    if(!active()||!current?.editable||current.provisional)return
    if(current.pendingSync)return this.submitPoint()
    // Retry only interrupted uploads for the same open point and account. Never submit a draft here.
    for(const [idx,item] of current.items.entries()){
      for(const photo of item.photos){
        if(!active())return
        if(photo.retryOnConnect&&photo.path&&!photo.fileId&&item.verdict==='abnormal')
          await this.evidence({currentTarget:{dataset:{idx,photoid:photo.requestId}}})
      }
    }
  },
  locateOnce(e){geo.capture(this,e)},
  async scanLive(e,reconnect=false){
    if(this.data.busy||this.data.scanning||this.data.submitting||!this.data.detail)return
    const task=this.data.detail.id
    const point=this.data.detail.points.find(p=>p.id===e.currentTarget.dataset.id)
    if(!point||!point.canScan||point.items.some(i=>i.uploading))return
    const seq=this.seq
    this.setData({scanning:true,scanError:'',fixHint:''})
    this.fixRequest=null
    let attempted=false
    try {
      const qrContent=reconnect===true?this.pendingScan.body.qrContent:await new Promise((resolve,reject)=>wx.scanCode({
        onlyFromCamera:true,scanType:['qrCode'],
        success:r=>resolve(r.result),
        fail:e=>/cancel/i.test(e.errMsg||'')?resolve(null):reject(new Error('无法扫码，请检查相机权限'))
      }))
      if(!qrContent||seq!==this.seq)return
      const old=this.pendingScan
      if(!old||old.id!==point.id||old.body.version!==point.version||old.body.qrContent!==qrContent)
        this.pendingScan={id:point.id,body:{requestId:'verify-'+Date.now(),version:point.version,qrContent,...geo.evidence(this,point)}}
      attempted=true
      const verified=await request('/task-points/'+point.id+'/verify',this.session,this.pendingScan.body)
      if(seq!==this.seq)return
      this.pendingScan=null
      if(verified?.id===point.id&&verified.actions?.includes('fill')&&verified.items){
        // A verified stop is already in the response. No extra profile or task round trips.
        const detail=this.data.detail
        if(!detail||detail.id!==task)return
        const oldKey=point.id+':'+point.version
        if(point.provisional&&this.checks[oldKey]){
          this.checks[point.id+':'+verified.version]=this.checks[oldKey]
          delete this.checks[oldKey]
        }
        const updated=preparePoint(verified,this)
        detail.points[detail.points.indexOf(point)]=updated
        if(point.provisional)drafts.save(this,updated)
        if(detail.status==='pending'){detail.status='in_progress';detail.label=labels.in_progress}
        this.setData({detail,expanded:point.id,fixPoint:null,fixHint:''})
      }else{
        await this.loadLive(task)
        if(this.data.detail?.id===task&&!this.data.liveError)this.setData({expanded:point.id})
      }
    }catch(err){
      if(seq!==this.seq)return
      if([401,403,404,409].includes(err.statusCode)){
        this.pendingScan=null
        if(err.statusCode===401){this.session=null;this.checks={};this.attempts={}}
        await this.loadLive(task)
        wx.showToast({title:err.message,icon:'none'})
      }else if((!err.statusCode||err.statusCode>=500)&&attempted&&this.pendingScan?.id===point.id){
        point.provisional=true
        point.editable=true
        point.items.forEach(i=>{i.editable=true})
        this.checks[point.id+':'+point.version]=point.items
        updateChecks(point)
        drafts.save(this,point)
        this.setData({detail:this.data.detail,expanded:point.id,scanError:'核验未确认，可先填检查内容。保持此页联网后自动重试。'})
      }else{
        this.pendingScan=null
        this.setData({scanError:err.message})
      }
    }finally{this.setData({scanning:false})}
  },
  toggleStop(e){
    if(this.data.submitting||this.data.scanning)return
    const id=e.currentTarget.dataset.id
    const expanded=this.data.expanded===id?null:id
    this.setData({scanError:'',expanded,changeForm:null})
    if(expanded)return this.readRecord()
  },
  previewEvidence(e){
    const {idx,photoid}=e.currentTarget.dataset
    const {detail,expanded}=this.data
    const item=detail?.points.find(p=>p.id===expanded)?.items[Number(idx)]
    const photo=item?.photos.find(p=>p.requestId===photoid)
    if(!photo?.path||!this.session)return
    wx.previewImage({current:photo.path,urls:item.photos.filter(p=>p.path).map(p=>p.path),
      fail:()=>wx.showToast({title:'照片不可用，请重新拍摄',icon:'none'})})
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
  toggleMap(){this.setData({mapOpen:!this.data.mapOpen,routeMapFailed:false})},
  routeMapError(){this.setData({routeMapFailed:true})},
  selectStop(e){
    const id=e.detail?.markerId??e.markerId
    const detail=this.data.detail
    if(!detail||!geo.coordinate(detail.points[id-1])||this.data.submitting||this.data.scanning||this.data.changeForm)return
    const p=detail.points[id-1]
    this.setData({expanded:p.id},()=>wx.pageScrollTo({selector:'#route-'+p.id,duration:180}))
  },
  openLocation(){
    const ref=this.data.detail?.reference
    if(ref)wx.openLocation({...ref,fail:()=>wx.showToast({title:'地图未打开，请稍后重试',icon:'none'})})
  },
  openTask(e){return this.loadLive(e.currentTarget.dataset.id)},
  backToTasks(){
    if(this.data.submitting||this.data.scanning||this.data.changeForm?.uploading)return
    if(this.data.personal)return this.returnPersonal()
    const stats=this.statsReturn
    this.statsReturn=null
    this.setData({detail:null})
    if(!stats||!this.session||!this.data.managed)return this.loadLive()
    this.liveTaskId=null
    this.setData({stats:{...stats,rows:[],page:0,total:0}})
    return this.loadStatsRows(stats.metric,1)
  },
  retryLive(){return this.loadLive(this.liveTaskId)},
  async loadLive(taskId,explicit=false){
    if(this.unloaded||(this.data.signedOut&&!explicit))return
    if(!taskId)this.statsReturn=null
    if(this.data.mapOpen&&taskId!==this.liveTaskId)this.setData({mapOpen:false})
    this.liveTaskId=taskId
    const seq=this.seq=(this.seq||0)+1
    this.setData({busy:true,liveError:'',scanError:'',changeForm:null,fixPoint:null,fixHint:''})
    try {
      const fresh=!this.session || this.expiresAt<=Date.now()+30000
      if(fresh&&this.data.studentSession)return this.expireStudent()
      const auth=fresh?await login(explicit):{sessionToken:this.session}
      if(seq!==this.seq)return
      const token=auth.sessionToken
      this.session=token
      if(fresh){
        this.expiresAt=Date.parse(auth.expiresAt)
        this.sessionBase=transport.base
      }
      const me=auth.profile||await request('/me',token)
      if(seq!==this.seq)return
      if(explicit)this.setData({signedOut:false,logoutHint:''})
      const owner=transport.storageOwner(me.id)
      if(this.draftOwner!==owner){
        this.draftOwner=owner
        const avatar=account.avatarFor(owner)
        this.checks={}
        this.attempts={}
        this.pendingScan=null
        this.setData(this.data.liveName?{...account.initialData(),busy:true,avatar}:{avatar})
      }
      if(me.binding!=='approved'){
        this.checks={}
        this.attempts={}
        const organizations=me.binding==='pending'?[]:await request('/bindings/organizations',token)
        if(seq===this.seq)this.setData({...account.initialData(),binding:me.binding,organizations:organizations.map(o=>({...o,name:place(o.name)}))})
        return
      }
      const profile=account.profileState(me,this.data.managed,this.data.activeRole)
      if(profile.binding==='noTasks'){
        this.checks={}
        this.attempts={}
        this.setData({...profile,tasks:[],detail:null,busy:false,meter:dashboard(profile,me.overview,[])})
        return
      }
      const {managed}=profile
      this.setData(profile)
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
          if(seq!==this.seq)return
          tasks.push(...result.items.map(decorate))
          if(!result.items.length||tasks.length>=result.total)break
        }
        update={tasks,detail:null,meter:dashboard(profile,me.overview,tasks)}
      }
      if(seq===this.seq)this.setData({...update,busy:false})
    }catch(e){
      if(seq!==this.seq)return
      const clear=[401,403,404].includes(e.statusCode)
      if(clear&&this.data.studentSession)return this.expireStudent()
      if(clear){this.checks={};this.attempts={};this.session=null;this.liveTaskId=null}
      this.setData({...(clear?account.initialData():{}),busy:false,liveError:e.message,signedOut:!!this.data.signedOut})
    }
  },
  onUnload(){
    if(this.networkListener)wx.offNetworkStatusChange?.(this.networkListener)
    this.networkListener=null
    this.pendingScan=null
    this.finishListFade();this.statsSeq++;this.unloaded=true;this.seq=(this.seq||0)+1;this.session=null}
}
