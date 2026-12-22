const api=require('../../api/inspection')
const ui=require('../../utils/ui')
Page({
  ...ui.fields,
  data:{note:'',photo:'',after:true,error:'',focused:false},
  onLoad(q){this.id=q.id;this.refresh()},
  refresh(){
    const {orders,role}=api.dashboard()
    const order=orders.find(o=>o.id===this.id)
    if(!order) return ui.home()
    api.markRead(order.id)
    const latest=order.history.find(h=>h.action==='repair')
    const rejected=order.history[0]&&order.history[0].action==='reject'
    this.setData({order,role,latest:latest||{},reason:rejected?order.history[0].note:'',
      note:'',photo:'',error:'',stage:order.stage})
  },
  change(patch){this.setData({...patch,error:''})},
  act(e){
    ui.run(this,()=>{
      const {note,photo}=this.data
      api.advance(this.id,e.currentTarget.dataset.action,note,photo)
      this.refresh()
      wx.pageScrollTo({scrollTop:0,duration:200})
    })
  },
  list(){ui.home(1)}
})
