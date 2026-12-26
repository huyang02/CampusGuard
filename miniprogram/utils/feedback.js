// Only confirmed results reach this cue. The page retains the business record.
function dispose(page){
  clearTimeout(page.cueTimer)
  page.cueStart=null
}
function dismiss(page){
  if(!page.data.cue||page.data.cue.closing)return
  dispose(page)
  page.setData({cue:{...page.data.cue,closing:true,drag:false}})
  page.cueTimer=setTimeout(()=>page.setData({cue:null}),180)
  page.cueTimer.unref?.()
}
function resume(page){
  clearTimeout(page.cueTimer)
  page.cueTimer=setTimeout(()=>dismiss(page),2200)
  page.cueTimer.unref?.()
}
function success(page,text){
  dispose(page)
  page.setData({cue:{text,closing:false,offset:0,drag:false}})
  resume(page)
}
const methods={
  cueDown(e){
    const touch=e.touches?.[0]
    if(!touch||!this.data.cue||this.data.cue.closing)return
    clearTimeout(this.cueTimer)
    this.cueStart={y:touch.clientY,time:e.timeStamp}
  },
  cueMove(e){
    if(!this.cueStart||!e.touches[0])return
    const offset=Math.max(-100,Math.min(0,e.touches[0].clientY-this.cueStart.y))
    this.setData({cue:{...this.data.cue,offset,drag:true}})
  },
  cueEnd(e){
    const start=this.cueStart,touch=e.changedTouches?.[0]
    if(!start)return
    const distance=touch?start.y-touch.clientY:0
    if(distance>32||(distance>12&&distance/(e.timeStamp-start.time)>.45))return dismiss(this)
    this.cueCancel()
  },
  cueCancel(){
    if(!this.cueStart)return
    this.cueStart=null
    if(!this.data.cue)return
    this.setData({cue:{...this.data.cue,offset:0,drag:false}})
    resume(this)
  }
}
module.exports={success,dispose,methods}
