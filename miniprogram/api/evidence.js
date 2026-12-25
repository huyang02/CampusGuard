const {upload}=require('./transport')
const key=()=>Date.now()+'-'+Math.random()

const files=require('./drafts')
const unavailable='无法保存本机草稿，请在离开前提交'
function release(old,next=[]){
  for(const p of old?.photos||[])if(p.localId&&!next.some(n=>n.localId===p.localId))files.release(p.localId)
}
function clear(id,requestId){
  if(!id)return
  try{
    const old=wx.getStorageSync(id)
    if(requestId&&old?.pending?.requestId!==requestId)return false
    wx.removeStorageSync(id)
    release(old)
    return true
  }catch{return false}
}
function save(page){
  const id=page.formKey
  if(!id||page.gone||!page.session)return
  const {photos,compose,note,category,pointId,reason,detail}=page.data
  const fields=compose?{note,category,pointId}:{reason,version:detail.version}
  const stored=photos.filter(p=>p.fileId||p.localId).map(p=>p.fileId?
    {fileId:p.fileId,expiresAt:p.expiresAt}:{localId:p.localId})
  try{
    const old=wx.getStorageSync(id)
    wx.setStorageSync(id,{...fields,photos:stored,pending:page.pending||null})
    release(old,stored)
    page.setData({formHint:stored.length<photos.length?'有照片仅在本页可用，请重试上传':'草稿已存到本机'})
    return true
  }catch{page.setData({formHint:unavailable});return false}
}
function restore(page,id,locations){
  page.formKey=id
  page.pending=null
  page.setData({formHint:''})
  if(!id)return
  try{
    const old=wx.getStorageSync(id)
    if(!old)return
    if(!locations&&old.version!==page.data.detail.version){clear(id);return}
    const photos=[]
    for(const p of old.photos){
      if(p.fileId){
        if(Date.parse(p.expiresAt)<=Date.now())continue
        photos.push({...p,requestId:'uploaded-'+p.fileId})
      }else{
        const local=files.restoreFile(p,photos.length)
        if(local)photos.push({...local,failed:true})
      }
    }
    const fields=locations?{note:old.note,category:old.category,pointId:locations.some(p=>p.id===old.pointId)?old.pointId:''}:{reason:old.reason}
    page.pending=old.pending
    page.setData({...fields,photos,formHint:photos.length<old.photos.length?'部分照片已过期或丢失，请补拍':'已恢复本机草稿'})
  }catch{page.setData({formHint:unavailable})}
}
function previewLocal(e){
  const photo=this.data.photos.find(p=>p.requestId===e.currentTarget.dataset.id)
  if(photo?.path)wx.previewImage({current:photo.path,urls:[photo.path]})
}
function discardForm(){
  const id=this.formKey
  if(!id||this.data.writing||this.data.uploading)return
  wx.showModal({title:'放弃草稿？',content:'将清空本次填写的内容和照片。',confirmText:'放弃',success:r=>{
    if(!r.confirm||this.gone||this.formKey!==id||this.data.writing||this.data.uploading)return
    if(!clear(id))return this.setData({formHint:'草稿清理失败，请重试'})
    this.pending=null
    this.setData({photos:[],formHint:'',error:'',...(this.data.compose?{note:'',category:'',pointId:''}:{reason:''})})
  }})
}
module.exports={
  save,restore,clear,discardForm,previewLocal,
  async photo(e){
    if(this.data.uploading||this.data.writing)return
    const {id,remove}=e.currentTarget.dataset
    const photos=this.data.photos
    let photo=photos.find(p=>p.requestId===id)
    if(remove){this.setData({photos:photos.filter(p=>p!==photo),error:''});save(this);return}
    this.setData({uploading:true,error:''})
    try{
      if(!photo){
        if(photos.length>=6)return
        const file=await new Promise((resolve,reject)=>wx.chooseMedia({
          count:1,mediaType:['image'],sourceType:['camera','album'],sizeType:['compressed'],
          success:r=>resolve(r.tempFiles[0]),
          fail:r=>/cancel/i.test(r.errMsg||'')?resolve(null):reject(new Error('请检查照片权限'))
        }))
        if(!file||this.gone)return
        if(file.size>5242880)throw new Error('照片超过 5 MB，请重新选择')
        photo={requestId:'photo-'+key(),path:file.tempFilePath}
        if(this.formKey&&await files.copy(photo)){
          if(this.gone||!this.session){files.release(photo.requestId);return}
          photo.localId=photo.requestId
        }
        if(this.gone||!this.session)return
        photos.push(photo)
      }
      photo.failed=false
      this.setData({photos})
      if(!save(this)&&photo.localId&&!id){
        files.release(photo.localId)
        delete photo.localId
      }
      Object.assign(photo,await upload(this.session,photo))
      if(!this.gone){
        this.setData({photos})
        save(this)
      }
    }catch(err){
      if(photo)photo.failed=true
      this.fail(err)
    }finally{
      if(!this.gone)this.setData({uploading:false,photos:this.session?photos:[]})
    }
  },
}
