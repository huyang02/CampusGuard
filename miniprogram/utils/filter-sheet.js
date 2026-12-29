const initial={sheetClosing:false,sheetDrag:false,sheetOffset:0}

function dispose(page){
  clearTimeout(page.sheetTimer)
  page.sheetTimer=page.dismissTouch=page.sheetTouch=null
}

const methods=(openKey,onClose={})=>({
  openSheet(patch={}){
    dispose(this)
    wx.hideKeyboard?.()
    this.setData({...initial,[openKey]:true,...patch})
  },
  closeSheet(){
    if(!this.data[openKey]||this.data.sheetClosing)return
    dispose(this)
    this.setData({...onClose,sheetClosing:true})
    this.sheetTimer=setTimeout(()=>{
      this.sheetTimer=null
      if(!this.gone&&!this.unloaded&&this.data.sheetClosing)
        this.setData({...initial,[openKey]:false})
    },200)
  },
  sheetBlock(){},
  // A WeChat touch sequence may finish without a tap. Keep these targets outside the drag handler.
  dismissStart(e){
    const t=e.touches.length===1&&e.touches[0]
    this.dismissTouch=t?{x:t.clientX,y:t.clientY}:null
  },
  dismissCancel(){this.dismissTouch=null},
  dismissEnd(e){
    const start=this.dismissTouch,end=e.changedTouches?.[0]
    this.dismissTouch=null
    if(start&&end&&Math.hypot(end.clientX-start.x,end.clientY-start.y)<12)this.closeSheet()
  },
  sheetStart(e){
    if(this.data.sheetClosing||e.touches.length!==1)return
    this.sheetTouch={y:e.touches[0].clientY,time:e.timeStamp}
  },
  sheetMove(e){
    if(!this.sheetTouch||!e.touches[0])return
    const dy=e.touches[0].clientY-this.sheetTouch.y
    this.setData({sheetDrag:true,sheetOffset:dy>0?dy:Math.max(-10,dy*.12)})
  },
  sheetEnd(e){
    if(!this.sheetTouch)return
    const dy=(e.changedTouches?.[0]?.clientY??this.sheetTouch.y)-this.sheetTouch.y
    if(dy>88||(dy>22&&dy/(e.timeStamp-this.sheetTouch.time)>.5))return this.closeSheet()
    this.sheetCancel()
  },
  sheetCancel(){
    this.sheetTouch=null
    this.setData({sheetDrag:false,sheetOffset:0})
  },
})

module.exports={initial,methods,dispose}
