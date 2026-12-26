function backPage(){
  if(this.data.writing||this.data.uploading||this.data.submitting)return
  const pages=getCurrentPages()
  if(pages.length>1)return wx.navigateBack({delta:1})
  wx.reLaunch({url:'/pages/home/index?mode=live'})
}
function backSwipeStart(event){
  if(this.data.embedded)return
  const point=event.touches?.length===1&&event.touches[0]
  this.backTouch=point?{x:point.clientX,y:point.clientY}:null
}
function backSwipeEnd(event){
  const start=this.backTouch,point=event.changedTouches&&event.changedTouches[0]
  this.backTouch=null
  if(!start||!point)return
  const dx=point.clientX-start.x,dy=point.clientY-start.y
  if(Math.abs(dx)>=72&&Math.abs(dx)>Math.abs(dy)*1.4)return this.backPage()
}
function backSwipeCancel(){this.backTouch=null}
// Embedded panels delegate to the home page. Only the native page ends the gesture.
async function onPullDownRefresh(){
  if(this.pulling)return
  this.pulling=true
  try{
    if(this.refreshCurrentView)await this.refreshCurrentView()
    else await this.refreshWorkList()
  }finally{
    this.pulling=false
    wx.stopPullDownRefresh?.()
  }
}
function refreshWorkList(){
  const d=this.data
  if(this.gone||d.loading||d.writing||d.uploading||d.queryOpen||d.sheetClosing||d.compose||
    d.direct||d.detail||d.opening||d.editing||d.operation||d.action||d.retiring||d.selecting)return
  return this.retry()
}
module.exports={backPage,backSwipeStart,backSwipeEnd,backSwipeCancel,onPullDownRefresh,refreshWorkList}
