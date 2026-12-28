const choosePhoto=require('./choose-photo')
const feedback=require('../utils/feedback')
const drafts=require('./drafts')
function commitReason(page,pending){
  const form=page.data.changeForm
  if(form?.key!==pending.target||form.version!==pending.version||form.action!=='block')return
  if(!page.data.detail?.points.some(p=>p.id===form.id&&p.version===form.version))return
  persist(page,form)
  page.setData({'changeForm.reason':form.reason,'changeForm.formState':form.formState})
}
function persist(page,form,submittedPayload){
  if(form.action!=='block'||!current(page,form)||!page.session)return
  const key=drafts.blockKey(page,form.id)
  if(!key)return
  drafts.takeInput(page,form.key)
  const {version,reason,requestId,payload}=form
  const point=page.data.detail.points.find(p=>p.id===form.id)
  if(!point)return
  const unchanged=requestId&&payload===(submittedPayload||JSON.stringify({version,reason:reason.trim(),fileIds:form.photos.map(p=>p.fileId)}))
  form.formState=drafts.saveForm(key,{reason,version,summary:drafts.summary(page,point)},form.photos,unchanged?{requestId,payload}:null)
  return form.formState!=='failed'
}
const titles={block:'登记无法进入',transfer:'交接点位',makeup:'安排补巡'}

function current(page,form){
  return !page.unloaded&&page.data.changeForm?.key===form.key
}

