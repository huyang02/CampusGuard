// Prepare only on selection. Persist and retry the same bytes under one requestId.
const warn=require('./diagnostics')
const limit=5*1024*1024
async function smaller(file){
  if(!wx.compressImage||!wx.getFileSystemManager)return
  const fs=wx.getFileSystemManager()
  if(!fs.getFileInfo)return
  const src=file.tempFilePath
  const dimensions={}
  if(wx.getImageInfo){
    const info=await new Promise(resolve=>wx.getImageInfo({src,success:resolve,
      fail:e=>{warn('photo.size.read',e);resolve(null)}}))
    if(info?.width>0&&info.height>0){
      const scale=1600/Math.max(info.width,info.height)
      if(scale<1){
        dimensions.compressedWidth=Math.max(1,Math.round(info.width*scale))
        dimensions.compressedHeight=Math.max(1,Math.round(info.height*scale))
      }
    }
  }
  const result=await new Promise((resolve,reject)=>wx.compressImage({
    src,quality:78,...dimensions,success:resolve,fail:reject
  }))
  const path=result.tempFilePath
  if(!path||path===src)return
  const {size}=await new Promise((resolve,reject)=>fs.getFileInfo({filePath:path,success:resolve,fail:reject}))
  if(size>0&&size<file.size&&size<=limit)return {tempFilePath:path,size}
}

module.exports=async function choosePhoto(cameraOnly){
  const file=await new Promise((resolve,reject)=>wx.chooseMedia({
    count:1,mediaType:['image'],sourceType:cameraOnly?['camera']:['camera','album'],sizeType:['compressed'],
    success:r=>resolve(r.tempFiles[0]),
    fail:r=>/cancel/i.test(r.errMsg||'')?resolve(null):reject(new Error(cameraOnly?'请检查相机权限':'请检查照片权限'))
  }))
  if(!file)return null
  if(file.size>512*1024){
    try{
      const candidate=await smaller(file)
      if(candidate)return candidate
    }catch(e){warn('photo.compress',e)}
  }
  if(file.size>limit)throw new Error(cameraOnly?'照片超过 5 MB，请重新拍摄':'照片超过 5 MB，请重新选择')
  return file
}
