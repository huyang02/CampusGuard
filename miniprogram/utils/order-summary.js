// Copy only the public-facing fields shown in the list, even when called from a full detail.
function copySummary(page,{id,code,location,type,label,urgent,overdue,due}){
  const point=[location.building,location.spot].filter(Boolean).join(' · ')
  const data=[
    '校安巡检 · 工单 '+code,
    point,
    [type,label,urgent?'优先':'',overdue?'已逾期':''].filter(Boolean).join(' · '),
    due?'整改期限 '+due:''
  ].filter(Boolean).join('\n')
  const attempt=page.copyAttempt={}
  wx.setClipboardData({
    data,
    success(){
      if(page.copyAttempt!==attempt)return
      // Keep the confirmation in the tapped row instead of covering the page.
      wx.hideToast?.({noConflict:true})
      clearTimeout(page.copyTimer)
      page.setData({copiedOrderId:id})
      page.copyTimer=setTimeout(()=>{
        page.copyTimer=null
        page.setData({copiedOrderId:''})
      },1400)
      page.copyTimer.unref?.()
    },
    fail(){
      if(page.copyAttempt!==attempt)return
      if(page.data.copiedOrderId)page.setData({copiedOrderId:''})
      wx.showToast({title:'复制失败，请重试',icon:'none'})
    }
  })
}

function disposeCopy(page){
  clearTimeout(page.copyTimer)
  page.copyAttempt=page.copyTimer=null
}

function copyDemo(page,order){
  if(order)copySummary(page,{id:order.id,code:'#'+order.id,location:{spot:order.place},type:order.title,label:order.status})
}

function toggleHistory(){
  this.setData({historyOpen:!this.data.historyOpen})
}

module.exports={copySummary,copyDemo,disposeCopy,toggleHistory}
