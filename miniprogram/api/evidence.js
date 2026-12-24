const {upload}=require('./transport')
const key=()=>Date.now()+'-'+Math.random()

module.exports={
  async photo(e){
    if(this.data.uploading||this.data.writing)return
    const {id,remove}=e.currentTarget.dataset
    const photos=this.data.photos
    let photo=photos.find(p=>p.requestId===id)
    if(remove){this.setData({photos:photos.filter(p=>p!==photo),error:''});return}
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
        photo={requestId:'report-photo-'+key(),path:file.tempFilePath}
        photos.push(photo)
      }
      photo.failed=false
      this.setData({photos})
      Object.assign(photo,await upload(this.session,photo))
    }catch(err){
      if(photo)photo.failed=true
      this.fail(err)
    }finally{
      if(!this.gone)this.setData({uploading:false,photos:this.session?photos:[]})
    }
  },
}