module.exports=(request,upload)=>({
  switchScope(e){
    const managed=e.currentTarget.dataset.scope==='managed'
    if(!this.data.dualRole||this.data.busy||this.data.submitting||this.data.managed===managed)return
    drafts.leaveTask(this)
    this.setData({managed,tasks:[],detail:null})
    return this.loadLive()
  },
  async beginChange(){
    const {detail,expanded,busy,submitting,scanning}=this.data
    const point=detail?.points.find(p=>p.id===expanded)
    const action=point?.operation
    if(!titles[action]||busy||submitting||scanning||point.items.some(i=>i.uploading))return
    drafts.flush(this)
    const form={key:++this.changeSequence,action,title:titles[action],id:point.id,
      reason:'',photos:[],error:'',choices:[],assigneeId:'',loading:action!=='block'}
    if(action==='block'){
      form.version=point.version
      const key=drafts.blockKey(this,point.id)
      const saved=key&&drafts.readForm(key,point.version)
      if(saved?.formState==='readFailed')form.formState=saved.formState
      else if(saved)Object.assign(form,{reason:saved.reason,photos:saved.photos,formState:saved.formState,
        ...(saved.pending?{requestId:saved.pending.requestId,payload:saved.pending.payload}:{})})
    }
    this.setData({changeForm:form})
    if(action==='block')return
    try{
      for(let page=1;;page++){
        const result=await request('/assignees?role=inspector&areaId='+point.pointAreaId+'&page='+page+'&size=100',this.session)
        if(!current(this,form))return
        form.choices.push(...result.items.filter(c=>action==='makeup'||c.id!==point.assigneeId))
        if(!result.items.length||page*100>=result.total)break
      }
      if(!form.choices.length)form.error='该区域没有其他可选巡检员'
    }catch(err){
      form.error=err.message
    }finally{
      form.loading=false
      if(current(this,form))this.setData({changeForm:form})
    }
  },
  cancelChange(){
    if(this.data.submitting)return
    drafts.flush(this)
    this.setData({changeForm:null})
  },
  discardBlock(){
    const form=this.data.changeForm
    if(form?.action!=='block'||form.uploading||this.data.submitting)return
    wx.showModal({title:'放弃无法进入草稿？',content:'将删除这次说明和照片，保留巡检检查项。',confirmText:'放弃',success:r=>{
      if(!r.confirm||!current(this,form)||this.data.changeForm.uploading||this.data.submitting)return
      if(!drafts.clearForm(drafts.blockKey(this,form.id)))return wx.showToast({title:'清理失败，请重试',icon:'none'})
      drafts.takeInput(this,form.key)
      this.setData({changeForm:null})
    }})
  },
  previewBlock(e){
    const photos=this.data.changeForm?.photos||[]
    const photo=photos.find(p=>p.requestId===e.currentTarget.dataset.photoid)
    if(photo?.path&&this.session)wx.previewImage({current:photo.path,urls:photos.filter(p=>p.path).map(p=>p.path)})
  },
  editReason(e){
    const form=this.data.changeForm
    if(!form||this.unloaded||this.data.submitting||form.reason===e.detail.value)return
    form.reason=e.detail.value
    const patch={}
    if(form.error){
      form.error=''
      patch['changeForm.error']=''
    }
    if(form.action==='block'&&this.draftOwner&&this.session){
      drafts.queueInput(this,form.key,'reason',form.version,commitReason)
      if(form.formState!=='failed'&&form.formState!=='saving'){
        form.formState='saving'
        patch['changeForm.formState']=form.formState
      }
    }else patch['changeForm.reason']=form.reason
    if(Object.keys(patch).length)this.setData(patch)
  },
  pickInspector(e){
    const form=this.data.changeForm
    if(!form||this.data.submitting)return
    form.assigneeId=e.currentTarget.dataset.id
    form.error=''
    this.setData({changeForm:form})
  },
  async changePhoto(e){
    const form=this.data.changeForm
    if(!form||form.uploading||this.data.submitting||!this.session||form.action!=='block')return
    const {remove,photoid}=e.currentTarget.dataset
    let photo=form.photos.find(p=>p.requestId===photoid)
    if((photoid||remove)&&!photo)return
    if(remove){
      const original=form.photos
      form.photos=original.filter(p=>p!==photo)
      if(persist(this,form)===false&&(photo.localId||photo.fileId)){
        form.photos=original
        form.error='移除失败，请检查本机存储后重试'
      }else form.error=''
      this.setData({changeForm:form})
      return
    }
    if(photo?.fileId)return
    drafts.flush(this)
    form.uploading=true
    form.error=''
    this.setData({changeForm:form})
    try{
      if(!photo){
        if(form.photos.length>=6)return
        const file=await choosePhoto(true)
        if(!file||!current(this,form))return
        photo={path:file.tempFilePath,requestId:'photo-'+Date.now()+'-'+Math.random()}
        if(this.draftOwner&&await drafts.copy(photo)){
          if(!current(this,form)){drafts.release(photo.requestId);return}
          photo.localId=photo.requestId
        }
        if(!current(this,form))return
        form.photos.push(photo)
      }
      form.reason=this.data.changeForm.reason
      photo.error=''
      photo.retryOnConnect=false
      if(!persist(this,form)&&photo.localId&&!photoid){
        drafts.release(photo.localId)
        delete photo.localId
      }
      this.setData({changeForm:form})
      const result=await upload(this.session,photo)
      if(current(this,form)){
        drafts.uploaded(photo,result)
        form.reason=this.data.changeForm.reason
        persist(this,form)
      }
    }catch(err){
      if(photo){
        photo.retryOnConnect=!err.statusCode||err.statusCode>=500
        photo.error=photo.retryOnConnect?'待上传':err.message
      }
      else form.error=err.message
    }finally{
      form.uploading=false
      if(current(this,form)){
        form.reason=this.data.changeForm.reason
        this.setData({changeForm:form})
      }
    }
  },
  async confirmChange(){
    const {changeForm:form,detail,submitting,busy}=this.data
    if(!form||form.loading||form.uploading||submitting||busy)return
    const point=detail.points.find(p=>p.id===form.id)
    if(!point||point.operation!==form.action)return
    const block=form.action==='block'
    const reason=form.reason.trim()
    if(!reason)form.error='请填写现场情况或调度原因'
    else if(!block&&!form.assigneeId)form.error='请选择负责巡检的人员'
    else if(form.photos.some(p=>!p.fileId||Date.parse(p.expiresAt)<=Date.now()))form.error='请重试上传或移除失效照片'
    else form.error=''
    if(form.error){drafts.flush(this);this.setData({changeForm:form});return}
    const args={version:point.version,reason,...(block?{fileIds:form.photos.map(p=>p.fileId)}:{assigneeId:form.assigneeId})}
    const payload=JSON.stringify(args)
    if(form.payload!==payload){
      form.payload=payload
      form.requestId=form.action+'-'+Date.now()+'-'+Math.random()
    }
    const draft=block&&drafts.blockKey(this,point.id)
    if(draft)persist(this,form,payload)
    this.setData({submitting:true,changeForm:form})
    try{
      await request('/task-points/'+point.id+'/'+form.action,this.session,{...args,requestId:form.requestId})
      if(draft)drafts.clearForm(draft,form.requestId)
      if(!current(this,form))return
      if(block)drafts.clear(this,point)
      this.setData({changeForm:null,detail:null})
      await this.loadLive(detail.id)
      if(this.data.detail?.id===detail.id)this.revealStop(point.id)
      feedback.success(this,block?'已登记，等待调度':form.action==='makeup'?'已安排补巡':'已交接')
    }catch(err){
      if(!current(this,form))return
      if([401,403,404,409].includes(err.statusCode)){
        if(err.statusCode===401)this.session=null
        this.setData({detail:null,changeForm:null})
        await this.loadLive(detail.id)
        wx.showToast({title:err.message,icon:'none'})
      }else{
        form.error=err.message
        this.setData({changeForm:form})
      }
    }finally{
      if(!this.unloaded)this.setData({submitting:false})
    }
  }
})
