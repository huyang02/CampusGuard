const api=require('../../api/inspection')
const ui=require('../../utils/ui')
Page({
  onLoad(q){ this.id=Number(q.id) },
  onShow(){
    const db=api.read(), record=db.records[this.id]
    if(!record||db.role!=='inspect')return ui.home()
    const {count,orders,issues,next}=api.dashboard()
    this.setData({record,point:api.points[this.id],count,issues,next:next||{},orders:orders.filter(o=>record.ids.includes(o.id))})
  },
  order(e){ui.open('order',e.currentTarget.dataset.id)},
  next(){ui.open('inspection',this.data.next.id,true)},
  back(){ui.home()}
})
