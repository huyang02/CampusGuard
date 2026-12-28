const choosePhoto=require('./choose-photo')
const {upload}=require('./transport')
const key=()=>Date.now()+'-'+Math.random()

const files=require('./drafts')
const {clearForm:clear}=files
function save(page){
  const id=page.formKey
  if(!id||page.gone||!page.session)return
  const {photos,compose,note,category,pointId,reason,detail}=page.data
  const fields=compose?{note,category,pointId}:{reason,version:detail.version}
  const formState=files.saveForm(id,fields,photos,page.pending)
  page.setData({formState})
  return formState!=='failed'
}
function restore(page,id,locations){
  page.formKey=id
  page.pending=null
  const old=id&&files.readForm(id,locations?undefined:page.data.detail.version)
  if(!old||old.formState==='readFailed'){
    const formState=old?.formState||''
    if(page.data.formState!==formState)page.setData({formState})
    return
  }
  const fields=locations?{note:old.note,category:old.category,pointId:locations.some(p=>p.id===old.pointId)?old.pointId:''}:{reason:old.reason}
  page.pending=old.pending
  page.setData({...fields,photos:old.photos,formState:old.formState})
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
    if(!clear(id))return this.setData({formState:'clearFailed'})
    this.pending=null
    this.setData({photos:[],formState:'',error:'',...(this.data.compose?{note:'',category:'',pointId:''}:{reason:''})})
  }})
}
module.exports={
  formTips:files.formTips,
  save,restore,clear,discardForm,previewLocal,
  async photo(e){
    if(!this.session||this.data.uploading||this.data.writing)return
    const {id,remove}=e.currentTarget.dataset
    const token=this.session,form=this.formKey
    const current=()=>!this.gone&&this.session===token&&this.formKey===form
    const photos=this.data.photos
    let photo=photos.find(p=>p.requestId===id)
    if(remove){this.setData({photos:photos.filter(p=>p!==photo),error:''});save(this);return}
    this.setData({uploading:true,error:''})
    try{
      if(!photo){
        if(photos.length>=6)return
        const file=await choosePhoto(false)
        if(!file||!current())return
        photo={requestId:'photo-'+key(),path:file.tempFilePath}
        if(this.formKey&&await files.copy(photo)){
          if(!current()){files.release(photo.requestId);return}
          photo.localId=photo.requestId
        }
        if(!current())return
        photos.push(photo)
      }
      photo.failed=false
      this.setData({photos})
      if(!save(this)&&photo.localId&&!id){
        files.release(photo.localId)
        delete photo.localId
      }
      Object.assign(photo,await upload(token,photo))
      if(current()){
        this.setData({photos})
        save(this)
      }
    }catch(err){
      if(!current())return
      if(photo)photo.failed=true
      this.fail(err)
    }finally{
      if(current())this.setData({uploading:false,photos})
      else if(!this.gone&&!this.session)this.setData({uploading:false})
    }
  },
}
