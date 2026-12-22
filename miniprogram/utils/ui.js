function run(page,work){
  try { page.setData({error:''}); return work() }
  catch(e){ page.setData({error:e.message}); wx.showToast({title:e.message,icon:'none'}) }
}
function open(name,id='',replace=false){
  const url='/pages/'+name+'/index?id='+encodeURIComponent(id)
  if(replace) wx.redirectTo({url})
  else wx.navigateTo({url})
}
function home(tab=0){ wx.reLaunch({url:'/pages/home/index?tab='+tab}) }
function viewPhoto(e){
  const src=e.currentTarget.dataset.src
  if(src) wx.previewImage({current:src,urls:[src]})
}
function choosePhoto(set){
  wx.chooseMedia({count:1,mediaType:['image'],sizeType:['compressed'],
    success:r=>set(r.tempFiles[0].tempFilePath),
    fail:e=>{ if(!String(e.errMsg).includes('cancel')) wx.showToast({title:'未能加载照片，请重试',icon:'none'}) }
  })
}
const fields={
  focusNote(){ this.setData({focused:true}) },
  blurNote(){ this.setData({focused:false}) },
  input(e){this.change({note:e.detail.value})},
  attach(){choosePhoto(photo=>this.change({photo}))},
  example(){this.change({photo:this.data.after?'/assets/after.svg':'/assets/before.svg'})},
  viewPhoto
}
module.exports={run,open,home,fields,viewPhoto}
