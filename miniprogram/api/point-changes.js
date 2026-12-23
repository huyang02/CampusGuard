const titles={block:'登记无法进入',transfer:'交接点位',makeup:'安排补巡'}

function current(page,form){
  return !page.unloaded&&page.data.changeForm?.key===form.key
}

module.exports=(request,upload)=>({
  switchScope(e){
    const managed=e.currentTarget.dataset.scope==='managed'
    if(!this.data.dualRole||this.data.busy||this.data.submitting||this.data.managed===managed)return
    this.setData({managed,tasks:[],detail:null})
    return this.loadLive()
  },
  async beginChange(){
    const {detail,expanded,busy,submitting,scanning}=this.data
    const point=detail?.points.find(p=>p.id===expanded)
    const action=point?.operation
    if(!titles[action]||busy||submitting||scanning||point.items.some(i=>i.uploading))return
    const form={key:++this.changeSequence,action,title:titles[action],id:point.id,
      reason:'',photos:[],error:'',choices:[],assigneeId:'',loading:action!=='block'}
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
    if(!this.data.submitting)this.setData({changeForm:null})
  },
  editReason(e){
    const form=this.data.changeForm
    if(!form||this.data.submitting)return
    form.reason=e.detail.value
    this.setData({changeForm:form})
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
    if(!form||form.uploading||this.data.submitting||form.action!=='block')return
    const {remove,photoid}=e.currentTarget.dataset
    let photo=form.photos.find(p=>p.requestId===photoid)
    if(remove){
      form.photos=form.photos.filter(p=>p!==photo)
      form.error=''
      this.setData({changeForm:form})
      return
    }
    form.uploading=true
    form.error=''
    this.setData({changeForm:form})
    try{
      if(!photo){
        if(form.photos.length>=6)return
        const file=await new Promise((resolve,reject)=>wx.chooseMedia({
          count:1,mediaType:['image'],sourceType:['camera'],sizeType:['compressed'],
          success:r=>resolve(r.tempFiles[0]),
          fail:r=>/cancel/i.test(r.errMsg||'')?resolve(null):reject(new Error('请检查相机权限'))
        }))
        if(!file||!current(this,form))return
        if(file.size>5242880)throw new Error('照片超过 5 MB，请重新拍摄')
        photo={path:file.tempFilePath,requestId:'block-photo-'+Date.now()+'-'+Math.random()}
        form.photos.push(photo)
      }
      photo.error=''
      Object.assign(photo,await upload(this.session,photo))
    }catch(err){
      if(photo)photo.error=err.message
      else form.error=err.message
    }finally{
      form.uploading=false
      if(current(this,form))this.setData({changeForm:form})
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
    if(form.error){this.setData({changeForm:form});return}
    const args={version:point.version,reason,...(block?{fileIds:form.photos.map(p=>p.fileId)}:{assigneeId:form.assigneeId})}
    const payload=JSON.stringify(args)
    if(form.payload!==payload){
      form.payload=payload
      form.requestId=form.action+'-'+Date.now()+'-'+Math.random()
    }
    this.setData({submitting:true,changeForm:form})
    try{
      await request('/task-points/'+point.id+'/'+form.action,this.session,{...args,requestId:form.requestId})
      if(!current(this,form))return
      this.setData({changeForm:null,detail:null})
      await this.loadLive(detail.id)
      if(this.data.detail?.id===detail.id)this.setData({expanded:point.id})
      wx.showToast({title:block?'已登记，等待调度':form.action==='makeup'?'已安排补巡':'已交接',icon:'success'})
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
